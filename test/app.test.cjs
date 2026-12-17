const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(
  require("node:path").join(__dirname, "../app.js"),
  "utf8",
);

function workspace() {
  const storage = new Map();
  const elements = new Map();
  const context = vm.createContext({
    console,
    URL,
    crypto,
    structuredClone,
    window: {
      location: {
        origin: "https://anthonymankaho.github.io",
        pathname: "/myvault-os/",
      },
    },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    document: {
      querySelector: (key) => {
        if (!elements.has(key))
          elements.set(key, { dataset: {}, classList: { toggle() {} } });
        return elements.get(key);
      },
    },
  });
  vm.runInContext(
    source.slice(
      0,
      source.indexOf('document.querySelectorAll(".nav-link").forEach((link)'),
    ),
    context,
  );
  vm.runInContext(
    "render = () => {}; state.vault = structuredClone(DEFAULT_VAULT);",
    context,
  );
  return {
    context,
    storage,
    elements,
    run: (code) => vm.runInContext(code, context),
  };
}

test("pending changes survive cache writes and clear when a remote vault is applied", () => {
  const w = workspace();
  w.run('state.vault.projects.push({ name: "Local" }); markDirty();');
  assert.equal(w.storage.get("myvault_pending_changes"), "1");
  assert.equal(
    JSON.parse(w.storage.get("myvault_cache")).projects[0].name,
    "Local",
  );
  w.run('applyVault({ projects: [{name: "Remote"}] });');
  assert.equal(w.storage.get("myvault_pending_changes"), "0");
});

test("a background refresh never overwrites pending local edits", async () => {
  const w = workspace();
  w.run('call = () => { throw Error("must not call"); }; markDirty();');
  await w.run("loadVault({silent:true})");
  assert.equal(w.run("state.dirty"), true);
  assert.match(w.elements.get("#status").textContent, /Local changes/);
});

test("edits made while a load is in flight take priority over its response", async () => {
  const w = workspace();
  w.run(
    "let complete; call = () => new Promise(resolve => { complete = resolve; });",
  );
  const pending = w.run("loadVault()");
  w.run(
    'state.vault.projects.push({name: "Keep me"}); markDirty(); complete({vault:{projects:[]}});',
  );
  await pending;
  assert.equal(w.run("state.vault.projects[0].name"), "Keep me");
  assert.equal(w.run("state.dirty"), true);
});

test("saving sends a snapshot and leaves edits made during the request pending", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run(
    'let complete; let sent; call = (action, payload) => { sent = payload.vault; return new Promise(resolve => {complete = resolve;}); }; state.vault.projects.push({name: "Before"}); markDirty();',
  );
  const pending = w.run("saveVault()");
  w.run('state.vault.projects[0].name = "After"; markDirty();');
  assert.equal(w.run("sent.projects[0].name"), "Before");
  w.run("complete({});");
  await pending;
  assert.equal(w.run("state.dirty"), true);
  assert.equal(w.run("state.saving"), false);
  assert.equal(w.elements.get("#save-button").disabled, false);
});

test("a failed save keeps data and re-enables retry", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run('call = async () => { throw Error("Offline"); }; markDirty();');
  await w.run("saveVault()");
  assert.equal(w.run("state.dirty"), true);
  assert.equal(w.run("state.saving"), false);
  assert.equal(w.elements.get("#save-button").disabled, false);
  assert.equal(w.storage.get("myvault_pending_changes"), "1");
});

test("a successful save clears pending state", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run("call = async () => ({}); markDirty();");
  await w.run("saveVault()");
  assert.equal(w.run("state.dirty"), false);
  assert.equal(w.storage.get("myvault_pending_changes"), "0");
});

test("signed-out changes stay local and do not call the remote API", async () => {
  const w = workspace();
  w.run('call = () => { throw Error("must not call"); }; markDirty();');
  await w.run("saveVault()");
  assert.equal(w.run("state.dirty"), true);
  assert.equal(w.elements.get("#save-button").disabled, true);
});

test("a signed-in edit waits about two seconds, then saves and shows GitHub as connected", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  let calls = 0;
  let timer = null;
  w.context.setTimeout = (fn, delay) => {
    timer = { fn, delay };
    return 7;
  };
  w.context.clearTimeout = () => {
    timer = null;
  };
  w.context.calls = 0;
  w.run(`
    state.remoteSha = "base";
    call = async (action, payload) => {
      calls += 1;
      assertPayload = payload;
      return { sha: "saved-sha" };
    };
  `);
  w.context.calls = calls;
  w.run("markDirty();");
  assert.equal(timer.delay, 1800);
  assert.equal(w.run("calls"), 0);
  await timer.fn();
  assert.equal(w.run("calls"), 1);
  assert.equal(w.run("assertPayload.expectedSha"), "base");
  assert.equal(w.run("assertPayload.force"), undefined);
  assert.equal(w.run("state.dirty"), false);
  assert.equal(w.run("state.remoteSha"), "saved-sha");
  assert.equal(w.storage.get("myvault_remote_sha"), "saved-sha");
  assert.equal(w.elements.get("#sync-indicator").textContent, "Connected to GitHub");
});

test("Save changes sends the current snapshot immediately and cancels the debounce", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  let timer = { id: 1 };
  w.context.setTimeout = () => 1;
  w.context.clearTimeout = () => {
    timer = null;
  };
  w.run(`
    state.remoteSha = "base";
    call = async () => ({ sha: "now" });
    markDirty();
  `);
  assert.ok(timer);
  await w.run("saveVault()");
  assert.equal(timer, null);
  assert.equal(w.run("state.dirty"), false);
  assert.equal(w.run("state.remoteSha"), "now");
});

test("an unchanged remote SHA does not re-render, and a new SHA updates tasks", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.context.rendered = 0;
  w.run(`
    render = () => { rendered += 1; };
    state.remoteSha = "same";
    state.dirty = false;
    state.vault = normalizeVault({ tasks: [{ id: "a", description: "one", planningMonth: "2026-12", company: "MPL", scheduledDate: "2026-12-01", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }] });
    call = async () => ({ sha: "same", vault: { tasks: [{ id: "a", description: "changed", planningMonth: "2026-12", company: "MPL", scheduledDate: "2026-12-01", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }] } });
  `);
  await w.run("loadVault({ silent: true })");
  assert.equal(w.run("rendered"), 0);
  assert.equal(w.run("state.vault.tasks[0].description"), "one");
  w.run(`
    rendered = 0;
    call = async () => ({ sha: "next", vault: { tasks: [
      { id: "a", description: "one", planningMonth: "2026-12", company: "MPL", scheduledDate: "2026-12-01", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
      { id: "b", description: "two", planningMonth: "2026-12", company: "GPL", scheduledDate: "2026-12-02", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }
    ] } });
  `);
  await w.run("loadVault({ silent: true })");
  assert.equal(w.run("rendered"), 1);
  assert.equal(w.run("state.vault.tasks.length"), 2);
  assert.equal(w.run("state.remoteSha"), "next");
});

test("auto refresh is throttled and skipped while the tab is hidden or the vault is dirty", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.context.loads = 0;
  w.context.document.visibilityState = "visible";
  w.run(`
    state.dirty = false;
    state.remoteSha = "same";
    state.lastAutoRefreshAt = 0;
    call = async () => { loads += 1; return { sha: "same", vault: state.vault }; };
  `);
  await w.run("requestAutoRefresh()");
  assert.equal(w.run("loads"), 1);
  await w.run("requestAutoRefresh()");
  assert.equal(w.run("loads"), 1);
  w.run("state.lastAutoRefreshAt = 0; state.dirty = true;");
  await w.run("requestAutoRefresh()");
  assert.equal(w.run("loads"), 1);
  w.run("state.dirty = false; document.visibilityState = 'hidden';");
  await w.run("requestAutoRefresh()");
  assert.equal(w.run("loads"), 1);
  assert.equal(w.run("AUTO_REFRESH_INTERVAL_MS"), 60000);
});

test("a conflict does not upload local edits, and overwrite sends force", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run(`
    state.remoteSha = "base";
    state.vault.projects.push({ name: "Local edit" });
    sent = null;
    call = async (action, payload) => {
      sent = payload;
      const error = new Error("The vault on GitHub has newer changes.");
      error.status = 409;
      error.code = "conflict";
      throw error;
    };
    markDirty();
  `);
  await w.run("saveVault()");
  assert.equal(w.run("state.dirty"), true);
  assert.equal(w.run("state.conflict"), true);
  assert.equal(w.run("sent.force"), undefined);
  assert.equal(w.run("sent.expectedSha"), "base");
  assert.equal(w.run("state.vault.projects.at(-1).name"), "Local edit");
  assert.equal(w.elements.get("#sync-conflict").hidden, false);
  w.run(`
    call = async (action, payload) => { sent = payload; return { sha: "forced" }; };
  `);
  await w.run("saveVault({ force: true })");
  assert.equal(w.run("sent.force"), true);
  assert.equal(w.run("state.dirty"), false);
  assert.equal(w.run("state.conflict"), false);
  assert.equal(w.run("state.remoteSha"), "forced");
  assert.equal(w.elements.get("#sync-indicator").textContent, "Connected to GitHub");
});

test("a dirty boot checks GitHub and warns when the remote SHA moved", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run(`
    state.remoteSha = "base";
    state.dirty = true;
    state.vault = normalizeVault({ tasks: [{ id: "local", description: "local only", planningMonth: "2026-12", company: "MPL", scheduledDate: "2026-12-01", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }] });
    call = async () => ({ sha: "remote", vault: { tasks: [{ id: "remote", description: "from github", planningMonth: "2026-12", company: "GPL", scheduledDate: "2026-12-03", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }] } });
  `);
  await w.run("probeDirtyRemote()");
  assert.equal(w.run("state.conflict"), true);
  assert.equal(w.run("state.dirty"), true);
  assert.equal(w.run("state.vault.tasks[0].description"), "local only");
  assert.equal(w.elements.get("#sync-conflict").hidden, false);
});

test("a dirty boot uploads when the remote SHA is still the loaded baseline", async () => {
  const w = workspace();
  w.storage.set("myvault_token", "test-only");
  w.run(`
    state.remoteSha = "base";
    state.dirty = true;
    state.vault = normalizeVault({ tasks: [{ id: "local", description: "local only", planningMonth: "2026-12", company: "MPL", scheduledDate: "2026-12-01", status: "Not Started", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" }] });
    call = async (action, payload) => {
      if (action === "load") return { sha: "base", vault: { tasks: [] } };
      return { sha: "after", created: false };
    };
  `);
  await w.run("probeDirtyRemote()");
  assert.equal(w.run("state.conflict"), false);
  assert.equal(w.run("state.dirty"), false);
  assert.equal(w.run("state.remoteSha"), "after");
  assert.equal(w.elements.get("#sync-indicator").textContent, "Connected to GitHub");
});

test("imported metadata and custom statuses are preserved", () => {
  const w = workspace();
  assert.equal(
    w.run(
      'normalizeVault({projects:[{name:"Imported",sourcePath:"a.md",links:["b"]}]}).projects[0].sourcePath',
    ),
    "a.md",
  );
  assert.match(
    w.run('fieldHtml(COLLECTIONS.projects.fields[1], {status:"In progress"})'),
    /value="In progress" selected/,
  );
  assert.equal(w.run("validateVaultJson('{\"meta\":null}').ok"), false);
});

test("record links allow only http and https", () => {
  const w = workspace();
  assert.equal(w.run('safeUrl("javascript:alert(1)")'), "");
  assert.equal(w.run('safeUrl("https://example.com")'), "https://example.com/");
  assert.equal(w.run('safeUrl("data:text/html,test")'), "");
});

test("recurring text shift replaces month tokens but not embedded dates", () => {
  const w = workspace();
  assert.equal(
    w.run('shiftRecurringText("8A, SOFTMARK DEBIT NOTE 11/2026", "2026-11", "2026-12")'),
    "8A, SOFTMARK DEBIT NOTE 12/2026",
  );
  assert.equal(
    w.run('shiftRecurringText("MPL · 2026-11", "2026-11", "2026-12")'),
    "MPL · 2026-12",
  );
  assert.equal(
    w.run('shiftRecurringText("issued 2026-11-02", "2026-11", "2026-12")'),
    "issued 2026-11-02",
  );
  assert.equal(
    w.run('shiftRecurringText("per NOV2026 sheet", "2026-11", "2026-12")'),
    "per DEC 2026 sheet",
  );
  assert.equal(
    w.run('shiftRecurringText("DEBIT NOTE 12/2026", "2026-12", "2027-01")'),
    "DEBIT NOTE 01/2027",
  );
  assert.equal(
    w.run('shiftRecurringText("no tokens here", "2026-11", "2026-12")'),
    "no tokens here",
  );
});

test("nextHkWorkday skips weekends and Hong Kong public holidays", () => {
  const w = workspace();
  assert.equal(w.run('nextHkWorkday("2026-11-02")'), "2026-11-02"); // Monday
  assert.equal(w.run('nextHkWorkday("2026-11-07")'), "2026-11-09"); // Saturday -> Monday
  assert.equal(w.run('nextHkWorkday("2026-02-16")'), "2026-02-16"); // Monday, Lunar New Year's Eve is not a HK holiday
  assert.equal(w.run('nextHkWorkday("2026-02-17")'), "2026-02-20"); // Lunar New Year's Day rolls to Friday
  assert.equal(w.run('nextHkWorkday("2026-04-02")'), "2026-04-02"); // Thursday, workday
  assert.equal(w.run('nextHkWorkday("2026-04-03")'), "2026-04-08"); // Good Friday + Easter cluster
  assert.equal(w.run('nextHkWorkday("2026-10-17")'), "2026-10-20"); // Chung Yeung Sunday + Monday holiday
  assert.equal(w.run('nextHkWorkday("2027-02-06")'), "2027-02-10"); // Lunar New Year 2027
});

test("recurring target month only near a month boundary", () => {
  const w = workspace();
  assert.equal(w.run('recurringTargetMonth("2026-11-15")'), "");
  assert.equal(w.run('recurringTargetMonth("2026-11-29")'), "2026-12"); // 2nd-to-last day
  assert.equal(w.run('recurringTargetMonth("2026-11-30")'), "2026-12"); // month-end day
  assert.equal(w.run('recurringTargetMonth("2026-12-01")'), "2026-12"); // grace day
  assert.equal(w.run('recurringTargetMonth("2026-12-03")'), "2026-12"); // grace day
  assert.equal(w.run('recurringTargetMonth("2026-12-04")'), "");
  assert.equal(w.run('recurringTargetMonth("2027-01-31")'), "2027-02"); // January rollover
});

test("auto-generation creates next-month instances once and chains", () => {
  const w = workspace();
  w.run(`
    state.vault.tasks = [normalizeTask({
      id: "t-nov", planningMonth: "2026-11", company: "SOFTMARK",
      description: "8A, SOFTMARK DEBIT NOTE 11/2026", scheduledDate: "2026-11-02",
      status: "Not Started", recurring: true,
      createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
    }), normalizeTask({
      id: "t-once", planningMonth: "2026-11", company: "MPL",
      description: "one-off job 2026-11", scheduledDate: "2026-11-05",
      status: "Not Started", recurring: false,
      createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
    })];
  `);
  const first = w.run('autoGenerateRecurringTasks("2026-11-30").map((task) => task.id)');
  assert.equal(first.length, 1);
  const created = w.run('state.vault.tasks.find((task) => task.planningMonth === "2026-12")');
  assert.equal(created.description, "8A, SOFTMARK DEBIT NOTE 12/2026");
  assert.equal(created.scheduledDate, "2026-12-02"); // anchor day 2, Wednesday workday
  assert.equal(created.status, "Not Started");
  assert.equal(created.recurring, true);
  assert.equal(created.carriedFromTaskId, "t-nov");
  assert.equal(w.run("state.vault.tasks.length"), 3);
  // Re-running in the grace window must not duplicate.
  assert.equal(w.run('autoGenerateRecurringTasks("2026-12-01").length'), 0);
  assert.equal(w.run("state.vault.tasks.length"), 3);
  // Next month-end chains from the December instance.
  const second = w.run('autoGenerateRecurringTasks("2026-12-31").map((task) => task.id)');
  assert.equal(second.length, 1);
  const jan = w.run('state.vault.tasks.find((task) => task.planningMonth === "2027-01")');
  assert.equal(jan.description, "8A, SOFTMARK DEBIT NOTE 01/2027");
  assert.equal(jan.scheduledDate, "2027-01-04"); // Jan 2-3 weekend; Jan 4 Monday
  assert.equal(jan.carriedFromTaskId, created.id);
  assert.equal(w.run("state.vault.tasks.length"), 4);
});

test("auto-generation rolls anchor days past holidays and clamps short months", () => {
  const w = workspace();
  w.run(`
    state.vault.tasks = [normalizeTask({
      id: "t-a", planningMonth: "2026-12", company: "SOFTMARK",
      description: "debit note 12/2026", scheduledDate: "2026-12-06",
      status: "Not Started", recurring: true,
      createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
    })];
  `);
  // Anchor day 6 lands on a plain Wednesday in January 2027.
  const jan = w.run('autoGenerateRecurringTasks("2026-12-31")');
  assert.equal(jan.length, 1);
  assert.equal(jan[0].scheduledDate, "2027-01-06");
  w.run(`
    state.vault.tasks.push(normalizeTask({
      id: "t-b", planningMonth: "2026-12", company: "MPL",
      description: "monthly report 2026-12", scheduledDate: "2026-12-31",
      status: "Not Started", recurring: true,
      createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
    }));
  `);
  // January month-end: anchor 6 hits the Feb 2027 Lunar New Year cluster; anchor 31 clamps in February.
  const feb = w.run('autoGenerateRecurringTasks("2027-01-31")');
  assert.equal(feb.length, 2);
  const byCompany = Object.fromEntries(feb.map((task) => [task.company, task]));
  assert.equal(byCompany.SOFTMARK.scheduledDate, "2027-02-10"); // Feb 6 Sat, 7 Sun, 8-9 LNY -> Wed
  assert.equal(byCompany.MPL.planningMonth, "2027-02");
  assert.equal(byCompany.MPL.scheduledDate, "2027-03-01"); // day 31 clamps to Feb 28 (Sun) -> Mon
});

test("auto-generation does nothing outside the window", () => {
  const w = workspace();
  w.run(`
    state.vault.tasks = [normalizeTask({
      id: "t-x", planningMonth: "2026-11", company: "SOFTMARK",
      description: "debit note 11/2026", scheduledDate: "2026-11-02",
      status: "Not Started", recurring: true,
      createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
    })];
  `);
  assert.equal(w.run('autoGenerateRecurringTasks("2026-11-15").length'), 0);
  assert.equal(w.run("state.vault.tasks.length"), 1);
});

test("OAuth redirect_uri is canonical regardless of index.html or trailing slash", () => {
  const w = workspace();
  const canonical = "https://anthonymankaho.github.io/myvault-os/";
  for (const pathname of ["/myvault-os/", "/myvault-os/index.html", "/myvault-os"]) {
    w.context.window.location.pathname = pathname;
    assert.equal(w.run("oauthRedirectUri()"), canonical, `pathname ${pathname}`);
  }
});

test("reports collection is wired into views, normalize and validate", () => {
  const w = workspace();
  assert.equal(w.run("COLLECTIONS.reports.title"), "Report");
  assert.equal(w.run("VIEWS.reports.title"), "Report");
  assert.equal(w.run("COLLECTIONS.reports.fields[0].key"), "name");
  assert.equal(w.run("COLLECTIONS.reports.fields[0].required"), true);
  const v = w.run(
    'normalizeVault({ reports: [{ name: "MTC Sales 2026-11", company: "MTC" }] })',
  );
  assert.equal(v.reports.length, 1);
  assert.equal(v.reports[0].company, "MTC");
  assert.equal(w.run("normalizeVault({}).reports.length"), 0);
  assert.equal(w.run("validateVaultJson(JSON.stringify({ reports: [] })).ok"), true);
  assert.equal(w.run('validateVaultJson(JSON.stringify({ reports: "x" })).ok'), false);
});

test("reports filter by company while projects/skills filters are unchanged", () => {
  const w = workspace();
  w.run(`
    state.vault.reports = [
      { name: "GPL close", company: "GPL", status: "Final" },
      { name: "MTC sales", company: "MTC", status: "Draft" },
    ];
    ui.filters.reports = "MTC";
  `);
  assert.equal(
    w.run('JSON.stringify(filteredItems("reports").map(({ item }) => item.name))'),
    '["MTC sales"]',
  );
  w.run(`
    state.vault.projects = [{ name: "A", status: "Active" }, { name: "B", status: "Done" }];
    ui.filters.projects = "Active";
    state.vault.skills = [{ name: "X", level: "Expert" }, { name: "Y", level: "Beginner" }];
    ui.filters.skills = "Expert";
  `);
  assert.equal(
    w.run('JSON.stringify(filteredItems("projects").map(({ item }) => item.name))'),
    '["A"]',
  );
  assert.equal(
    w.run('JSON.stringify(filteredItems("skills").map(({ item }) => item.name))'),
    '["X"]',
  );
});

test("study source view is wired and links to HK Tax StudyHub", () => {
  const w = workspace();
  assert.equal(w.run("VIEWS.study.title"), "Study source");
  assert.equal(w.run("typeof renderStudy"), "function");
  assert.equal(w.run("STUDY_SOURCES.length >= 1"), true);
  w.run("renderStudy()");
  const html = w.elements.get("#view").innerHTML;
  assert.match(html, /HK Tax StudyHub/);
  assert.match(html, /href="https:\/\/anthonymanhk\.github\.io\/hktax-studyhub\/"/);
  assert.match(html, /href="https:\/\/github\.com\/anthonymankaho\/hktax-studyhub"/);
  assert.match(html, /#profits-tax-illustrations/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  const index = fs.readFileSync(
    require("node:path").join(__dirname, "../index.html"),
    "utf8",
  );
  assert.match(index, /data-view="study"/);
  assert.match(index, /data-icon="study"/);
});

test("AI Group opens in a new tab and the chat page does not collect API keys", () => {
  const w = workspace();
  assert.equal(w.run('VIEWS["ai-group"].title'), "AI Group");
  w.run("renderAiGroup()");
  const html = w.elements.get("#view").innerHTML;
  assert.match(html, /href="systems\/ai-group\.html"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /New tab/);
  assert.doesNotMatch(html, /type="password"/);
  const page = fs.readFileSync(
    require("node:path").join(__dirname, "../systems/ai-group.html"),
    "utf8",
  );
  assert.match(page, /id="thread"/);
  assert.match(page, /Grok/);
  assert.match(page, /Qwen/);
  assert.match(page, /DeepSeek/);
  assert.match(page, /NVIDIA/);
  assert.match(page, /grok-4\.7/);
  assert.match(page, /qwen3\.8-max/);
  assert.match(page, /deepseek-v4-pro/);
  assert.match(page, /nemotron-3-ultra/);
  assert.match(page, /action: "ai-group"/);
  assert.match(page, /id="file"/);
  assert.match(page, /id="google-drive"/);
  assert.match(page, /action: "google-config"/);
  assert.match(page, /https:\/\/www\.googleapis\.com\/auth\/drive\.file/);
  assert.match(page, /anthonym@meyer-msc\.com/);
  assert.match(page, /setOAuthToken\(accessToken\)/);
  assert.match(page, /type="file"/);
  assert.match(page, /multiple/);
  assert.match(page, /attachments/);
  assert.match(page, /history/);
  assert.match(page, /fresh: true/);
  assert.match(page, /One by one/);
  assert.match(page, /逐個發言/);
  assert.doesNotMatch(page, /type="password"/);
  assert.doesNotMatch(page, /sk-/);
  const index = fs.readFileSync(
    require("node:path").join(__dirname, "../index.html"),
    "utf8",
  );
  assert.match(index, /data-view="ai-group"/);
});

test("pinned stocktaking report cards render with an empty vault and survive company filters", () => {
  const w = workspace();
  const html = w.run('pinnedReportHtml("reports")');
  assert.match(html, /MHK Electronic Stocktaking 2026/);
  assert.match(html, /MEL Electronic Stocktaking 2026/);
  assert.match(html, /MHK_Electronic_Stocktaking_2026\.html/);
  assert.match(html, /MEL_Electronic_Stocktaking_2025\.html/);
  assert.match(html, /Pinned/);
  assert.ok(!html.includes("data-edit"), "pinned cards must not bind edit handlers");
  assert.ok(!html.includes("data-delete"), "pinned cards must not bind delete handlers");
  w.run('ui.filters.reports = "MTC"; ui.search = "zzz-no-match";');
  const filtered = w.run('pinnedReportHtml("reports")');
  assert.match(filtered, /MHK Electronic Stocktaking 2026/);
  assert.match(filtered, /MEL Electronic Stocktaking 2026/);
  assert.equal(w.run('pinnedReportHtml("projects")'), "");
});

test("pinned report cards dedupe against vault records by id, url or name", () => {
  const w = workspace();
  w.run(`
    state.vault.reports = [
      { id: "eb20d9def1481436", name: "MHK Electronic Stocktaking 2026", company: "Other", url: "https://anthonymankaho.github.io/myvault-os/reports/MHK_Electronic_Stocktaking_2026.html" },
    ];
  `);
  const html = w.run('pinnedReportHtml("reports")');
  assert.ok(!html.includes("MHK Electronic Stocktaking 2026"), "MHK already in vault must not duplicate");
  assert.match(html, /MEL Electronic Stocktaking 2026/);
  w.run(`
    state.vault.reports.push({ id: "melstock2026static", name: "MEL Electronic Stocktaking 2026", company: "Other", url: "https://anthonymankaho.github.io/myvault-os/reports/MEL_Electronic_Stocktaking_2025.html" });
  `);
  assert.equal(w.run('pinnedReportHtml("reports")'), "");
});

test("reports view prepends pinned cards before vault items", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../app.js"), "utf8");
  assert.ok(src.includes("pinnedReportHtml(key) + renderItems(key)"), "refreshCollectionItems must prepend pinned cards");
});
