import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";

const ALLOWED_ORIGIN = "https://anthonymankaho.github.io";

function makeRequest(payload, authorization = "Bearer owner-token") {
  const headers = { "Content-Type": "application/json", Origin: ALLOWED_ORIGIN };
  if (authorization) headers.Authorization = authorization;
  return new Request("https://myvault-api.example/", {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "send-team-credentials", payload })
  });
}

function makeEnv() {
  const kv = new Map([
    ["auditor-code:ideal", JSON.stringify({ code: "IDEAL-CODE-1" })],
    ["auditor-code:mcl", JSON.stringify({ code: "MCL-CODE-1" })],
    ["auditor-code:eic", JSON.stringify({ code: "EIC-CODE-1" })]
  ]);
  return {
    GMAIL_CLIENT_ID: "id",
    GMAIL_CLIENT_SECRET: "secret",
    GMAIL_REFRESH_TOKEN: "refresh",
    QWEN_ALLOWED_GITHUB_USER: "anthonymankaho",
    QWEN_USAGE: {
      get: async (k, type) => {
        const v = kv.get(k);
        if (v == null) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      put: async (k, v) => kv.set(k, v)
    }
  };
}

function decodeBase64url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
}

function stubFetch() {
  const calls = { send: [] };
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const target = String(url);
    if (target === "https://api.github.com/user") {
      const auth = options?.headers?.Authorization || "";
      if (auth === "Bearer owner-token") return new Response(JSON.stringify({ login: "anthonymankaho" }), { status: 200 });
      if (auth === "Bearer someone-else") return new Response(JSON.stringify({ login: "someone-else" }), { status: 200 });
      return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    }
    if (target.startsWith("https://oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
    }
    if (target.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) {
      calls.send.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ id: "msg-cred-1" }), { status: 200 });
    }
    throw new Error("Unexpected fetch: " + target);
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("send-team-credentials", () => {
  it("emails Joe his credentials and the codes for his five systems", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Joe" }), makeEnv());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.to).toBe("joelam@meyer-mhk.com");
    expect(body.codesIncluded).toBe(true);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("To: joelam@meyer-mhk.com");
    expect(raw).toContain("Teamplayer 團隊成員: Joe");
    expect(raw).toContain("Login/Password 登入／密碼: Joe / Joe");
    expect(raw).toContain("All modules, no Access Control 全部模組、無存取控制");
    expect(raw).toContain("All five 全部五間");
    expect(raw).toContain("IDEAL: IDEAL-CODE-1");
    expect(raw).toContain("MCL: MCL-CODE-1");
    expect(raw).toContain("auditor-portal");
  });

  it("lists only the player's systems and marks unset codes (Alex: no GPL, MPL unset)", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Alex" }), makeEnv());
    expect(res.status).toBe(200);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("MPL · EIC · IDEAL · MCL");
    expect(raw).not.toContain("GPL:");
    expect(raw).toContain("MPL: (not set - contact administrator 未設定——聯絡管理員)");
  });

  it("limits Fiona to her three systems", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Fiona" }), makeEnv());
    expect(res.status).toBe(200);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("EIC · IDEAL · MCL");
    expect(raw).not.toContain("GPL:");
    expect(raw).not.toContain("MPL:");
  });

  it("gives Steven the Anthony-level access line", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Steven" }), makeEnv());
    expect(res.status).toBe(200);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("Anthony level — full access incl. Access Control 管理員級——全權包括存取控制");
  });

  it("omits codes when includeCodes is false", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Alex", includeCodes: false }), makeEnv());
    expect(res.status).toBe(200);
    expect((await res.json()).codesIncluded).toBe(false);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).not.toContain("IDEAL-CODE-1");
    expect(raw).toContain("MPL · EIC · IDEAL · MCL");
  });

  it("encodes the bilingual subject as an RFC 2047 encoded-word", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Joe" }), makeEnv());
    expect(res.status).toBe(200);
    const raw = decodeBase64url(calls.send[0].raw);
    const line = raw.split("\r\n").find((l) => l.startsWith("Subject:"));
    expect(line).toMatch(/^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const b64 = line.slice("Subject: =?UTF-8?B?".length, -2);
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    expect(decoded).toBe("Meyer Group accounting systems - your login 你嘅登入資料 (Joe)");
  });

  it("rejects non-owners", async () => {
    stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Joe" }, "Bearer someone-else"), makeEnv());
    expect(res.status).toBe(403);
  });

  it("rejects unknown usernames", async () => {
    const calls = stubFetch();
    const res = await worker.fetch(makeRequest({ username: "Mallory" }), makeEnv());
    expect(res.status).toBe(400);
    expect(calls.send).toHaveLength(0);
  });
});
