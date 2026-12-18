// Work Log 工作日誌 (Anthony, 2026-12-17) — central owner-only activity log for
// the five MEYER systems. This module holds the per-session HMAC log token,
// the `worklog-event` action, the owner-only list/note handlers and the capture
// bootstrap injected into served system HTML. Events are metadata only (who/
// when/what kind/store labels + byte sizes) — never store values.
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
const NOTE_MAX = 500;
const LIST_DAY_CAP = 1000; // KV keys read per day; no cursor follow
const LIST_BULK_CAP = 100; // KV bulk get accepts at most 100 keys per call
const LIST_ROW_CAP = 2000; // rows returned to the owner view
const LIST_MAX_RANGE_DAYS = 366; // bound the day loop (retention is only 180 d)
const DAY_MS = 24 * 60 * 60 * 1000;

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

// `wl:{YYYYMMDD}:` — UTC day prefix for bounded range queries.
function dayPrefix(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `wl:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}:`;
}

// `wl:{YYYYMMDD}:{HHmmssSSS}:{rand6}` — UTC day prefix for bounded range queries.
function eventKey(ts) {
  const d = new Date(ts);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  const time = `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${p(d.getUTCMilliseconds(), 3)}`;
  return `${dayPrefix(ts)}${time}:${rand6()}`;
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

// Strict YYYY-MM-DD -> UTC midnight ms, or null. Round-trips through Date.UTC
// so impossible dates like 2026-02-30 are rejected rather than normalised.
function parseUtcDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return ms;
}

// Owner-only (router adds origin allowlist + verifyOwner in Task 3).
// Day-prefix range query: from/to are inclusive UTC days. Each day lists at
// most 1000 keys (no cursor follow) and reads them with bulk gets of at most
// 100 keys per call (one subrequest per batch, not per key); days are walked
// newest-first so the 2000-row cap keeps the most recent activity.
// `bytes` is optional on records.
export async function handleWorklogList(payload, env) {
  const fromMs = parseUtcDay(payload?.from);
  const toMs = parseUtcDay(payload?.to);
  if (fromMs === null || toMs === null) {
    return { status: 400, body: { error: "from/to must be valid YYYY-MM-DD dates. 起訖日期須為有效的 YYYY-MM-DD。" } };
  }
  if (fromMs > toMs) {
    return { status: 400, body: { error: "from must not be after to. 起始日期不得晚於結束日期。" } };
  }
  if ((toMs - fromMs) / DAY_MS + 1 > LIST_MAX_RANGE_DAYS) {
    return { status: 400, body: { error: `Date range must be at most ${LIST_MAX_RANGE_DAYS} days. 日期範圍最多 ${LIST_MAX_RANGE_DAYS} 天。` } };
  }
  if (!env.WORKLOG) {
    return { status: 503, body: { error: "Work log storage is not activated yet. 工作日誌儲存尚未啟用。" } };
  }
  const system = typeof payload?.system === "string" && payload.system ? payload.system : null;
  const user = typeof payload?.user === "string" && payload.user ? payload.user : null;
  const kind = typeof payload?.kind === "string" && payload.kind ? payload.kind : null;
  const rows = [];
  // Newest day first: every row of a later day outranks any row of an earlier
  // day (the key day is the UTC day of ts), so stopping at the cap is safe.
  for (let day = toMs; day >= fromMs; day -= DAY_MS) {
    let listed;
    try {
      listed = await env.WORKLOG.list({ prefix: dayPrefix(day), limit: LIST_DAY_CAP });
    } catch {
      return { status: 502, body: { error: "Could not read the work log. 未能讀取工作日誌。" } };
    }
    const keys = (listed?.keys ?? []).slice(0, LIST_DAY_CAP).map((k) => k.name);
    const dayRows = [];
    // Bulk get(keys[]) returns a Map of key -> string|null; chunking at 100
    // keeps dense days under the Workers per-request subrequest limits.
    for (let i = 0; i < keys.length; i += LIST_BULK_CAP) {
      const batch = keys.slice(i, i + LIST_BULK_CAP);
      let values;
      try {
        values = await env.WORKLOG.get(batch);
      } catch {
        continue; // read failure: skip the batch, never fail the whole list
      }
      for (const name of batch) {
        try {
          const raw = values.get(name);
          if (typeof raw !== "string") continue; // expired between list and get
          const record = JSON.parse(raw);
          if (!record || typeof record.ts !== "number") continue;
          if (system && record.system !== system) continue;
          if (user && record.user !== user) continue;
          if (kind && record.kind !== kind) continue;
          dayRows.push(record);
        } catch {
          // corrupt value: skip, never fail the whole list
        }
      }
    }
    dayRows.sort((a, b) => b.ts - a.ts);
    rows.push(...dayRows);
    if (rows.length >= LIST_ROW_CAP) break;
  }
  rows.sort((a, b) => b.ts - a.ts);
  return { status: 200, body: { rows: rows.slice(0, LIST_ROW_CAP) } };
}

// Owner-only narrative note (router adds origin allowlist + verifyOwner in
// Task 3). kind is always `note`; user defaults to the verified owner login;
// system is optional ("" = general note) and must be in the five-system
// allowlist when given. Same key scheme and 180-day TTL as events.
export async function handleWorklogNote(payload, env, ownerLogin) {
  const text = payload?.text;
  if (typeof text !== "string" || text.length < 1 || text.length > NOTE_MAX) {
    return { status: 400, body: { error: `Text must be 1-${NOTE_MAX} characters. 備註須為 1-${NOTE_MAX} 字元。` } };
  }
  const user = payload?.user || ownerLogin;
  if (typeof user !== "string" || user.length < 1 || user.length > USER_MAX) {
    return { status: 400, body: { error: `User must be 1-${USER_MAX} characters. 用戶名稱須為 1-${USER_MAX} 字元。` } };
  }
  let system = "";
  if (payload?.system !== undefined && payload.system !== "") {
    if (!WORKLOG_SYSTEMS.includes(payload.system)) {
      return { status: 400, body: { error: "System is not in the work log allowlist. 系統不在工作日誌允許清單內。" } };
    }
    system = payload.system;
  }
  if (!env.WORKLOG) {
    return { status: 503, body: { error: "Work log storage is not activated yet. 工作日誌儲存尚未啟用。" } };
  }
  const ts = Date.now();
  const record = { ts, system, user, kind: "note", detail: text };
  try {
    await env.WORKLOG.put(eventKey(ts), JSON.stringify(record), { expirationTtl: RETENTION_TTL_S });
  } catch {
    return { status: 502, body: { error: "Could not store the work log note. 未能儲存工作日誌備註。" } };
  }
  return { status: 200, body: { ok: true } };
}

// --- Capture bootstrap (Task 3) ----------------------------------------------
// Injected by handleAccountingSystem right after the opening <head> tag of the
// five allowlisted systems only. The bootstrap patches Storage.prototype in
// EVERY same-origin realm (own window + recursive child iframes, on frame load
// and via MutationObserver), because modules run in nested srcdoc realms with
// their own prototypes. Wrappers call the original method FIRST (host errors
// propagate untouched), then fire-and-forget a metadata-only event. The whole
// bootstrap is wrapped in try/catch and fetch failures are swallowed, so it can
// never break the host page. Local file:// copies carry no valid token, so
// their events are rejected server-side, silently.

const WORKLOG_API_URL = "https://myvault-api.anthonym-354.workers.dev";
const COALESCE_MS = 2000; // trailing coalescing window across data keys
const RESTORE_MIN_STORES = 8; // >= this many stores in one window = bulk restore
const RESTORE_PREFIX = "Snapshot restore/import 還原／匯入";
const BOOTSTRAP_DETAIL_MAX = DETAIL_MAX; // keep the flush under the event cap

// Returns the full `<script id="worklog-capture">…</script>` element. The label
// map is embedded so the client resolves exact keys first, then prefix entries
// (e.g. ivt_), then falls back to the raw key — same order as the view.
export function buildWorklogBootstrap(system, token) {
  if (!WORKLOG_SYSTEMS.includes(system)) {
    throw new Error("System is not in the work log allowlist.");
  }
  if (typeof token !== "string" || !token) {
    throw new Error("A work log token is required.");
  }
  const js = `(function(){try{
var SYS=${JSON.stringify(system)},TOKEN=${JSON.stringify(token)};
var API=${JSON.stringify(WORKLOG_API_URL)};
var LABELS=${JSON.stringify(STORE_LABELS)};
var CO=SYS+"_";
var SESSION_KEY=CO+"hub_current_session";
var ACCOUNTS_KEY=CO+"hub_accounts";
var DETAIL_MAX=${BOOTSTRAP_DETAIL_MAX};
window.__wl={t:${JSON.stringify(token)},s:${JSON.stringify(system)}};
var seenSession=false,lastUser="",pending=new Map(),timer=null;
function post(kind,user,detail,bytes){try{
var payload={token:TOKEN,user:user,kind:kind,detail:detail};
if(typeof bytes==="number")payload.bytes=bytes;
var p=fetch(API,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"worklog-event",payload:payload})});
if(p&&typeof p.catch==="function")p.catch(function(){});
}catch(e){}}
function currentUser(){var u="";try{u=localStorage.getItem(SESSION_KEY)||"";}catch(e){}
if(!u)u=lastUser;if(!u)u="unknown";return String(u).slice(0,64);}
function labelFor(key){var suffix=key.slice(CO.length);
if(Object.prototype.hasOwnProperty.call(LABELS,suffix))return LABELS[suffix];
for(var k in LABELS){if(k.charAt(k.length-1)==="_"&&suffix.indexOf(k)===0)return LABELS[k];}
return key;}
function isDataKey(key){if(typeof key!=="string"||key.indexOf(CO)!==0)return false;
if(key===SESSION_KEY||key===ACCOUNTS_KEY)return false;
var suffix=key.slice(CO.length);
// Intentionally broad: today's only seed key is hub_accounts_seed_v1_done;
// any future *seed* migration flag should stay out of the log too.
if(/seed/i.test(suffix))return false;
if(suffix==="system_embedded_applied")return false;
if(/(^|_)(ai|chat)(_|$)/i.test(suffix))return false;
return true;}
function byteSize(value){try{return new TextEncoder().encode(String(value)).length;}catch(e){return String(value).length;}}
function flush(){timer=null;if(pending.size===0)return;
var count=0,labels=[],total=0;
pending.forEach(function(bytes,key){count+=1;total+=bytes;var l=labelFor(key);if(labels.indexOf(l)===-1)labels.push(l);});
pending.clear();
var detail=labels.join(", ")+" · "+total+" B";
if(count>=${RESTORE_MIN_STORES})detail=${JSON.stringify(RESTORE_PREFIX)}+" · "+detail;
if(detail.length>DETAIL_MAX)detail=detail.slice(0,DETAIL_MAX);
post("save",currentUser(),detail,total);}
function buffer(key,value){pending.set(key,byteSize(value));
if(timer!==null)clearTimeout(timer);
timer=setTimeout(flush,${COALESCE_MS});}
function onWrite(key,value,removed){
if(key===SESSION_KEY){
if(removed){if(seenSession){seenSession=false;post("logout",lastUser||"unknown","");}}
else{var u=String(value==null?"":value);if(u){seenSession=true;lastUser=u.slice(0,64);post("login",lastUser,"");}}
return;}
if(isDataKey(key))buffer(key,removed?"":value);}
function patchRealm(win){try{
if(!win||win.__wlPatched)return;
var proto=win.Storage&&win.Storage.prototype;
if(!proto||typeof proto.setItem!=="function"||typeof proto.removeItem!=="function")return;
win.__wlPatched=true;
var origSet=proto.setItem,origRemove=proto.removeItem;
proto.setItem=function(key,value){origSet.call(this,key,value);try{onWrite(String(key),value,false);}catch(e){}};
proto.removeItem=function(key){origRemove.call(this,key);try{onWrite(String(key),null,true);}catch(e){}};
}catch(e){}}
function sameOrigin(win){try{return win.location.origin===window.location.origin;}catch(e){return false;}}
function patchFrame(frame){try{var win=frame.contentWindow;if(win)installRealm(win);}catch(e){}}
function attachFrame(frame){try{
if(!frame||frame.__wlAttached)return;
frame.__wlAttached=true;
if(typeof frame.addEventListener==="function")frame.addEventListener("load",function(){patchFrame(frame);});
patchFrame(frame);
}catch(e){}}
function walkFrames(win){try{
var doc=win.document;
if(!doc||typeof doc.querySelectorAll!=="function")return;
var frames=doc.querySelectorAll("iframe");
for(var i=0;i<frames.length;i++)attachFrame(frames[i]);
}catch(e){}}
function observeDocument(win){try{
var doc=win.document;
if(typeof MutationObserver!=="function"||!doc||!doc.documentElement||doc.__wlObserved)return;
doc.__wlObserved=true;
var mo=new MutationObserver(function(records){try{
for(var i=0;i<records.length;i++){var added=records[i].addedNodes||[];
for(var j=0;j<added.length;j++){var n=added[j];
if(!n||n.nodeType!==1)continue;
if(n.tagName==="IFRAME")attachFrame(n);
if(typeof n.querySelectorAll==="function"){var inner=n.querySelectorAll("iframe");
for(var k=0;k<inner.length;k++)attachFrame(inner[k]);}}}
}catch(e){}});
mo.observe(doc.documentElement,{childList:true,subtree:true});
}catch(e){}}
function installRealm(win){try{
if(!win||!sameOrigin(win))return;
patchRealm(win);
observeDocument(win);
walkFrames(win);
}catch(e){}}
patchRealm(window);
try{var existing=localStorage.getItem(SESSION_KEY);
if(existing){seenSession=true;lastUser=String(existing).slice(0,64);post("resume",lastUser,"");}}catch(e){}
observeDocument(window);
walkFrames(window);
// Flush the pending 2 s window when the page goes away, so a save written
// just before tab close is not lost. Same flush the timer uses; clearing the
// timer first keeps it from posting a duplicate afterwards.
function flushPending(){try{if(timer!==null)clearTimeout(timer);}catch(e){}flush();}
try{if(typeof window.addEventListener==="function")window.addEventListener("pagehide",flushPending);}catch(e){}
try{if(typeof document.addEventListener==="function")document.addEventListener("visibilitychange",function(){try{if(document.visibilityState==="hidden")flushPending();}catch(e){}});}catch(e){}
}catch(e){}})();`;
  return `<script id="worklog-capture">${js}</script>`;
}
