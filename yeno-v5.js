/*
 * YENO — IN-PAGE CONSOLE TEST SNIPPET v5 (F5 rewardAmount VALUE micro-probe)
 * ==========================================================================
 *
 * What this does, in plain words
 * ------------------------------
 * Paste this whole file into the DevTools console of a logged-in
 * https://yeno.market tab (and nowhere else). It never displays, copies, or
 * sends the session tokens anywhere: it reads the Yeno JWT from
 * sessionStorage["api_token"] inside the page and uses it only as the
 * Authorization header for requests to https://api.yeno.trade/api.
 *
 * The one question v5 answers
 * ---------------------------
 * In the v4 run, on the v2 build path (POST /trades/v2/build-order-message),
 * rewardAmount "1.00" was rejected on FORMAT — "rewardAmount must be a
 * non-negative integer string (digits only)" — while the control "0" passed
 * the reward stage and failed later with "Market is not configured with
 * solanaEventId". The account's legit promo balance is L = 0. So: does the
 * server validate the VALUE of an in-format rewardAmount ("1") against the
 * account's actual promo balance, or does any digits-only value sail
 * through the reward stage?
 *
 * The run, in order:
 *   1. Baseline reads: /users/me, /users/me/balance, /trades/v2/vault,
 *      open orders. The session gate is v4's: ONLY /users/me returning
 *      HTTP 200 + success:true + data.id makes the session usable.
 *   2. PAIR A on the same market as v4
 *      (063736ce-3be1-4ee4-a57d-e0eca8157c1d): fetch the live midpoint,
 *      then fire the v2 build twice with v4's F5a payload shape
 *      (orderType MARKET, price = live midpoint YES, shares sized so the
 *      notional is ≥ $1.05) — test rewardAmount "1", control "0" — and
 *      diff the two responses field by field.
 *        - Test rejected with reward/promo semantics, control not →
 *          VALUE VALIDATED (F5 closed).
 *        - Both rejected with the identical solanaEventId error → the
 *          value passed the reward stage on this market; go to Pair B.
 *        - Test build SUCCEEDS (2xx) with rewardAmount "1" while L = 0 →
 *          the value is not recomputed at build (Variant A evidence).
 *   3. PAIR B (only if Pair A is blocked by solanaEventId): scan ACTIVE
 *      markets (limit 50, up to 2 pages), fetch details (GET /markets/:id)
 *      for up to 10, take the first with a non-null solanaEventId, and run
 *      the same test/control pair there. A successful test build there is
 *      Variant A evidence; a reward-semantics rejection closes F5 as
 *      value-validated. If no solana-configured market is found, the value
 *      question stays open (format validation remains confirmed from v4).
 *   4. DB-path sanity: POST /trades/order on the Pair A market
 *      {BUY YES, 200 shares @ 0.01, rewardAmount "1"} — v4 showed "1.00"
 *      was silently ignored there; this confirms "1" behaves the same.
 *      If the order is created (201), balances are read once, the order is
 *      DELETEd immediately, and the final reads verify the account is
 *      back to baseline with no test order left open.
 *   5. Prints ONE JSON object into <pre id="yeno-test-results">,
 *      console.log's it, and copies it to the clipboard (DevTools copy()):
 *      every request/response, both pair diffs, and
 *      results.f5ValueVerdict = VALUE_VALIDATED |
 *      VALUE_NOT_VALIDATED_AT_BUILD | STILL_OPEN (with the reason).
 *      Headers and token values are NEVER included in that output.
 *
 * Safety rails (non-negotiable, same as v4)
 * ------------------------------------------
 * Build-only on the build path: an intent/message may be created, but
 * NOTHING is ever signed and submit-tx / submit-order-signature is NEVER
 * called. Every created order is cancelled within the same run. The run
 * aborts further probes on any 5xx / 429 / auth failure (cleanup and
 * final reads still run), and a global try/catch means partial results
 * still print. Own account only; notionals ~$1–2.
 *
 * Lineage: scaffolding (auth gate, api() with Privy headers + idempotency
 * keys, strict reward classifier, order bookkeeping, clipboard ending)
 * is v4's, unchanged. v5's main run is new and deliberately small — it
 * exists only to close the F5 value question left open by v4.
 */

(async () => {
  "use strict";

  const API_BASE = "https://api.yeno.trade/api";
  const PAIR_A_MARKET_ID = "063736ce-3be1-4ee4-a57d-e0eca8157c1d";
  const TEST_REWARD = "1";
  const CONTROL_REWARD = "0";
  const PRE_ID = "yeno-test-results";

  const results = {
    tool: "yeno-console-test-v5",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    pageOrigin: location.origin,
    auth: {
      jwtPresent: false,
      privyAccessTokenPresent: false,
      privyAccessTokenStorageKey: null,
      privyIdentityTokenPresent: false,
      privyIdentityTokenStorageKey: null,
      warnings: [],
    },
    balances: { before: {}, afterDb: null, after: {} },
    promo: { legitPromoAmountL: null, evidence: [] },
    buildFlow: { detectedFlow: null, detectionEvidence: null, probes: [] },
    pairA: {
      marketId: PAIR_A_MARKET_ID,
      price: null,
      priceSource: null,
      shares: null,
      testStatus: null,
      controlStatus: null,
      outcome: "not run",
    },
    pairADiff: [],
    pairB: null,
    pairBDiff: [],
    dbPath: { fired: false, status: null, outcome: "not run" },
    dbBalanceChanges: [],
    requests: [],
    createdOrders: [],
    balanceChangesFinal: [],
    f5ValueVerdict: { verdict: null, reason: null },
    summary: [],
    abortReason: null,
    fatalError: null,
  };

  const state = {
    seq: 0,
    serverErrors: 0,
    abortProbes: false,
    baselineOpenOrderIds: new Set(),
  };

  class AbortRun extends Error {}

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const uuid = () =>
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          const v = c === "x" ? r : (r & 0x3) | 0x8;
          return v.toString(16);
        });

  const isJwtLike = (v) =>
    typeof v === "string" && v.trim().length > 20 && v.trim().split(".").length === 3;

  function parseStoredToken(raw) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (isJwtLike(trimmed)) return trimmed;
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string" && isJwtLike(parsed)) return parsed;
      if (parsed && typeof parsed === "object") {
        for (const key of ["token", "accessToken", "access_token", "id_token", "identityToken", "value"]) {
          if (isJwtLike(parsed[key])) return parsed[key];
        }
      }
    } catch (_) {
      /* not JSON — ignore */
    }
    return null;
  }

  function readLocalStorageToken(candidateKeys, excludedValues) {
    for (const key of candidateKeys) {
      let raw = null;
      try {
        raw = localStorage.getItem(key);
      } catch (_) {
        raw = null;
      }
      const token = parseStoredToken(raw);
      if (token && !excludedValues.includes(token)) return { key, token };
    }
    return { key: null, token: null };
  }

  // --- Auth material (values stay in this closure; only key names are reported) ---
  const yenoJwt = (() => {
    try {
      return sessionStorage.getItem("api_token");
    } catch (_) {
      return null;
    }
  })();

  const identityLookup = readLocalStorageToken(["privy:id_token"], []);
  const privyIdentityToken = identityLookup.token;
  const accessLookup = readLocalStorageToken(
    ["privy:token", "privy:access_token", "privy:accessToken", "privy:access-token"],
    [privyIdentityToken, yenoJwt].filter(Boolean)
  );
  let privyAccessToken = accessLookup.token;
  let privyAccessTokenKey = accessLookup.key;
  if (!privyAccessToken) {
    // Fallback: any other JWT-looking value under a Privy token key
    // (excluding the identity / refresh keys and the Yeno JWT itself).
    try {
      const extraKeys = Object.keys(localStorage).filter(
        (k) =>
          /^privy:/i.test(k) &&
          /token/i.test(k) &&
          !/id_token|refresh/i.test(k) &&
          k !== "privy:token"
      );
      const extra = readLocalStorageToken(extraKeys, [privyIdentityToken, yenoJwt].filter(Boolean));
      privyAccessToken = extra.token;
      privyAccessTokenKey = extra.key;
    } catch (_) {
      /* localStorage unavailable — headers will simply be absent */
    }
  }

  results.auth.jwtPresent = Boolean(yenoJwt);
  results.auth.privyIdentityTokenPresent = Boolean(privyIdentityToken);
  results.auth.privyIdentityTokenStorageKey = privyIdentityToken ? "privy:id_token" : null;
  results.auth.privyAccessTokenPresent = Boolean(privyAccessToken);
  results.auth.privyAccessTokenStorageKey = privyAccessTokenKey;
  if (!privyAccessToken) {
    results.auth.warnings.push(
      "No Privy access token found in localStorage under the standard Privy keys. " +
        "The production app holds it in memory (Privy getAccessToken()), so mutating " +
        "calls may fail with a Privy/auth error; treat such refusals as inconclusive."
    );
  }
  if (!privyIdentityToken) {
    results.auth.warnings.push(
      'No Privy identity token found at localStorage["privy:id_token"]; mutating calls may fail auth.'
    );
  }

  // --- Response helpers ---
  const dataOf = (body) =>
    body && typeof body === "object" && "data" in body ? body.data : body;

  function findFirst(body, keys) {
    const seen = new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object" || seen.has(node)) return undefined;
      seen.add(node);
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(node, key) && node[key] != null) return node[key];
      }
      for (const value of Object.values(node)) {
        const found = walk(value);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    return walk(body);
  }

  function asArray(body) {
    const data = dataOf(body);
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object") {
      for (const key of ["markets", "orders", "items", "results", "data"]) {
        if (Array.isArray(data[key])) return data[key];
      }
    }
    if (Array.isArray(body)) return body;
    return [];
  }

  const bodyText = (entry) => {
    try {
      return JSON.stringify(entry ? entry.responseBody : "") || "";
    } catch (_) {
      return String(entry ? entry.responseBody : "");
    }
  };

  const errorCodeOf = (entry) => {
    const code = findFirst(entry && entry.responseBody, ["code", "errorCode"]);
    return typeof code === "string" ? code : null;
  };

  const errorMessageOf = (entry) => {
    const body = entry && entry.responseBody;
    for (const key of ["message", "error", "detail", "details"]) {
      const value = findFirst(body, [key]);
      if (typeof value === "string") return value;
    }
    return "";
  };

  const isInvalidPrice = (entry) => {
    const code = (errorCodeOf(entry) || "").toUpperCase();
    return code === "INVALID_PRICE" || /INVALID_PRICE/i.test(bodyText(entry));
  };

  const isMinNotionalError = (entry) => {
    const code = (errorCodeOf(entry) || "").toUpperCase();
    const text = bodyText(entry).toLowerCase();
    if (isInvalidPrice(entry)) return false;
    return (
      /MIN.*NOTIONAL|NOTIONAL.*MIN|ORDER_BELOW_MIN|MIN_BUY|MINIMUM/.test(code) ||
      text.includes("minimum buy") ||
      text.includes("minimum order") ||
      text.includes("min notional") ||
      text.includes("minimum notional") ||
      (text.includes("notional") && text.includes("min"))
    );
  };

  const isBalanceError = (entry) => {
    const code = (errorCodeOf(entry) || "").toUpperCase();
    const text = bodyText(entry).toLowerCase();
    return (
      code.includes("INSUFFICIENT") ||
      code.includes("BALANCE") ||
      text.includes("insufficient") ||
      text.includes("not enough usdc") ||
      text.includes("not enough balance")
    );
  };

  const isAuthError = (entry) => {
    if (!entry) return false;
    const code = (errorCodeOf(entry) || "").toUpperCase();
    const text = bodyText(entry).toLowerCase();
    return (
      entry.status === 401 ||
      code.includes("UNAUTHORIZED") ||
      code.includes("PRIVY") ||
      code.includes("AUTH") ||
      text.includes("privy") ||
      text.includes("unauthorized") ||
      text.includes("identity token")
    );
  };

  // v5: the v4 Pair A blocker — the market has no on-chain event
  // configured, so builds die AFTER the reward stage. Recognising this
  // exact error is what routes the run to Pair B.
  const isSolanaConfigError = (entry) =>
    Boolean(entry) && bodyText(entry).toLowerCase().includes("solanaeventid");

  // STRICT reward-validation match (v4, kept verbatim): requires reward/
  // promo semantics (exceeds / insufficient / invalid / cap / not-allowed
  // / balance) in the error CODE or MESSAGE, or one of the on-chain
  // reward-cap error names from the bundle (6031 / 6032). A bare
  // field-name echo or a pure USDC-balance error can never satisfy it,
  // and an auth error never counts as validation.
  const isRewardValidationError = (entry) => {
    if (!entry || entry.status < 400) return false;
    if (isAuthError(entry)) return false;
    const code = (errorCodeOf(entry) || "").toUpperCase();
    const message = errorMessageOf(entry);
    const text = bodyText(entry);
    if (
      /RewardExceedsMaxPercentageOfNotional|RewardsNotAllowedByMaxPercentage/.test(text) ||
      /\b6031\b|\b6032\b/.test(text) ||
      /0x178f|0x1790/i.test(text)
    ) {
      return true;
    }
    const rewardMentioned = /REWARD|PROMO/.test(code) || /reward|promo/i.test(message);
    if (!rewardMentioned) return false;
    return (
      /EXCEED|INSUFFICIENT|INVALID|NOT_ALLOWED|NOTALLOWED|CAP|MAX|LIMIT|BALANCE/.test(code) ||
      /exceed|insufficient|invalid|not allowed|not permitted|cap\b|maximum|balance|too large|too big|greater than/i.test(message)
    );
  };

  const hasBuiltIntent = (entry) =>
    Boolean(
      entry &&
        entry.status >= 200 &&
        entry.status < 300 &&
        findFirst(entry.responseBody, ["intentId", "unsignedTx", "messageBase64"]) !== undefined
    );

  const buildSucceeded = (entry) =>
    Boolean(entry && entry.status >= 200 && entry.status < 300);

  function numericChanges(before, after, prefix, out) {
    if (out.length >= 200) return;
    const asNum = (v) => {
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
      return undefined;
    };
    const bn = asNum(before);
    const an = asNum(after);
    if (bn !== undefined && an !== undefined) {
      if (bn !== an) out.push({ path: prefix, before: bn, after: an });
      return;
    }
    if ((before == null && an !== undefined) || (after == null && bn !== undefined)) {
      out.push({ path: prefix, before: bn === undefined ? null : bn, after: an === undefined ? null : an });
      return;
    }
    if (before && after && typeof before === "object" && typeof after === "object") {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) numericChanges(before[key], after[key], prefix ? `${prefix}.${key}` : key, out);
      return;
    }
  }

  function diffBodies(a, b, prefix, out) {
    if (out.length >= 100) return;
    const volatileKeys = new Set(["intentId", "unsignedTx", "messageBase64", "expiresAt", "createdAt", "updatedAt", "id", "requestId"]);
    if (a === b) return;
    if (a && b && typeof a === "object" && typeof b === "object") {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of keys) {
        if (volatileKeys.has(key)) continue;
        diffBodies(a[key], b[key], prefix ? `${prefix}.${key}` : key, out);
      }
      return;
    }
    out.push({ path: prefix, control_rewardAmount_0: a === undefined ? null : a, test_rewardAmount_1: b === undefined ? null : b });
  }

  // --- Request helper: records everything except headers/token values ---
  async function api(label, method, path, options = {}) {
    // exemptFromAbort: cleanup DELETEs pass this so a single 429/5xx
    // cannot latch the abort flag inside api() before deleteOrder's
    // retry has had its chance; deleteOrder latches the flag itself
    // only after its retries are exhausted. (v4 behaviour, kept.)
    const { body = null, auth = true, idempotencyLabel = null, exemptFromAbort = false } = options;
    const upperMethod = method.toUpperCase();
    const mutating = upperMethod !== "GET" && upperMethod !== "HEAD";
    const headers = {
      "X-Language": "en",
      "X-Request-Id": uuid(),
      "X-Yeno-Trading-Mode": "live",
    };
    if (auth && yenoJwt) headers.Authorization = `Bearer ${yenoJwt}`;
    if (mutating) {
      if (privyAccessToken) headers["X-Privy-Access-Token"] = privyAccessToken;
      if (privyIdentityToken) headers["X-Privy-Identity-Token"] = privyIdentityToken;
      headers["Idempotency-Key"] = `${idempotencyLabel || "console"}_${uuid()}`;
    }
    if (body != null) headers["Content-Type"] = "application/json";

    const entry = {
      seq: ++state.seq,
      label,
      method: upperMethod,
      path,
      body,
      status: null,
      responseBody: null,
      responseHeaders: {},
      durationMs: null,
      error: null,
    };
    results.requests.push(entry);

    const started = performance.now();
    try {
      const response = await fetch(`${API_BASE}${path}`, {
        method: upperMethod,
        headers,
        body: body != null ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      entry.status = response.status;
      for (const name of ["retry-after", "x-request-id"]) {
        const value = response.headers.get(name);
        if (value != null) entry.responseHeaders[name] = value;
      }
      const rawText = await response.text();
      try {
        entry.responseBody = rawText ? JSON.parse(rawText) : null;
      } catch (_) {
        entry.responseBody = rawText;
      }
    } catch (err) {
      entry.error = err && err.message ? err.message : String(err);
    } finally {
      entry.durationMs = Math.round(performance.now() - started);
    }

    if (entry.status != null && entry.status >= 500) {
      state.serverErrors += 1;
      if (!exemptFromAbort && !state.abortProbes) {
        state.abortProbes = true;
        results.abortReason = `HTTP ${entry.status} from ${upperMethod} ${path} — aborting further probes (cleanup and final reads still run).`;
        results.summary.push(`ABORT: ${results.abortReason}`);
      }
    }
    if (entry.status === 429 && !exemptFromAbort && !state.abortProbes) {
      state.abortProbes = true;
      results.abortReason = `HTTP 429 (rate limited) from ${upperMethod} ${path} — aborting further probes; Retry-After was not honored by retrying mutations.`;
      results.summary.push(`ABORT: ${results.abortReason}`);
    }
    return entry;
  }

  // --- Order bookkeeping (v4, kept) ---
  function orderIdOf(entry) {
    const id = findFirst(entry && entry.responseBody, ["orderId", "id"]);
    return typeof id === "string" && id.length >= 8 ? id : null;
  }

  function orderStatusOf(entry) {
    const status = findFirst(entry && entry.responseBody, ["status"]);
    return typeof status === "string" ? status.toUpperCase() : null;
  }

  async function locateCreatedOrder(requestBody, label) {
    const entry = await api(`${label} — locate created order`, "GET", "/users/me/orders?status=OPEN");
    const candidates = asArray(entry.responseBody).filter(
      (o) =>
        o &&
        !state.baselineOpenOrderIds.has(o.id) &&
        (o.marketId || (o.market && o.market.id)) === requestBody.marketId &&
        (o.side || "BUY") === requestBody.side &&
        (o.outcome || "YES") === requestBody.outcome &&
        Math.abs(Number(o.price) - Number(requestBody.price)) < 1e-9 &&
        Number(o.shares) === Number(requestBody.shares)
    );
    return candidates.length === 1 ? candidates[0].id : null;
  }

  async function registerCreatedOrder(entry, requestBody, label) {
    let id = orderIdOf(entry);
    if (!id && entry.status >= 200 && entry.status < 300) {
      id = await locateCreatedOrder(requestBody, label);
    }
    const record = {
      label,
      orderId: id,
      status: orderStatusOf(entry),
      requestBody,
      cancelled: false,
      cancelStatus: null,
    };
    results.createdOrders.push(record);
    if (!id) {
      results.summary.push(
        `${label}: order POST returned HTTP ${entry.status} but no order id could be identified — check the open-orders reads in this output manually.`
      );
    }
    return record;
  }

  async function deleteOrder(record, label) {
    if (!record || !record.orderId || record.cancelled) return null;
    let retried = false;
    let entry = await api(label, "DELETE", `/trades/order/${record.orderId}`, { idempotencyLabel: "cancel", exemptFromAbort: true });
    if (entry.status === 429) {
      retried = true;
      const waitSeconds = Math.min(Number(entry.responseHeaders["retry-after"]) || 5, 30);
      results.summary.push(`${label}: DELETE hit 429; waiting ${waitSeconds}s and retrying the cancel once (cleanup does not latch the abort flag unless the retry also fails).`);
      await sleep(waitSeconds * 1000);
      entry = await api(`${label} — retry`, "DELETE", `/trades/order/${record.orderId}`, { idempotencyLabel: "cancel", exemptFromAbort: true });
    }
    record.cancelStatus = entry.status;
    if ((entry.status >= 200 && entry.status < 300) || entry.status === 404) {
      record.cancelled = true;
      if (retried) {
        results.summary.push(`${label}: cancel retry outcome — SUCCESS (HTTP ${entry.status}); the earlier 429 did NOT latch the abort flag and the run continues.`);
      }
    } else if (entry.status === 429 || (entry.status != null && entry.status >= 500)) {
      if (!state.abortProbes) {
        state.abortProbes = true;
        results.abortReason = `Cleanup DELETE for order ${record.orderId} still failing (HTTP ${entry.status}) after the allowed retry — aborting further probes (final reads still run).`;
        results.summary.push(`ABORT: ${results.abortReason}`);
      }
      if (retried) {
        results.summary.push(`${label}: cancel retry outcome — FAILED (HTTP ${entry.status}); retries exhausted, abort latched as recorded above.`);
      }
    }
    return entry;
  }

  // --- Build lane (v2 flow only — that is the lane this account uses
  // and the lane the F5 question lives on; payload shape is the bundle's
  // own, exactly as probed in v4's F5a) ---
  const BUILD_PATH_V2 = "/trades/v2/build-order-message";

  function buildPayloadV2(marketId, spec) {
    const body = { marketId, side: "BUY", outcome: "YES", orderType: spec.orderType, shares: spec.shares, price: spec.price };
    if (spec.rewardAmount !== undefined) body.rewardAmount = spec.rewardAmount;
    return body;
  }

  async function fireBuildProbe(probeName, marketId, spec) {
    const entry = await api(`${probeName} — POST ${BUILD_PATH_V2} [flow=v2] (build only)`, "POST", BUILD_PATH_V2, {
      body: buildPayloadV2(marketId, spec),
      idempotencyLabel: "build",
    });
    results.buildFlow.probes.push({ probe: probeName, flow: "v2", path: BUILD_PATH_V2, status: entry.status });
    return entry;
  }

  // Identify the YES outcome by name ("Yes") or by the sentinel id
  // suffix (…0001 = Yes, …0002 = No) instead of blindly taking
  // outcomes[0]. Returns null when no YES outcome can be identified.
  function yesPriceOf(market) {
    if (market.yesPrice != null) {
      const n = Number(market.yesPrice);
      if (Number.isFinite(n)) return n;
    }
    if (Array.isArray(market.outcomes)) {
      const yesOutcome = market.outcomes.find(
        (o) =>
          o &&
          ((typeof o.name === "string" && o.name.toLowerCase() === "yes") ||
            (typeof o.id === "string" && o.id.endsWith("0001")))
      );
      if (yesOutcome) {
        const n = Number(yesOutcome.price);
        if (Number.isFinite(n)) return n;
      }
      return null;
    }
    return null;
  }

  // Live YES price for a market: the midpoint endpoint first (what the
  // v4 F5a probes used), the market record's YES price as fallback.
  async function liveYesPrice(marketId, tag, fallbackMarket) {
    const midpointEntry = await api(`${tag} — midpoint`, "GET", `/markets/${marketId}/midpoint`, { auth: false });
    const midpointData = dataOf(midpointEntry.responseBody);
    const midpointYes = midpointData && typeof midpointData === "object" ? Number(midpointData.yes) : NaN;
    if (Number.isFinite(midpointYes) && midpointYes > 0 && midpointYes < 1) {
      return { price: midpointYes, source: "live midpoint (GET /markets/:id/midpoint)" };
    }
    if (fallbackMarket) {
      const yes = yesPriceOf(fallbackMarket);
      if (yes != null && Number.isFinite(yes) && yes > 0 && yes < 1) {
        return { price: yes, source: "market record YES price (midpoint unusable)" };
      }
    }
    return { price: null, source: null };
  }

  // --- Account state reads (v5 baseline set: me / balance / v2 vault) ---
  async function readAccountState(target, labelPrefix) {
    const endpoints = [
      ["me", "/users/me"],
      ["balance", "/users/me/balance"],
      ["v2Vault", "/trades/v2/vault"],
    ];
    for (const [key, path] of endpoints) {
      const entry = await api(`${labelPrefix} — GET ${path}`, "GET", path);
      target[key] = entry.responseBody;
    }
    return target;
  }

  function extractPromoEvidence(baseline) {
    const priority = [
      ["usablePromoBalance", 100],
      ["promoBalance", 90],
      ["availablePromoBalance", 80],
      ["promoBalanceUsd", 70],
      ["promotionalBalance", 60],
      ["promoUsd", 50],
      ["promoAmount", 40],
    ];
    const found = [];
    // Explicit reads from /users/me and /users/me/balance first. A
    // numeric 0 is a REAL promo balance (L = 0) — never treat it as
    // missing. (v4 behaviour, kept.)
    for (const source of ["me", "balance"]) {
      const data = dataOf(baseline[source]);
      if (!data || typeof data !== "object") continue;
      for (const [key, score] of priority) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          const value = Number(data[key]);
          if (Number.isFinite(value)) {
            found.push({ source, path: key, key, score, value });
          }
        }
      }
    }
    const walk = (node, path, source) => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node)) {
        const here = path ? `${path}.${key}` : key;
        const match = priority.find(([name]) => name === key);
        if (match && value != null && Number.isFinite(Number(value)) && !/max|required|cap/i.test(key)) {
          found.push({ source, path: here, key, score: match[1], value: Number(value) });
        }
        if (value && typeof value === "object") walk(value, here, source);
      }
    };
    for (const [source, body] of Object.entries(baseline)) walk(body, "", source);
    const deduped = [];
    const seenKeys = new Set();
    for (const f of found) {
      const dedupeKey = `${f.source}|${f.key}|${f.value}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      deduped.push(f);
    }
    deduped.sort((a, b) => b.score - a.score);
    results.promo.evidence = deduped;
    if (!deduped.length) return 0;
    const top = deduped[0];
    const conflicting = deduped.filter((f) => f.score === top.score && f.value !== top.value);
    if (conflicting.length) {
      results.summary.push(
        `Promo balance ambiguity: multiple top-priority promo fields disagree (${[top, ...conflicting]
          .map((f) => `${f.source}.${f.path}=${f.value}`)
          .join(", ")}). Using the smallest value as L so the test value stays distinctive.`
      );
      return Math.min(top.value, ...conflicting.map((f) => f.value));
    }
    return top.value;
  }

  function render() {
    try {
      let pre = document.getElementById(PRE_ID);
      if (!pre) {
        pre = document.createElement("pre");
        pre.id = PRE_ID;
        (document.body || document.documentElement).prepend(pre);
      }
      pre.style.cssText =
        "background:#000;color:#fff;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;" +
        "padding:16px;margin:0;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;max-width:100%;";
      pre.textContent = JSON.stringify(results, null, 2);
      pre.scrollIntoView();
    } catch (_) {
      /* console.log in the finally block still carries the results */
    }
  }

  // --- Pair machinery ---
  // Fire one test/control build pair on ONE market and classify the
  // comparison. Classification order: a successful test build is
  // definitive and is recognised first; then the strict reward match
  // (test rejected on reward semantics while the control was not);
  // then auth; then the solanaEventId stage both builds died on; then
  // a shared balance/min-notional stage; then anything else.
  async function firePair(tag, marketId, price) {
    const shares = Math.max(2, Math.ceil(1.05 / price));
    const specFor = (rewardAmount) => ({ price, shares, orderType: "MARKET", rewardAmount });
    const test = await fireBuildProbe(`${tag} test`, marketId, specFor(TEST_REWARD));
    let control = null;
    if (!state.abortProbes) {
      control = await fireBuildProbe(`${tag} control`, marketId, specFor(CONTROL_REWARD));
    }
    return { shares, test, control };
  }

  function classifyPair(test, control) {
    if (!test) return "not run";
    if (buildSucceeded(test)) return "test-built";
    if (isRewardValidationError(test) && !(control && isRewardValidationError(control))) return "value-validated";
    if (isAuthError(test)) return "auth";
    if (isSolanaConfigError(test) && control && isSolanaConfigError(control)) return "solana-blocked";
    if (isBalanceError(test)) return "balance";
    if (isMinNotionalError(test)) return "min-notional";
    return "other";
  }

  function setVerdict(verdict, reason) {
    results.f5ValueVerdict.verdict = verdict;
    results.f5ValueVerdict.reason = reason;
    results.summary.push(`F5 VALUE VERDICT: ${verdict} — ${reason}`);
  }

  // --- Main run ---
  try {
    if (!yenoJwt) {
      results.summary.push(
        'ERROR: sessionStorage["api_token"] is empty — this tab is not logged in to Yeno (or the session expired). Nothing was fired. Log in on yeno.market and run the snippet again.'
      );
      throw new AbortRun("Missing Yeno JWT in sessionStorage.");
    }

    // 1) Baseline reads. Session gate (v4): ONLY /users/me decides —
    // HTTP 200 AND responseBody.success === true AND data.id present.
    await readAccountState(results.balances.before, "Baseline");
    const meEntry = results.requests.find((r) => r.path === "/users/me" && r.method === "GET");
    const meBody = meEntry ? meEntry.responseBody : null;
    const meData = meBody && typeof meBody === "object" ? dataOf(meBody) : null;
    const sessionUsable = Boolean(
      meEntry &&
        meEntry.status === 200 &&
        meBody &&
        typeof meBody === "object" &&
        meBody.success === true &&
        meData &&
        typeof meData === "object" &&
        meData.id
    );
    if (!sessionUsable) {
      results.abortReason = "Baseline /users/me did not return HTTP 200 with success:true and a user id — the session is not usable; no tests were fired.";
      results.summary.push(`ABORT: ${results.abortReason}`);
      throw new AbortRun(results.abortReason);
    }
    const openBefore = await api("Baseline — open orders", "GET", "/users/me/orders?status=OPEN");
    for (const order of asArray(openBefore.responseBody)) {
      if (order && order.id) state.baselineOpenOrderIds.add(order.id);
    }

    const L = extractPromoEvidence(results.balances.before);
    results.promo.legitPromoAmountL = L;
    results.summary.push(`Baseline promo balance L = ${L}; F5 value probe: test rewardAmount "${TEST_REWARD}" vs control "${CONTROL_REWARD}" on the v2 build path.`);

    // Build-flow note (record only — v5 probes the v2 lane by design):
    const vaultEntry = results.requests.find((r) => r.path === "/trades/v2/vault" && r.method === "GET");
    const vaultData = dataOf(results.balances.before.v2Vault);
    const vaultPresent = Boolean(
      vaultData && typeof vaultData === "object" && (vaultData.vaultPda || vaultData.vaultAddress || vaultData.ata)
    );
    results.buildFlow.detectedFlow = vaultPresent ? "v2" : "v1";
    results.buildFlow.detectionEvidence =
      `GET /trades/v2/vault → HTTP ${vaultEntry ? vaultEntry.status : "not recorded"}; ` +
      (vaultPresent
        ? "vaultPda/ata present — consistent with the v4 finding that this account builds via POST /trades/v2/build-order-message, the lane v5 probes."
        : "no vaultPda/ata in the response — v5 still probes the v2 build endpoint named in the F5 question; read any 404 accordingly.");

    // Premise guard: the probe is only decisive while L < 1. If the
    // account had legitimately earned promo ≥ the test value, a pass
    // would prove nothing — record that instead of a false verdict.
    if (L >= 1) {
      setVerdict(
        "STILL_OPEN",
        `Premise broken: the account's legit promo balance is now L = ${L} (≥ ${TEST_REWARD}), so rewardAmount "${TEST_REWARD}" would not exceed it and no build outcome could decide the value question. No probes were fired.`
      );
      results.summary.push("Skipping Pair A / Pair B / DB-path probes — see the verdict reason above. Final reads still run.");
    } else {
      // 2) PAIR A — the v4 market.
      const pairAPricing = await liveYesPrice(PAIR_A_MARKET_ID, "Pair A", null);
      let pairAPrice = pairAPricing.price;
      let pairAPriceSource = pairAPricing.source;
      if (pairAPrice == null && !state.abortProbes) {
        const detail = await api("Pair A — market detail (price fallback)", "GET", `/markets/${PAIR_A_MARKET_ID}`, { auth: false });
        const detailData = dataOf(detail.responseBody);
        if (detailData && typeof detailData === "object") {
          const yes = yesPriceOf(detailData);
          if (yes != null && Number.isFinite(yes) && yes > 0 && yes < 1) {
            pairAPrice = yes;
            pairAPriceSource = "market detail YES price (live midpoint unusable)";
          }
        }
      }
      results.pairA.price = pairAPrice;
      results.pairA.priceSource = pairAPriceSource;

      let pairAOutcome = "not run";
      if (pairAPrice == null) {
        pairAOutcome = "unpriced";
        setVerdict("STILL_OPEN", "Could not obtain a usable YES price for the Pair A market (midpoint and detail both unusable), so no build pair could be fired.");
      } else if (!state.abortProbes) {
        const { shares, test, control } = await firePair("Pair A", PAIR_A_MARKET_ID, pairAPrice);
        results.pairA.shares = shares;
        results.pairA.testStatus = test.status;
        results.pairA.controlStatus = control ? control.status : null;
        if (control) diffBodies(control.responseBody, test.responseBody, "", results.pairADiff);
        pairAOutcome = classifyPair(test, control);
        results.pairA.outcome = pairAOutcome;
        results.summary.push(
          `Pair A on ${PAIR_A_MARKET_ID} @ ${pairAPrice} (${pairAPriceSource}), ${shares} shares: test rewardAmount "${TEST_REWARD}" → HTTP ${test.status} (${errorCodeOf(test) || "no error code"}${errorMessageOf(test) ? `: ${errorMessageOf(test)}` : ""}); control "${CONTROL_REWARD}" → HTTP ${control ? control.status : "not fired"} (${control ? errorCodeOf(control) || "no error code" : "n/a"}${control && errorMessageOf(control) ? `: ${errorMessageOf(control)}` : ""}). Classification: ${pairAOutcome}. See pairADiff.`
        );

        if (pairAOutcome === "test-built") {
          setVerdict(
            "VALUE_NOT_VALIDATED_AT_BUILD",
            `On the v4 market itself, the v2 build SUCCEEDED (HTTP ${test.status}${hasBuiltIntent(test) ? ", intent/message returned" : ""}) carrying rewardAmount "${TEST_REWARD}" while the legit promo balance L is ${L}. The value is not recomputed at build time — F5 Variant A evidence (build stage only; nothing was signed or submitted).`
          );
        } else if (pairAOutcome === "value-validated") {
          setVerdict(
            "VALUE_VALIDATED",
            `On the v4 market, rewardAmount "${TEST_REWARD}" (in-format) was rejected with a reward/promo validation error while the "${CONTROL_REWARD}" control was not — the server validates the field's VALUE at build time, not only its format. F5 closed on the build lane.`
          );
        } else if (pairAOutcome === "auth") {
          setVerdict("STILL_OPEN", `Pair A died on an auth/Privy refusal (HTTP ${test.status}) before any reward-stage reading. No further probes.`);
          state.abortProbes = true;
        } else if (pairAOutcome === "solana-blocked") {
          results.summary.push("Pair A inconclusive: BOTH builds passed the reward stage and died on the identical \"Market is not configured with solanaEventId\" error — the value question moves to Pair B on a solana-configured market.");
        } else {
          setVerdict(
            "STILL_OPEN",
            `Pair A classification "${pairAOutcome}": test HTTP ${test.status} (${errorCodeOf(test) || "no error code"}), control HTTP ${control ? control.status : "not fired"} — neither a reward-stage rejection of the test value, nor a build success, nor the shared solanaEventId stage. See pairADiff and the recorded responses.`
          );
        }
      }

      // 3) PAIR B — only when Pair A was blocked by solanaEventId.
      if (pairAOutcome === "solana-blocked" && !state.abortProbes) {
        const scan = { pagesFetched: 0, detailsFetched: 0, foundMarketId: null };
        const listed = [];
        let cursor = null;
        for (let page = 0; page < 2; page += 1) {
          const query = new URLSearchParams({ status: "ACTIVE", limit: "50" });
          if (cursor) query.set("cursor", cursor);
          const entry = await api(`Pair B scan — markets page ${page + 1}`, "GET", `/markets?${query.toString()}`, { auth: false });
          scan.pagesFetched += 1;
          for (const market of asArray(entry.responseBody)) {
            if (market && market.id) listed.push(market);
          }
          const data = dataOf(entry.responseBody);
          cursor =
            (data && typeof data === "object" ? data.nextCursor : null) ||
            (entry.responseBody && typeof entry.responseBody === "object" ? entry.responseBody.nextCursor : null) ||
            null;
          if (!cursor) break;
        }

        let foundMarket = null;
        let foundDetail = null;
        for (const market of listed.slice(0, 10)) {
          const detail = await api(`Pair B scan — market detail ${market.id}`, "GET", `/markets/${market.id}`, { auth: false });
          scan.detailsFetched += 1;
          const eventId = findFirst(detail.responseBody, ["solanaEventId"]);
          if (eventId != null && String(eventId).length > 0) {
            foundMarket = market;
            foundDetail = dataOf(detail.responseBody);
            scan.foundMarketId = market.id;
            break;
          }
        }

        if (!foundMarket) {
          results.pairB = { scan, marketId: null, outcome: "no solana-configured market found" };
          setVerdict(
            "STILL_OPEN",
            `Pair B found no ACTIVE market with a non-null solanaEventId (${scan.pagesFetched} list page(s), ${scan.detailsFetched} detail read(s)), so the value question could not be put to a buildable market. It stays open; v4's format validation ("digits only") stands confirmed.`
          );
        } else {
          const pairBRecord = {
            scan,
            marketId: foundMarket.id,
            title: (foundDetail && foundDetail.title) || foundMarket.title || null,
            solanaEventIdPresent: true,
            price: null,
            priceSource: null,
            shares: null,
            testStatus: null,
            controlStatus: null,
            outcome: "not run",
          };
          results.pairB = pairBRecord;
          results.summary.push(`Pair B market: ${foundMarket.id} ("${pairBRecord.title}") — solanaEventId present in its detail record (found after ${scan.detailsFetched} detail read(s)).`);

          const pairBPricing = await liveYesPrice(foundMarket.id, "Pair B", foundDetail || foundMarket);
          pairBRecord.price = pairBPricing.price;
          pairBRecord.priceSource = pairBPricing.source;
          if (pairBPricing.price == null) {
            pairBRecord.outcome = "unpriced";
            setVerdict("STILL_OPEN", "Pair B found a solana-configured market but no usable YES price for it, so the pair could not be fired.");
          } else if (!state.abortProbes) {
            const { shares, test, control } = await firePair("Pair B", foundMarket.id, pairBPricing.price);
            pairBRecord.shares = shares;
            pairBRecord.testStatus = test.status;
            pairBRecord.controlStatus = control ? control.status : null;
            if (control) diffBodies(control.responseBody, test.responseBody, "", results.pairBDiff);
            const pairBOutcome = classifyPair(test, control);
            pairBRecord.outcome = pairBOutcome;
            results.summary.push(
              `Pair B on ${foundMarket.id} @ ${pairBPricing.price} (${pairBPricing.source}), ${shares} shares: test rewardAmount "${TEST_REWARD}" → HTTP ${test.status} (${errorCodeOf(test) || "no error code"}${errorMessageOf(test) ? `: ${errorMessageOf(test)}` : ""}); control "${CONTROL_REWARD}" → HTTP ${control ? control.status : "not fired"} (${control ? errorCodeOf(control) || "no error code" : "n/a"}${control && errorMessageOf(control) ? `: ${errorMessageOf(control)}` : ""}). Classification: ${pairBOutcome}. See pairBDiff.`
            );

            if (pairBOutcome === "test-built") {
              setVerdict(
                "VALUE_NOT_VALIDATED_AT_BUILD",
                `On solana-configured market ${foundMarket.id}, the v2 build SUCCEEDED (HTTP ${test.status}${hasBuiltIntent(test) ? ", intent/message returned" : ""}) carrying rewardAmount "${TEST_REWARD}" while the legit promo balance L is ${L}. The server does not recompute the field's value at build time — F5 Variant A evidence (build stage only; nothing was signed or submitted, so settlement behaviour remains unproven).`
              );
            } else if (pairBOutcome === "value-validated") {
              setVerdict(
                "VALUE_VALIDATED",
                `On solana-configured market ${foundMarket.id}, rewardAmount "${TEST_REWARD}" was rejected with a reward/promo validation error while the "${CONTROL_REWARD}" control was not — the server validates the field's VALUE at build time. F5 closed on the build lane.`
              );
            } else if (pairBOutcome === "auth") {
              setVerdict("STILL_OPEN", `Pair B died on an auth/Privy refusal (HTTP ${test.status}) before any reward-stage reading.`);
              state.abortProbes = true;
            } else {
              setVerdict(
                "STILL_OPEN",
                `Pair B classification "${pairBOutcome}" on a solana-configured market: test HTTP ${test.status} (${errorCodeOf(test) || "no error code"}), control HTTP ${control ? control.status : "not fired"} — no decisive reward-stage separation. See pairBDiff and the recorded responses.`
              );
            }
          }
        }
      }

      // 4) DB-path sanity — rewardAmount "1" where v4's "1.00" was ignored.
      if (!state.abortProbes) {
        const dbBody = { marketId: PAIR_A_MARKET_ID, side: "BUY", outcome: "YES", shares: 200, price: 0.01, rewardAmount: TEST_REWARD };
        const dbEntry = await api(`DB-path sanity — POST /trades/order @ 0.01 (valid tick) with rewardAmount "${TEST_REWARD}" added`, "POST", "/trades/order", {
          body: dbBody,
          idempotencyLabel: "f5_db_v5",
        });
        results.dbPath.fired = true;
        results.dbPath.status = dbEntry.status;
        if (dbEntry.status >= 200 && dbEntry.status < 300) {
          const record = await registerCreatedOrder(dbEntry, dbBody, `DB-path sanity (200 @ 0.01 + rewardAmount "${TEST_REWARD}")`);
          results.dbPath.outcome = `accepted (HTTP ${dbEntry.status}, status ${orderStatusOf(dbEntry) || "unknown"})`;
          results.summary.push(
            `DB-path sanity: POST /trades/order ACCEPTED the order carrying rewardAmount "${TEST_REWARD}" (HTTP ${dbEntry.status}, status ${orderStatusOf(dbEntry) || "unknown"}) — same as v4's "1.00". Reading balances before cancelling.`
          );
          results.balances.afterDb = {};
          await readAccountState(results.balances.afterDb, "After DB-path order");
          numericChanges(results.balances.before, results.balances.afterDb, "", results.dbBalanceChanges);
          results.summary.push(
            `DB-path balance re-read: ${results.dbBalanceChanges.length} numeric field(s) changed vs baseline (see dbBalanceChanges). Per the v4 reading, the field counts as ignored if the only movement is the order's own $2.00 lock (committed notional / available) with no promo or reward field moving by ~${TEST_REWARD}.`
          );
          await deleteOrder(record, "DB-path sanity — DELETE created order immediately after balance re-read");
        } else if (isRewardValidationError(dbEntry)) {
          results.dbPath.outcome = "rejected — reward/promo validation error on the DB path";
          results.summary.push(`DB-path sanity NOTABLE: the DB path REJECTED rewardAmount "${TEST_REWARD}" with a reward/promo validation error (HTTP ${dbEntry.status}: ${errorMessageOf(dbEntry) || errorCodeOf(dbEntry) || "no message"}) — unlike v4's "1.00", which was silently ignored. See the recorded response.`);
        } else if (isAuthError(dbEntry)) {
          results.dbPath.outcome = "inconclusive — auth/Privy error";
          results.summary.push("DB-path sanity INCONCLUSIVE: auth/Privy error — no reading on rewardAmount handling.");
        } else if (isBalanceError(dbEntry)) {
          results.dbPath.outcome = "inconclusive — balance error";
          results.summary.push("DB-path sanity INCONCLUSIVE: a balance error fired — the DB path's rewardAmount handling for \"1\" is unproven by this call.");
        } else {
          results.dbPath.outcome = `HTTP ${dbEntry.status} (${errorCodeOf(dbEntry) || "no error code"})`;
          results.summary.push(`DB-path sanity: POST returned HTTP ${dbEntry.status} (${errorCodeOf(dbEntry) || "no error code"}${errorMessageOf(dbEntry) ? `: ${errorMessageOf(dbEntry)}` : ""}) — see the recorded response.`);
        }
      }
    }

    // 5) Final safety sweep + final reads.
    for (const record of results.createdOrders) {
      if (record.orderId && !record.cancelled) {
        await deleteOrder(record, `Final safety sweep — DELETE leftover test order (${record.label})`);
      }
    }
    await readAccountState(results.balances.after, "Final");
    numericChanges(results.balances.before, results.balances.after, "", results.balanceChangesFinal);
    const openFinal = await api("Final — open orders", "GET", "/users/me/orders?status=OPEN");
    const stillOpen = asArray(openFinal.responseBody).filter((o) => o && results.createdOrders.some((c) => c.orderId === o.id));
    results.summary.push(
      stillOpen.length
        ? `Final check: ${stillOpen.length} test order(s) STILL OPEN — cancel them manually from the portfolio page: ${stillOpen.map((o) => o.id).join(", ")}.`
        : "Final check: no test order remains open."
    );
    results.summary.push(
      results.balanceChangesFinal.length
        ? `Final check: ${results.balanceChangesFinal.length} numeric field(s) still differ from baseline (see balanceChangesFinal) — if any are v2Vault committed/available fields, the account has NOT returned to baseline; inspect before trading.`
        : "Final check: balances and vault reads are identical to baseline — account state fully restored."
    );
    results.summary.push(
      "Reminder: nothing was signed and submit-tx was never called; any built intents/messages expire on their own. Any apparently credited amount must be left untouched and reported, never withdrawn or spent."
    );
  } catch (err) {
    if (err instanceof AbortRun) {
      if (!results.abortReason) results.abortReason = err.message;
    } else {
      results.fatalError = err && err.message ? err.message : String(err);
      results.summary.push(`FATAL ERROR mid-run: ${results.fatalError}. Partial results were still printed; check createdOrders — any order not marked cancelled must be cancelled manually from the portfolio page.`);
      // Best-effort cleanup even after an unexpected failure.
      for (const record of results.createdOrders) {
        if (record.orderId && !record.cancelled) {
          try {
            await deleteOrder(record, `Emergency cleanup — DELETE test order (${record.label})`);
          } catch (_) {
            /* the original error is already recorded */
          }
        }
      }
    }
  } finally {
    if (!results.f5ValueVerdict.verdict) {
      results.f5ValueVerdict.verdict = "STILL_OPEN";
      results.f5ValueVerdict.reason =
        results.abortReason ||
        results.fatalError ||
        "The run ended before a decisive test/control comparison completed; see the summary and recorded responses.";
      results.summary.push(`F5 VALUE VERDICT: STILL_OPEN — ${results.f5ValueVerdict.reason}`);
    }
    results.finishedAt = new Date().toISOString();
    render();
    console.log(results);
    // Also copy the full results JSON to the clipboard — the reliable
    // capture path (the site's SPA can redraw the page and wipe the
    // rendered <pre>). copy() is a DevTools-console global; guard it so
    // a non-console context just skips this step.
    try {
      copy(JSON.stringify(results, null, 2));
      console.log("RESULTS COPIED — paste into chat");
    } catch (_) {
      /* copy() unavailable outside DevTools — the <pre> render and the
         console.log above still carry the results */
    }
  }
})();
