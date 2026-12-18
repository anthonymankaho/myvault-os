// Work Log 工作日誌 — Task 1: token sign/verify + event action.
// Unit-level tests with a mocked WORKLOG KV binding (production binding arrives in Task 4).
import { describe, expect, it, vi } from "vitest";
import {
  WORKLOG_SYSTEMS,
  LOG_KINDS,
  STORE_LABELS,
  signLogToken,
  verifyLogToken,
  handleWorklogEvent
} from "../src/worklog.js";

const SECRET = "test-worklog-secret";
const KEY_RE = /^wl:\d{8}:\d{9}:[a-z0-9]{6}$/;

function makeEnv({ secret = SECRET } = {}) {
  const store = new Map();
  return {
    WORKLOG_SECRET: secret,
    WORKLOG: {
      put: vi.fn(async (key, value, options) => { store.set(key, { value, options }); }),
      get: async (key) => (store.has(key) ? store.get(key).value : null),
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
