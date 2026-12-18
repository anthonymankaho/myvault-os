// Work Log 工作日誌 — live browser end-to-end (Task 5, 2026-12-17 plan).
//
// Exercises the whole chain against LIVE services:
//   1. Auditor & Team Portal: reveal IDEAL access code (owner Worker action),
//      unlock, team login Ada/Ada inside the srcdoc iframe -> worklog-list
//      shows a login row for Ada/ideal today.
//   2. Close viewer (code kept in sessionStorage), re-open IDEAL -> the portal
//      bootstrap clears the session on load, so the login gate shows again;
//      logging in again produces a second login/resume row.
//   3. Open the Accounting module tile inside IDEAL (a NESTED srcdoc realm the
//      capture bootstrap must patch), stage a balanced manual voucher through
//      the Journal tab UI, then burst a CoA note edit + "Post balanced
//      vouchers" inside one coalescing window -> ONE coalesced save row with
//      friendly store labels, written from the module realm's own Storage.
//   4. MyVault OS served locally (test/serve-myvault.mjs, 127.0.0.1:8080)
//      with the owner token injected: #worklog renders the Ada rows, a note
//      added via the form appears, the "General notes" system option shows
//      only general notes (client-side filter), and a guest context sees the
//      bilingual sign-in note with no table and no worklog-list fetch.
//   5. In-script cleanup: every production WORKLOG KV row this run creates
//      (Ada/ideal login/save events AND the owner note) is deleted via
//      `wrangler kv key delete --remote` and verified gone, then the
//      ALL PASS / failure summary + exit code.
//
// Setup (once, from the repo root):  cd worker && npm install
//   (playwright-core is a pinned devDependency in worker/package.json; the
//   require below anchors at worker/package.json, so no scratchpad is needed.)
// Run (repo root, Git Bash):  GH_TOKEN=$(gh auth token) node test/worklog.e2e.mjs
//   (GH_TOKEN falls back to `gh auth token` when not set.)
// Chromium executable: defaults to the ms-playwright chromium-1243 install;
//   override with WORKLOG_CHROMIUM=<full path to chrome.exe>.
// Cleanup uses wrangler from worker/ (OAuth login must already be configured)
//   and the WORKLOG namespace id read from worker/wrangler.jsonc.

import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../worker/package.json", import.meta.url));
const { chromium } = require("playwright-core");

const EXECUTABLE =
  process.env.WORKLOG_CHROMIUM ||
  "C:/Users/User/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe";
const SERVE_SCRIPT = fileURLToPath(new URL("./serve-myvault.mjs", import.meta.url));
const WORKER_DIR = fileURLToPath(new URL("../worker", import.meta.url));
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
const NOTE_TEXT = `e2e worklog note ${RUN_ID}`;
const utcDay = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

// ---- Production KV cleanup helpers (wrangler, remote WORKLOG namespace) ----
// The namespace id is read from worker/wrangler.jsonc (binding WORKLOG).
const WORKLOG_NAMESPACE_ID = (() => {
  const config = readFileSync(
    fileURLToPath(new URL("../worker/wrangler.jsonc", import.meta.url)),
    "utf8",
  );
  const match = /"binding":\s*"WORKLOG",\s*"id":\s*"([a-f0-9]+)"/.exec(config);
  if (!match) throw new Error("WORKLOG binding id not found in worker/wrangler.jsonc");
  return match[1];
})();
const wrangler = (args) =>
  execSync(`npx wrangler ${args}`, {
    cwd: WORKER_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
// Watch yesterday/today/tomorrow (UTC) so a run crossing midnight is covered.
const WATCH_DAYS = [utcDay(-1), utcDay(), utcDay(1)];
const kvListDay = (day) => {
  const out = wrangler(
    `kv key list --remote --namespace-id ${WORKLOG_NAMESPACE_ID} --prefix wl:${day.replace(/-/g, "")}:`,
  );
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  return JSON.parse(out.slice(start, end + 1)).map((entry) => entry.name);
};
const snapshotKeys = () => new Set(WATCH_DAYS.flatMap(kvListDay));
const kvGetJson = (key) => {
  try {
    const out = wrangler(`kv key get "${key}" --remote --namespace-id ${WORKLOG_NAMESPACE_ID}`);
    const start = out.indexOf("{");
    const end = out.lastIndexOf("}");
    return start === -1 || end <= start ? null : JSON.parse(out.slice(start, end + 1));
  } catch {
    return null;
  }
};
// A row belongs to THIS run iff it is an Ada/ideal event (phases 1-3 use only
// the throwaway Ada portal account) or the run's uniquely-tagged owner note.
// Anything else that appeared mid-run (genuine activity) is left untouched.
const isRunRow = (value) =>
  !!value &&
  ((value.user === "Ada" && value.system === "ideal") ||
    (value.kind === "note" && String(value.detail || "").includes(NOTE_TEXT)));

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

// Delete every production row this run created, then verify the keys are gone.
// The note is the run's LAST write, so once it is listable and deleted, all
// earlier rows have surfaced too; otherwise poll to the KV visibility deadline.
async function cleanupProductionRows(beforeKeys) {
  console.log("Cleanup: deleting production WORKLOG KV rows created by this run");
  const deleted = new Set();
  const kept = new Set();
  const deadline = Date.now() + KV_VISIBILITY_TIMEOUT_MS;
  let noteSeen = false;
  for (;;) {
    let fresh = [];
    try {
      fresh = [...snapshotKeys()].filter(
        (key) => !beforeKeys.has(key) && !deleted.has(key) && !kept.has(key),
      );
    } catch (err) {
      console.error("  cleanup list failed: " + (err.message || err));
    }
    for (const key of fresh) {
      const value = kvGetJson(key);
      if (!isRunRow(value)) {
        kept.add(key);
        console.log("  kept unrelated new key " + key);
        continue;
      }
      try {
        wrangler(`kv key delete "${key}" --remote --namespace-id ${WORKLOG_NAMESPACE_ID}`);
        deleted.add(key);
        console.log(`  deleted ${key} (${value.kind}/${value.system || "general"})`);
        if (value.kind === "note" && String(value.detail || "").includes(NOTE_TEXT)) noteSeen = true;
      } catch (err) {
        check(false, `cleanup delete failed for ${key}: ${err.message || err}`);
      }
    }
    if (noteSeen || Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  // KV list can lag briefly after a delete; poll until the keys are gone.
  let remaining = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      remaining = [...snapshotKeys()].filter((key) => deleted.has(key));
    } catch (err) {
      console.error("  cleanup verify list failed: " + (err.message || err));
      remaining = [...deleted]; // treat as unverified; retry
    }
    if (remaining.length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  console.log(`  cleanup total: ${deleted.size} run row(s) deleted`);
  check(
    remaining.length === 0,
    "deleted keys verified gone from WORKLOG KV" +
      (remaining.length ? ` (still present: ${remaining.join(", ")})` : ""),
  );
}

let browser = null;
let server = null;
let beforeKeys = null;

try {
  // Snapshot the production keys BEFORE any write so cleanup can diff exactly
  // what this run created (login/save rows AND the note).
  beforeKeys = snapshotKeys();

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

  // ---- Phase 3: REAL module-tile UI save in the NESTED realm -> ONE save row ----
  // Open the Accounting tile in the IDEAL hub: the hub decodes the built-in
  // payload into #frame-accounting's srcdoc, a nested realm with its OWN
  // Storage.prototype that the capture bootstrap must patch (frame load +
  // MutationObserver path). Every write below happens through that module's
  // real UI handlers (addDraftLine / draftEdit / coaEdit / postDrafts), never
  // a direct localStorage call from the test.
  console.log("Phase 3: Accounting module-tile UI save in the nested realm -> one coalesced save row");
  await frame.click("#tile-accounting");
  const moduleFrame = await pollUntil(async () => {
    for (const f of frame.childFrames()) {
      if (await f.$(".tabs button[data-tab='journal']").catch(() => null)) return f;
    }
    return null;
  }, 60000, 500);
  check(!!moduleFrame, "Accounting tile opened the nested module iframe");
  if (!moduleFrame) throw new Error("Accounting module frame never became ready");
  // The patch lands on the module's frame load event, just after its scripts
  // run; poll briefly so the check does not race the load event.
  const realmPatched = await pollUntil(
    () => moduleFrame.evaluate(() => window.__wlPatched === true).catch(() => false),
    15000,
    250,
  );
  check(realmPatched, "capture bootstrap patched the nested module realm's Storage.prototype");

  // The module re-renders its tables inside every onchange handler, so each
  // typed value is committed with an explicit blur (fires the native change
  // handler) before the next element is touched — no detached-node races.
  const typeAndCommit = async (locator, value) => {
    await locator.fill(value);
    await locator.evaluate((el) => el.blur());
  };

  // Stage a balanced manual voucher through the Journal tab UI: Dr 5300 Audit
  // Fee 100 / Cr 1110 HSBC CA 100, dated the current period end. These draft
  // writes are real saves too; let their (Journal-only) flush fire BEFORE the
  // burst baseline so the burst window holds only the final two actions.
  const postedBefore = Number(
    ((await moduleFrame.textContent("#jn-posted-count")) || "").match(/(\d+) in total/)?.[1] ?? NaN,
  );
  await moduleFrame.click("button[onclick='addDraftLine()']");
  const draftRow = (i) => moduleFrame.locator("#jn-drafts tbody tr:not(.section)").nth(i);
  await typeAndCommit(draftRow(0).locator("td:nth-child(3) input"), "5300");
  await typeAndCommit(draftRow(0).locator("td:nth-child(6) input"), "100");
  await moduleFrame.click("#jn-drafts tr.section button[onclick^='addDraftLine']"); // + line, same batch
  await typeAndCommit(draftRow(1).locator("td:nth-child(3) input"), "1110");
  await typeAndCommit(draftRow(1).locator("td:nth-child(7) input"), "100");
  await new Promise((resolve) => setTimeout(resolve, 3000)); // staging flush (2 s window) fires

  const { rows: preSaveRows } = await listToday({ system: "ideal", kind: "save" });
  const saveBaselineTs = maxTs(preSaveRows);

  // The burst, inside ONE 2 s coalescing window: a CoA note edit (acc_coa)
  // immediately followed by Post balanced vouchers (acc_journal + acc_meta).
  // The notes blur fires coaEdit; the Post click fires postDrafts. The two
  // burst clicks use force:true so they skip Playwright's ~1 s actionability
  // waits — otherwise the CoA-write -> Post-write gap exceeds the 2 s window
  // and the two stores flush as separate rows instead of one coalesced row.
  await moduleFrame.click(".tabs button[data-tab='coa']");
  await typeAndCommit(
    moduleFrame.locator("#coa-list input[onchange=\"coaEdit(0,'notes',this.value)\"]"),
    `e2e worklog ${RUN_ID}`,
  );
  await moduleFrame.click(".tabs button[data-tab='journal']", { force: true });
  await moduleFrame.click("button[onclick='postDrafts()']", { force: true }); // writes acc_journal + acc_meta
  const postedAfter = Number(
    ((await moduleFrame.textContent("#jn-posted-count")) || "").match(/(\d+) in total/)?.[1] ?? NaN,
  );
  check(
    Number.isFinite(postedBefore) && postedAfter === postedBefore + 2,
    `balanced voucher posted through the module UI (${postedBefore} -> ${postedAfter} posted lines)`,
  );
  check(
    ((await moduleFrame.textContent("#jn-drafts")) || "").includes("No draft lines"),
    "Journal tab shows no drafts left after posting",
  );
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
  check(!!saveRows, "save event captured from the nested module realm's storage wrapper");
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
  // No restore needed: this browser context is throwaway (closed below) and
  // portal data never writes back to the repos. Skipping the restore also
  // avoids one more production save row.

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

  const noteText = NOTE_TEXT;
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
  if (beforeKeys) {
    try {
      await cleanupProductionRows(beforeKeys);
    } catch (err) {
      console.error("CLEANUP EXCEPTION: " + (err && err.stack ? err.stack : err));
      failures += 1;
    }
  }
}

console.log(failures === 0 ? "\nWORKLOG E2E: ALL PASS" : `\nWORKLOG E2E: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);