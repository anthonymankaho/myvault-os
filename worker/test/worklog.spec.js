// Work Log 工作日誌 — Task 1: token sign/verify + event action.
// Task 2: owner list (day-range merge/filter/cap) + note action.
// Unit-level tests with a mocked WORKLOG KV binding (production binding arrives in Task 4).
import { describe, expect, it, vi } from "vitest";
import {
  WORKLOG_SYSTEMS,
  LOG_KINDS,
  STORE_LABELS,
  signLogToken,
  verifyLogToken,
  handleWorklogEvent,
  handleWorklogList,
  handleWorklogNote
} from "../src/worklog.js";

const SECRET = "test-worklog-secret";
const KEY_RE = /^wl:\d{8}:\d{9}:[a-z0-9]{6}$/;

function makeEnv({ secret = SECRET } = {}) {
  const store = new Map();
  return {
    WORKLOG_SECRET: secret,
    WORKLOG: {
      put: vi.fn(async (key, value, options) => { store.set(key, { value, options }); }),
      // Supports both single get(string) and bulk get(keys[]) -> Map (KV contract).
      get: async (key) => {
        if (Array.isArray(key)) {
          return new Map(key.map((k) => [k, store.has(k) ? store.get(k).value : null]));
        }
        return store.has(key) ? store.get(key).value : null;
      },
      list: async ({ prefix } = {}) => ({
        keys: [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true
      })
    }
  };
}

// Independent HMAC mint so tests can forge expired / cross-system / sal tokens
// without relying on the implementation's own signer.
async function mintToken(system, issuedAt, { secret = SECRET, nonce = crypto.randomUUID() } = {}) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${system}.${issuedAt}.${nonce}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${system}.${issuedAt}.${nonce}.${hex}`;
}

describe("worklog constants", () => {
  it("allowlists exactly the five MEYER systems (no SAL/MINGS)", () => {
    expect(WORKLOG_SYSTEMS).toEqual(["mpl", "gpl", "eic", "ideal", "mcl"]);
  });

  it("defines exactly the five log kinds", () => {
    expect(LOG_KINDS).toEqual(["login", "resume", "logout", "save", "note"]);
  });

  it("maps store keys to bilingual friendly labels", () => {
    expect(STORE_LABELS.acc_journal).toBe("Journal 日記帳");
    expect(STORE_LABELS.acc_coa).toBe("Chart of Accounts 科目表");
    expect(STORE_LABELS.acc_tb).toBe("Trial Balance 試算表");
    expect(STORE_LABELS.acc_draft).toBe("Draft journals 草稿分錄");
    expect(STORE_LABELS.ivt_).toBe("Investments 投資"); // prefix entry
    expect(STORE_LABELS.dn_list).toContain("通知單");
    expect(STORE_LABELS.cn_list).toContain("通知單");
    expect(STORE_LABELS.rc_list).toContain("收據");
    expect(STORE_LABELS.property_master).toBe("Property 物業");
    expect(STORE_LABELS.lease_status).toBe("Property 物業");
  });
});

describe("signLogToken / verifyLogToken", () => {
  it("roundtrips for every allowlisted system", async () => {
    const env = makeEnv();
    for (const system of WORKLOG_SYSTEMS) {
      const token = await signLogToken(env, system);
      expect(token).toMatch(/^[a-z]+\.\d+\.[0-9a-f-]{36}\.[0-9a-f]{64}$/);
      expect(await verifyLogToken(env, token)).toEqual({ ok: true, system });
    }
  });

  it("rejects a tampered signature", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mpl");
    const last = token[token.length - 1];
    const tampered = token.slice(0, -1) + (last === "0" ? "1" : "0");
    expect(await verifyLogToken(env, tampered)).toEqual({ ok: false });
  });

  it("rejects an expired issuedAt (now - 13 h, TTL is 12 h)", async () => {
    const env = makeEnv();
    const token = await mintToken("eic", Date.now() - 13 * 60 * 60 * 1000);
    expect(await verifyLogToken(env, token)).toEqual({ ok: false });
  });

  it("accepts a token just inside the 12 h TTL", async () => {
    const env = makeEnv();
    const token = await mintToken("eic", Date.now() - 11 * 60 * 60 * 1000);
    expect(await verifyLogToken(env, token)).toEqual({ ok: true, system: "eic" });
  });

  it("rejects a wrong-system token relabelled to another system", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mpl");
    // Swap the system field but keep the signature: HMAC covers the system, so it must fail.
    const relabelled = "gpl" + token.slice(3);
    expect(await verifyLogToken(env, relabelled)).toEqual({ ok: false });
  });

  it("rejects a token signed with a different secret", async () => {
    const env = makeEnv();
    const token = await mintToken("mcl", Date.now(), { secret: "other-secret" });
    expect(await verifyLogToken(env, token)).toEqual({ ok: false });
  });

  it("rejects garbage strings without throwing", async () => {
    const env = makeEnv();
    for (const garbage of ["", "abc", "a.b.c", "....", "mpl.123.nonce", "mpl.notanumber.n.deadbeef", null, undefined, 42, {}]) {
      expect(await verifyLogToken(env, garbage)).toEqual({ ok: false });
    }
  });

  it("refuses to sign for sal and rejects a validly-signed sal token", async () => {
    const env = makeEnv();
    await expect(signLogToken(env, "sal")).rejects.toThrow();
    const salToken = await mintToken("sal", Date.now());
    expect(await verifyLogToken(env, salToken)).toEqual({ ok: false });
  });

  it("fails closed when the secret is missing", async () => {
    const env = makeEnv({ secret: "" });
    const token = await mintToken("ideal", Date.now());
    expect(await verifyLogToken(env, token)).toEqual({ ok: false });
  });
});

describe("handleWorklogEvent", () => {
  it("accepts a login event and writes one KV record with the day-prefix key and 180 d TTL", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mpl");
    const before = Date.now();
    const result = await handleWorklogEvent({ token, user: "Ada", kind: "login", detail: "" }, env);
    expect(result).toEqual({ status: 200, body: { ok: true } });
    expect(env.WORKLOG.put).toHaveBeenCalledTimes(1);
    const [key, value, options] = env.WORKLOG.put.mock.calls[0];
    expect(key).toMatch(KEY_RE);
    expect(options).toEqual({ expirationTtl: 15552000 });
    const record = JSON.parse(value);
    expect(record.system).toBe("mpl");
    expect(record.user).toBe("Ada");
    expect(record.kind).toBe("login");
    expect(record.detail).toBe("");
    expect(record.ts).toBeGreaterThanOrEqual(before);
    expect(record.ts).toBeLessThanOrEqual(Date.now());
    // Key day/time prefix is UTC and matches the record timestamp.
    const d = new Date(record.ts);
    const p = (n, w = 2) => String(n).padStart(w, "0");
    expect(key.startsWith(`wl:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}:`)).toBe(true);
  });

  it("stores optional bytes on a save event", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "ideal");
    const result = await handleWorklogEvent({ token, user: "Steven", kind: "save", detail: "Journal 日記帳", bytes: 2048 }, env);
    expect(result.status).toBe(200);
    const record = JSON.parse(env.WORKLOG.put.mock.calls[0][1]);
    expect(record.kind).toBe("save");
    expect(record.bytes).toBe(2048);
  });

  it("rejects an unknown kind with 400 and no KV write", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "gpl");
    const result = await handleWorklogEvent({ token, user: "Ada", kind: "hack", detail: "" }, env);
    expect(result.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects kind note on the event action (owner-only via worklog-note)", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "gpl");
    const result = await handleWorklogEvent({ token, user: "Ada", kind: "note", detail: "hi" }, env);
    expect(result.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects a 65-char user with 400 and no KV write", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mcl");
    const result = await handleWorklogEvent({ token, user: "x".repeat(65), kind: "login", detail: "" }, env);
    expect(result.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("accepts a 64-char user and a 300-char detail at the limits", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mcl");
    const result = await handleWorklogEvent({ token, user: "x".repeat(64), kind: "save", detail: "d".repeat(300) }, env);
    expect(result.status).toBe(200);
  });

  it("rejects a 301-char detail with 400 and no KV write", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "eic");
    const result = await handleWorklogEvent({ token, user: "Ada", kind: "save", detail: "d".repeat(301) }, env);
    expect(result.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects a missing token with 400/403 and no KV write", async () => {
    const env = makeEnv();
    const result = await handleWorklogEvent({ user: "Ada", kind: "login", detail: "" }, env);
    expect([400, 403]).toContain(result.status);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects a tampered token with 403 and no KV write", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mpl");
    const last = token[token.length - 1];
    const tampered = token.slice(0, -1) + (last === "0" ? "1" : "0");
    const result = await handleWorklogEvent({ token: tampered, user: "Ada", kind: "login", detail: "" }, env);
    expect(result.status).toBe(403);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects an expired token with 403 and no KV write", async () => {
    const env = makeEnv();
    const token = await mintToken("mpl", Date.now() - 13 * 60 * 60 * 1000);
    const result = await handleWorklogEvent({ token, user: "Ada", kind: "login", detail: "" }, env);
    expect(result.status).toBe(403);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects a sal token even when validly signed, with no KV write", async () => {
    const env = makeEnv();
    const token = await mintToken("sal", Date.now());
    const result = await handleWorklogEvent({ token, user: "Someone", kind: "login", detail: "" }, env);
    expect(result.status).toBe(403);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("gives each event a unique key", async () => {
    const env = makeEnv();
    const token = await signLogToken(env, "mpl");
    await handleWorklogEvent({ token, user: "Ada", kind: "login", detail: "" }, env);
    await handleWorklogEvent({ token, user: "Ada", kind: "logout", detail: "" }, env);
    const [first] = env.WORKLOG.put.mock.calls[0];
    const [second] = env.WORKLOG.put.mock.calls[1];
    expect(first).not.toBe(second);
  });
});

// --- Task 2: list + note -----------------------------------------------------

// Seed a record directly into the mocked KV with the production key scheme so
// list tests control timestamps without waiting on Date.now().
let seedCounter = 0;
function seedRecord(env, record) {
  const d = new Date(record.ts);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  const day = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const time = `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${p(d.getUTCMilliseconds(), 3)}`;
  const rand = (seedCounter++).toString(36).padStart(6, "0");
  const key = `wl:${day}:${time}:${rand}`;
  return env.WORKLOG.put(key, JSON.stringify(record), { expirationTtl: 15552000 });
}

// A KV mock whose list() returns synthetic keys (not backed by the put store),
// for the 1000-keys/day and 2000-row caps. `days` maps YYYYMMDD -> record count.
function makeBulkEnv(days, { listComplete = true } = {}) {
  const values = new Map();
  const keysByPrefix = new Map();
  for (const [day, count] of Object.entries(days)) {
    const base = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)));
    const keys = [];
    for (let i = 0; i < count; i++) {
      const name = `wl:${day}:${String(i).padStart(9, "0")}:bulk${String(i % 100).padStart(2, "0")}`;
      keys.push({ name });
      values.set(name, JSON.stringify({ ts: base + i, system: "mpl", user: "Ada", kind: "save", detail: `row ${i}` }));
    }
    keysByPrefix.set(`wl:${day}:`, keys);
  }
  return {
    WORKLOG_SECRET: SECRET,
    WORKLOG: {
      put: vi.fn(async () => {}),
      // Single get(string) and bulk get(keys[]) -> Map, like the real binding.
      get: vi.fn(async (name) => {
        if (Array.isArray(name)) return new Map(name.map((k) => [k, values.get(k) ?? null]));
        return values.get(name) ?? null;
      }),
      list: vi.fn(async ({ prefix }) => ({
        keys: keysByPrefix.get(prefix) ?? [],
        list_complete: listComplete,
        cursor: listComplete ? undefined : "more"
      }))
    }
  };
}

describe("handleWorklogList", () => {
  it("merges two day prefixes inclusively, sorted ts desc, tolerating absent bytes", async () => {
    const env = makeEnv();
    await seedRecord(env, { ts: Date.UTC(2026, 11, 9, 23, 0), system: "mpl", user: "Ada", kind: "login", detail: "out of range" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 9, 0), system: "mpl", user: "Ada", kind: "login", detail: "" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 11, 8, 0), system: "gpl", user: "Steven", kind: "save", detail: "Journal 日記帳", bytes: 2048 });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 11, 23, 59, 59, 999), system: "eic", user: "Ada", kind: "logout", detail: "" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 12, 0, 0), system: "mcl", user: "Ada", kind: "login", detail: "out of range" });
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-11" }, env);
    expect(result.status).toBe(200);
    const rows = result.body.rows;
    expect(rows.map((r) => r.ts)).toEqual([
      Date.UTC(2026, 11, 11, 23, 59, 59, 999),
      Date.UTC(2026, 11, 11, 8, 0),
      Date.UTC(2026, 11, 10, 9, 0)
    ]);
    expect(rows[1].bytes).toBe(2048);
    expect(rows[0].bytes).toBeUndefined(); // optional field stays absent
    expect(rows[2].bytes).toBeUndefined();
    expect(rows[2]).toEqual({ ts: Date.UTC(2026, 11, 10, 9, 0), system: "mpl", user: "Ada", kind: "login", detail: "" });
  });

  it("filters by system, user and kind (individually and combined)", async () => {
    const env = makeEnv();
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 9, 0), system: "mpl", user: "Ada", kind: "login", detail: "" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 10, 0), system: "mpl", user: "Steven", kind: "save", detail: "x" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 11, 0), system: "gpl", user: "Ada", kind: "save", detail: "y" });
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 12, 0), system: "gpl", user: "Ada", kind: "note", detail: "z" });
    const bySystem = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10", system: "mpl" }, env);
    expect(bySystem.body.rows.map((r) => r.user)).toEqual(["Steven", "Ada"]);
    const byUser = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10", user: "Ada" }, env);
    expect(byUser.body.rows).toHaveLength(3);
    const byKind = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10", kind: "save" }, env);
    expect(byKind.body.rows.map((r) => r.system)).toEqual(["gpl", "mpl"]);
    const combined = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10", system: "gpl", user: "Ada", kind: "note" }, env);
    expect(combined.body.rows).toHaveLength(1);
    expect(combined.body.rows[0].detail).toBe("z");
  });

  it("rejects an inverted range (from > to) with 400", async () => {
    const env = makeEnv();
    const result = await handleWorklogList({ from: "2026-12-11", to: "2026-12-10" }, env);
    expect(result.status).toBe(400);
  });

  it("rejects invalid or missing date strings with 400", async () => {
    const env = makeEnv();
    for (const bad of ["2026-13-01", "2026-02-30", "2026-1-01", "17-12-2026", "not-a-date", "", null, undefined, 42]) {
      expect((await handleWorklogList({ from: bad, to: "2026-12-17" }, env)).status).toBe(400);
      expect((await handleWorklogList({ from: "2026-12-10", to: bad }, env)).status).toBe(400);
    }
    expect((await handleWorklogList({}, env)).status).toBe(400);
  });

  it("rejects an unreasonably large range with 400 (bounded day loop)", async () => {
    const env = makeEnv();
    const result = await handleWorklogList({ from: "2020-01-01", to: "2026-12-17" }, env);
    expect(result.status).toBe(400);
  });

  it("returns {rows:[]} for an empty range", async () => {
    const env = makeEnv();
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-11" }, env);
    expect(result).toEqual({ status: 200, body: { rows: [] } });
  });

  it("caps a day at 1000 keys and never follows the cursor", async () => {
    const env = makeBulkEnv({ "20261210": 1000 }, { listComplete: false });
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10" }, env);
    expect(result.status).toBe(200);
    expect(result.body.rows).toHaveLength(1000);
    expect(env.WORKLOG.list).toHaveBeenCalledTimes(1);
    expect(env.WORKLOG.list).toHaveBeenCalledWith({ prefix: "wl:20261210:", limit: 1000 });
    // 1000 keys read as ceil(1000/100) = 10 bulk gets, each an array of <= 100 keys.
    expect(env.WORKLOG.get).toHaveBeenCalledTimes(10);
    for (const [arg] of env.WORKLOG.get.mock.calls) {
      expect(Array.isArray(arg)).toBe(true);
      expect(arg.length).toBeLessThanOrEqual(100);
    }
  });

  it("reads a dense range with bulk gets bounded by ceil(keys/100)+days, still merging/sorting/filtering", async () => {
    const env = makeBulkEnv({ "20261210": 90, "20261211": 90, "20261212": 70 });
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-12" }, env);
    expect(result.status).toBe(200);
    const rows = result.body.rows;
    expect(rows).toHaveLength(250);
    // Merged across the three days and sorted ts desc.
    expect(rows[0].ts).toBe(Date.UTC(2026, 11, 12) + 69);
    expect(rows[rows.length - 1].ts).toBe(Date.UTC(2026, 11, 10));
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].ts).toBeGreaterThanOrEqual(rows[i].ts);
    expect(env.WORKLOG.list).toHaveBeenCalledTimes(3);
    // Bulk batching actually happens: per-key reads would be 250 get calls.
    const bound = Math.ceil(250 / 100) + 3;
    expect(env.WORKLOG.get.mock.calls.length).toBeLessThanOrEqual(bound);
    for (const [arg] of env.WORKLOG.get.mock.calls) {
      expect(Array.isArray(arg)).toBe(true);
      expect(arg.length).toBeLessThanOrEqual(100);
    }
    // Filters still apply on the bulk-read path.
    const bySystem = await handleWorklogList({ from: "2026-12-10", to: "2026-12-12", system: "gpl" }, env);
    expect(bySystem.body.rows).toHaveLength(0);
    const combined = await handleWorklogList({ from: "2026-12-10", to: "2026-12-12", system: "mpl", user: "Ada", kind: "save" }, env);
    expect(combined.body.rows).toHaveLength(250);
  });

  it("caps total rows at 2000 across days, keeping the newest", async () => {
    const env = makeBulkEnv({ "20261210": 1000, "20261211": 1000, "20261212": 1000 });
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-12" }, env);
    expect(result.status).toBe(200);
    const rows = result.body.rows;
    expect(rows).toHaveLength(2000);
    expect(rows[0].ts).toBe(Date.UTC(2026, 11, 12) + 999);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].ts).toBeGreaterThanOrEqual(rows[i].ts);
    expect(rows[rows.length - 1].ts).toBeGreaterThanOrEqual(Date.UTC(2026, 11, 11));
  });

  it("skips expired (null) and corrupt values without failing the whole list", async () => {
    const env = makeEnv();
    await seedRecord(env, { ts: Date.UTC(2026, 11, 10, 9, 0), system: "mpl", user: "Ada", kind: "login", detail: "" });
    const goodKey = env.WORKLOG.put.mock.calls[0][0];
    await env.WORKLOG.put("wl:20261210:100000000:gone00", JSON.stringify({ ts: 1 }), { expirationTtl: 15552000 });
    await env.WORKLOG.put("wl:20261210:110000000:bad000", "not json", { expirationTtl: 15552000 });
    const originalGet = env.WORKLOG.get;
    env.WORKLOG.get = async (key) => {
      if (Array.isArray(key)) {
        const values = await originalGet(key);
        for (const k of key) if (k.endsWith(":gone00")) values.set(k, null);
        return values;
      }
      return key.endsWith(":gone00") ? null : originalGet(key);
    };
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10" }, env);
    expect(result.status).toBe(200);
    expect(result.body.rows).toHaveLength(1);
    expect(result.body.rows[0].ts).toBe(Date.UTC(2026, 11, 10, 9, 0));
    expect(goodKey).toMatch(KEY_RE);
  });

  it("returns 503 when the WORKLOG binding is missing", async () => {
    const result = await handleWorklogList({ from: "2026-12-10", to: "2026-12-10" }, {});
    expect(result.status).toBe(503);
  });
});

describe("handleWorklogNote", () => {
  it("writes kind note with user falling back to the owner login, same key scheme and TTL", async () => {
    const env = makeEnv();
    const before = Date.now();
    const result = await handleWorklogNote({ text: "Reviewed MPL journals 已審閱分錄" }, env, "anthony");
    expect(result).toEqual({ status: 200, body: { ok: true } });
    expect(env.WORKLOG.put).toHaveBeenCalledTimes(1);
    const [key, value, options] = env.WORKLOG.put.mock.calls[0];
    expect(key).toMatch(KEY_RE);
    expect(options).toEqual({ expirationTtl: 15552000 });
    const record = JSON.parse(value);
    expect(record.kind).toBe("note");
    expect(record.user).toBe("anthony");
    expect(record.detail).toBe("Reviewed MPL journals 已審閱分錄");
    expect(record.ts).toBeGreaterThanOrEqual(before);
    expect(record.ts).toBeLessThanOrEqual(Date.now());
  });

  it("prefers payload.user over the owner login and stores an explicit allowlisted system", async () => {
    const env = makeEnv();
    const result = await handleWorklogNote({ text: "hi", user: "Steven", system: "gpl" }, env, "anthony");
    expect(result.status).toBe(200);
    const record = JSON.parse(env.WORKLOG.put.mock.calls[0][1]);
    expect(record.user).toBe("Steven");
    expect(record.system).toBe("gpl");
  });

  it("rejects a system outside the five-system allowlist with 400 and no KV write", async () => {
    const env = makeEnv();
    for (const system of ["sal", "mings", "hack"]) {
      const result = await handleWorklogNote({ text: "hi", system }, env, "anthony");
      expect(result.status).toBe(400);
    }
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects a 501-char text with 400 and no KV write; accepts exactly 500", async () => {
    const env = makeEnv();
    const tooLong = await handleWorklogNote({ text: "x".repeat(501) }, env, "anthony");
    expect(tooLong.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
    const atLimit = await handleWorklogNote({ text: "x".repeat(500) }, env, "anthony");
    expect(atLimit.status).toBe(200);
  });

  it("rejects missing, empty or non-string text with 400", async () => {
    const env = makeEnv();
    for (const text of [undefined, null, "", 42, {}]) {
      expect((await handleWorklogNote({ text }, env, "anthony")).status).toBe(400);
    }
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("rejects an over-long user with 400 and no KV write", async () => {
    const env = makeEnv();
    const result = await handleWorklogNote({ text: "hi", user: "x".repeat(65) }, env, "anthony");
    expect(result.status).toBe(400);
    expect(env.WORKLOG.put).not.toHaveBeenCalled();
  });

  it("returns 503 when the WORKLOG binding is missing", async () => {
    const result = await handleWorklogNote({ text: "hi" }, {}, "anthony");
    expect(result.status).toBe(503);
  });

  it("returns 502 when the KV write fails", async () => {
    const env = makeEnv();
    env.WORKLOG.put = vi.fn(async () => { throw new Error("KV down"); });
    const result = await handleWorklogNote({ text: "hi" }, env, "anthony");
    expect(result.status).toBe(502);
  });

  it("a written note shows up in today's list", async () => {
    const env = makeEnv();
    await handleWorklogNote({ text: "owner note 備註" }, env, "anthony");
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    const today = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
    const result = await handleWorklogList({ from: today, to: today, kind: "note" }, env);
    expect(result.status).toBe(200);
    expect(result.body.rows).toHaveLength(1);
    expect(result.body.rows[0].detail).toBe("owner note 備註");
    expect(result.body.rows[0].user).toBe("anthony");
  });
});
