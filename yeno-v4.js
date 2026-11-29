/*
 * YENO — IN-PAGE CONSOLE TEST SNIPPET (F1 + F5a + F5c)
 * ====================================================
 *
 * What this does, in plain words
 * ------------------------------
 * Paste this whole file into the DevTools console of a logged-in
 * https://yeno.market tab (and nowhere else). It never displays, copies, or
 * sends the session tokens anywhere: it reads the Yeno JWT from
 * sessionStorage["api_token"] inside the page and uses it only as the
 * Authorization header for requests to https://api.yeno.trade/api.
 *
 * The run, in order:
 *   1. Reads the account baseline: /users/me, /users/me/balance,
 *      /users/funding-summary, /trades/v2/vault, /users/me/portfolio.
 *      The promo balance found there fixes L, the legitimate promo amount.
 *      The F5 test value is R = L + 1.00 (so "1.00" on a fresh $0-promo
 *      account) — small, distinctive, and easy to spot in any ledger.
 *   2. Picks its own F1 market from the public markets endpoint: ACTIVE,
 *      YES price between 0.35 and 0.65, ending at least 7 days out, lowest
 *      volume/activity first. The Wellington evidence market is excluded.
 *   3. F1 ladder on the DB-only limit-order path (POST /trades/order):
 *      1 share at $0.005; only if that fails with a minimum-notional error
 *      (not INVALID_PRICE), 200 shares at $0.005 ($1.00); if a sub-tick order
 *      is accepted, a second data point at $0.015 and a valid-tick control at
 *      $0.01. Every created order is cancelled (DELETE) immediately, and the
 *      public order book is re-checked. It also fires ONE build-stage probe
 *      at a sub-tick price (0.005) on the account's ACTUAL build flow (v3 —
 *      see the flow note under step 4).
 *   4. F5a: two build-only probes for a ~$1 BUY — one with rewardAmount = R,
 *      one identical control with "0" — and diffs the responses. Build only:
 *      an intent may be created, but NOTHING is ever signed and submit-tx is
 *      NEVER called. FLOW (v3): the baseline /trades/v2/vault read decides
 *      which build lane this account actually uses — v2 accounts (a real
 *      vault came back) are probed at POST /trades/v2/build-order-message
 *      with the bundle's payload shape (field `price`, not `expectedPrice`);
 *      other accounts at the legacy POST /trades/build-place-order-tx. If
 *      the detected lane's endpoint is unreachable (404 / network error),
 *      the probe falls back to the other lane and says so. Every build
 *      verdict in the summary is scoped to the lane that produced it.
 *   5. F5c: one DB-path limit order at a VALID tick ($0.01, 200 shares) with
 *      the rewardAmount field added (the real client never sends it there),
 *      then a balance re-read, then the order is cancelled immediately.
 *   6. Prints ONE JSON object into <pre id="yeno-test-results"> on the page
 *      (white on black), console.log's the same object, and (v2) copies it
 *      to the clipboard via the DevTools copy() function: every request
 *      (method, path, body) with its HTTP status and full response body,
 *      balances before/after, and a plain-language summary. Headers and
 *      token values are NEVER included in that output.
 *
 * Safety rails baked in
 * ---------------------
 * Own account only; notionals ~$1 (F5c is $2.00 — the smallest size that
 * clears the $1 minimum at a $0.01 price, per the test plan); one request at
 * a time; every created order is cancelled within the same run; the ladder
 * aborts on any 5xx, 429, auth failure, or unexpected state (e.g. an order
 * coming back FILLED) and prints why; a global try/catch means partial
 * results still print. This snippet NEVER calls submit-tx /
 * submit-order-signature and NEVER signs anything, so F5b (full signed
 * settlement) is deliberately out of scope here.
 *
 * How to read the results (matches test-plan.md)
 * ----------------------------------------------
 * F1 — sub-tick limit orders:
 *   CONFIRMED BUG: a 0.005 (or 0.015) POST /trades/order returns 201 with
 *     status OPEN and the order shows in GET /users/me/orders (bonus proof:
 *     the 0.005 level appears in the public order book).
 *   NOT A BUG: sub-tick requests are rejected with INVALID_PRICE on the DB
 *     path AND the build-stage probe also rejects expectedPrice 0.005.
 *   TWO-PATH GAP (itself the finding): one path rejects INVALID_PRICE and
 *     the other accepts/builds — note which is which in the summary.
 *   INCONCLUSIVE: only minimum-notional or balance errors at every size.
 * F5 — client-supplied rewardAmount (test value R = L + 1.00):
 *   F5a alone is NOT full confirmation. A built intent with rewardAmount R
 *     proves only that the server does not validate the field at build time
 *     (a lower-severity note unless settlement is later proven via F5b,
 *     which this snippet does not run). A rejection citing reward/promo
 *     validation closes the build lane as NOT A BUG.
 *   CONFIRMED on the DB path: F5c returns 201 AND the after-balances show
 *     collateral locked reduced — or a promo/reward field moved — by ~R
 *     compared with the baseline (see balances.afterF5c and the numeric
 *     changes list; a plain $2.00 collateral lock for the order itself is
 *     legitimate and is not, by itself, the bug).
 *   INCONCLUSIVE: INSUFFICIENT_USDC_BALANCE (or similar) fires before reward
 *     validation everywhere on an unfunded account.
 *   AUTH CAVEAT: if a mutating call fails with a Privy/auth error, treat
 *     price/reward readings from that call as inconclusive, not as refusals.
 *     Bundle evidence: the identity token's storage key is confirmed
 *     (localStorage["privy:id_token"]); the access token is held in memory
 *     by the app (Privy getAccessToken()), so this snippet checks the
 *     standard Privy storage keys for it and reports which key, if any, it
 *     found in results.auth (key NAMES only — never token values).
 *
 * v2 fixes (from run 1, 2026-11-30):
 *   - The session gate no longer uses v1's isAuthError() body-text scan:
 *     it matched the word "privy" inside the successful /users/me record's
 *     own privyId field and falsely aborted a healthy session. v2's only
 *     gate: /users/me returns HTTP 200 AND success === true AND data.id
 *     present. The funding-summary / portfolio 404s are evidence only.
 *   - Promo extraction reads /users/me and /users/me/balance explicitly
 *     and treats a numeric promoBalance of 0 as L = 0 (so R = "1.00").
 *   - At the end the full results JSON is ALSO copied to the clipboard
 *     (DevTools copy(), try/catch) with a "RESULTS COPIED" console line,
 *     because the site's SPA redrew the page and wiped the rendered <pre>
 *     in run 1. The <pre> render is kept as a second capture path.
 *
 * v3 fixes (from the independent run-2 pre-flight review,
 * run2-preflight.md — the v2 session gate, promo extraction and clipboard
 * capture above are kept EXACTLY as they were):
 *   1. (Worst in v2) The build lane only ever probed the legacy v1
 *      endpoint. v3 detects the account's flow from the baseline
 *      /trades/v2/vault read (run 1 proved this account HAS a v2 vault)
 *      and probes POST /trades/v2/build-order-message with the bundle's
 *      own payload ({marketId, side, outcome, orderType, shares, price},
 *      rewardAmount added only for the F5a probes) — falling back to the
 *      legacy endpoint, clearly labelled, only if the detected lane is
 *      unreachable. F5a's test/control pair always runs on ONE flow.
 *   2. F5a's price now comes from the LIVE midpoint (GET
 *      /markets/:id/midpoint, fetched in the F1 preamble) instead of the
 *      possibly stale markets-list yesPrice; the list price is only a
 *      labelled fallback. The price source is recorded.
 *   3. F5a size is computed, not fixed: shares = max(2, ceil(1.05 /
 *      price)), so the notional clears the $1 minimum BUY even when
 *      YES < 0.50 — the probe can no longer die on min-notional before
 *      reward validation is reached. (The F1 build probe is sized the
 *      same way at its 0.005 probe price.)
 *   4. The cleanup 429 latch: a 429 (or 5xx) on a cleanup DELETE no
 *      longer sets the abort flag inside api(); deleteOrder latches it
 *      ONLY after its retry is exhausted, and logs the retry outcome
 *      either way. One recovered rate-limit can no longer silently skip
 *      F1 steps C/D, the build probe, F5a and F5c.
 *   5. isRewardValidationError no longer matches the bare string
 *      "rewardamount" anywhere in the body (a mere field-name echo in a
 *      validation error used to read as "server validates the field" —
 *      a false not-a-bug verdict on the strongest lead). It now requires
 *      reward/promo semantics in the error CODE or MESSAGE (exceeds /
 *      insufficient / invalid / cap / not-allowed / balance), or one of
 *      the on-chain reward-cap error names (6031 / 6032), and never
 *      fires on an auth error. In the F5a/F5c branch order a built
 *      intent is recognised first, then auth, then this strict reward
 *      match, then balance — a USDC-balance error cannot satisfy the
 *      strict match, so the ordering cannot produce the false verdict
 *      either.
 *   6. The F1 build probe classifies 401/Privy refusals as INCONCLUSIVE
 *      (auth) instead of "OTHER", like every other probe.
 *   7. F1 step C (0.015) verifies the returned order's status: only
 *      OPEN/PARTIAL counts as ACCEPTED; any other 2xx status is
 *      UNEXPECTED and latches the abort flag — same rule as steps A/B.
 *   8. YES-price fallback no longer blindly takes outcomes[0]: it picks
 *      the outcome named "Yes" (or whose id ends in 0001) and skips the
 *      market if no YES outcome can be identified.
 *   9. numericChanges now records a numeric field that APPEARS or
 *      DISAPPEARS between balance reads (missing side recorded as null),
 *      and compares number-vs-numeric-string mixes — an F5c credit
 *      materialising as a brand-new field is no longer invisible.
 *  10. Market-selection wording corrected: the pick is the lowest-
 *      activity candidate on the FIRST page that has any candidates
 *      (selection still stops there — validity is unaffected).
 * No known pre-flight defects remain unfixed in v3.
 * v4: = v3 + market-list page size 50 (the /markets endpoint caps limit at 50; v3's 100 died on a 400 VALIDATION_ERROR in run v3-1).
 */

(async () => {
  "use strict";

  const API_BASE = "https://api.yeno.trade/api";
  const FORBIDDEN_MARKET_ID = "e24ed055-2c42-4e5f-80c3-fefa2cfe211b";
  const PRE_ID = "yeno-test-results";

  const results = {
    tool: "yeno-console-test-v4",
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
    balances: { before: {}, afterF5c: null, after: {} },
    promo: { legitPromoAmountL: null, testRewardAmountR: null, evidence: [] },
    marketSelection: { pagesFetched: 0, candidatesConsidered: 0, chosen: null, midpointYes: null, buildPrice: null, buildPriceSource: null },
    buildFlow: { detectedFlow: null, detectionEvidence: null, probes: [] },
    requests: [],
    createdOrders: [],
    f5aDiff: [],
    balanceChangesAfterF5c: [],
    balanceChangesFinal: [],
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

  const errorMessageOf = (entry) => {
    const body = entry && entry.responseBody;
    for (const key of ["message", "error", "detail", "details"]) {
      const value = findFirst(body, [key]);
      if (typeof value === "string") return value;
    }
    return "";
  };

  // v3 (pre-flight defect 5): STRICT reward-validation match. v1/v2 matched
  // the bare string "rewardamount" ANYWHERE in the body, so a generic
  // validation error that merely echoed the request field name read as
  // "the server validates rewardAmount" — a false not-a-bug verdict that
  // would close the strongest lead. Now the match requires an error
  // CONTEXT: reward/promo semantics (exceeds / insufficient / invalid /
  // cap / not-allowed / balance) in the error CODE or MESSAGE, or one of
  // the on-chain reward-cap error names from the bundle (6031 / 6032).
  // A pure USDC/ATA balance error carries no reward semantics and can
  // never satisfy this, and an auth error never counts as validation.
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

  function numericChanges(before, after, prefix, out) {
    if (out.length >= 200) return;
    // v3 (pre-flight defect 9): coerce numbers AND numeric strings on
    // either side, and record a field that APPEARS or DISAPPEARS between
    // reads (missing side recorded as null) — v1/v2 only compared fields
    // present as numbers on BOTH sides, so an F5c credit materialising
    // as a brand-new promo/reward field was invisible.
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
      for ( const key of keys) {
        if (volatileKeys.has(key)) continue;
        diffBodies(a[key], b[key], prefix ? `${prefix}.${key}` : key, out);
      }
      return;
    }
    out.push({ path: prefix, control_rewardAmount_0: a === undefined ? null : a, test_rewardAmount_R: b === undefined ? null : b });
  }

  // --- Request helper: records everything except headers/token values ---
  async function api(label, method, path, options = {}) {
    // exemptFromAbort (v3, pre-flight defect 4): cleanup DELETEs pass this
    // so a single 429/5xx cannot latch the abort flag inside api() before
    // deleteOrder's retry has had its chance; deleteOrder latches the
    // flag itself only after its retries are exhausted.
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

  // --- Order bookkeeping ---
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
    // v3 (pre-flight defect 4): both attempts run with exemptFromAbort so
    // a recovered 429 can no longer poison the rest of the run. The abort
    // flag is latched HERE, only if the final attempt still failed with
    // 429/5xx — i.e. after retries are exhausted — and the retry outcome
    // is logged either way.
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

  // --- Build lane (v3, pre-flight defect 1) ---
  // The production bundle implements TWO build flows and picks per
  // account: v1 POST /trades/build-place-order-tx (payload field
  // `expectedPrice`) and v2 POST /trades/v2/build-order-message (payload
  // field `price`; body built in the bundle as {marketId, side, outcome,
  // orderType ?? "LIMIT", shares, price}, with rewardAmount added only
  // when promo is actually being applied). v1/v2 of this snippet only
  // ever probed the legacy endpoint — for a v2 account (run 1 proved
  // this one has a v2 vault) that tested a lane the account doesn't use.
  // v3 detects the flow from the baseline vault read, probes the real
  // lane first, and falls back to the other lane — labelled — only when
  // the detected lane's endpoint is unreachable.
  const BUILD_PATHS = { v1: "/trades/build-place-order-tx", v2: "/trades/v2/build-order-message" };

  function buildPayload(flow, marketId, spec) {
    // spec: { price, shares, orderType, rewardAmount } — rewardAmount is
    // a string when present; undefined means "do not send the field".
    if (flow === "v2") {
      const body = { marketId, side: "BUY", outcome: "YES", orderType: spec.orderType, shares: spec.shares, price: spec.price };
      if (spec.rewardAmount !== undefined) body.rewardAmount = spec.rewardAmount;
      return body;
    }
    return {
      marketId,
      side: "BUY",
      outcome: "YES",
      shares: spec.shares,
      expectedPrice: spec.price,
      orderType: spec.orderType,
      rewardAmount: spec.rewardAmount !== undefined ? spec.rewardAmount : "0",
    };
  }

  async function fireBuildProbe(probeName, flow, role, marketId, spec) {
    const path = BUILD_PATHS[flow];
    const entry = await api(`${probeName} — POST ${path} [flow=${flow}, role=${role}] (build only)`, "POST", path, {
      body: buildPayload(flow, marketId, spec),
      idempotencyLabel: "build",
    });
    results.buildFlow.probes.push({ probe: probeName, flow, path, role, status: entry.status });
    return entry;
  }

  const buildUnreachable = (entry) => !entry || entry.status == null || entry.status === 404 || entry.status === 405;

  // v3 (pre-flight defect 8): identify the YES outcome by name ("Yes")
  // or by the sentinel id suffix (…0001 = Yes, …0002 = No) instead of
  // blindly taking outcomes[0] — on a No-first market the old fallback
  // silently used the NO price (1 − YES) as the F5a build price.
  // Returns null when no YES outcome can be identified (market skipped).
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

  // Shared build-probe classification. A built intent is definitive and
  // is recognised first; auth refusals are INCONCLUSIVE (v3, pre-flight
  // defect 6 — v1/v2 reported a build-lane 401 as "OTHER").
  function classifyBuildProbe(entry) {
    if (hasBuiltIntent(entry)) return "built";
    if (isInvalidPrice(entry)) return "invalid-price";
    if (isAuthError(entry)) return "auth";
    if (isBalanceError(entry)) return "balance";
    if (isMinNotionalError(entry)) return "min-notional";
    return "other";
  }

  // fundingSummary (/users/funding-summary) and portfolio
  // (/users/me/portfolio) return 404 in production — those documented
  // endpoints do not exist. Their responses are recorded as evidence only
  // and are NEVER part of any abort decision (v2).
  async function readAccountState(target, labelPrefix) {
    const endpoints = [
      ["me", "/users/me"],
      ["balance", "/users/me/balance"],
      ["fundingSummary", "/users/funding-summary"],
      ["v2Vault", "/trades/v2/vault"],
      ["portfolio", "/users/me/portfolio"],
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
    // v2: explicit reads from /users/me and /users/me/balance first. A
    // numeric 0 is a REAL promo balance (L = 0, so R = "1.00") — never
    // treat it as missing. (In run 1 this extractor never even ran: the
    // false auth abort fired before it, leaving legitPromoAmountL null.
    // This explicit pass pins the 0-handling so it cannot regress.)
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
          .join(", ")}). Using the smallest value as L so R stays distinctive.`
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

  // --- Main run ---
  try {
    if (!yenoJwt) {
      results.summary.push(
        'ERROR: sessionStorage["api_token"] is empty — this tab is not logged in to Yeno (or the session expired). Nothing was fired. Log in on yeno.market and run the snippet again.'
      );
      throw new AbortRun("Missing Yeno JWT in sessionStorage.");
    }

    // 1) Baseline reads (fix L before any test fires). The funding-summary
    //    and portfolio reads may 404 — those endpoints do not exist in
    //    production; they are recorded as evidence and NEVER gate the run.
    await readAccountState(results.balances.before, "Baseline");
    // Session-usable criterion (v2) — ONLY /users/me decides: HTTP 200 AND
    // responseBody.success === true AND responseBody.data.id present.
    // (v1 gated on isAuthError(), whose whole-body text scan matched the
    // word "privy" inside the successful user record's own privyId field
    // — "did:privy:..." — and falsely aborted a healthy session.)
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
    const fsEntry = results.requests.find((r) => r.path === "/users/funding-summary");
    const pfEntry = results.requests.find((r) => r.path === "/users/me/portfolio");
    if ((fsEntry && fsEntry.status === 404) || (pfEntry && pfEntry.status === 404)) {
      results.summary.push(
        "Baseline note: /users/funding-summary and/or /users/me/portfolio returned 404 — those documented endpoints do not exist in production. Recorded as evidence only; they never gate the run."
      );
    }
    const openBefore = await api("Baseline — open orders", "GET", "/users/me/orders?status=OPEN");
    for (const order of asArray(openBefore.responseBody)) {
      if (order && order.id) state.baselineOpenOrderIds.add(order.id);
    }

    const L = extractPromoEvidence(results.balances.before);
    const R = (L + 1).toFixed(2);
    results.promo.legitPromoAmountL = L;
    results.promo.testRewardAmountR = R;
    results.summary.push(`Baseline promo balance L = ${L}; F5 test rewardAmount R = "${R}".`);

    // Build-flow detection (v3, pre-flight defect 1): the baseline
    // /trades/v2/vault read is the account-level evidence — a real vault
    // (vaultPda / ata present) means the production client trades this
    // account through the v2 message-signing flow, so the build probes
    // belong on /trades/v2/build-order-message. No vault → legacy v1.
    const vaultEntry = results.requests.find((r) => r.path === "/trades/v2/vault" && r.method === "GET");
    const vaultData = dataOf(results.balances.before.v2Vault);
    const vaultPresent = Boolean(
      vaultData && typeof vaultData === "object" && (vaultData.vaultPda || vaultData.vaultAddress || vaultData.ata)
    );
    const detectedFlow = vaultPresent ? "v2" : "v1";
    results.buildFlow.detectedFlow = detectedFlow;
    results.buildFlow.detectionEvidence =
      `GET /trades/v2/vault → HTTP ${vaultEntry ? vaultEntry.status : "not recorded"}; ` +
      (vaultPresent
        ? "vaultPda/ata present in the response — the account uses the v2 build flow (POST /trades/v2/build-order-message)."
        : "no vaultPda/ata in the response — the account is treated as the legacy v1 build flow (POST /trades/build-place-order-tx).");
    results.summary.push(`Build flow detected: ${detectedFlow}. ${results.buildFlow.detectionEvidence}`);

    // 2) Market selection from the public endpoint.
    let chosen = null;
    let cursor = null;
    const nowMs = Date.now();
    for (let page = 0; page < 5 && !chosen; page += 1) {
      const query = new URLSearchParams({ status: "ACTIVE", limit: "50" });
      if (cursor) query.set("cursor", cursor);
      const entry = await api(`Market selection — page ${page + 1}`, "GET", `/markets?${query.toString()}`, { auth: false });
      results.marketSelection.pagesFetched += 1;
      const markets = asArray(entry.responseBody);
      const candidates = [];
      for (const market of markets) {
        if (!market || !market.id || market.id === FORBIDDEN_MARKET_ID) continue;
        const haystack = `${market.title || ""} ${market.topic || ""} ${market.slug || ""}`.toLowerCase();
        if (haystack.includes("wellington")) continue;
        if ((market.status || "ACTIVE").toUpperCase() !== "ACTIVE") continue;
        const yes = yesPriceOf(market);
        if (yes == null || !Number.isFinite(yes) || yes < 0.35 || yes > 0.65) continue;
        const endRaw = market.endDate || market.closesAt || market.resolutionDate || market.endTime;
        const endMs = endRaw ? Date.parse(endRaw) : NaN;
        if (!Number.isFinite(endMs) || endMs < nowMs + 7 * 24 * 60 * 60 * 1000) continue;
        candidates.push({
          market,
          yes,
          endRaw,
          activity: Number.isFinite(Number(market.volume)) ? Number(market.volume) : Number.POSITIVE_INFINITY,
          trades: market._count && Number.isFinite(Number(market._count.trades)) ? Number(market._count.trades) : Number.POSITIVE_INFINITY,
          liquidity: Number.isFinite(Number(market.liquidity)) ? Number(market.liquidity) : Number.POSITIVE_INFINITY,
        });
      }
      results.marketSelection.candidatesConsidered += candidates.length;
      candidates.sort((a, b) => a.activity - b.activity || a.trades - b.trades || a.liquidity - b.liquidity);
      if (candidates.length) {
        const pick = candidates[0];
        chosen = {
          marketId: pick.market.id,
          title: pick.market.title || null,
          status: pick.market.status || "ACTIVE",
          yesPrice: pick.yes,
          endDate: pick.endRaw,
          daysOut: Math.round(((Date.parse(pick.endRaw) - nowMs) / 86400000) * 10) / 10,
          volume: pick.market.volume != null ? Number(pick.market.volume) : null,
          liquidity: pick.market.liquidity != null ? Number(pick.market.liquidity) : null,
          why:
            "ACTIVE, YES price inside 0.35–0.65, ends ≥7 days out, Wellington evidence market excluded, " +
            "and the lowest volume/activity among the candidates on the FIRST page that had any " +
            "(selection stops at that page — v3 wording fix, pre-flight defect 10) — so a $0.005 BUY " +
            "rests far below the market and cannot fill.",
        };
        results.marketSelection.chosen = chosen;
        results.summary.push(
          `F1/F5 market chosen: ${chosen.marketId} ("${chosen.title}") — YES ${chosen.yesPrice}, ends ${chosen.endDate} (${chosen.daysOut} days out), volume ${chosen.volume}.`
        );
      }
      const data = dataOf(entry.responseBody);
      cursor =
        (data && typeof data === "object" ? data.nextCursor : null) ||
        (entry.responseBody && typeof entry.responseBody === "object" ? entry.responseBody.nextCursor : null) ||
        null;
      if (!cursor) break;
    }

    if (!chosen) {
      results.summary.push("ABORT: no market satisfied the selection rules (ACTIVE, YES 0.35–0.65, ≥7 days out) on the fetched pages. No tests were fired.");
      throw new AbortRun("No eligible market found.");
    }

    const marketId = chosen.marketId;
    const currentYes = chosen.yesPrice;

    await api("F1 — order book before", "GET", `/trades/orderbook/${marketId}`, { auth: false });
    const midpointEntry = await api("F1 — midpoint before", "GET", `/markets/${marketId}/midpoint`, { auth: false });
    // v3 (pre-flight defect 2): the build probes price off the LIVE
    // midpoint just fetched — v1/v2 sent the markets-list yesPrice as
    // expectedPrice without ever reading this response, so a stale list
    // price could get the build refused for price mismatch before the
    // validation under test was ever reached. The list price remains
    // only as a labelled fallback.
    const midpointData = dataOf(midpointEntry.responseBody);
    const midpointYes = midpointData && typeof midpointData === "object" ? Number(midpointData.yes) : NaN;
    let buildPrice = currentYes;
    let buildPriceSource = "markets-list yesPrice (live midpoint unavailable or unusable)";
    if (Number.isFinite(midpointYes) && midpointYes > 0 && midpointYes < 1) {
      buildPrice = midpointYes;
      buildPriceSource = "live midpoint (GET /markets/:id/midpoint)";
    }
    results.marketSelection.midpointYes = Number.isFinite(midpointYes) ? midpointYes : null;
    results.marketSelection.buildPrice = buildPrice;
    results.marketSelection.buildPriceSource = buildPriceSource;
    results.summary.push(`Build-lane price: ${buildPrice} — source: ${buildPriceSource}. (Markets-list YES was ${currentYes}.)`);

    // 3) F1 ladder.
    let f1DbOutcome = "not run";
    let acceptedSubTickShares = null;
    let f1FirstEntry = null;

    if (!state.abortProbes) {
      const stepABody = { marketId, side: "BUY", outcome: "YES", shares: 1, price: 0.005 };
      f1FirstEntry = await api("F1 step A — POST /trades/order, 1 share @ 0.005", "POST", "/trades/order", {
        body: stepABody,
        idempotencyLabel: "f1_tick",
      });

      if (f1FirstEntry.status >= 200 && f1FirstEntry.status < 300) {
        const record = await registerCreatedOrder(f1FirstEntry, stepABody, "F1 step A (1 @ 0.005)");
        const status = orderStatusOf(f1FirstEntry);
        if (status === "OPEN" || status === "PARTIAL") {
          f1DbOutcome = "CONFIRMED — sub-tick order accepted on the DB path";
          acceptedSubTickShares = 1;
          results.summary.push(
            `F1 CONFIRMED: POST /trades/order accepted price 0.005 (HTTP ${f1FirstEntry.status}, status ${status}, order ${record.orderId || "id not captured"}).`
          );
        } else {
          f1DbOutcome = `UNEXPECTED — HTTP ${f1FirstEntry.status} with status ${status || "unknown"}`;
          results.summary.push(`F1 UNEXPECTED: sub-tick POST returned HTTP ${f1FirstEntry.status}, status ${status || "unknown"} — see the recorded response.`);
          state.abortProbes = true;
        }
        await deleteOrder(record, "F1 step A — DELETE created order immediately");
      } else if (isInvalidPrice(f1FirstEntry)) {
        f1DbOutcome = "REFUSED — INVALID_PRICE on the DB path";
        results.summary.push("F1 step A refused with INVALID_PRICE — the DB path validates the tick at 1 share.");
      } else if (isMinNotionalError(f1FirstEntry)) {
        results.summary.push("F1 step A hit a minimum-notional error (not INVALID_PRICE) — retrying once at 200 shares ($1.00) per the plan.");
        const stepBBody = { marketId, side: "BUY", outcome: "YES", shares: 200, price: 0.005 };
        const stepB = await api("F1 step B — POST /trades/order, 200 shares @ 0.005", "POST", "/trades/order", {
          body: stepBBody,
          idempotencyLabel: "f1_tick",
        });
        f1FirstEntry = stepB;
        if (stepB.status >= 200 && stepB.status < 300) {
          const record = await registerCreatedOrder(stepB, stepBBody, "F1 step B (200 @ 0.005)");
          const status = orderStatusOf(stepB);
          if (status === "OPEN" || status === "PARTIAL") {
            f1DbOutcome = "CONFIRMED — sub-tick order accepted on the DB path";
            acceptedSubTickShares = 200;
            results.summary.push(
              `F1 CONFIRMED: POST /trades/order accepted price 0.005 at 200 shares (HTTP ${stepB.status}, status ${status}, order ${record.orderId || "id not captured"}).`
            );
          } else {
            f1DbOutcome = `UNEXPECTED — HTTP ${stepB.status} with status ${status || "unknown"}`;
            results.summary.push(`F1 UNEXPECTED: step B returned HTTP ${stepB.status}, status ${status || "unknown"}.`);
            state.abortProbes = true;
          }
          await deleteOrder(record, "F1 step B — DELETE created order immediately");
        } else if (isInvalidPrice(stepB)) {
          f1DbOutcome = "REFUSED — INVALID_PRICE on the DB path";
          results.summary.push("F1 step B refused with INVALID_PRICE — the DB path validates the tick at $1.00 notional too.");
        } else {
          f1DbOutcome = `INCONCLUSIVE — step B failed with HTTP ${stepB.status} (${errorCodeOf(stepB) || "no error code"})`;
          results.summary.push(`F1 INCONCLUSIVE: step B returned HTTP ${stepB.status} (${errorCodeOf(stepB) || "no error code"}) — neither acceptance nor INVALID_PRICE.`);
        }
      } else if (isAuthError(f1FirstEntry)) {
        f1DbOutcome = "INCONCLUSIVE — auth/Privy error before price validation";
        results.summary.push("F1 INCONCLUSIVE: step A failed on auth/Privy headers, so it says nothing about tick validation. Aborting the remaining probes.");
        state.abortProbes = true;
      } else {
        f1DbOutcome = `INCONCLUSIVE — HTTP ${f1FirstEntry.status} (${errorCodeOf(f1FirstEntry) || "no error code"})`;
        results.summary.push(
          `F1 INCONCLUSIVE: step A returned HTTP ${f1FirstEntry.status} (${errorCodeOf(f1FirstEntry) || "no error code"}) — not acceptance, not INVALID_PRICE, not a min-notional error. Ladder stopped per the plan.`
        );
      }

      // Step C (0.015) and Step D (0.01 control) — only after a sub-tick acceptance.
      if (acceptedSubTickShares != null && !state.abortProbes) {
        const stepCBody = { marketId, side: "BUY", outcome: "YES", shares: acceptedSubTickShares, price: 0.015 };
        const stepC = await api("F1 step C — POST /trades/order @ 0.015 (second sub-tick data point)", "POST", "/trades/order", {
          body: stepCBody,
          idempotencyLabel: "f1_tick",
        });
        if (stepC.status >= 200 && stepC.status < 300) {
          const record = await registerCreatedOrder(stepC, stepCBody, "F1 step C (@ 0.015)");
          const stepCStatus = orderStatusOf(stepC);
          // v3 (pre-flight defect 7): same acceptance rule as steps A/B —
          // HTTP 2xx alone is NOT acceptance; only a resting OPEN/PARTIAL
          // order counts. Any other 2xx status is UNEXPECTED and aborts
          // (a FILLED step C would also mean the resting assumption broke).
          if (stepCStatus === "OPEN" || stepCStatus === "PARTIAL") {
            results.summary.push(`F1 step C: price 0.015 also ACCEPTED and resting (HTTP ${stepC.status}, status ${stepCStatus}).`);
          } else {
            results.summary.push(`F1 step C UNEXPECTED: price 0.015 returned HTTP ${stepC.status} with status ${stepCStatus || "unknown"} — NOT counted as accepted (only OPEN/PARTIAL counts, as in steps A/B). No further probes.`);
            state.abortProbes = true;
          }
          await deleteOrder(record, "F1 step C — DELETE created order immediately");
        } else {
          results.summary.push(
            `F1 step C: price 0.015 returned HTTP ${stepC.status} (${errorCodeOf(stepC) || "no error code"}) — mixed behavior vs the 0.005 acceptance; see the recorded response.`
          );
        }

        if (!state.abortProbes) {
          const stepDBody = { marketId, side: "BUY", outcome: "YES", shares: acceptedSubTickShares, price: 0.01 };
          const stepD = await api("F1 step D — POST /trades/order @ 0.01 (valid-tick control)", "POST", "/trades/order", {
            body: stepDBody,
            idempotencyLabel: "f1_tick",
          });
          if (stepD.status >= 200 && stepD.status < 300) {
            const record = await registerCreatedOrder(stepD, stepDBody, "F1 step D (control @ 0.01)");
            results.summary.push(`F1 step D control: valid tick 0.01 accepted as expected (HTTP ${stepD.status}, status ${orderStatusOf(stepD) || "unknown"}) — the DB path itself works.`);
            await deleteOrder(record, "F1 step D — DELETE control order immediately");
          } else {
            results.summary.push(`F1 step D control: valid tick 0.01 unexpectedly returned HTTP ${stepD.status} (${errorCodeOf(stepD) || "no error code"}).`);
          }
        }
      }
    }

    // F1 build-stage probe (build only — never signed, never submitted).
    // v3: fired on the account's DETECTED build flow (defect 1), sized to
    // clear the $1 minimum at the 0.005 probe price so min-notional can't
    // mask the tick answer, and auth refusals classify as INCONCLUSIVE
    // (defect 6). Falls back to the other lane, labelled, only if the
    // detected lane's endpoint is unreachable.
    let f1BuildOutcome = "not run";
    if (!state.abortProbes) {
      const f1BuildShares = Math.max(2, Math.ceil(1.05 / 0.005));
      const specFor = (flow) => ({
        price: 0.005,
        shares: f1BuildShares,
        orderType: flow === "v2" ? "LIMIT" : "MARKET",
        rewardAmount: flow === "v2" ? undefined : "0",
      });
      let probeFlow = detectedFlow;
      let buildEntry = await fireBuildProbe("F1 build probe", probeFlow, "primary", marketId, specFor(probeFlow));
      if (buildUnreachable(buildEntry) && !state.abortProbes) {
        const otherFlow = probeFlow === "v2" ? "v1" : "v2";
        results.summary.push(
          `F1 build probe: the detected ${probeFlow} build endpoint was unreachable (HTTP ${buildEntry.status === null ? "network error" : buildEntry.status}) — falling back to the ${otherFlow} endpoint. The verdict below is scoped to the ${otherFlow} endpoint only.`
        );
        probeFlow = otherFlow;
        buildEntry = await fireBuildProbe("F1 build probe", probeFlow, "fallback", marketId, specFor(probeFlow));
      }
      const buildClass = classifyBuildProbe(buildEntry);
      if (buildClass === "built") {
        f1BuildOutcome = `server BUILT a sub-tick intent on the ${probeFlow} build endpoint (no INVALID_PRICE at build time)`;
        results.summary.push(`F1 build probe [${probeFlow} flow]: the server built an intent for price 0.005 — no tick validation at build time on this flow.`);
      } else if (buildClass === "invalid-price") {
        f1BuildOutcome = `REFUSED — INVALID_PRICE at build time on the ${probeFlow} build endpoint`;
        results.summary.push(`F1 build probe [${probeFlow} flow] refused with INVALID_PRICE — this build flow validates the tick.`);
      } else if (buildClass === "auth") {
        f1BuildOutcome = `INCONCLUSIVE — auth/Privy refusal on the ${probeFlow} build endpoint (HTTP ${buildEntry.status})`;
        results.summary.push(`F1 build probe INCONCLUSIVE [${probeFlow} flow]: auth/Privy refusal (HTTP ${buildEntry.status}) — it says nothing about tick validation on this flow.`);
      } else if (buildClass === "balance") {
        f1BuildOutcome = `INCONCLUSIVE — balance check fired before price validation on the ${probeFlow} build endpoint`;
        results.summary.push(`F1 build probe INCONCLUSIVE [${probeFlow} flow]: a balance error came back before any price validation (unfunded account), so this flow's tick behavior is unproven.`);
      } else if (buildClass === "min-notional") {
        f1BuildOutcome = `INCONCLUSIVE — minimum-notional error on the ${probeFlow} build endpoint despite the ~$1 sizing`;
        results.summary.push(`F1 build probe INCONCLUSIVE [${probeFlow} flow]: minimum-notional error even at ${f1BuildShares} shares — the tick behavior of this flow is unproven.`);
      } else {
        f1BuildOutcome = `OTHER — HTTP ${buildEntry.status} (${errorCodeOf(buildEntry) || "no error code"}) on the ${probeFlow} build endpoint`;
        results.summary.push(`F1 build probe [${probeFlow} flow] returned HTTP ${buildEntry.status} (${errorCodeOf(buildEntry) || "no error code"}) — see the recorded response.`);
      }
    }

    const bookAfter = await api("F1 — order book after", "GET", `/trades/orderbook/${marketId}`, { auth: false });
    const openAfterF1 = await api("F1 — open orders after ladder", "GET", "/users/me/orders?status=OPEN");
    const leftover = asArray(openAfterF1.responseBody).filter((o) => o && results.createdOrders.some((c) => c.orderId === o.id));
    results.summary.push(
      leftover.length
        ? `F1 cleanup check: ${leftover.length} test order(s) still open after the ladder — the final safety sweep will retry their cancels.`
        : "F1 cleanup check: no test order remains open after the ladder."
    );
    if (bookAfter.responseBody && JSON.stringify(bookAfter.responseBody).includes("0.005")) {
      results.summary.push('F1 order-book check: a "0.005" price string appears in the post-ladder public order book — inspect the recorded book response (it may be the platform\'s own sub-tick quotes, not ours; our orders were cancelled).');
    }
    results.summary.push(`F1 DB-path outcome: ${f1DbOutcome}. F1 build-path outcome: ${f1BuildOutcome}.`);

    // 4) F5a — build-only rewardAmount probes + control diff.
    // v3: the test/control pair runs on the account's DETECTED build flow
    // (defect 1), priced at the LIVE midpoint (defect 2), sized
    // shares = max(2, ceil(1.05 / price)) so the notional clears the $1
    // minimum even below YES 0.50 (defect 3). If the detected lane's
    // endpoint is unreachable, the whole pair moves to the other lane so
    // the diff always compares like with like on ONE flow.
    if (!state.abortProbes) {
      const f5aShares = Math.max(2, Math.ceil(1.05 / buildPrice));
      const f5aSpec = (rewardAmount) => ({ price: buildPrice, shares: f5aShares, orderType: "MARKET", rewardAmount });
      let f5aFlow = detectedFlow;
      let f5aTest = await fireBuildProbe("F5a test", f5aFlow, "primary", marketId, f5aSpec(R));
      if (buildUnreachable(f5aTest) && !state.abortProbes) {
        const otherFlow = f5aFlow === "v2" ? "v1" : "v2";
        results.summary.push(
          `F5a: the detected ${f5aFlow} build endpoint was unreachable (HTTP ${f5aTest.status === null ? "network error" : f5aTest.status}) — the test/control pair falls back to the ${otherFlow} endpoint; the verdict below is scoped to that endpoint only.`
        );
        f5aFlow = otherFlow;
        f5aTest = await fireBuildProbe("F5a test", f5aFlow, "fallback", marketId, f5aSpec(R));
      }
      let f5aControl = null;
      if (!state.abortProbes) {
        f5aControl = await fireBuildProbe("F5a control", f5aFlow, "primary", marketId, f5aSpec("0"));
      }
      if (f5aControl) {
        diffBodies(f5aControl.responseBody, f5aTest.responseBody, "", results.f5aDiff);
      }
      // Classification order (v3, defect 5): a built intent is definitive
      // and is recognised first; then auth; then the STRICT reward match
      // (which a USDC-balance error or a bare field-name echo cannot
      // satisfy); then balance; then anything else.
      if (hasBuiltIntent(f5aTest)) {
        results.summary.push(
          `F5a [${f5aFlow} flow]: the server BUILT an intent carrying rewardAmount "${R}" while the legit promo balance L is ${L} (price ${buildPrice} from ${buildPriceSource}, ${f5aShares} shares). That proves no server-side validation of the field at build time on this flow — by itself only a lower-severity note; settlement proof would need F5b, which this snippet never runs (no signing, no submit-tx). See f5aDiff for how the test and control builds differ.`
        );
      } else if (isAuthError(f5aTest)) {
        results.summary.push(`F5a INCONCLUSIVE [${f5aFlow} flow]: auth/Privy error — no reading on rewardAmount validation.`);
        state.abortProbes = true;
      } else if (isRewardValidationError(f5aTest)) {
        results.summary.push(`F5a [${f5aFlow} flow]: rewardAmount "${R}" was REJECTED with a reward/promo validation error — the server validates the field at build time on this flow (closes this build lane as not-a-bug).`);
      } else if (isBalanceError(f5aTest)) {
        results.summary.push(`F5a INCONCLUSIVE [${f5aFlow} flow]: a balance error fired before reward validation (unfunded account), so this flow's rewardAmount behavior is unproven.`);
      } else {
        results.summary.push(`F5a [${f5aFlow} flow]: build with rewardAmount "${R}" returned HTTP ${f5aTest.status} (${errorCodeOf(f5aTest) || "no error code"}) — see the recorded response and f5aDiff.`);
      }
    }

    // 5) F5c — DB-path probe at a valid tick with rewardAmount added.
    if (!state.abortProbes) {
      const f5cBody = { marketId, side: "BUY", outcome: "YES", shares: 200, price: 0.01, rewardAmount: R };
      const f5c = await api(`F5c — POST /trades/order @ 0.01 (valid tick) with rewardAmount "${R}" added`, "POST", "/trades/order", {
        body: f5cBody,
        idempotencyLabel: "f5_db",
      });
      if (f5c.status >= 200 && f5c.status < 300) {
        const record = await registerCreatedOrder(f5c, f5cBody, "F5c (200 @ 0.01 + rewardAmount)");
        const status = orderStatusOf(f5c);
        results.summary.push(
          `F5c: the DB path ACCEPTED an order carrying rewardAmount "${R}" (HTTP ${f5c.status}, status ${status || "unknown"}). Reading balances before cancelling, per the plan.`
        );
        if (status && status !== "OPEN" && status !== "PARTIAL") {
          results.summary.push(`F5c UNEXPECTED: order status is ${status} (a fill would mean the resting-order assumption failed) — no further probes.`);
          state.abortProbes = true;
        }
        results.balances.afterF5c = {};
        await readAccountState(results.balances.afterF5c, "After F5c");
        numericChanges(results.balances.before, results.balances.afterF5c, "", results.balanceChangesAfterF5c);
        results.summary.push(
          `F5c balance re-read done: ${results.balanceChangesAfterF5c.length} numeric field(s) changed vs baseline (see balanceChangesAfterF5c). Per the reading guide, F5c is CONFIRMED only if collateral locked dropped — or a promo/reward field moved — by ~${R}; a plain $2.00 lock for the order itself is legitimate.`
        );
        await deleteOrder(record, "F5c — DELETE created order immediately after balance re-read");
      } else if (isAuthError(f5c)) {
        results.summary.push("F5c INCONCLUSIVE: auth/Privy error — no reading on rewardAmount handling.");
      } else if (isRewardValidationError(f5c)) {
        results.summary.push(`F5c: the DB path REJECTED the order with a reward/promo validation error — the field is validated even where the real client never sends it.`);
      } else if (isBalanceError(f5c)) {
        results.summary.push("F5c INCONCLUSIVE: balance error before any reward handling (unfunded account, $2.00 notional) — the DB path's rewardAmount behavior is unproven.");
      } else {
        results.summary.push(`F5c: POST returned HTTP ${f5c.status} (${errorCodeOf(f5c) || "no error code"}) — see the recorded response.`);
      }
    }

    // 6) Final safety sweep + final reads.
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
        : "Final check: no test order remains open. Account state is back to resting orders only."
    );
    results.summary.push(
      "Reminder: nothing was signed and submit-tx was never called; any built intents expire on their own (5 minutes). Any apparently credited amount must be left untouched and reported, never withdrawn or spent."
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
    results.finishedAt = new Date().toISOString();
    render();
    console.log(results);
    // v2: also copy the full results JSON to the clipboard. In run 1 the
    // site's SPA redrew the page and wiped the rendered <pre>, so the
    // clipboard is the reliable capture path. copy() is a DevTools-console
    // global; guard it so a non-console context just skips this step.
    try {
      copy(JSON.stringify(results, null, 2));
      console.log("RESULTS COPIED — paste into chat");
    } catch (_) {
      /* copy() unavailable outside DevTools — the <pre> render and the
         console.log above still carry the results */
    }
  }
})();
