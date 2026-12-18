// Work Log 工作日誌 (Anthony, 2026-12-17) — central owner-only activity log for
// the five MEYER systems. This module holds the per-session HMAC log token and
// the `worklog-event` action; list/note handlers and the capture bootstrap are
// appended by later tasks. Events are metadata only (who/when/what kind/store
// labels + byte sizes) — never store values.
//
// Token: `system.issuedAtMs.nonce.sigHex`, HMAC-SHA256 over
// `system.issuedAtMs.nonce` with the WORKLOG_SECRET Worker secret, TTL 12 h.
// Storage: WORKLOG KV, key `wl:{YYYYMMDD}:{HHmmssSSS}:{rand6}` (UTC), 180-day
// per-key expiry. SAL/MINGS are outside the allowlist and never accepted.

export const WORKLOG_SYSTEMS = ["mpl", "gpl", "eic", "ideal", "mcl"];
export const LOG_KINDS = ["login", "resume", "logout", "save", "note"];

// Friendly store labels shared with the capture bootstrap and the view.
// `ivt_` is a prefix entry (any ivt_* key); unknown keys fall back to the raw key.
export const STORE_LABELS = {
  acc_journal: "Journal 日記帳",
  acc_coa: "Chart of Accounts 科目表",
  acc_tb: "Trial Balance 試算表",
  acc_draft: "Draft journals 草稿分錄",
  ivt_: "Investments 投資",
  dn_list: "DN 通知單",
  cn_list: "CN 通知單",
  rc_list: "Receipt 收據",
  property_master: "Property 物業",
  lease_status: "Property 物業"
};

// `note` is owner-only via worklog-note; the bootstrap event action never accepts it.
const EVENT_KINDS = ["login", "resume", "logout", "save"];
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 h
const CLOCK_SKEW_MS = 60 * 1000; // tolerate a minute of client/server drift
const RETENTION_TTL_S = 15552000; // 180 days
const USER_MAX = 64;
const DETAIL_MAX = 300;

const encoder = new TextEncoder();

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Length-independent-ish constant-time compare: equal-length strings only,
// XOR-accumulate every char so timing does not reveal the first mismatch.
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signLogToken(env, system) {
  if (!WORKLOG_SYSTEMS.includes(system)) {
    throw new Error("System is not in the work log allowlist.");
  }
  if (!env?.WORKLOG_SECRET) throw new Error("WORKLOG_SECRET is not configured.");
  const issuedAt = Date.now();
  const nonce = crypto.randomUUID();
  const sig = await hmacHex(env.WORKLOG_SECRET, `${system}.${issuedAt}.${nonce}`);
  return `${system}.${issuedAt}.${nonce}.${sig}`;
}

export async function verifyLogToken(env, token) {
  try {
    if (!env?.WORKLOG_SECRET || typeof token !== "string") return { ok: false };
    const parts = token.split(".");
    if (parts.length !== 4) return { ok: false };
    const [system, issuedAtRaw, nonce, sig] = parts;
    if (!WORKLOG_SYSTEMS.includes(system)) return { ok: false };
    if (!/^\d+$/.test(issuedAtRaw) || !/^[0-9a-f]{64}$/.test(sig) || !nonce) return { ok: false };
    const age = Date.now() - Number(issuedAtRaw);
    if (!Number.isFinite(age) || age > TOKEN_TTL_MS || age < -CLOCK_SKEW_MS) return { ok: false };
    const expected = await hmacHex(env.WORKLOG_SECRET, `${system}.${issuedAtRaw}.${nonce}`);
    if (!constantTimeEqual(expected, sig)) return { ok: false };
    return { ok: true, system };
  } catch {
    return { ok: false };
  }
}

function rand6() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

// `wl:{YYYYMMDD}:{HHmmssSSS}:{rand6}` — UTC day prefix for bounded range queries.
function eventKey(ts) {
  const d = new Date(ts);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  const day = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const time = `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${p(d.getUTCMilliseconds(), 3)}`;
  return `wl:${day}:${time}:${rand6()}`;
}

// Returns { status, body }; the router wraps it with the CORS JSON helpers.
// Authenticated by the per-session token only (the bootstrap has no GitHub token).
export async function handleWorklogEvent(payload, env) {
  const verified = await verifyLogToken(env, payload?.token);
  if (!verified.ok) {
    return { status: 403, body: { error: "Invalid or expired work log token. 工作日誌權杖無效或已過期。" } };
  }
  const kind = payload?.kind;
  const user = payload?.user;
  const detail = payload?.detail === undefined ? "" : payload.detail;
  if (!EVENT_KINDS.includes(kind)) {
    return { status: 400, body: { error: "Unknown event kind. 未知事件類別。" } };
  }
  if (typeof user !== "string" || user.length < 1 || user.length > USER_MAX) {
    return { status: 400, body: { error: `User must be 1-${USER_MAX} characters. 用戶名稱須為 1-${USER_MAX} 字元。` } };
  }
  if (typeof detail !== "string" || detail.length > DETAIL_MAX) {
    return { status: 400, body: { error: `Detail must be at most ${DETAIL_MAX} characters. 詳情最多 ${DETAIL_MAX} 字元。` } };
  }
  let bytes;
  if (payload?.bytes !== undefined) {
    if (typeof payload.bytes !== "number" || !Number.isFinite(payload.bytes) || payload.bytes < 0) {
      return { status: 400, body: { error: "Bytes must be a non-negative number. 位元組須為非負數。" } };
    }
    bytes = Math.floor(payload.bytes);
  }
  if (!env.WORKLOG) {
    return { status: 503, body: { error: "Work log storage is not activated yet. 工作日誌儲存尚未啟用。" } };
  }
  const ts = Date.now();
  const record = { ts, system: verified.system, user, kind, detail };
  if (bytes !== undefined) record.bytes = bytes;
  try {
    await env.WORKLOG.put(eventKey(ts), JSON.stringify(record), { expirationTtl: RETENTION_TTL_S });
  } catch {
    return { status: 502, body: { error: "Could not store the work log event. 未能儲存工作日誌事件。" } };
  }
  return { status: 200, body: { ok: true } };
}
