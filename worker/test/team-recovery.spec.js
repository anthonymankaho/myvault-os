import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";

const ALLOWED_ORIGIN = "https://anthonymankaho.github.io";

function makeRequest(payload, origin = ALLOWED_ORIGIN, action = "team-password-recovery", authorization) {
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  if (authorization) headers.Authorization = authorization;
  return new Request("https://myvault-api.example/", {
    method: "POST",
    headers,
    body: JSON.stringify({ action, payload })
  });
}

function makeEnv({ gmail = true, kv } = {}) {
  const store = kv || new Map();
  return {
    GMAIL_CLIENT_ID: gmail ? "test-client-id" : "",
    GMAIL_CLIENT_SECRET: gmail ? "test-client-secret" : "",
    GMAIL_REFRESH_TOKEN: gmail ? "test-refresh-token" : "",
    QWEN_USAGE: {
      get: async (key) => store.get(key) ?? null,
      put: async (key, value) => { store.set(key, value); }
    }
  };
}

function decodeBase64url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(
    Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
  );
}

function stubFetch({ gmailStatus = 200 } = {}) {
  const calls = { token: 0, send: [] };
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const target = String(url);
    if (target === "https://api.github.com/user") {
      const auth = options?.headers?.Authorization || "";
      if (auth === "Bearer owner-token") return new Response(JSON.stringify({ login: "anthonymankaho" }), { status: 200 });
      return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    }
    if (target.startsWith("https://oauth2.googleapis.com/token")) {
      calls.token += 1;
      return new Response(JSON.stringify({ access_token: "test-access-token" }), { status: 200 });
    }
    if (target.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) {
      calls.send.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ id: "msg-1" }), { status: gmailStatus });
    }
    throw new Error("Unexpected fetch: " + target);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("team-password-recovery", () => {
  it("emails Alex's IDEAL password to the registered address, never in the response", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(makeRequest({ system: "ideal", username: "Alex" }), makeEnv());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ ok: true, maskedEmail: "a***@meyer-msc.com" });
    expect(JSON.stringify(body)).not.toContain("password is");
    expect(calls.send).toHaveLength(1);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("From: MyVault OS <anthonym@meyer-msc.com>");
    expect(raw).toContain("To: alex@meyer-msc.com");
    expect(raw).toContain("Your IDEAL System login password is: Alex");
  });

  it("rejects Alex on GPL (his available systems are MCL/IDEAL/MPL/EIC)", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(makeRequest({ system: "gpl", username: "Alex" }), makeEnv());
    expect(response.status).toBe(400);
    expect(calls.send).toHaveLength(0);
    const body = await response.json();
    expect(body.error).toContain("Unknown username");
  });

  it("allows Steven on GPL (Anthony-level, all five systems)", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(makeRequest({ system: "gpl", username: "Steven" }), makeEnv());
    expect(response.status).toBe(200);
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("To: stevenc@meyer-mhk.com");
    expect(raw).toContain("Your GPL System login password is: Steven");
  });

  it("allows Ada on MCL and masks her email", async () => {
    stubFetch();
    const response = await worker.fetch(makeRequest({ system: "mcl", username: "Ada" }), makeEnv());
    expect(response.status).toBe(200);
    expect((await response.json()).maskedEmail).toBe("a***@meyer-mhk.com");
  });

  it("is case-insensitive on username and system", async () => {
    stubFetch();
    const response = await worker.fetch(makeRequest({ system: "IDEAL", username: "ALEX" }), makeEnv());
    expect(response.status).toBe(200);
  });

  it("allows Fiona on EIC but not on MPL or GPL", async () => {
    const calls = stubFetch();
    const ok = await worker.fetch(makeRequest({ system: "eic", username: "Fiona" }), makeEnv());
    expect(ok.status).toBe(200);
    expect((await ok.json()).maskedEmail).toBe("f***@meyer-msc.com");
    const raw = decodeBase64url(calls.send[0].raw);
    expect(raw).toContain("To: fiona@meyer-msc.com");
    for (const system of ["mpl", "gpl"]) {
      const denied = await worker.fetch(makeRequest({ system, username: "Fiona" }), makeEnv());
      expect(denied.status).toBe(400);
    }
    expect(calls.send).toHaveLength(1);
  });

  it("allows Joe on all five systems", async () => {
    const calls = stubFetch();
    for (const system of ["mcl", "ideal", "mpl", "eic", "gpl"]) {
      const env = makeEnv(); // fresh cooldown per system
      const res = await worker.fetch(makeRequest({ system, username: "Joe" }), env);
      expect(res.status).toBe(200);
    }
    expect(calls.send).toHaveLength(5);
    expect(decodeBase64url(calls.send[4].raw)).toContain("To: joelam@meyer-mhk.com");
  });

  it("allows kevin on GPL/EIC with password Kevin, Chloe and Katie on EIC only", async () => {
    const calls = stubFetch();
    const kg = await worker.fetch(makeRequest({ system: "gpl", username: "kevin" }), makeEnv());
    expect(kg.status).toBe(200);
    expect(decodeBase64url(calls.send[0].raw)).toContain("Your GPL System login password is: Kevin");
    const ke = await worker.fetch(makeRequest({ system: "eic", username: "Kevin" }), makeEnv());
    expect(ke.status).toBe(200);
    for (const [u, sys] of [["kevin", "mpl"], ["Chloe", "gpl"], ["Katie", "ideal"]]) {
      const denied = await worker.fetch(makeRequest({ system: sys, username: u }), makeEnv());
      expect(denied.status).toBe(400);
    }
    const ch = await worker.fetch(makeRequest({ system: "eic", username: "Chloe" }), makeEnv());
    expect(ch.status).toBe(200);
    expect((await ch.json()).maskedEmail).toBe("c***@meyer-msc.com");
    const ka = await worker.fetch(makeRequest({ system: "eic", username: "Katie" }), makeEnv());
    expect(ka.status).toBe(200);
    expect(decodeBase64url(calls.send[calls.send.length - 1].raw)).toContain("To: katiel@meyer-msc.com");
  });

  it("set-personal-password verifies the old password and stores an override", async () => {
    stubFetch();
    const env = makeEnv();
    const wrong = await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "nope", newPassword: "x" }, undefined, "set-personal-password"), env);
    expect(wrong.status).toBe(403);
    const ok = await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "Katie", newPassword: "KatieNew1" }, undefined, "set-personal-password"), env);
    expect(ok.status).toBe(200);
    const again = await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "Katie", newPassword: "x" }, undefined, "set-personal-password"), env);
    expect(again.status).toBe(403); // old password is now the override
    const empty = await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "KatieNew1", newPassword: "" }, undefined, "set-personal-password"), env);
    expect(empty.status).toBe(400);
  });

  it("recovery emails the overridden password", async () => {
    const calls = stubFetch();
    const env = makeEnv();
    await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "Katie", newPassword: "KatieNew1" }, undefined, "set-personal-password"), env);
    const res = await worker.fetch(makeRequest({ system: "eic", username: "Katie" }), env);
    expect(res.status).toBe(200);
    expect(decodeBase64url(calls.send[calls.send.length - 1].raw)).toContain("Your EIC System login password is: KatieNew1");
  });

  it("team-roster is owner-only and lists overrides", async () => {
    stubFetch();
    const env = makeEnv();
    const denied = await worker.fetch(new Request("https://myvault-api.example/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ALLOWED_ORIGIN },
      body: JSON.stringify({ action: "team-roster", payload: {} })
    }), env);
    expect(denied.status).toBe(401);
    await worker.fetch(makeRequest({ system: "eic", username: "Katie", oldPassword: "Katie", newPassword: "KatieNew1" }, undefined, "set-personal-password"), env);
    const res = await worker.fetch(new Request("https://myvault-api.example/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ALLOWED_ORIGIN, Authorization: "Bearer owner-token" },
      body: JSON.stringify({ action: "team-roster", payload: {} })
    }), env);
    expect(res.status).toBe(200);
    const body = await res.json();
    const katie = body.rows.find((r) => r.username === "Katie");
    expect(katie.password).toBe("KatieNew1");
    expect(katie.systems).toEqual(["eic"]);
    expect(body.rows.find((r) => r.username === "Anthony").kind).toBe("master");
    expect(body.rows.find((r) => r.username === "AUDITOR").access).toContain("Read-only");
  });

  it("gives one generic error for unknown usernames", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(makeRequest({ system: "eic", username: "Mallory" }), makeEnv());
    expect(response.status).toBe(400);
    expect(calls.send).toHaveLength(0);
  });

  it("returns 503 until the Gmail secrets are configured", async () => {
    const calls = stubFetch();
    const response = await worker.fetch(makeRequest({ system: "eic", username: "Alex" }), makeEnv({ gmail: false }));
    expect(response.status).toBe(503);
    expect(calls.token).toBe(0);
    expect((await response.json()).error).toContain("not activated");
  });

  it("rate-limits a second request within the cooldown", async () => {
    stubFetch();
    const env = makeEnv();
    const first = await worker.fetch(makeRequest({ system: "mpl", username: "Ada" }), env);
    expect(first.status).toBe(200);
    const second = await worker.fetch(makeRequest({ system: "mpl", username: "Ada" }), env);
    expect(second.status).toBe(429);
  });

  it("rejects disallowed origins", async () => {
    stubFetch();
    const response = await worker.fetch(makeRequest({ system: "eic", username: "Alex" }, "https://evil.example"), makeEnv());
    expect(response.status).toBe(403);
  });

  it("reports a Gmail send failure without leaking the password", async () => {
    stubFetch({ gmailStatus: 500 });
    const response = await worker.fetch(makeRequest({ system: "eic", username: "Alex" }), makeEnv());
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toContain("Alex");
  });
});
