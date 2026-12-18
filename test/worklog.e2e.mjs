// Work Log 工作日誌 — live browser end-to-end (Task 5, 2026-12-17 plan).
//
// Exercises the whole chain against LIVE services:
//   1. Auditor & Team Portal: reveal IDEAL access code (owner Worker action),
//      unlock, team login Ada/Ada inside the srcdoc iframe -> worklog-list
//      shows a login row for Ada/ideal today.
//   2. Close viewer (code kept in sessionStorage), re-open IDEAL -> the portal
//      bootstrap clears the session on load, so the login gate shows again;
//      logging in again produces a second login/resume row.
//   3. A data-key write burst inside the iframe goes through the injected
//      capture wrapper -> ONE coalesced save row with friendly store labels.
//   4. MyVault OS served locally (scratchpad serve-myvault.mjs, 127.0.0.1:8080)
//      with the owner token injected: #worklog renders the Ada rows, a note
//      added via the form appears, the "General notes" system option shows
//      only general notes (client-side filter), and a guest context sees the
//      bilingual sign-in note with no table and no worklog-list fetch.
//   5. Cleanup + ALL PASS / failure summary + exit code.
//
// Run:  GH_TOKEN=$(gh auth token) node test/worklog.e2e.mjs
// (GH_TOKEN falls back to `gh auth token` when not set.)

import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";

const require = createRequire(
  "C:/Users/User/AppData/Local/Temp/claude/c--Users-User-Desktop/d2908670-ec6d-4150-ac58-1cc197df4d2b/scratchpad/myvault-review/package.json",
);
const { chromium } = require("playwright-core");

const EXECUTABLE =
  "C:/Users/User/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe";
const SERVE_SCRIPT =
  "C:/Users/User/AppData/Local/Temp/claude/c--Users-User-Desktop/d2908670-ec6d-4150-ac58-1cc197df4d2b/scratchpad/myvault-review/serve-myvault.mjs";
const API = "https://myvault-api.anthonym-354.workers.dev";
const ORIGIN = "https://anthonymankaho.github.io";
const PORTAL = "https://anthonymankaho.github.io/auditor-portal/";
const LOCAL = "http://127.0.0.1:8080";

const GH_TOKEN =
  process.env.GH_TOKEN || execSync("gh auth token", { encoding: "utf8" }).trim();
if (!GH_TOKEN) {
  console.error("GH_TOKEN missing and `gh auth token` returned nothing.");
  process.exit(1);
}

const RUN_ID = Date.now();
const utcDay = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

let failures = 0;
const check = (cond, msg) => {
  if (cond) console.log("  OK: " + msg);
  else {
    console.error("  FAIL: " + msg);
    failures += 1;
  }
};

async function api(action, payload = {}) {
  const res = await fetch(API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + GH_TOKEN,
      Origin: ORIGIN,
    },
    body: JSON.stringify({ action, payload }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${action} -> ${res.status}: ${json.error || "?"}`);
  return json;
}

async function pollUntil(fn, timeoutMs, intervalMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

const systemFrame = (page) =>
  page.frames().find((f) => f.url().startsWith("about:srcdoc"));

async function loginAda(frame) {
  await frame.waitForSelector("#login-gate:not(.hidden)", { timeout: 180000 });
  await frame.fill("#login-username", "Ada");
  await frame.fill("#login-password", "Ada");
  await frame.evaluate(() => onLoginSubmit());
  await frame.waitForSelector("#session-bar:not(.hidden)", { timeout: 30000 });
}

const listToday = (extra = {}) =>
  api("worklog-list", { from: utcDay(), to: utcDay(), ...extra });

// KV list is eventually consistent (edge caches up to ~60 s), so a freshly
// written event can take a while to become listable. Poll generously.
const KV_VISIBILITY_TIMEOUT_MS = 150000;

// Never compare event ts against the local clock: the test machine's clock can
// drift, and Workers' Date.now() is pinned to the last I/O (Spectre mitigation),
// so event timestamps live in their own time domain. Instead, snapshot the max
// ts already present BEFORE an action and look for rows newer than that.
const maxTs = (rows) => rows.reduce((max, r) => Math.max(max, r.ts || 0), 0);

// Wait for a predicate over the rendered table, nudging the view's real
// Refresh button between attempts (a fetch fired immediately after a KV write
// can precede list visibility).
async function waitTable(page, predicate, arg, timeoutMs = KV_VISIBILITY_TIMEOUT_MS) {
  return pollUntil(
    async () => {
      const ok = await page
        .evaluate(predicate, arg)
        .catch(() => false);
      if (ok) return true;
      await page.click("#worklog-refresh").catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 4000));
      return false;
    },
    timeoutMs,
    0,
  );
}

let browser = null;
let server = null;

try {
  // ---- Phase 1: portal code session -> Ada login -> owner sees the row ----
  console.log("Phase 1: portal unlock + Ada login -> worklog login row");
  const reveal = await api("reveal-standalone-code", { system: "ideal" });
  check(typeof reveal.code === "string" && reveal.code.length >= 4, "IDEAL access code revealed (value not logged)");
  const { rows: preLoginRows } = await listToday({ system: "ideal", user: "Ada" });
  const loginBaselineTs = maxTs(preLoginRows);

  browser = await chromium.launch({ executablePath: EXECUTABLE });
  const page = await (await browser.newContext()).newPage();
  await page.goto(PORTAL, { waitUntil: "load", timeout: 60000 });
  await page.fill("#code-ideal", reveal.code);
  await page.click('[data-company="ideal"] .unlock-btn');
  await page.waitForSelector("#viewer:not([hidden])", { timeout: 30000 });
  await page.waitForSelector("#viewer-stage iframe", { timeout: 180000 });
  let frame = systemFrame(page);
  check(!!frame, "IDEAL srcdoc iframe created");
  await loginAda(frame);
  check(
    (await frame.textContent("#current-account-display")) === "Ada",
    "Ada signed in at the system gate",
  );

  const firstLogin = await pollUntil(async () => {
    const { rows } = await listToday({ system: "ideal", user: "Ada" });
    return (
      rows.find(
        (r) => r.kind === "login" && r.system === "ideal" && r.user === "Ada" && r.ts > loginBaselineTs,
      ) || null
    );
  }, KV_VISIBILITY_TIMEOUT_MS, 2000);
  check(!!firstLogin, "owner worklog-list shows today's Ada/ideal login row");

  // ---- Phase 2: close + re-open (code retained) -> second login/resume ----
  console.log("Phase 2: close viewer, re-open IDEAL -> second login/resume row");
  await page.click("#viewer-back");
  await page.waitForSelector("#viewer", { state: "hidden", timeout: 15000 });
  await page.click('[data-company="ideal"] .open-btn'); // code kept in sessionStorage
  await page.waitForSelector("#viewer:not([hidden])", { timeout: 30000 });
  await page.waitForSelector("#viewer-stage iframe", { timeout: 180000 });
  frame = systemFrame(page);
  check(!!frame, "IDEAL iframe created on re-open");
  // The portal bootstrap clears the stored session before the system runs,
  // so the login gate must show again (no auto-resume).
  await loginAda(frame);
  check(true, "re-open shows the login gate again; Ada signed in a second time");
  const secondLogin = await pollUntil(async () => {
    const { rows } = await listToday({ system: "ideal", user: "Ada" });
    return (
      rows.find(
        (r) =>
          (r.kind === "login" || r.kind === "resume") &&
          r.user === "Ada" &&
          r.ts > (firstLogin?.ts ?? loginBaselineTs),
      ) || null
    );
  }, KV_VISIBILITY_TIMEOUT_MS, 2000);
  check(!!secondLogin, "second login/resume row recorded for the re-open");

  // ---- Phase 3: data-key write burst -> ONE coalesced save row ----
  console.log("Phase 3: data save burst inside the iframe -> one coalesced save row");
  const { rows: preSaveRows } = await listToday({ system: "ideal", kind: "save" });
  const saveBaselineTs = maxTs(preSaveRows);
  // Writing data keys via the iframe's localStorage exercises the injected
  // capture wrapper (Storage.prototype.setItem patch) — the mechanism under
  // test. This browser context is throwaway; portal data never writes back.
  const originals = await frame.evaluate(() => ({
    journal: localStorage.getItem("ideal_acc_journal"),
    coa: localStorage.getItem("ideal_acc_coa"),
  }));
  await frame.evaluate((runId) => {
    localStorage.setItem("ideal_acc_journal", JSON.stringify({ e2e: "worklog-save", runId }));
    localStorage.setItem("ideal_acc_coa", JSON.stringify({ e2e: "worklog-save", runId }));
  }, RUN_ID);
  const saveRows = await pollUntil(async () => {
    const { rows } = await listToday({ system: "ideal", kind: "save" });
    const burst = rows.filter(
      (r) =>
        r.ts > saveBaselineTs &&
        (r.detail || "").includes("Journal 日記帳") &&
        (r.detail || "").includes("Chart of Accounts 科目表"),
    );
    return burst.length ? burst : null;
  }, KV_VISIBILITY_TIMEOUT_MS, 2000);
  check(!!saveRows, "save event captured from the iframe's storage wrapper");
  // Let any (incorrect) second flush surface, then assert coalescing held.
  // Re-list a few times: an edge cache can briefly regress between requests.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  let burstAfter = [];
  for (let attempt = 0; attempt < 4 && burstAfter.length === 0; attempt += 1) {
    const { rows: afterRows } = await listToday({ system: "ideal", kind: "save" });
    burstAfter = afterRows.filter(
      (r) =>
        r.ts > saveBaselineTs &&
        (r.detail || "").includes("Journal 日記帳") &&
        (r.detail || "").includes("Chart of Accounts 科目表"),
    );
    if (burstAfter.length === 0) await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  check(burstAfter.length === 1, `exactly ONE coalesced save row for the burst (got ${burstAfter.length})`);
  check(
    burstAfter.length === 1 && burstAfter[0].user === "Ada" && / · \d+ B$/.test(burstAfter[0].detail || ""),
    "save row: user Ada, friendly labels + total bytes detail",
  );
  // Restore whatever the fresh profile held before the test writes.
  await frame.evaluate((prev) => {
    if (prev.journal === null) localStorage.removeItem("ideal_acc_journal");
    else localStorage.setItem("ideal_acc_journal", prev.journal);
    if (prev.coa === null) localStorage.removeItem("ideal_acc_coa");
    else localStorage.setItem("ideal_acc_coa", prev.coa);
  }, originals);

  // ---- Phase 4: MyVault #worklog view (local serve, owner token injected) ----
  console.log("Phase 4: MyVault OS #worklog view — rows, note, general filter, guest gate");
  server = spawn(process.execPath, [SERVE_SCRIPT], { stdio: ["ignore", "pipe", "pipe"] });
  let serverUp = false;
  server.stdout.on("data", (chunk) => {
    if (String(chunk).includes("myvault on")) serverUp = true;
  });
  const started = await pollUntil(
    async () => {
      if (serverUp) return true;
      try {
        const res = await fetch(LOCAL + "/");
        return res.ok;
      } catch {
        return false;
      }
    },
    15000,
    500,
  );
  check(!!started, "local myvault-os server up on 127.0.0.1:8080");

  const ownerContext = await browser.newContext();
  await ownerContext.addInitScript((token) => {
    try {
      localStorage.setItem("myvault_token", token);
    } catch {}
  }, GH_TOKEN);
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(LOCAL + "/#worklog", { waitUntil: "load", timeout: 60000 });
  await ownerPage.waitForSelector("#worklog-table tbody tr", { timeout: 90000 });
  check(true, "#worklog renders the event table");

  const navOk = await ownerPage.evaluate(() => {
    const link = document.querySelector('.nav-link[data-view="worklog"]');
    return (
      !!link &&
      link.previousElementSibling?.dataset.view === "accounting" &&
      link.textContent.includes("Work Log") &&
      link.textContent.includes("工作日誌")
    );
  });
  check(navOk, "nav item 'Work Log 工作日誌' sits right after Accounting System");

  const adaRowOk = await ownerPage.evaluate(() =>
    [...document.querySelectorAll("#worklog-table tbody tr")].some(
      (tr) =>
        tr.textContent.includes("Ada") &&
        tr.textContent.includes("IDEAL") &&
        tr.textContent.includes("登入"),
    ),
  );
  check(adaRowOk, "table includes the Ada/IDEAL login rows from phases 1-2");

  const noteText = `e2e worklog note ${RUN_ID}`;
  await ownerPage.fill("#worklog-note-text", noteText);
  await ownerPage.click("#worklog-note-add");
  const noteVisible = await waitTable(
    ownerPage,
    (text) => document.querySelector("#worklog-table")?.textContent.includes(text) || false,
    noteText,
  );
  check(!!noteVisible, "note added via the form appears in the table");

  await ownerPage.selectOption("#worklog-system", "__general__");
  const generalOk = await waitTable(
    ownerPage,
    (text) => {
      const table = document.querySelector("#worklog-table");
      const rows = [...document.querySelectorAll("#worklog-table tbody tr")];
      return (
        !!table &&
        rows.length > 0 &&
        rows.every(
          (tr) =>
            tr.children[2].textContent.includes("General") &&
            tr.children[3].textContent.includes("備註"),
        ) &&
        table.textContent.includes(text) &&
        !table.textContent.includes("登入")
      );
    },
    noteText,
  );
  check(!!generalOk, "'General notes 一般備註' option shows only general notes (client-side filter)");

  const guestContext = await browser.newContext(); // no token injected
  const guestPage = await guestContext.newPage();
  let guestWorklogCalls = 0;
  guestPage.on("request", (req) => {
    if (req.url() === API && (req.postData() || "").includes("worklog-list")) guestWorklogCalls += 1;
  });
  await guestPage.goto(LOCAL + "/#worklog", { waitUntil: "load", timeout: 60000 });
  await guestPage.waitForSelector('section[aria-label="Work log sign-in"]', { timeout: 60000 });
  const guestGate = await guestPage.evaluate(() => ({
    signInNote: !!document.querySelector('section[aria-label="Work log sign-in"]'),
    bilingual: document.querySelector('section[aria-label="Work log sign-in"]')?.textContent.includes("登入"),
    table: !!document.querySelector("#worklog-table"),
    controls: !!document.querySelector("#worklog-refresh"),
  }));
  check(guestGate.signInNote && guestGate.bilingual, "guest sees the bilingual sign-in note");
  check(!guestGate.table && !guestGate.controls, "guest sees no table and no controls");
  await new Promise((resolve) => setTimeout(resolve, 2000));
  check(guestWorklogCalls === 0, "guest context made no worklog-list fetch");
} catch (err) {
  console.error("EXCEPTION: " + (err && err.stack ? err.stack : err));
  failures += 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill();
}

console.log(failures === 0 ? "\nWORKLOG E2E: ALL PASS" : `\nWORKLOG E2E: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);