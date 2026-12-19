const API = "https://myvault-api.anthonym-354.workers.dev";
const CLIENT_ID = "Ov23liJh92zfUJkRnUX7";
const TOKEN_KEY = "myvault_token";
const STATE_KEY = "myvault_oauth_state";
const CACHE_KEY = "myvault_cache";
const DIRTY_KEY = "myvault_pending_changes";
const SHA_KEY = "myvault_remote_sha";
const AUTO_SAVE_DELAY_MS = 1800;
const AUTO_REFRESH_COOLDOWN_MS = 15000;
const AUTO_REFRESH_INTERVAL_MS = 60000;

const DEFAULT_VAULT = {
  skills: [],
  projects: [],
  docs: [],
  cards: [],
  chats: [],
  reports: [],
  tasks: [],
  meta: {
    created: new Date().toISOString().slice(0, 10),
    owner: "anthonymankaho",
    version: 1,
  },
};

const COLLECTIONS = {
  skills: {
    title: "Skills",
    singular: "skill",
    fields: [
      { key: "name", label: "Name", required: true },
      {
        key: "level",
        label: "Level",
        type: "select",
        options: ["Beginner", "Intermediate", "Advanced", "Expert"],
      },
      { key: "notes", label: "Notes", type: "textarea" },
      { key: "links", label: "Connected projects or skills (one name per line)", type: "textarea" },
    ],
  },
  projects: {
    title: "Projects",
    singular: "project",
    fields: [
      { key: "name", label: "Name", required: true },
      {
        key: "status",
        label: "Status",
        type: "select",
        options: ["Idea", "Active", "Paused", "Done", "Archived"],
      },
      { key: "notes", label: "Notes", type: "textarea" },
      { key: "links", label: "Connected projects or skills (one name per line)", type: "textarea" },
    ],
  },
  docs: {
    title: "Documents",
    singular: "document",
    fields: [
      { key: "title", label: "Title", required: true },
      { key: "url", label: "Link", type: "url" },
      { key: "tags", label: "Tags (comma separated)" },
      { key: "notes", label: "Notes", type: "textarea" },
    ],
  },
  chats: {
    title: "Chats",
    singular: "chat",
    fields: [
      { key: "title", label: "Title", required: true },
      { key: "url", label: "Link", type: "url" },
      { key: "notes", label: "Notes", type: "textarea" },
    ],
  },
  reports: {
    title: "Report",
    singular: "report",
    fields: [
      { key: "name", label: "Report name", required: true },
      {
        key: "company",
        label: "Company / Entity",
        type: "select",
        options: ["GPL", "EIC", "MPL", "MTC", "ALUM", "GPR", "Personal", "Other"],
      },
      { key: "period", label: "Period (e.g. 2026-11)" },
      {
        key: "status",
        label: "Status",
        type: "select",
        options: ["Draft", "In review", "Final", "Archived"],
      },
      { key: "url", label: "Link", type: "url" },
      { key: "tags", label: "Tags (comma separated)" },
      { key: "notes", label: "Notes", type: "textarea" },
    ],
  },
};

// Always-visible count-page links in the Report view, independent of vault/auth/local cache.
// Never stored in state.vault: render-time only, deduped against vault records.
const PINNED_REPORTS = [
  {
    id: "eb20d9def1481436",
    name: "MHK Electronic Stocktaking 2026",
    company: "Other",
    period: "2026-12",
    status: "Draft",
    url: "https://anthonymankaho.github.io/myvault-os/reports/MHK_Electronic_Stocktaking_2026.html",
    tags: ["MHK", "stocktaking", "count page"],
    notes: "Carton pack count sheet (CTN × PCS + BAL). Counts save in this browser on this device.",
  },
  {
    id: "melstock2026static",
    name: "MEL Electronic Stocktaking 2026",
    company: "Other",
    period: "2026-12",
    status: "Draft",
    url: "https://anthonymankaho.github.io/myvault-os/reports/MEL_Electronic_Stocktaking_2025.html",
    tags: ["MEL", "stocktaking", "count page"],
    notes: "Carton pack count sheet (CTN × PCS + BAL). Master currently the 2025 print; regenerate for 2026 after PC import.",
  },
];

const VIEWS = {
  home: { title: "Constellation" },
  control: { title: "Dashboard" },
  ...Object.fromEntries(
    Object.entries(COLLECTIONS).map(([key, config]) => [
      key,
      { title: config.title },
    ]),
  ),
  tasks: { title: "Monthly Task" },
  accounting: { title: "Accounting System" },
  worklog: { title: "Work Log 工作日誌" },
  study: { title: "Study source" },
  "ai-group": { title: "AI Group" },
  games: { title: "Games" },
  build: { title: "Build / Repair" },
  search: { title: "Search" },
};

const state = {
  vault: null,
  view: "control",
  dirty: false,
  savedAt: null,
  saving: false,
  loading: false,
  revision: 0,
  remoteSha: null,
  conflict: false,
  lastAutoRefreshAt: 0,
};

let syncEpoch = 0;
let autoSaveTimer = 0;
let loadAbort = null;

const ui = {
  queries: {},
  filters: {},
  sorts: {},
  globalQuery: "",
};

const statusMessage = document.querySelector("#status");
const viewTitle = document.querySelector("#view-title");
const viewContainer = document.querySelector("#view");
const saveButton = document.querySelector("#save-button");
const loginButton = document.querySelector("#login-button");

function setStatus(message, kind = "") {
  statusMessage.textContent = message;
  statusMessage.dataset.kind = kind;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function itemTitle(item) {
  return item?.name ?? item?.title ?? "Untitled";
}

function normalizeTask(raw) {
  const task = raw && typeof raw === "object" ? { ...raw } : {};
  return {
    id: String(task.id || uid()),
    planningMonth: /^\d{4}-\d{2}$/.test(String(task.planningMonth || ""))
      ? String(task.planningMonth)
      : hkDateKey().slice(0, 7),
    company: String(task.company || "OTHER").trim(),
    description: String(task.description || ""),
    scheduledDate: /^\d{4}-\d{2}-\d{2}$/.test(String(task.scheduledDate || ""))
      ? String(task.scheduledDate)
      : hkDateKey(),
    status: task.status === "Completed" ? "Completed" : "Not Started",
    recurring: task.recurring === true,
    docResult: String(task.docResult || ""),
    completedAt: task.status === "Completed" ? task.completedAt || new Date().toISOString() : null,
    createdAt: task.createdAt || task.created || new Date().toISOString(),
    updatedAt: task.updatedAt || task.createdAt || task.created || new Date().toISOString(),
    source: task.source && typeof task.source === "object" ? { ...task.source } : undefined,
    carriedFromTaskId: task.carriedFromTaskId ? String(task.carriedFromTaskId) : undefined,
  };
}

function normalizeVault(raw) {
  const vault = {
    ...DEFAULT_VAULT,
    ...(raw && typeof raw === "object" ? raw : {}),
  };
  for (const key of ["skills", "projects", "docs", "cards", "chats", "reports", "tasks"]) {
    vault[key] = Array.isArray(vault[key])
      ? vault[key].map((item) =>
          item && typeof item === "object" ? item : { name: String(item) },
        )
      : [];
  }
  vault.tasks = vault.tasks.map(normalizeTask);
  vault.meta =
    vault.meta && typeof vault.meta === "object" && !Array.isArray(vault.meta)
      ? vault.meta
      : { ...DEFAULT_VAULT.meta };
  return vault;
}

async function call(action, payload = {}, { signal } = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = { "Content-Type": "application/json" };

  if (token) {
    headers.Authorization = "Bearer " + token;
  }

  const response = await fetch(API, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify({ action, payload }),
  });
  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      result.error || `Request failed (${response.status})`,
    );
    error.code = result.code;
    error.status = response.status;
    error.retryAfter = Number(response.headers.get("Retry-After")) || 0;
    throw error;
  }

  return result;
}

function writeCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(state.vault));
    localStorage.setItem(DIRTY_KEY, state.dirty ? "1" : "0");
    if (state.remoteSha) localStorage.setItem(SHA_KEY, state.remoteSha);
    else if (typeof localStorage.removeItem === "function") localStorage.removeItem(SHA_KEY);
  } catch {
    setStatus("Vault is too large to cache locally.", "error");
  }
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = stableValue(value[key]);
    return sorted;
  }
  return value;
}

function vaultFingerprint(vault) {
  return JSON.stringify(stableValue(normalizeVault(vault)));
}

function remoteShaFrom(result) {
  return typeof result?.sha === "string" && result.sha ? result.sha : null;
}

function vaultFromResult(result) {
  return normalizeVault(result?.vault ?? result?.data ?? result);
}

function clearAutoSave() {
  if (!autoSaveTimer) return;
  if (typeof clearTimeout === "function") clearTimeout(autoSaveTimer);
  autoSaveTimer = 0;
}

function scheduleAutoSave() {
  if (!localStorage.getItem(TOKEN_KEY) || state.conflict || state.saving) return;
  if (typeof setTimeout !== "function") return;
  clearAutoSave();
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = 0;
    saveVault();
  }, AUTO_SAVE_DELAY_MS);
}

function hideConflictBanner() {
  state.conflict = false;
  const banner = document.querySelector("#sync-conflict");
  if (banner) banner.hidden = true;
}

function showConflictBanner() {
  state.conflict = true;
  clearAutoSave();
  const banner = document.querySelector("#sync-conflict");
  if (banner) banner.hidden = false;
  updateSaveButton();
  setStatus(
    "Newer changes are on GitHub. Choose Reload from GitHub or Overwrite GitHub. / GitHub 上有較新的變更。請選擇重新載入或覆寫。",
    "error",
  );
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? normalizeVault(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function applyVault(vault, { fromCache = false } = {}) {
  state.vault = normalizeVault(vault);
  const currentMonth = hkDateKey().slice(0, 7);
  const taskMonthsAvailable = [...new Set(state.vault.tasks.map((task) => task.planningMonth))]
    .filter(Boolean)
    .sort()
    .reverse();
  if (taskMonthsAvailable.length && !taskMonthsAvailable.includes(currentMonth)) {
    ui.taskMonth = taskMonthsAvailable[0];
    ui.taskScope = "monthly";
  }
  state.dirty = false;
  hideConflictBanner();
  writeCache();
  updateSaveButton();
  render();
  refreshDailyReminder();
  if (fromCache) {
    setStatus("Loaded from local cache.", "success");
  } else {
    setStatus(
      state.savedAt
        ? `Vault loaded. Last saved ${state.savedAt.toLocaleString()}.`
        : "Vault loaded.",
      "success",
    );
  }
}

async function loadVault({ silent = false, replace = false } = {}) {
  if (!replace && state.loading) return false;
  if (!replace && silent && state.dirty) {
    setStatus("Local changes are ready. Save to sync them with GitHub.");
    return false;
  }
  if (!replace && state.saving) return false;

  if (loadAbort) loadAbort.abort();
  const abort = typeof AbortController === "function" ? new AbortController() : null;
  loadAbort = abort;
  const epoch = syncEpoch;
  const revision = state.revision;
  state.loading = true;
  state.lastAutoRefreshAt = Date.now();
  if (!silent) setStatus("Loading vault…");

  try {
    const result = await call("load", {}, abort ? { signal: abort.signal } : {});
    if ((abort && abort.signal.aborted) || epoch !== syncEpoch) return false;
    if (state.revision !== revision || (!replace && state.dirty)) {
      const remoteSha = remoteShaFrom(result);
      if (state.dirty && state.remoteSha && remoteSha && remoteSha !== state.remoteSha) {
        showConflictBanner();
      } else {
        setStatus("Kept your newer local changes. Save when you’re ready to sync.");
      }
      return false;
    }

    const remoteSha = remoteShaFrom(result);
    if (!replace && remoteSha && state.remoteSha && remoteSha === state.remoteSha) {
      state.savedAt = new Date();
      const statusNow = statusMessage?.textContent || "";
      if (!silent || /Refreshing|Loading vault/.test(statusNow)) {
        setStatus(
          silent
            ? "Connected to GitHub."
            : `Vault is up to date. Last checked ${state.savedAt.toLocaleString()}.`,
          "success",
        );
      }
      return true;
    }

    state.remoteSha = remoteSha;
    state.savedAt = new Date();
    applyVault(vaultFromResult(result));
    return true;
  } catch (error) {
    if (error?.name === "AbortError" || (abort && abort.signal.aborted)) return false;
    if (epoch !== syncEpoch) return false;
    if (state.vault) setStatus(`${error.message} — showing your local copy.`, "error");
    else setStatus(error.message, "error");
    return false;
  } finally {
    if (loadAbort === abort) {
      loadAbort = null;
      state.loading = false;
    }
  }
}

async function saveVault({ force = false } = {}) {
  clearAutoSave();
  if (!state.vault || state.saving || !state.dirty) return;
  if (!localStorage.getItem(TOKEN_KEY)) {
    setStatus("Changes are saved on this device. Sign in with GitHub to sync them.");
    return;
  }
  const epoch = syncEpoch;
  const revision = state.revision;
  const snapshot = structuredClone(state.vault);
  state.saving = true;
  setStatus("Saving vault…");
  updateSaveButton();

  try {
    const payload = { vault: snapshot, expectedSha: state.remoteSha ?? null };
    if (force) payload.force = true;
    const result = await call("save", payload);
    if (epoch !== syncEpoch) return;
    if (typeof result?.sha === "string" && result.sha) state.remoteSha = result.sha;
    state.dirty = state.revision !== revision;
    state.savedAt = new Date();
    hideConflictBanner();
    writeCache();
    updateSaveButton();
    setStatus(
      state.dirty
        ? "Saved. Newer local changes are still waiting to sync."
        : result.created
          ? "Vault created in GitHub."
          : `Vault saved at ${state.savedAt.toLocaleString()}.`,
      "success",
    );
    if (state.dirty && !state.conflict) scheduleAutoSave();
  } catch (error) {
    if (epoch !== syncEpoch) return;
    writeCache();
    if (error.status === 409 || error.code === "conflict") {
      showConflictBanner();
      return;
    }
    setStatus(`${error.message} — changes kept in the local cache.`, "error");
  } finally {
    state.saving = false;
    updateSaveButton();
  }
}

async function probeDirtyRemote() {
  if (!localStorage.getItem(TOKEN_KEY) || !state.dirty || state.saving || state.loading || !state.vault) return;
  const epoch = syncEpoch;
  const revision = state.revision;
  state.lastAutoRefreshAt = Date.now();
  try {
    const result = await call("load");
    if (epoch !== syncEpoch || state.revision !== revision || !state.dirty) return;
    const remoteSha = remoteShaFrom(result);
    const remoteVault = vaultFromResult(result);
    if (vaultFingerprint(state.vault) === vaultFingerprint(remoteVault)) {
      state.remoteSha = remoteSha;
      state.dirty = false;
      hideConflictBanner();
      writeCache();
      updateSaveButton();
      setStatus("Connected to GitHub.", "success");
      return;
    }
    if (state.remoteSha === remoteSha) {
      await saveVault();
      return;
    }
    showConflictBanner();
  } catch (error) {
    if (epoch !== syncEpoch) return;
    setStatus(`${error.message} — local changes kept.`, "error");
  }
}

function requestAutoRefresh() {
  if (!localStorage.getItem(TOKEN_KEY) || !state.vault || state.dirty || state.saving || state.loading || state.conflict) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  const dialog = document.querySelector("#item-dialog");
  if (dialog?.open) return;
  const now = Date.now();
  if (now - state.lastAutoRefreshAt < AUTO_REFRESH_COOLDOWN_MS) return;
  state.lastAutoRefreshAt = now;
  loadVault({ silent: true });
}

function reloadFromGitHub() {
  if (state.saving) {
    setStatus("Sync is still finishing. Refresh again in a moment.");
    return;
  }
  clearAutoSave();
  syncEpoch += 1;
  if (loadAbort) loadAbort.abort();
  state.revision += 1;
  hideConflictBanner();
  return loadVault({ replace: true });
}

function refreshFromGitHub() {
  if (!localStorage.getItem(TOKEN_KEY)) return;
  if (state.dirty && !window.confirm("Reloading discards unsaved changes. Continue?")) return;
  return reloadFromGitHub();
}

function markDirty() {
  state.dirty = true;
  state.revision += 1;
  updateSaveButton();
  writeCache();
  scheduleAutoSave();
}

function updateSaveButton() {
  const signedIn = Boolean(localStorage.getItem(TOKEN_KEY));
  saveButton.disabled = state.saving || !state.dirty || !signedIn;
  saveButton.textContent = state.saving
    ? "Syncing…"
    : state.dirty && signedIn
      ? "Save changes"
      : signedIn
        ? "Synced"
        : "Saved locally";
  saveButton.classList.toggle("button-primary", state.dirty && signedIn);
  const indicator = document.querySelector("#sync-indicator");
  if (indicator) {
    indicator.textContent = state.saving
      ? "Syncing to GitHub"
      : state.conflict
        ? "GitHub has newer changes"
        : state.dirty
          ? "Local changes · not synced"
          : signedIn
            ? "Connected to GitHub"
            : "Local workspace";
    indicator.dataset.kind = state.conflict ? "conflict" : state.dirty ? "pending" : "";
  }
  const refreshButton = document.querySelector("#refresh-button");
  if (refreshButton) refreshButton.hidden = !signedIn;
}

function startVaultSync() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") requestAutoRefresh();
  });
  if (typeof setInterval === "function") {
    setInterval(() => {
      if (document.visibilityState === "visible") requestAutoRefresh();
    }, AUTO_REFRESH_INTERVAL_MS);
  }
  document.querySelector("#refresh-button")?.addEventListener("click", () => refreshFromGitHub());
  document.querySelector("#conflict-reload")?.addEventListener("click", () => reloadFromGitHub());
  document.querySelector("#conflict-overwrite")?.addEventListener("click", () => saveVault({ force: true }));
}

// GitHub requires the OAuth redirect_uri to exactly match the app's registered
// callback URL. The app can be opened as ".../myvault-os/" or ".../myvault-os/
// index.html" (e.g. via a system shell's sign-in link); those produce different
// pathnames and the index.html form is rejected ("redirect_uri is not associated
// with this application"). Normalize to the canonical directory URL in both the
// authorize request and the token exchange so they always agree.
function oauthRedirectUri() {
  let path = window.location.pathname.replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  return `${window.location.origin}${path}`;
}

function startLogin() {
  const stateParam = Array.from(
    crypto.getRandomValues(new Uint8Array(24)),
    (value) => value.toString(16).padStart(2, "0"),
  ).join("");
  const redirectUri = oauthRedirectUri();
  const authorizationUrl = new URL("https://github.com/login/oauth/authorize");
  authorizationUrl.searchParams.set("client_id", CLIENT_ID);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("scope", "repo");
  authorizationUrl.searchParams.set("state", stateParam);
  localStorage.setItem(STATE_KEY, stateParam);

  const popup = window.open(
    authorizationUrl,
    "myvault-oauth",
    "width=600,height=720",
  );
  if (!popup) {
    setStatus("Allow popups to sign in with GitHub.", "error");
    return;
  }
  setStatus("Complete sign-in in the GitHub popup.");
}

function signOut() {
  clearAutoSave();
  localStorage.removeItem(TOKEN_KEY);
  loginButton.textContent = "Sign in with GitHub";
  hideConflictBanner();
  updateSaveButton();
  setStatus("Signed out. Your local copy is still available offline.");
}

async function handleOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  if (!code || !window.opener) {
    return;
  }

  const stateParam = params.get("state");
  if (!stateParam || stateParam !== localStorage.getItem(STATE_KEY)) {
    window.opener.postMessage(
      { type: "myvault-oauth", error: "GitHub sign-in state did not match." },
      window.location.origin,
    );
    window.close();
    return;
  }

  try {
    const result = await call("auth", {
      code,
      redirect_uri: oauthRedirectUri(),
    });
    const token = result.token || result.access_token;
    if (!token) {
      throw new Error("The API did not return an access token.");
    }
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.removeItem(STATE_KEY);
    window.opener.postMessage(
      { type: "myvault-oauth", success: true },
      window.location.origin,
    );
  } catch (error) {
    window.opener.postMessage(
      { type: "myvault-oauth", error: error.message },
      window.location.origin,
    );
  }

  window.close();
}

function voiceNotes() {
  const meta = state.vault?.meta;
  if (!meta || !Array.isArray(meta.voiceNotes)) {
    return [];
  }
  return meta.voiceNotes
    .map((note, rawIndex) => ({
      rawIndex,
      ...(typeof note === "string" ? { text: note } : note),
    }))
    .filter((note) => note && typeof note.text === "string");
}

function addVoiceNote(text) {
  const meta = state.vault.meta;
  meta.voiceNotes = Array.isArray(meta.voiceNotes) ? meta.voiceNotes : [];
  meta.voiceNotes.push({ id: uid(), text, at: new Date().toISOString() });
  markDirty();
  render();
  setStatus("Voice note added. Save to sync it to GitHub.", "success");
}

function startVoiceInput() {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setStatus("Voice input is not supported in this browser.", "error");
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = navigator.language || "en-US";
  recognition.interimResults = false;
  recognition.onresult = (event) => {
    addVoiceNote(event.results[0][0].transcript);
  };
  recognition.onerror = () =>
    setStatus("Voice input could not be completed.", "error");
  setStatus("Listening… speak now.");
  recognition.start();
}

let neonApexFrame = null;
let neonApexArea = null;

function setNeonApexFullscreen(active) {
  neonApexArea?.classList.toggle("game-play-fill", active);
  document.body.classList.toggle("game-viewport-lock", active);
}

let warringStatesFrame = null;
let warringStatesArea = null;

function setWarringStatesFullscreen(active) {
  warringStatesArea?.classList.toggle("game-play-fill", active);
  document.body.classList.toggle("game-viewport-lock", active);
}

let accountingArea = null;

function setAccountingFullscreen(active) {
  accountingArea?.classList.toggle("accounting-fill", active);
  document.body.classList.toggle("game-viewport-lock", active);
}

function render() {
  if (state.view !== "games") setNeonApexFullscreen(false);
  if (state.view !== "games") setWarringStatesFullscreen(false);
  if (state.view !== "accounting") setAccountingFullscreen(false);
  document.body.classList.toggle("constellation-home", state.view === "home");
  document.querySelector(".skip-link")?.setAttribute("href", state.view === "home" ? "#orbit-main" : "#main");
  const mapContainer = document.querySelector("#constellation-background");
  if (mapContainer) {
    mapContainer.inert = state.view !== "home";
    mapContainer.setAttribute("aria-hidden", String(state.view !== "home"));
  }
  if (!state.vault) {
    viewContainer.innerHTML = "";
    return;
  }
  updateConstellationBackground();
  updateSaveButton();
  document.querySelectorAll("[data-count]").forEach((el) => {
    el.textContent = state.vault[el.dataset.count].length;
  });

  switch (state.view) {
    case "home":
      viewContainer.innerHTML = "";
      break;
    case "control":
      renderHome();
      break;
    case "build":
      renderBuild();
      break;
    case "search":
      renderSearch();
      break;
    case "tasks":
      renderTasks();
      break;
    case "games":
      renderGames();
      break;
    case "accounting":
      renderAccounting();
      break;
    case "worklog":
      renderWorklog();
      break;
    case "study":
      renderStudy();
      break;
    case "ai-group":
      renderAiGroup();
      break;
    default:
      renderCollection(state.view);
  }
}

function navigate(view) {
  if (!VIEWS[view]) view = "home";
  if (view !== "search") {
    ui.globalQuery = "";
    document.querySelector("#global-search").value = "";
  }
  state.view = view;
  document
    .querySelectorAll(".nav-link")
    .forEach((item) => item.removeAttribute("aria-current"));
  document
    .querySelector(`.nav-link[data-view="${view}"]`)
    ?.setAttribute("aria-current", "page");
  viewTitle.textContent = VIEWS[view]?.title ?? "Home";
  document.title = `${VIEWS[view]?.title ?? "Home"} · MyVault OS`;
  history.replaceState(null, "", `#${view}`);
  render();
}

function recentItems() {
  const entries = [];
  for (const [key, config] of Object.entries(COLLECTIONS)) {
    for (const item of state.vault[key]) {
      entries.push({ collection: key, config, item });
    }
  }
  return entries
    .sort((a, b) =>
      String(b.item.created ?? "").localeCompare(String(a.item.created ?? "")),
    )
    .slice(0, 6);
}

const ICON_PATHS = {
  home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  constellation:
    '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="4" r="2"/><circle cx="13" cy="17" r="3"/><path d="m7 6 10-2M6 8l5 7m8-9-5 8"/>',
  projects: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3z"/>',
  skills: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  docs: '<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8M8 16h6"/>',
  chats:
    '<path d="M21 11a8 8 0 0 1-8 8H8l-5 3V7a4 4 0 0 1 4-4h6a8 8 0 0 1 8 8Z"/><path d="M7 9h10M7 13h7"/>',
  accounting:
    '<path d="M5 3h14v18H5z"/><path d="M9 3v18"/><path d="M12 7h4M12 10h4M12 13h4M12 16h2"/>',
  study:
    '<path d="M12 6c-2-1.6-4.6-2.2-8-2.2v14.4c3.4 0 6 .6 8 2.2 2-1.6 4.6-2.2 8-2.2V3.8c-3.4 0-6 .6-8 2.2Z"/><path d="M12 6v14.4"/>',
  "ai-group":
    '<circle cx="5" cy="8" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="19" cy="8" r="2"/><circle cx="8.5" cy="16" r="2"/><circle cx="15.5" cy="16" r="2"/>',
  reports:
    '<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5"/><path d="M9 17v-3m3 3v-5m3 5v-2"/>',
  games:
    '<path d="M6 8h12a4 4 0 0 1 3.8 5.2l-1.3 4.1a2 2 0 0 1-3.2 1l-3.1-2.4h-4.4l-3.1 2.4a2 2 0 0 1-3.2-1l-1.3-4.1A4 4 0 0 1 6 8Z"/><path d="M8 11v4m-2-2h4m6-1h.01M18 14h.01"/>',
  tasks:
    '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/><path d="m5.5 8 .8.8L7.8 7"/>',
  build:
    '<path d="m14 6 4 4m-12 4 4 4M3 21l7-7m3-6L7 2 2 7l6 6m5 0 8 8m-4-8a6 6 0 0 0 5-8l-4 4-3-3 4-4a6 6 0 0 0-8 5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18"/>',
  refresh:
    '<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5"/>',
  voice:
    '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] ?? ICON_PATHS.docs}</svg>`;
}

function pageHeading(title, description, action = "") {
  return `<header class="page-heading"><div><p class="eyebrow">Your personal workspace</p><h1>${escapeHtml(title)}</h1><p class="subtitle">${escapeHtml(description)}</p></div>${action}</header>`;
}

function emptyState(kind, title, description, action = "") {
  return `<div class="empty-state">${icon(kind)}<strong>${escapeHtml(title)}</strong><p>${escapeHtml(description)}</p>${action}</div>`;
}

function openRecordButton(
  collection,
  index,
  item,
  detail,
  className = "recent-row",
) {
  return `<button class="${className}" data-open-collection="${collection}" data-open-index="${index}" type="button"><span class="row-icon">${icon(collection)}</span><span class="row-text"><span class="row-title">${escapeHtml(itemTitle(item))}</span><span class="row-detail">${escapeHtml(detail)}</span></span><span class="row-arrow">›</span></button>`;
}

function bindWorkspaceActions() {
  viewContainer.querySelectorAll("[data-navigate]").forEach((button) => {
    button.addEventListener("click", () => navigate(button.dataset.navigate));
  });
  viewContainer.querySelectorAll("[data-add]").forEach((button) => {
    button.addEventListener("click", () => openItemDialog(button.dataset.add));
  });
  viewContainer.querySelectorAll("[data-open-collection]").forEach((button) => {
    button.addEventListener("click", () =>
      openItemDialog(
        button.dataset.openCollection,
        Number(button.dataset.openIndex),
      ),
    );
  });
}

function renderHome() {
  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? "Good morning."
      : hour < 18
        ? "Good afternoon."
        : "Good evening.";
  const active = state.vault.projects
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => String(item.status).toLowerCase() === "active");
  const captions = {
    projects: `${active.length} active right now`,
    skills: "Keep your curiosity growing",
    docs: "Knowledge, within reach",
    chats: "Conversations worth keeping",
    reports: "Every report, in one register",
  };
  const notes = voiceNotes();
  const recent = recentItems();
  viewContainer.innerHTML = `
    ${pageHeading(greeting, "A little clarity for everything you’re building.", `<div class="date-chip">${icon("calendar")}${escapeHtml(new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</div>`)}
    <section class="card-grid" aria-label="Vault overview">${["projects", "skills", "docs", "chats", "reports"].map((key) => `<button class="card" type="button" data-navigate="${key}"><span class="card-top"><span class="card-icon">${icon(key)}</span><span class="card-arrow">›</span></span><span class="card-label">${escapeHtml(captions[key])}</span><p class="card-value">${state.vault[key].length}</p><span class="card-caption">${escapeHtml(key === "projects" ? "active projects" : key)}</span></button>`).join("")}</section>
    <div class="dashboard-grid"><div>
      <section class="panel" aria-labelledby="projects-heading"><div class="panel-heading"><div><h2 id="projects-heading">In focus</h2><p class="section-caption">Your active projects, all in one place.</p></div></div>
        ${
          active.length
            ? active
                .slice(0, 4)
                .map(({ item, index }) =>
                  openRecordButton(
                    "projects",
                    index,
                    item,
                    item.status,
                    "project-row",
                  ),
                )
                .join("")
            : emptyState(
                "projects",
                "Make room for your next idea",
                "Add a project and set it to Active to see it here.",
                `<button class="button" type="button" data-add="projects">${icon("plus")} New project</button>`,
              )
        }
      </section>
      <section class="panel" aria-labelledby="recent-heading"><div class="panel-heading"><div><h2 id="recent-heading">Recently added</h2><p class="section-caption">Pick up a thread from your vault.</p></div></div>
        ${recent.length ? recent.map(({ collection, config, item }) => openRecordButton(collection, state.vault[collection].indexOf(item), item, `${config.title} · ${formatTime(item.created) || "just now"}`).replace(/\n/g, "")).join("") : emptyState("search", "Nothing new yet", "Add a skill, project, doc, or chat to begin.")}
      </section>
    </div><div>
      <section class="panel" aria-labelledby="capture-heading"><div class="panel-heading"><div><h2 id="capture-heading">Quick capture</h2><p class="section-caption">Give your next thought a home.</p></div></div>
        <div class="quick-actions">${["projects", "skills", "docs", "chats"].map((key) => `<button class="quick-action" type="button" data-add="${key}">${icon(key)}<span>${escapeHtml(COLLECTIONS[key].title)}</span></button>`).join("")}</div>
      </section>
      <section class="panel constellation-teaser" aria-labelledby="connect-heading"><div class="constellation-art" aria-hidden="true"><svg viewBox="0 0 280 110" fill="none"><path d="m25 70 55-40 28 18 40-32 45 22 30 25 18-9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity=".65"/><g>${[[25, 70],[80, 30],[108, 48],[149, 16],[194, 38],[243, 48],[205, 93]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6" fill="currentColor" opacity=".12"/><circle cx="${x}" cy="${y}" r="2.5" fill="currentColor"/>`).join("")}</g></svg></div><p class="eyebrow">The bigger picture</p><h2 id="connect-heading">Connected thinking</h2><p>See how your projects connect with the skills you are growing. Select a star to explore its linked records.</p><button class="button button-primary" type="button" data-navigate="home">Open constellation</button></section>
      <section class="panel" aria-labelledby="voice-heading"><div class="panel-heading"><div><h2 id="voice-heading">Voice notes</h2></div><button class="text-button" id="voice-button" type="button">${icon("voice")} Capture</button></div>
        ${notes.length ? `<div class="item-list">${notes.map((note) => `<article class="item voice-note"><div class="item-top"><h3 class="item-name">${escapeHtml(note.text.slice(0, 50) || "Voice note")}</h3><button class="button button-danger" type="button" data-delete-voice="${note.rawIndex}">Delete</button></div><p class="item-notes">${escapeHtml(note.text)}</p><time>${escapeHtml(new Date(note.at || Date.now()).toLocaleString())}</time></article>`).join("")}</div>` : emptyState("voice", "Quiet for now", "Add a quick voice memo and it will stay with this workspace.")}
      </section>
    </div></div>`;
  bindWorkspaceActions();
  const dashboard = viewContainer.querySelector(".dashboard-grid");
  if (dashboard) {
    dashboard.insertAdjacentHTML("beforebegin", renderTaskHomeWidget());
    bindTaskHomeWidget();
  }
  viewContainer
    .querySelector("#voice-button")
    ?.addEventListener("click", startVoiceInput);
  viewContainer.querySelectorAll("[data-delete-voice]").forEach((button) =>
    button.addEventListener("click", () => {
      if (!window.confirm("Delete this voice note?")) return;
      state.vault.meta.voiceNotes.splice(Number(button.dataset.deleteVoice), 1);
      markDirty();
      render();
      setStatus("Voice note deleted. Changes saved on this device.", "success");
    }),
  );
}

function renderGames() {
  viewContainer.innerHTML = `
    ${pageHeading("Games", "A small corner of your workspace for taking a break.")}
    <section class="games-library" aria-labelledby="games-library-heading">
      <div class="game-cover">
        <div class="game-cover-art" aria-hidden="true">
          <div class="game-sun"></div><div class="game-horizon"></div>
          <div class="game-track"><span></span><span></span><span></span></div>
          <div class="game-car game-car-player"><i></i></div>
          <div class="game-car game-car-rival"><i></i></div>
          <div class="game-cover-tag">MYVAULT ARCADE <b>01</b></div>
        </div>
        <div class="game-cover-copy">
          <p class="eyebrow">ARCADE / 3D RACING</p>
          <h2 id="games-library-heading">Neon Apex</h2>
          <p>Start at the back of a four-car grid, draft the car ahead, and take the win over three laps. Play here or install the standalone game on your iPad.</p>
          <div class="game-facts"><span>3 laps</span><span>4 drivers</span><span>Draft + boost</span><span>Keyboard + touch</span></div>
          <div class="game-actions"><button class="button button-primary" id="launch-neon-apex" type="button">Start a race <span aria-hidden="true">↗</span></button><a class="button button-quiet" href="games/neon-apex.html" target="_blank" rel="noopener">Open standalone / Install on iPad ↗</a></div>
          <p class="game-install-hint">On iPad, open the standalone game in Safari, then tap Share → Add to Home Screen → Open as Web App.</p>
        </div>
      </div>
      <div class="game-play-area" id="game-play-area" hidden>
        <div class="game-play-heading"><div><p class="eyebrow">NOW PLAYING</p><h2>Neon Apex</h2></div><button class="button button-quiet" id="close-neon-apex" type="button">Back to Games</button></div>
        <iframe class="game-frame" id="neon-apex-frame" title="Neon Apex 3D racing game" loading="lazy" allow="fullscreen; autoplay" allowfullscreen referrerpolicy="no-referrer"></iframe>
      </div>
      <div class="game-cover">
        <div class="game-cover-art ws-art" aria-hidden="true">
          <div class="ws-seal">戰國</div>
          <div class="ws-rivers"></div>
          <div class="game-cover-tag">MYVAULT STRATEGY <b>02</b></div>
        </div>
        <div class="game-cover-copy">
          <p class="eyebrow">GRAND STRATEGY / 春秋戰國</p>
          <h2>春秋戰國 Warring States</h2>
          <p>Turn-based grand strategy across five historical scenarios (506–238 BC). Govern cities, command officers and six troop types, weave diplomacy and fight calculated battles — then unify the realm. An original engine inspired by the strategy philosophy of classic historical simulators; no copyrighted assets.</p>
          <div class="game-facts"><span>5 scenarios</span><span>40 cities</span><span>6 troop types</span><span>Save slots</span></div>
          <div class="game-actions"><button class="button button-primary" id="launch-warring-states" type="button">Start a campaign <span aria-hidden="true">↗</span></button><a class="button button-quiet" href="games/warring-states.html" target="_blank" rel="noopener">Open standalone ↗</a></div>
        </div>
      </div>
      <div class="game-play-area" id="ws-play-area" hidden>
        <div class="game-play-heading"><div><p class="eyebrow">NOW PLAYING</p><h2>春秋戰國 Warring States</h2></div><button class="button button-quiet" id="close-warring-states" type="button">Back to Games</button></div>
        <iframe class="game-frame" id="warring-states-frame" title="春秋戰國 Warring States strategy game" loading="lazy" allow="fullscreen" allowfullscreen referrerpolicy="no-referrer"></iframe>
      </div>
      <p class="game-library-note">Games are separate from your synced vault records. Game progress is saved only in this browser.</p>
    </section>`;
  const area = viewContainer.querySelector("#game-play-area");
  const frame = viewContainer.querySelector("#neon-apex-frame");
  neonApexArea = area;
  neonApexFrame = frame;
  viewContainer.querySelector("#launch-neon-apex").addEventListener("click", () => {
    frame.src = "games/neon-apex.html?v=race-2";
    area.hidden = false;
    area.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  viewContainer.querySelector("#close-neon-apex").addEventListener("click", () => {
    setNeonApexFullscreen(false);
    frame.src = "about:blank";
    area.hidden = true;
  });
  const wsArea = viewContainer.querySelector("#ws-play-area");
  const wsFrame = viewContainer.querySelector("#warring-states-frame");
  warringStatesArea = wsArea;
  warringStatesFrame = wsFrame;
  viewContainer.querySelector("#launch-warring-states").addEventListener("click", () => {
    wsFrame.src = "games/warring-states.html?v=ws-2";
    wsArea.hidden = false;
    wsArea.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  viewContainer.querySelector("#close-warring-states").addEventListener("click", () => {
    setWarringStatesFullscreen(false);
    wsFrame.src = "about:blank";
    wsArea.hidden = true;
  });
}

const ACCOUNTING_COMPANIES = [
  {
    key: "gpl",
    code: "GPL",
    name: "Gold Plume Limited",
    file: "GPL_System.html",
    repo: "anthonymankaho/GPL",
    repoPath: "GPL-System/GPL_System.html",
    branch: "MEYER",
    description:
      "The GPL accounting and investment workspace — close, journals, trial balance and performance, with the Qwen assistant on call.",
    chips: ["Accounting & investments", "Qwen assistant", "Performance"],
  },
  {
    key: "eic",
    code: "EIC",
    name: "EIC Company",
    file: "EIC_System.html",
    repo: "anthonymankaho/EIC",
    repoPath: "EIC-System/EIC_System.html",
    branch: "MEYER",
    description:
      "Month-end close, journals, investments and the group suite — the same books, protected by the same GitHub access.",
    chips: ["Close & journals", "Investments", "Qwen assistant"],
  },
  {
    key: "mpl",
    code: "MPL",
    name: "Meyer Properties Limited",
    file: "MPL_System.html",
    repo: "anthonymankaho/MPL",
    repoPath: "MPL_System.html",
    branch: "MEYER",
    description:
      "Property accounting — receipts, deposits, impairment and the monthly performance pack, all in one launcher.",
    chips: ["Property accounting", "Qwen assistant", "Performance"],
  },
  {
    key: "ideal",
    code: "IDEAL",
    name: "IDEAL UNIVERSAL LIMITED",
    file: "IDEAL_System.html",
    branch: "MEYER",
    description:
      "MEYER group investment holding books — month-end close, journals, trial balance, investment holdings and fair value review, debit/credit notes, with the Qwen assistant on call.",
    chips: ["Close & journals", "Investments", "Qwen assistant"],
  },
  {
    key: "mcl",
    code: "MCL",
    name: "MEYER (CHINA) INVESTMENTS LIMITED",
    file: "MCL_System.html",
    branch: "MEYER",
    description:
      "MEYER group China investment holding books — month-end close, journals, trial balance, investment holdings and fair value review, debit/credit notes, with the Qwen assistant on call.",
    chips: ["Close & journals", "Investments", "Qwen assistant"],
  },
  {
    key: "sal",
    code: "SAL",
    name: "Strategic Alliance Limited 卓域聯盟有限公司",
    file: "SAL_System.html",
    branch: "SAL",
    external: true,
    description:
      "Independent company books (different owner) — FY2024–FY2027 accounting rebuilt from bank statements and cheque evidence, plus SOP and request documents. Opens as a standalone site with its own access code; no link back to this workspace.",
    chips: ["Independent owner 獨立業主", "Access code 存取碼", "Accounting + Documents"],
  },
  {
    key: "mings",
    code: "MEL",
    name: "MINGS' EDUCATION COMPANY LIMITED 明詩教育有限公司",
    file: "MINGS_System.html",
    repo: "anthonymankaho/MEL",
    repoPath: "MEL_System.html",
    branch: "MINGS",
    external: true,
    description:
      "Combined books rebuilt 16 Dec 2026, FY2019 to FY2026 in one file. Each financial year below opens its own books with the same access code.",
    chips: ["Independent owner 獨立業主", "Access code 存取碼", "Combined system 綜合系統"],
  },
];

const MINGS_YEARS = [
  { year: "2019", period: "Year ended 31 March 2019 截至2019年3月31日止年度" },
  { year: "2020", period: "Year ended 31 March 2020 截至2020年3月31日止年度" },
  { year: "2021", period: "Year ended 31 March 2021 截至2021年3月31日止年度" },
  { year: "2022", period: "Year ended 31 March 2022 截至2022年3月31日止年度" },
  { year: "2023", period: "Year ended 31 March 2023 截至2023年3月31日止年度" },
  { year: "2024", period: "Year ended 31 March 2024 截至2024年3月31日止年度" },
  { year: "2025", period: "Year ended 31 March 2025 截至2025年3月31日止年度" },
  { year: "2026", period: "Year ended 31 March 2026 截至2026年3月31日止年度" },
  { year: "2027", period: "Seven months ended 31 October 2026 截至2026年10月31日止七個月（非全年）" },
];

const ACCOUNTING_BRANCHES = [
  {
    key: "MEYER",
    title: "MEYER",
    subtitle: "Group companies 集團公司 — MPL · GPL · EIC · IDEAL · MCL",
    note: "Owner opens these directly with GitHub access; team members use the Auditor & Team Portal (access code + personal sign-in, no GitHub). 管理員以 GitHub 權限直接開啟；團隊成員使用 Auditor & Team Portal（存取碼＋個人登入，無需 GitHub）。",
  },
  {
    key: "SAL",
    title: "SAL",
    subtitle: "Strategic Alliance Limited 卓域聯盟有限公司 — independent owner 獨立業主",
    note: "Opens in a new tab as a standalone website with its own access code — SAL users never see this workspace. 以新分頁開啟獨立網站，使用其專屬存取碼——SAL 用戶不會看到此工作區。",
  },
  {
    key: "MINGS",
    title: "MINGS",
    subtitle: "MINGS' EDUCATION COMPANY LIMITED 明詩教育有限公司 · independent owner 獨立業主",
    note: "Opens in a new tab with its own access code. The same code opens the combined system and each financial year. MINGS visitors do not enter the MEYER or SAL workspace. 於新分頁開啟，使用專屬存取碼。同一個存取碼可開啟綜合系統及每一個財政年度。MINGS 訪客不會進入 MEYER 或 SAL 工作區。",
  },
];

const GITHUB_API = "https://api.github.com";

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

async function fileToBase64(file) {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < buffer.length; i += chunk) {
    binary += String.fromCharCode(...buffer.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function ghRequest(path, { method = "GET", token, body } = {}) {
  const response = await fetch(GITHUB_API + path, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = new Error(data?.message || `GitHub request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

const STUDY_SOURCES = [
  {
    key: "hktax",
    code: "HK",
    name: "HK Tax StudyHub",
    description:
      "Hong Kong tax study hub: tax notes, IRD updates, ACCA TX-HKG question banks and the Ask Qwen study assistant.",
    descriptionZh:
      "香港稅務溫習中心：稅務筆記、稅務局最新消息、ACCA TX-HKG 題庫及 Ask Qwen 溫習助手。",
    url: "https://anthonymanhk.github.io/hktax-studyhub/",
    repo: "https://github.com/anthonymankaho/hktax-studyhub",
    chips: ["Profits Tax 利得稅", "Salaries Tax 薪俸稅", "Stamp Duty 印花稅", "ACCA TX-HKG"],
    links: [
      {
        label: "Profits Tax — Illustrations 利得稅例題",
        url: "https://anthonymanhk.github.io/hktax-studyhub/#profits-tax-illustrations",
      },
    ],
  },
];

function renderStudy() {
  const cards = STUDY_SOURCES.map(
    (source) => `
    <article class="study-card study-tone-${source.key}">
      <div class="study-card-art" aria-hidden="true">
        <span class="study-ledger-lines"></span>
        <span class="study-code">${escapeHtml(source.code)}</span>
        <span class="study-card-tag">STUDY SOURCE · 學習資源</span>
      </div>
      <div class="study-card-copy">
        <h2>${escapeHtml(source.name)}</h2>
        <p>${escapeHtml(source.description)} <span lang="zh-Hant">${escapeHtml(source.descriptionZh)}</span></p>
        <div class="accounting-chips">${source.chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join("")}</div>
        <div class="study-links">
          ${source.links.map((link) => `<a href="${link.url}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)} <span aria-hidden="true">↗</span></a>`).join("")}
        </div>
        <div class="accounting-actions">
          <a class="button button-primary" href="${source.url}" target="_blank" rel="noopener noreferrer">Open website 開啟網站 <span aria-hidden="true">↗</span></a>
          <a class="button button-quiet" href="${source.repo}" target="_blank" rel="noopener noreferrer">GitHub repo <span aria-hidden="true">↗</span></a>
        </div>
      </div>
    </article>`,
  ).join("");
  viewContainer.innerHTML = `
    ${pageHeading("Study source", "External study platforms linked from this workspace — each opens in a new tab. 外部學習平台連結——全部於新分頁開啟。")}
    <section class="study-library" aria-label="Study sources">
      <div class="study-grid">${cards}</div>
    </section>`;
}

function renderAiGroup() {
  viewContainer.innerHTML = `
    ${pageHeading("AI Group", "The group chat opens in its own tab, the same way an accounting system opens with New tab. 群組對話在獨立分頁開啟，與會計系統的 New tab 相同。")}
    <article class="ai-launch">
      <h2>AI Group</h2>
      <p>Grok, Qwen, DeepSeek, and NVIDIA reply in one thread. API keys stay on the Worker. <span lang="zh-Hant">四個成員在同一條對話回覆。API key 留在 Worker。</span></p>
      <div class="accounting-actions">
        <a class="button button-primary" href="systems/ai-group.html" target="_blank" rel="noopener noreferrer">New tab 新分頁 <span aria-hidden="true">↗</span></a>
      </div>
    </article>`;
}

function renderMingsYearCard(year) {
  const partial = year.year === "2027";
  return `
    <article class="accounting-card accounting-tone-mings">
      <div class="accounting-card-art" aria-hidden="true">
        <span class="accounting-ledger-lines"></span>
        <span class="accounting-code">FY${year.year}</span>
        <span class="accounting-card-tag">INDEPENDENT · ACCESS CODE 獨立·存取碼</span>
      </div>
      <div class="accounting-card-copy">
        <h2>MINGS FY${year.year} 明詩教育 ${year.year}年度</h2>
        <p>${escapeHtml(year.period)}. HKD management draft, opened with the MINGS access code. <span lang="zh-Hant">港幣管理賬草稿，以 MINGS 存取碼開啟。</span></p>
        <div class="accounting-chips"><span>FY${year.year}</span><span>${partial ? "Partial year 非全年" : "Year ended 31 March 截至3月31日"}</span><span>HKD</span></div>
        <div class="accounting-actions">
          <a class="button button-primary" href="systems/MINGS_System.html?year=${year.year}" target="_blank" rel="noopener noreferrer">Open FY${year.year} 開啟${year.year}年度 <span aria-hidden="true">↗</span></a>
        </div>
      </div>
    </article>`;
}

function renderAccounting() {
  const signedIn = Boolean(localStorage.getItem(TOKEN_KEY));
  const renderCard = (company) => `
    <article class="accounting-card accounting-tone-${company.key}">
      <div class="accounting-card-art" aria-hidden="true">
        <span class="accounting-ledger-lines"></span>
        <span class="accounting-code">${company.code}</span>
        <span class="accounting-card-tag">${company.external ? "INDEPENDENT · ACCESS CODE 獨立·存取碼" : signedIn ? "SIGNED IN · DIRECT ACCESS" : "PRIVATE REPO · GITHUB ACCESS"}</span>
      </div>
      <div class="accounting-card-copy">
        <h2>${escapeHtml(company.name)}</h2>
        <p>${escapeHtml(company.description)}</p>
        <div class="accounting-chips">${company.chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join("")}</div>
        <div class="accounting-actions">
          ${company.external
            ? `<a class="button button-primary" href="systems/${company.file}" target="_blank" rel="noopener noreferrer">Open separate company website 開啟獨立公司網站 <span aria-hidden="true">↗</span></a>`
            : `<button class="button button-primary" type="button" data-open-system="${company.key}">Open system <span aria-hidden="true">↗</span></button>
          <a class="button button-quiet" href="systems/${company.file}" target="_blank" rel="noopener">New tab ↗</a>`}
        </div>
      </div>
    </article>`;
  const cards = ACCOUNTING_BRANCHES.map((branch) => {
    const members = ACCOUNTING_COMPANIES.filter((company) => company.branch === branch.key);
    if (!members.length) return "";
    return `
    <section class="accounting-branch accounting-branch-${branch.key.toLowerCase()}" aria-label="${branch.title} branch">
      <div class="accounting-branch-head">
        <span class="accounting-branch-mark" aria-hidden="true">${branch.title}</span>
        <div>
          <h2>${branch.title} <span lang="zh-Hant">分支</span></h2>
          <p>${escapeHtml(branch.subtitle)}</p>
        </div>
      </div>
      <p class="accounting-branch-note">${escapeHtml(branch.note)}</p>
      <div class="accounting-grid">${members.map(renderCard).join("")}${branch.key === "MINGS" ? MINGS_YEARS.map(renderMingsYearCard).join("") : ""}</div>
    </section>`;
  }).join("");
  const ownerStrip = signedIn
    ? `<p class="accounting-owner-strip" data-state="direct"><span class="accounting-owner-mark" aria-hidden="true">✓</span>MEYER systems open with GitHub access; SAL and MINGS use separate owner-managed access codes. <span lang="zh-Hant">MEYER 系統以 GitHub 權限開啟；SAL 與 MINGS 使用各自業主管理的存取碼。</span></p>`
    : `<p class="accounting-owner-strip" data-state="guest"><span class="accounting-owner-mark" aria-hidden="true">→</span>MEYER requires GitHub access. SAL and MINGS open separately with their own codes. <span lang="zh-Hant">MEYER 需要 GitHub 權限；SAL 與 MINGS 以各自的存取碼獨立開啟。</span></p>`;
  const auditorLink = `
    <a class="accounting-auditor-link" href="https://anthonymankaho.github.io/auditor-portal/" target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 64 64" aria-hidden="true" fill="none">
        <path d="M32 4 56 18v28L32 60 8 46V18Z" stroke="currentColor" stroke-width="3.5"/>
        <path d="M32 18v24M22 26l10-8 10 8M20 34h8l-4 8h-8zM36 34h8l4 8h-8z" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span class="accounting-auditor-copy">
        <strong>Auditor &amp; Team Portal <span lang="zh-Hant">審計員與團隊入口</span></strong>
        <small>Independent entry for the external auditor and team members: access code, then personal sign-in — no GitHub needed. One-way link — the portal shows nothing else from this workspace. <span lang="zh-Hant">獨立入口，供外聘審計員及團隊成員使用：存取碼＋個人登入——無需 GitHub。單向連結——入口不會顯示此工作區的其他內容。</span></small>
      </span>
      <span class="accounting-auditor-arrow" aria-hidden="true">↗</span>
    </a>`;
  const codeConsole = signedIn
    ? `
    <section class="accounting-admin" aria-label="Auditor access codes">
      <div class="accounting-admin-head">
        <p class="eyebrow">OWNER CONSOLE · 管理員</p>
        <h2>Access codes 存取碼</h2>
        <p>Per-company codes for the Auditor &amp; Team Portal (MPL · GPL · EIC · IDEAL · MCL) and the standalone SAL and MINGS websites (each a different owner, with no MyVault access). Set or replace a code here; press <strong>Show code</strong> to see the current one (owner only). <span lang="zh-Hant">各公司代碼：MPL／GPL／EIC／IDEAL／MCL 用於 Auditor &amp; Team Portal（審計員與團隊入口）；SAL 與 MINGS 均使用獨立存取碼，業主不需 MyVault 權限。在此設定或取代；按「Show code 顯示」查看目前代碼（只限管理員）。</span></p>
      </div>
      <div class="accounting-admin-rows">
        ${ACCOUNTING_COMPANIES.map(
          (company) => `
        <div class="accounting-admin-row" data-code-system="${company.key}">
          <span class="accounting-admin-company"><b>${company.code}</b> ${escapeHtml(company.name)}</span>
          <span class="accounting-admin-status" data-code-status data-state="loading">Checking…</span>
          <span class="accounting-admin-form">
            <input type="password" data-code-input autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="New access code · 新存取碼" aria-label="New ${company.code} auditor access code">
            <button class="button button-primary" type="button" data-code-save>Save code <span lang="zh-Hant">儲存</span></button>
            <button class="button button-quiet" type="button" data-code-reveal aria-pressed="false">Show code <span lang="zh-Hant">顯示</span></button>
          </span>
          <span class="accounting-admin-current" data-code-current hidden><code data-code-value></code><button class="button button-quiet" type="button" data-code-copy>Copy <span lang="zh-Hant">複製</span></button></span>
          <span class="accounting-admin-msg" data-code-msg role="status"></span>
        </div>`,
        ).join("")}
      </div>
    </section>`
    : "";
  const auditorSection = `
    <section class="accounting-auditor" aria-label="Auditor access">
      <div class="accounting-auditor-head">
        <p class="eyebrow">AUDITOR &amp; TEAM ACCESS · 審計員與團隊入口</p>
        <h2>Portal access <span lang="zh-Hant">入口存取</span></h2>
        <p>Auditors and team members unlock each system at the independent portal with a per-company code, then sign in with their own credentials (AUDITOR, or their team name) — zero MyVault content, no link back, no GitHub needed. You manage the codes below. <span lang="zh-Hant">審計員及團隊成員以各公司代碼於獨立入口開啟系統，再以自己嘅憑證登入（AUDITOR 或團隊名稱）——不含任何 MyVault 內容、不會反向連結、無需 GitHub。代碼由你在此管理。</span></p>
      </div>
      ${auditorLink}
      ${codeConsole}
      ${signedIn ? "" : `<p class="accounting-auditor-note">Sign in as the owner to set or retrieve auditor codes. <span lang="zh-Hant">管理員登入後可在此設定或查閱審計員代碼。</span></p>`}
    </section>`;
  const rosterPanel = signedIn
    ? `
    <section class="accounting-admin" aria-label="Team roster">
      <div class="accounting-admin-head">
        <p class="eyebrow">OWNER CONSOLE · 管理員</p>
        <h2>Team roster 團隊名單</h2>
        <p>Every built-in login across the five systems: name, current password, access and systems. A personal password change made in a browser applies there (and to recovery emails for team accounts). Accounts created in Access Control live in that browser only and are not listed here. <span lang="zh-Hant">五個系統所有內建登入：名稱、目前密碼、權限及系統。喺瀏覽器內嘅個人密碼更改只適用於該瀏覽器（團隊帳戶同時更新回收電郵）。喺 Access Control 建立嘅帳戶只存於該瀏覽器，不列於此。</span></p>
      </div>
      <div id="team-roster-rows"><p class="accounting-admin-msg">Loading… 載入中</p></div>
      <div class="accounting-admin-form"><button class="button button-quiet" type="button" id="team-roster-refresh">Refresh 重新整理</button></div>
    </section>`
    : "";
  const uploadPanel = signedIn
    ? `
    <section class="accounting-upload" aria-label="Upload local company systems">
      <div class="accounting-upload-head">
        <p class="eyebrow">OWNER · SYSTEM FILES 管理員・系統檔案</p>
        <h2>Upload local system <span lang="zh-Hant">上傳本機系統</span></h2>
        <p>Publish the latest local HTML file for each company straight to its private GitHub repository — the website serves that version, so this updates what the owner, team and auditor see. Every upload is a git commit, reversible in GitHub history; GitHub verifies your write access. <span lang="zh-Hant">將每個公司最新的本機 HTML 檔案直接發佈到其私人 GitHub 儲存庫——網站提供該版本，因此這會更新管理員、團隊及審計員看到的內容。每次上傳都是一個 git commit，可於 GitHub 歷史還原；GitHub 會驗證你的寫入權限。</span></p>
      </div>
      <div class="accounting-upload-rows">
        ${ACCOUNTING_COMPANIES.map(
          (company) => `
        <div class="accounting-upload-row" data-upload-system="${company.key}">
          <span class="accounting-upload-company"><b>${company.code}</b> ${escapeHtml(company.name)}</span>
          <span class="accounting-upload-remote" data-upload-remote data-state="loading">Checking GitHub… 檢查中</span>
          <span class="accounting-upload-form">
            <input type="file" accept=".html,.htm" data-upload-file hidden aria-label="Choose ${company.code} system HTML file">
            <button class="button button-quiet" type="button" data-upload-pick>Choose file… <span lang="zh-Hant">選擇檔案</span></button>
            <span class="accounting-upload-chosen" data-upload-chosen></span>
            <button class="button button-primary" type="button" data-upload-submit disabled>Upload <span lang="zh-Hant">上傳</span></button>
          </span>
          <span class="accounting-upload-msg" data-upload-msg role="status"></span>
        </div>`,
        ).join("")}
      </div>
    </section>`
    : "";
  viewContainer.innerHTML = `
    ${pageHeading("Accounting System", "Three owner-separated branches: MEYER group companies (MPL · GPL · EIC · IDEAL · MCL), independent SAL, and independent MINGS education company.")}
    <section class="accounting-library" aria-label="Company accounting systems">
      ${ownerStrip}
      ${cards}
      <div class="accounting-play-area" id="accounting-play-area" hidden>
        <div class="game-play-heading">
          <div><p class="eyebrow">NOW OPEN</p><h2 id="accounting-play-title">Accounting system</h2></div>
          <div class="accounting-play-actions">
            <button class="button button-quiet" id="accounting-fill" type="button" aria-pressed="false">Full screen</button>
            <button class="button button-quiet" id="close-accounting" type="button">Back to Accounting</button>
          </div>
        </div>
        <iframe class="accounting-frame" id="accounting-frame" title="Company accounting system" loading="lazy" referrerpolicy="no-referrer"></iframe>
      </div>
      ${uploadPanel}
      ${auditorSection}
      ${rosterPanel}
      <p class="game-library-note">Owner: sign in with GitHub — each system checks that your account can read its private repository, then loads directly. Auditors &amp; team: use the Auditor &amp; Team Portal above with the code set in the Owner Console, then sign in with your own credentials. Company data never sits on this public site, and nothing here changes your synced vault records. <span lang="zh-Hant">管理員：以 GitHub 登入後直接開啟。審計員及團隊：使用上方 Auditor &amp; Team Portal（審計員與團隊入口）及管理員設定的代碼，再以自己嘅憑證登入。公司數據從不存放於此公開網站，此頁亦不會改動已同步的 vault 記錄。</span></p>
    </section>`;
  const area = viewContainer.querySelector("#accounting-play-area");
  const frame = viewContainer.querySelector("#accounting-frame");
  const title = viewContainer.querySelector("#accounting-play-title");
  const fillButton = viewContainer.querySelector("#accounting-fill");
  accountingArea = area;
  const syncFillButton = () => {
    const active = area.classList.contains("accounting-fill");
    fillButton.textContent = active ? "Exit full screen" : "Full screen";
    fillButton.setAttribute("aria-pressed", String(active));
  };
  viewContainer.querySelectorAll("[data-open-system]").forEach((button) => {
    button.addEventListener("click", () => {
      const company = ACCOUNTING_COMPANIES.find(
        (entry) => entry.key === button.dataset.openSystem,
      );
      if (!company) return;
      title.textContent = company.name;
      frame.title = `${company.name} accounting system`;
      frame.src = `systems/${company.file}?v=accounting-2`;
      area.hidden = false;
      syncFillButton();
      area.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  fillButton.addEventListener("click", () => {
    setAccountingFullscreen(!area.classList.contains("accounting-fill"));
    syncFillButton();
  });
  viewContainer.querySelector("#close-accounting").addEventListener("click", () => {
    setAccountingFullscreen(false);
    frame.src = "about:blank";
    area.hidden = true;
  });

  const codeRows = viewContainer.querySelectorAll("[data-code-system]");
  if (codeRows.length) {
    const refreshCodeStatus = async () => {
      try {
        const result = await call("standalone-code-status");
        codeRows.forEach((row) => {
          const info = result.systems?.[row.dataset.codeSystem];
          const chip = row.querySelector("[data-code-status]");
          chip.textContent = info?.configured ? "Code set · 已設定" : "Not set · 未設定";
          chip.dataset.state = info?.configured ? "set" : "unset";
        });
      } catch {
        codeRows.forEach((row) => {
          const chip = row.querySelector("[data-code-status]");
          chip.textContent = "Status unavailable · 無法取得狀態";
          chip.dataset.state = "error";
        });
      }
    };
    refreshCodeStatus();
    codeRows.forEach((row) => {
      const input = row.querySelector("[data-code-input]");
      const save = row.querySelector("[data-code-save]");
      const msg = row.querySelector("[data-code-msg]");
      const reveal = row.querySelector("[data-code-reveal]");
      const current = row.querySelector("[data-code-current]");
      const value = row.querySelector("[data-code-value]");
      const copy = row.querySelector("[data-code-copy]");
      const setRevealed = (shown) => {
        current.hidden = !shown;
        reveal.setAttribute("aria-pressed", String(shown));
        reveal.innerHTML = shown
          ? 'Hide <span lang="zh-Hant">隱藏</span>'
          : 'Show code <span lang="zh-Hant">顯示</span>';
        if (!shown) value.textContent = "";
      };
      const saveCode = async () => {
        const code = input.value.trim();
        if (code.length < 4) {
          msg.textContent = "Use at least 4 characters. · 至少 4 個字元。";
          msg.dataset.kind = "error";
          input.focus();
          return;
        }
        save.disabled = true;
        msg.textContent = "Saving… · 儲存中";
        delete msg.dataset.kind;
        try {
          await call("set-standalone-code", { system: row.dataset.codeSystem, code });
          input.value = "";
          setRevealed(false);
          msg.textContent = "Saved — the auditor can use it right away. · 已儲存，審計員可即時使用。";
          msg.dataset.kind = "success";
          refreshCodeStatus();
        } catch (error) {
          msg.textContent = error.message || "Could not save the code. · 無法儲存代碼。";
          msg.dataset.kind = "error";
        } finally {
          save.disabled = false;
        }
      };
      save.addEventListener("click", saveCode);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          saveCode();
        }
      });
      reveal.addEventListener("click", async () => {
        if (!current.hidden) {
          setRevealed(false);
          return;
        }
        reveal.disabled = true;
        try {
          const result = await call("reveal-standalone-code", { system: row.dataset.codeSystem });
          value.textContent = result.code || "";
          setRevealed(true);
          msg.textContent = "Visible to you only — auditors never see this panel. · 只有你見到——審計員看不到此面板。";
          delete msg.dataset.kind;
        } catch (error) {
          msg.textContent = error.message || "Could not show the code. · 無法顯示代碼。";
          msg.dataset.kind = "error";
        } finally {
          reveal.disabled = false;
        }
      });
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(value.textContent);
          msg.textContent = "Copied. · 已複製。";
          msg.dataset.kind = "success";
        } catch {
          msg.textContent = "Copy unavailable — select the code manually. · 無法自動複製——請手動選取代碼。";
          delete msg.dataset.kind;
        }
      });
    });
  }

  const rosterBox = viewContainer.querySelector("#team-roster-rows");
  if (rosterBox) {
    const cell = 'style="text-align:left;padding:6px 8px;border-top:1px solid rgba(148,163,184,.25)"';
    const loadRoster = async () => {
      rosterBox.innerHTML = '<p class="accounting-admin-msg">Loading… 載入中</p>';
      try {
        const result = await call("team-roster");
        const rows = (result.rows || []).map((r) => {
          const tag = r.kind === "master" ? " (master)" : r.kind === "auditor" ? " (auditor)" : " (team)";
          return `<tr><td ${cell}><b>${escapeHtml(r.username)}</b>${tag}</td><td ${cell}><code>${escapeHtml(r.password)}</code></td><td ${cell}>${escapeHtml(r.access)}</td><td ${cell}>${r.systems.map((s) => escapeHtml(String(s).toUpperCase())).join(" · ")}</td></tr>`;
        }).join("");
        rosterBox.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th ${cell}>User name 用戶名</th><th ${cell}>Password 密碼</th><th ${cell}>Access modules 權限</th><th ${cell}>Systems 系統</th></tr></thead><tbody>${rows}</tbody></table>`;
      } catch (error) {
        rosterBox.innerHTML = `<p class="accounting-admin-msg" data-kind="error">${escapeHtml(error.message || "Could not load the roster. 無法載入名單。")}</p>`;
      }
    };
    loadRoster();
    viewContainer.querySelector("#team-roster-refresh").addEventListener("click", loadRoster);
  }

  const uploadRows = viewContainer.querySelectorAll("[data-upload-system]");
  if (uploadRows.length) {
    const token = localStorage.getItem(TOKEN_KEY);
    const uploadState = {};
    const refreshRemote = async (row, company) => {
      const chip = row.querySelector("[data-upload-remote]");
      chip.dataset.state = "loading";
      chip.textContent = "Checking GitHub… 檢查中";
      try {
        const tree = await ghRequest(`/repos/${company.repo}/git/trees/main?recursive=1`, { token });
        const entry = (tree.tree || []).find(
          (node) => node.path === company.repoPath && node.type === "blob",
        );
        if (!entry) throw new Error("The system file was not found in the repository.");
        uploadState[company.key] = {
          ...(uploadState[company.key] || {}),
          remote: { sha: entry.sha, size: entry.size },
        };
        let dateText = "";
        try {
          const commits = await ghRequest(
            `/repos/${company.repo}/commits?path=${encodeURIComponent(company.repoPath)}&per_page=1`,
            { token },
          );
          const date = commits?.[0]?.commit?.committer?.date;
          if (date) dateText = ` · ${formatTime(date)}`;
        } catch {}
        chip.textContent = `On GitHub 目前：${formatBytes(entry.size)}${dateText}`;
        chip.dataset.state = "ready";
      } catch (error) {
        uploadState[company.key] = { ...(uploadState[company.key] || {}), remote: null };
        chip.textContent =
          error.status === 401
            ? "Sign in again to check GitHub · 請重新登入"
            : "GitHub status unavailable · 無法取得狀態";
        chip.dataset.state = "error";
      }
    };
    uploadRows.forEach((row) => {
      const company = ACCOUNTING_COMPANIES.find(
        (entry) => entry.key === row.dataset.uploadSystem,
      );
      if (!company) return;
      const fileInput = row.querySelector("[data-upload-file]");
      const pick = row.querySelector("[data-upload-pick]");
      const chosen = row.querySelector("[data-upload-chosen]");
      const submit = row.querySelector("[data-upload-submit]");
      const msg = row.querySelector("[data-upload-msg]");
      refreshRemote(row, company);
      pick.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0] || null;
        uploadState[company.key] = { ...(uploadState[company.key] || {}), file };
        msg.textContent = "";
        delete msg.dataset.kind;
        if (!file) {
          chosen.textContent = "";
          chosen.removeAttribute("data-warn");
          submit.disabled = true;
          return;
        }
        const remote = uploadState[company.key]?.remote;
        let note = `${file.name} · ${formatBytes(file.size)}`;
        let warn = false;
        if (remote?.size) {
          const delta = file.size - remote.size;
          note += ` (${delta >= 0 ? "+" : "−"}${formatBytes(Math.abs(delta))} vs GitHub)`;
          warn = file.size < remote.size * 0.5;
          if (warn) note += " ⚠ much smaller 明顯較小";
        }
        chosen.textContent = note;
        if (warn) chosen.setAttribute("data-warn", "1");
        else chosen.removeAttribute("data-warn");
        submit.disabled = false;
      });
      submit.addEventListener("click", async () => {
        const file = uploadState[company.key]?.file;
        if (!file) return;
        if (!/\.html?$/i.test(file.name)) {
          msg.textContent = "Choose an .html system file. · 請選擇 .html 系統檔案。";
          msg.dataset.kind = "error";
          return;
        }
        if (file.size === 0) {
          msg.textContent = "That file is empty. · 該檔案是空的。";
          msg.dataset.kind = "error";
          return;
        }
        if (file.size > 100 * 1048576) {
          msg.textContent = "File exceeds GitHub's 100 MB limit. · 檔案超過 GitHub 100 MB 上限。";
          msg.dataset.kind = "error";
          return;
        }
        const remote = uploadState[company.key]?.remote;
        const shrink = Boolean(remote?.size && file.size < remote.size * 0.5);
        const confirmText =
          `Upload "${file.name}" (${formatBytes(file.size)}) to ${company.repo}/${company.repoPath}?` +
          (remote?.size ? `\n\nCurrent GitHub version 目前版本：${formatBytes(remote.size)}.` : "") +
          (shrink
            ? "\n\n⚠ WARNING 警告：the new file is much smaller than the current GitHub version — make sure it is the full system, not an empty shell. 新檔案明顯較小——請確定是完整系統而非空殼。"
            : "") +
          "\n\nThis replaces the live version everyone sees. 這會取代所有人看到的線上版本。";
        if (!window.confirm(confirmText)) return;
        submit.disabled = true;
        pick.disabled = true;
        msg.textContent = "Uploading… 上傳中";
        delete msg.dataset.kind;
        try {
          const content = await fileToBase64(file);
          const result = await ghRequest(`/repos/${company.repo}/contents/${company.repoPath}`, {
            method: "PUT",
            token,
            body: {
              message: `Update ${company.code} system via MyVault OS local upload`,
              content,
              branch: "main",
              ...(remote?.sha ? { sha: remote.sha } : {}),
            },
          });
          const commitSha = String(result?.commit?.sha || "").slice(0, 7);
          uploadState[company.key] = {
            file: null,
            remote: { sha: result?.content?.sha, size: result?.content?.size ?? file.size },
          };
          fileInput.value = "";
          chosen.textContent = "";
          chosen.removeAttribute("data-warn");
          msg.textContent = `Uploaded — live now${commitSha ? ` (commit ${commitSha})` : ""}. · 已上傳，即時生效。`;
          msg.dataset.kind = "success";
          refreshRemote(row, company);
        } catch (error) {
          if (error.status === 409 || error.status === 422) {
            msg.textContent =
              "The GitHub version changed since you loaded it — refresh and retry. · GitHub 版本已變更——請重新整理後再試。";
          } else if (error.status === 401) {
            msg.textContent = "Your GitHub sign-in expired — sign in again. · GitHub 登入已過期——請重新登入。";
          } else if (error.status === 403 || error.status === 404) {
            msg.textContent = "GitHub denied write access to this repository. · GitHub 拒絕寫入此儲存庫。";
          } else {
            msg.textContent = error.message || "Upload failed. · 上傳失敗。";
          }
          msg.dataset.kind = "error";
          refreshRemote(row, company);
        } finally {
          submit.disabled = !uploadState[company.key]?.file;
          pick.disabled = false;
        }
      });
    });
  }
}

// --- Work Log 工作日誌 (owner console) --------------------------------------
// Central activity journal for the five MEYER systems, fed by the Worker's
// worklog-list / worklog-note actions. Owner-only: guests get a bilingual
// sign-in note and no fetch. Styling reuses the accounting owner-console
// classes (accounting-admin / eyebrow / game-library-note) and the roster's
// inline-styled table.

const WORKLOG_SYSTEM_KEYS = ["mpl", "gpl", "eic", "ideal", "mcl"];
// Sentinel for the "General notes" option. The Worker treats system:"" as
// "no filter" (carried ruling), so this option is filtered client-side:
// kind === "note" && system === "".
const WORKLOG_GENERAL = "__general__";
const WORKLOG_KIND_LABELS = {
  login: "Login 登入",
  resume: "Resume 恢復工作階段",
  logout: "Logout 登出",
  save: "Save 儲存",
  note: "Note 備註",
};

function worklogSystemLabel(key) {
  const company = ACCOUNTING_COMPANIES.find((entry) => entry.key === key);
  return company ? company.code : String(key || "").toUpperCase();
}

function worklogSystemOptions(includeGeneral) {
  const options = WORKLOG_SYSTEM_KEYS.map(
    (key) => `<option value="${key}">${escapeHtml(worklogSystemLabel(key))}</option>`,
  ).join("");
  return includeGeneral
    ? `<option value="${WORKLOG_GENERAL}">General notes 一般備註</option>${options}`
    : options;
}

function renderWorklog() {
  const signedIn = Boolean(localStorage.getItem(TOKEN_KEY));
  if (!signedIn) {
    viewContainer.innerHTML = `
      ${pageHeading("Work Log 工作日誌", "Logins, saves and notes across the five MEYER systems — owner only.")}
      <section class="accounting-admin" aria-label="Work log sign-in">
        <div class="accounting-admin-head">
          <p class="eyebrow">OWNER ONLY · 只限管理員</p>
          <h2>Sign in to open the work log <span lang="zh-Hant">登入以查看工作日誌</span></h2>
          <p>The work log is private to the owner. Sign in with GitHub to review activity across MPL · GPL · EIC · IDEAL · MCL. <span lang="zh-Hant">工作日誌只限管理員查閱。請以 GitHub 登入，檢視 MPL · GPL · EIC · IDEAL · MCL 五個系統嘅活動。</span></p>
        </div>
      </section>`;
    return;
  }
  ui.worklog = ui.worklog || {
    from: addDateDays(hkDateKey(), -6),
    to: hkDateKey(),
    person: "",
    system: "",
    kind: "",
    rows: [],
    people: [],
    loading: false,
    error: "",
    epoch: 0,
  };
  const wl = ui.worklog;
  const controlStyle =
    'style="min-height:40px;padding:8px 12px;border:1px solid var(--line);border-radius:9px;background:#10171a;color:var(--text);font:500 13px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace"';
  const labelStyle = 'style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)"';
  viewContainer.innerHTML = `
    ${pageHeading("Work Log 工作日誌", "Every person's logins, session resumes and data saves across the five MEYER systems, plus your narrative notes.")}
    <section class="accounting-admin" aria-label="Work log filters and events">
      <div class="accounting-admin-head">
        <p class="eyebrow">OWNER CONSOLE · 管理員</p>
        <h2>Activity <span lang="zh-Hant">活動記錄</span></h2>
        <p>Automatic events from all session types (owner GitHub, portal code sessions for auditor and team): login, resume, logout and coalesced data saves — metadata only, never store values. <span lang="zh-Hant">所有工作階段類型（管理員 GitHub、審計員及團隊嘅入口代碼工作階段）嘅自動事件：登入、恢復、登出及合併嘅數據儲存——只記元數據，絕不記錄儲存內容。</span></p>
      </div>
      <div class="accounting-admin-form">
        <label ${labelStyle}>From 由 <input type="date" id="worklog-from" ${controlStyle} value="${escapeHtml(wl.from)}"></label>
        <label ${labelStyle}>To 至 <input type="date" id="worklog-to" ${controlStyle} value="${escapeHtml(wl.to)}"></label>
        <label ${labelStyle}>Person 人員 <select id="worklog-person" ${controlStyle}></select></label>
        <label ${labelStyle}>System 系統 <select id="worklog-system" ${controlStyle}>
          <option value="">All systems 全部系統</option>
          ${worklogSystemOptions(true)}
        </select></label>
        <label ${labelStyle}>Event 事件 <select id="worklog-kind" ${controlStyle}>
          <option value="">All events 全部事件</option>
          ${Object.entries(WORKLOG_KIND_LABELS).map(([kind, label]) => `<option value="${kind}">${escapeHtml(label)}</option>`).join("")}
        </select></label>
        <button class="button button-quiet" type="button" id="worklog-refresh">Refresh 重新整理</button>
      </div>
      <p class="accounting-admin-msg" id="worklog-status" role="status"></p>
      <div id="worklog-rows"></div>
    </section>
    <section class="accounting-admin" aria-label="Add a work log note">
      <div class="accounting-admin-head">
        <p class="eyebrow">OWNER NOTE · 管理員備註</p>
        <h2>Add a note <span lang="zh-Hant">新增備註</span></h2>
        <p>A narrative note (up to 500 characters), optionally attributed to a person and a system. Leave the system as General for a workspace-wide note. <span lang="zh-Hant">敘述備註（最多 500 字），可選填人員及系統。系統揀「General 一般」即係整個工作區嘅備註。</span></p>
      </div>
      <div class="accounting-admin-form">
        <textarea id="worklog-note-text" maxlength="500" rows="3" aria-label="Note text" placeholder="Note text 備註內容（最多 500 字）" style="flex:1 1 100%;min-height:72px;padding:8px 12px;border:1px solid var(--line);border-radius:9px;background:#10171a;color:var(--text);font:500 13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace"></textarea>
        <input type="text" id="worklog-note-user" maxlength="64" placeholder="Person (optional) 人員（可選）" aria-label="Note person (optional)">
        <select id="worklog-note-system" ${controlStyle} aria-label="Note system (optional)">
          <option value="">General 一般</option>
          ${worklogSystemOptions(false)}
        </select>
        <button class="button button-primary" type="button" id="worklog-note-add">Add note 新增備註</button>
      </div>
      <p class="accounting-admin-msg" id="worklog-note-msg" role="status"></p>
    </section>
    <p class="game-library-note">This is an operational journal, not a tamper-proof audit: events report the username the system session claims, and the per-session token proves system access, not identity. Accounts created in a browser's Access Control live in that browser only and are not listed here. <span lang="zh-Hant">呢個係營運日誌，唔係防篡改嘅安全審計：事件記錄嘅係系統工作階段聲稱嘅用戶名，工作階段權杖只證明系統存取權，唔證明身份。喺瀏覽器 Access Control 建立嘅帳戶只存於該瀏覽器，不列於此。</span></p>`;

  const fromInput = viewContainer.querySelector("#worklog-from");
  const toInput = viewContainer.querySelector("#worklog-to");
  const personSelect = viewContainer.querySelector("#worklog-person");
  const systemSelect = viewContainer.querySelector("#worklog-system");
  const kindSelect = viewContainer.querySelector("#worklog-kind");
  systemSelect.value = wl.system;
  kindSelect.value = wl.kind;

  const paintPeople = () => {
    const people = [...new Set([...wl.people, ...(wl.person ? [wl.person] : [])])]
      .sort((a, b) => a.localeCompare(b));
    personSelect.innerHTML = `<option value="">All people 全部人員</option>${people
      .map((person) => `<option value="${escapeHtml(person)}">${escapeHtml(person)}</option>`)
      .join("")}`;
    personSelect.value = wl.person;
  };

  const paintRows = () => {
    const status = viewContainer.querySelector("#worklog-status");
    const box = viewContainer.querySelector("#worklog-rows");
    if (!status || !box) return; // view switched while a fetch was in flight
    if (wl.loading) {
      status.textContent = "Loading… 載入中";
      delete status.dataset.kind;
      box.innerHTML = '<p class="accounting-admin-msg">Loading… 載入中</p>';
      return;
    }
    if (wl.error) {
      status.textContent = wl.error;
      status.dataset.kind = "error";
      box.innerHTML = "";
      return;
    }
    status.textContent = `${wl.rows.length} event(s) 事件 · ${wl.from} → ${wl.to}`;
    delete status.dataset.kind;
    if (!wl.rows.length) {
      box.innerHTML = '<p class="accounting-admin-msg">No events in this range. 此範圍內沒有事件。</p>';
      return;
    }
    const cell = 'style="text-align:left;padding:6px 8px;border-top:1px solid rgba(148,163,184,.25)"';
    // Render in Asia/Hong_Kong explicitly so the "(HK)" column label is true
    // on any machine, not just one whose browser locale is already HK.
    const hkTime = (ts) =>
      new Date(ts).toLocaleString("en-GB", {
        timeZone: "Asia/Hong_Kong",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    const rows = wl.rows.map((row) => `
      <tr>
        <td ${cell}>${escapeHtml(hkTime(row.ts))}</td>
        <td ${cell}><b>${escapeHtml(row.user)}</b></td>
        <td ${cell}>${row.system ? escapeHtml(worklogSystemLabel(row.system)) : "General 一般"}</td>
        <td ${cell}>${escapeHtml(WORKLOG_KIND_LABELS[row.kind] || row.kind)}</td>
        <td ${cell}>${escapeHtml(row.detail || "")}</td>
      </tr>`).join("");
    box.innerHTML = `<table id="worklog-table" style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th ${cell}>Time (HK) 時間（HK）</th><th ${cell}>Person 人員</th><th ${cell}>System 系統</th><th ${cell}>Event 事件</th><th ${cell}>Detail 詳情</th></tr></thead><tbody>${rows}</tbody></table>`;
  };

  const loadWorklog = async () => {
    wl.from = fromInput.value || wl.from;
    wl.to = toInput.value || wl.to;
    wl.loading = true;
    wl.error = "";
    const epoch = ++wl.epoch;
    paintRows();
    try {
      const general = wl.system === WORKLOG_GENERAL;
      // The Worker buckets events by UTC day, but these filters are HK days
      // (UTC+8): an HK day begins at 16:00 UTC the previous day. Widen the
      // request one day on the from side so HK 00:00–07:59 events are fetched,
      // then keep only rows whose HK date key falls inside the chosen range.
      const result = await call("worklog-list", {
        from: addDateDays(wl.from, -1),
        to: wl.to,
        system: general ? "" : wl.system,
        user: wl.person,
        kind: wl.kind,
      });
      if (epoch !== wl.epoch) return; // a newer fetch (or re-render) superseded this one
      let rows = (Array.isArray(result.rows) ? result.rows : []).filter((row) => {
        const day = hkDateKey(row.ts);
        return day >= wl.from && day <= wl.to;
      });
      // Carried ruling: worklog-list treats system:"" as "no filter", so the
      // "General notes" option is applied client-side — notes with no system.
      if (general) rows = rows.filter((row) => row.kind === "note" && (row.system || "") === "");
      wl.rows = rows;
      for (const row of rows) {
        if (row.user && !wl.people.includes(row.user)) wl.people.push(row.user);
      }
    } catch (error) {
      if (epoch !== wl.epoch) return;
      wl.rows = [];
      wl.error = error.message || "Could not load the work log. 無法載入工作日誌。";
    }
    wl.loading = false;
    paintPeople();
    paintRows();
  };

  fromInput.addEventListener("change", loadWorklog);
  toInput.addEventListener("change", loadWorklog);
  personSelect.addEventListener("change", () => { wl.person = personSelect.value; loadWorklog(); });
  systemSelect.addEventListener("change", () => { wl.system = systemSelect.value; loadWorklog(); });
  kindSelect.addEventListener("change", () => { wl.kind = kindSelect.value; loadWorklog(); });
  viewContainer.querySelector("#worklog-refresh").addEventListener("click", loadWorklog);

  const noteText = viewContainer.querySelector("#worklog-note-text");
  const noteUser = viewContainer.querySelector("#worklog-note-user");
  const noteSystem = viewContainer.querySelector("#worklog-note-system");
  const noteAdd = viewContainer.querySelector("#worklog-note-add");
  const noteMsg = viewContainer.querySelector("#worklog-note-msg");
  noteAdd.addEventListener("click", async () => {
    const text = noteText.value.trim();
    if (!text) {
      noteMsg.textContent = "Write a note first. 請先輸入備註。";
      noteMsg.dataset.kind = "error";
      noteText.focus();
      return;
    }
    noteAdd.disabled = true;
    noteMsg.textContent = "Adding… 新增中";
    delete noteMsg.dataset.kind;
    try {
      await call("worklog-note", {
        text,
        user: noteUser.value.trim() || undefined,
        system: noteSystem.value,
      });
      noteText.value = "";
      noteMsg.textContent = "Note added. 已新增備註。";
      noteMsg.dataset.kind = "success";
      await loadWorklog();
    } catch (error) {
      noteMsg.textContent = error.message || "Could not add the note. 無法新增備註。";
      noteMsg.dataset.kind = "error";
    } finally {
      noteAdd.disabled = false;
    }
  });

  paintPeople();
  paintRows();
  loadWorklog();
}

function fieldHtml(field, item = {}) {
  const raw = item[field.key] ?? "";
  const value = Array.isArray(raw) ? raw.join(field.key === "links" ? "\n" : ", ") : raw;
  const required = field.required ? " required autofocus" : "";
  const label = `<label for="field-${field.key}">${escapeHtml(field.label)}${field.required ? " *" : ""}</label>`;
  if (field.type === "textarea")
    return `<div class="field">${label}<textarea id="field-${field.key}" name="${field.key}">${escapeHtml(value)}</textarea></div>`;
  if (field.type === "select") {
    const options = ["", ...field.options];
    if (value && !options.includes(value)) options.push(value);
    return `<div class="field">${label}<select id="field-${field.key}" name="${field.key}">${options.map((option) => `<option value="${escapeHtml(option)}" ${option === value ? "selected" : ""}>${escapeHtml(option || "—")}</option>`).join("")}</select></div>`;
  }
  return `<div class="field">${label}<input id="field-${field.key}" name="${field.key}" type="${field.type ?? "text"}" value="${escapeHtml(value)}"${required}${field.type === "url" ? ' placeholder="https://"' : ""}></div>`;
}

function openItemDialog(key, index = null) {
  const config = COLLECTIONS[key];
  const editingItem = index === null ? null : state.vault[key][index];
  const dialog = document.querySelector("#item-dialog");
  const content = document.querySelector("#dialog-content");
  content.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${config.title}</p><h2 id="dialog-title">${editingItem ? "Edit" : "New"} ${config.singular}</h2><p>Saved on this device. Sync when ready.</p></div><button class="dialog-close" type="button" aria-label="Close dialog">×</button></div><form class="item-form" novalidate><div class="form-row">${config.fields.map((field) => fieldHtml(field, editingItem ?? {})).join("")}</div><p class="form-help" id="form-feedback"></p><div class="form-footer"><button class="button button-quiet" id="cancel-edit" type="button">Cancel</button><button class="button button-primary" type="submit">${editingItem ? "Save" : "Create"}</button></div></form>`;
  const form = content.querySelector("form");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const titleKey = config.fields[0].key;
    if (!String(data[titleKey] ?? "").trim()) {
      const feedback = content.querySelector("#form-feedback");
      feedback.textContent = `${config.fields[0].label} is required.`;
      feedback.dataset.kind = "error";
      form.elements[titleKey].focus();
      return;
    }
    for (const field of config.fields) {
      if (typeof data[field.key] === "string")
        data[field.key] = data[field.key].trim();
    }
    if (key === "projects" || key === "skills")
      data.links = String(data.links || "").split(/\n/).map((link) => link.trim()).filter(Boolean);
    if (key === "docs" || key === "reports")
      data.tags = data.tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
    if (editingItem) {
      for (const field of config.fields) {
        delete editingItem[field.key];
        if (data[field.key] !== "") editingItem[field.key] = data[field.key];
      }
    } else {
      for (const field of config.fields)
        if (data[field.key] === "") delete data[field.key];
      state.vault[key].unshift({
        id: uid(),
        created: new Date().toISOString(),
        ...data,
      });
    }
    markDirty();
    dialog.close();
    render();
    setStatus(
      `${config.singular[0].toUpperCase() + config.singular.slice(1)} ${editingItem ? "updated" : "added"}. Saved on this device${localStorage.getItem(TOKEN_KEY) ? "; save changes to sync with GitHub" : ""}.`,
      "success",
    );
  });
  content
    .querySelector(".dialog-close")
    .addEventListener("click", () => dialog.close());
  content
    .querySelector("#cancel-edit")
    .addEventListener("click", () => dialog.close());
  dialog.showModal();
}

function itemMatches(item, query) {
  return JSON.stringify(item).toLowerCase().includes(query);
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function filteredItems(key) {
  const query = (ui.queries[key] ?? "").trim().toLowerCase();
  const filterField = COLLECTIONS[key].fields.find(
    (field) => field.type === "select",
  )?.key;
  const items = state.vault[key]
    .map((item, index) => ({ item, index }))
    .filter(
      ({ item }) =>
        (!query || itemMatches(item, query)) &&
        (!ui.filters[key] || item[filterField] === ui.filters[key]),
    );
  return items.sort((a, b) =>
    ui.sorts[key] === "name"
      ? itemTitle(a.item).localeCompare(itemTitle(b.item))
      : String(b.item.created ?? "").localeCompare(
          String(a.item.created ?? ""),
        ),
  );
}

function pinnedReportHtml(key) {
  if (key !== "reports") return "";
  const have = state.vault.reports || [];
  const pinned = PINNED_REPORTS.filter(
    (p) =>
      !have.some(
        (r) =>
          String(r.id) === p.id ||
          (r.url && String(r.url) === p.url) ||
          String(r.name) === p.name,
      ),
  );
  if (!pinned.length) return "";
  return `<div class="item-list">${pinned
    .map((p) => {
      const badges = [p.company, p.period, p.status, "Pinned", ...p.tags];
      return `<article class="item"><div class="item-top"><h2 class="item-name"><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)} ↗</a></h2></div><div class="item-meta">${badges.map((badge) => `<span class="badge" data-value="${escapeHtml(badge)}">${escapeHtml(badge)}</span>`).join("")}</div><p class="item-notes">${escapeHtml(p.notes)}</p></article>`;
    })
    .join("")}</div>`;
}

function renderItems(key) {
  const config = COLLECTIONS[key];
  const items = filteredItems(key);
  if (!items.length)
    return state.vault[key].length
      ? emptyState(
          "search",
          "No matching items",
          "Try another search or reset your filters.",
          '<button class="button" type="button" id="clear-filters">Clear filters</button>',
        )
      : emptyState(
          key,
          `A home for your ${config.title.toLowerCase()}`,
          `Add your first ${config.singular} to get started.`,
          `<button class="button" type="button" data-add="${key}">${icon("plus")} New ${config.singular}</button>`,
        );
  return `<div class="item-list">${items
    .map(({ item, index }) => {
      const badges = [
        item.company,
        item.period,
        item.status,
        item.level,
        ...(Array.isArray(item.tags) ? item.tags : normalizeTags(item.tags)),
      ].filter(Boolean);
      const url = safeUrl(item.url);
      return `<article class="item"><div class="item-top"><h2 class="item-name">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(itemTitle(item))} ↗</a>` : escapeHtml(itemTitle(item))}</h2><div class="item-actions"><button class="button button-quiet" type="button" data-edit="${index}">Edit</button><button class="button button-danger" type="button" data-delete="${index}">Delete</button></div></div><div class="item-meta">${escapeHtml(item.created ? new Date(item.created).toLocaleDateString() : "")}${badges.length ? `<span>•</span>${badges.map((badge) => `<span class="badge" data-value="${escapeHtml(badge)}">${escapeHtml(badge)}</span>`).join("")}` : ""}</div>${item.notes ? `<p class="item-notes">${escapeHtml(item.notes)}</p>` : ""}</article>`;
    })
    .join("")}</div>`;
}

function renderCollection(key) {
  const config = COLLECTIONS[key];
  const descriptions = {
    projects: "From first idea to finished work. Keep things moving.",
    skills: "Everything you know, and everything you’re learning.",
    docs: "Keep useful knowledge close at hand.",
    chats: "Good conversations deserve a place to live.",
    reports: "Monthly, quarterly and one-off reports — every deliverable in one register.",
  };
  const field = config.fields.find((field) => field.type === "select");
  const filterValues = field
    ? [
        ...new Set([
          ...field.options,
          ...state.vault[key].map((item) => item[field.key]).filter(Boolean),
        ]),
      ]
    : [];
  viewContainer.innerHTML = `${pageHeading(config.title, descriptions[key], `<button class="button button-primary" type="button" data-add="${key}">${icon("plus")} New ${config.singular}</button>`)}` + `<section class="panel"><div class="collection-toolbar"><input class="search-input" id="collection-search" type="search" placeholder="Search ${config.title.toLowerCase()}" value="${escapeHtml(ui.queries[key] ?? "")}"><select id="collection-filter"><option value="">All ${config.title.toLowerCase()}</option>${filterValues.map((option) => `<option value="${escapeHtml(option)}" ${ui.filters[key] === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select><select id="collection-sort"><option value="recent" ${ui.sorts[key] === "recent" || !ui.sorts[key] ? "selected" : ""}>Most recent</option><option value="name" ${ui.sorts[key] === "name" ? "selected" : ""}>Name</option></select></div><p class="results-count" id="results-count"></p><div id="collection-items"></div></section>`;
  refreshCollectionItems(key);
  viewContainer
    .querySelector("#collection-search")
    .addEventListener("input", (event) => {
      ui.queries[key] = event.target.value;
      refreshCollectionItems(key);
    });
  viewContainer
    .querySelector("#collection-filter")
    ?.addEventListener("change", (event) => {
      ui.filters[key] = event.target.value;
      refreshCollectionItems(key);
    });
  viewContainer
    .querySelector("#collection-sort")
    .addEventListener("change", (event) => {
      ui.sorts[key] = event.target.value;
      refreshCollectionItems(key);
    });
  viewContainer
    .querySelector(".page-heading [data-add]")
    .addEventListener("click", () => openItemDialog(key));
}

function refreshCollectionItems(key) {
  const container = viewContainer.querySelector("#collection-items");
  container.innerHTML = pinnedReportHtml(key) + renderItems(key);
  viewContainer.querySelector("#results-count").textContent =
    `${filteredItems(key).length} of ${state.vault[key].length} ${COLLECTIONS[key].title.toLowerCase()}`;
  container
    .querySelectorAll("[data-add]")
    .forEach((button) =>
      button.addEventListener("click", () => openItemDialog(key)),
    );
  container.querySelector("#clear-filters")?.addEventListener("click", () => {
    ui.queries[key] = "";
    ui.filters[key] = "";
    renderCollection(key);
  });
  container
    .querySelectorAll("[data-edit]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        openItemDialog(key, Number(button.dataset.edit)),
      ),
    );
  container.querySelectorAll("[data-delete]").forEach((button) =>
    button.addEventListener("click", () => {
      const index = Number(button.dataset.delete);
      if (!window.confirm(`Delete “${itemTitle(state.vault[key][index])}”?`))
        return;
      state.vault[key].splice(index, 1);
      markDirty();
      render();
      setStatus(
        `${COLLECTIONS[key].singular} deleted. Saved on this device.`,
        "success",
      );
    }),
  );
}

function renderSearch() {
  const query = ui.globalQuery.trim().toLowerCase();
  const matches = Object.entries(COLLECTIONS).flatMap(([key, config]) =>
    state.vault[key]
      .map((item, index) => ({ key, config, item, index }))
      .filter(({ item }) => itemMatches(item, query)),
  );
  viewContainer.innerHTML = `${pageHeading("Find your next thread.", "Search across your projects, skills, documents, chats, and reports.")}<section class="panel" aria-label="Search results"><div class="panel-heading"><div><h2>Results</h2><p class="section-caption">${matches.length} match${matches.length === 1 ? "" : "es"}</p></div></div>${matches.length ? matches.map(({ key, config, item, index }) => openRecordButton(key, index, item, `${config.title} · ${formatTime(item.created) || "recent"}`)).join("") : emptyState("search", "No matches found", "Try another query or add something new.")}</section>`;
  bindWorkspaceActions();
}

const TASK_STATUS = ["Not Started", "Completed"];
const TASK_SCOPES = [
  ["today", "Today / 今日"],
  ["overdue", "Overdue / 逾期"],
  ["upcoming", "Upcoming / 即將到期"],
  ["monthly", "Monthly / 每月"],
  ["completed", "Completed / 已完成"],
];
ui.taskScope = ui.taskScope || "today";
ui.taskMonth = ui.taskMonth || hkDateKey().slice(0, 7);
ui.taskCompany = ui.taskCompany || "";
ui.taskStatus = ui.taskStatus || "";
ui.taskQuery = ui.taskQuery || "";

function hkDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function hkDateTimeLocal(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function hkLocalInputToIso(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?$/);
  if (!match) return "";
  const date = new Date(`${match[1]}:00+08:00`);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function hkCompletedLabel(value) {
  const local = hkDateTimeLocal(value);
  return local ? `${local.replace("T", " ")} HKT` : hkDateKey(value);
}

function shiftMonth(month, delta) {
  const [year, value] = String(month).split("-").map(Number);
  const date = new Date(Date.UTC(year || 2000, (value || 1) - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

function addDateDays(dateKey, days) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function taskMonths() {
  return [...new Set([hkDateKey().slice(0, 7), ...state.vault.tasks.map((task) => task.planningMonth)])]
    .filter(Boolean)
    .sort()
    .reverse();
}

function taskCounts() {
  const today = hkDateKey();
  const next = addDateDays(today, 7);
  const incomplete = state.vault.tasks.filter((task) => task.status !== "Completed");
  const monthTasks = state.vault.tasks.filter((task) => task.planningMonth === ui.taskMonth);
  return {
    today: incomplete.filter((task) => task.scheduledDate === today).length,
    overdue: incomplete.filter((task) => task.scheduledDate < today).length,
    upcoming: incomplete.filter((task) => task.scheduledDate > today && task.scheduledDate <= next).length,
    completed: monthTasks.filter((task) => task.status === "Completed").length,
    monthly: monthTasks.length,
  };
}

let lastReminderDate = "";
function refreshDailyReminder() {
  if (!state.vault) return;
  const today = hkDateKey();
  if (lastReminderDate === today) return;
  lastReminderDate = today;
  const counts = taskCounts();
  if (counts.today || counts.overdue) {
    setStatus(`Daily reminder / 每日提醒: ${counts.today} due today, ${counts.overdue} overdue.`, "warning");
  }
  autoGenerateRecurringTasks();
}

function renderTaskHomeWidget() {
  const today = hkDateKey();
  const incomplete = state.vault.tasks.filter((task) => task.status !== "Completed");
  const overdue = incomplete.filter((task) => task.scheduledDate < today).sort(taskSort).slice(0, 3);
  const dueToday = incomplete.filter((task) => task.scheduledDate === today).sort(taskSort).slice(0, 3);
  const items = [...overdue, ...dueToday];
  const label = overdue.length ? `${overdue.length} overdue · ${dueToday.length} due today` : `${dueToday.length} due today`;
  return `<section class="panel monthly-task-widget" aria-labelledby="monthly-task-widget-heading"><div class="panel-heading"><div><p class="eyebrow">DAILY WORKFLOW / 每日工作</p><h2 id="monthly-task-widget-heading">Monthly Task</h2><p class="section-caption">${escapeHtml(label)} · Asia/Hong_Kong</p></div><button class="text-button" type="button" data-task-home-scope="today">Open tasks ↗</button></div>${items.length ? `<div class="task-home-list">${items.map((task) => `<button class="task-home-row" type="button" data-task-home-id="${escapeHtml(task.id)}"><span class="task-status-dot ${task.scheduledDate < today ? "is-overdue" : ""}"></span><span>${escapeHtml(task.description)}</span><time>${escapeHtml(task.scheduledDate)}</time></button>`).join("")}</div>` : '<p class="voice-empty">No incomplete tasks due today or overdue.</p>'}</section>`;
}

function bindTaskHomeWidget() {
  viewContainer.querySelector("[data-task-home-scope]")?.addEventListener("click", () => {
    ui.taskScope = "today";
    navigate("tasks");
  });
  viewContainer.querySelectorAll("[data-task-home-id]").forEach((button) =>
    button.addEventListener("click", () => {
      const index = state.vault.tasks.findIndex((task) => task.id === button.dataset.taskHomeId);
      if (index >= 0) openTaskDialog(index);
    }),
  );
}

function taskSort(a, b) {
  return String(a.scheduledDate).localeCompare(String(b.scheduledDate)) ||
    String(a.company).localeCompare(String(b.company)) ||
    String(a.createdAt).localeCompare(String(b.createdAt)) ||
    String(a.id).localeCompare(String(b.id));
}

function filteredTasks() {
  const today = hkDateKey();
  const next = addDateDays(today, 7);
  const query = ui.taskQuery.trim().toLowerCase();
  return state.vault.tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => {
      if (ui.taskScope === "today" && !(task.status !== "Completed" && task.scheduledDate === today)) return false;
      if (ui.taskScope === "overdue" && !(task.status !== "Completed" && task.scheduledDate < today)) return false;
      if (ui.taskScope === "upcoming" && !(task.status !== "Completed" && task.scheduledDate > today && task.scheduledDate <= next)) return false;
      if (ui.taskScope === "monthly" && task.planningMonth !== ui.taskMonth) return false;
      if (ui.taskScope === "completed" && task.status !== "Completed") return false;
      if (ui.taskCompany && task.company !== ui.taskCompany) return false;
      if (ui.taskStatus && task.status !== ui.taskStatus) return false;
      if (query && !`${task.company} ${task.description} ${task.docResult}`.toLowerCase().includes(query)) return false;
      return true;
    })
    .sort(({ task: a }, { task: b }) => taskSort(a, b));
}

function taskRowHtml(task, today) {
  const overdue = task.status !== "Completed" && task.scheduledDate < today;
  const action = task.status === "Completed"
    ? `<button class="button button-quiet" type="button" data-task-reopen="${escapeHtml(task.id)}">Reopen / 重開</button>`
    : `<button class="button button-primary" type="button" data-task-complete="${escapeHtml(task.id)}">Complete / 完成</button>`;
  return `<article class="item task-row ${overdue ? "is-overdue" : ""} ${task.status === "Completed" ? "is-completed" : ""}"><div class="item-top"><div><p class="task-company">${escapeHtml(task.company)} · ${escapeHtml(task.planningMonth)}${task.recurring ? ' <span class="badge task-recurring-badge" title="Monthly recurring / 每月重複">↻ monthly</span>' : ""}</p><h2 class="item-name">${escapeHtml(task.description)}</h2></div><div class="item-actions"><span class="badge task-date-badge">${overdue ? "Overdue / 逾期 · " : ""}${escapeHtml(task.scheduledDate)}</span><button class="button button-quiet" type="button" data-task-edit="${escapeHtml(task.id)}">Edit / 編輯</button></div></div><p class="task-status-text"><span class="task-status-dot ${overdue ? "is-overdue" : ""}"></span>${escapeHtml(task.status === "Completed" ? "Completed / 已完成" : "Not Started / 未開始")}${task.completedAt ? ` · ${escapeHtml(hkCompletedLabel(task.completedAt))}` : ""}</p>${task.docResult ? `<p class="item-notes"><strong>Doc / Result:</strong><br>${escapeHtml(task.docResult).replaceAll("\n", "<br>")}</p>` : ""}<div class="task-row-actions">${action}<button class="button button-danger" type="button" data-task-delete="${escapeHtml(task.id)}">Delete / 刪除</button></div></article>`;
}

function renderTasks() {
  const counts = taskCounts();
  const companies = [...new Set(state.vault.tasks.map((task) => task.company).filter(Boolean))].sort();
  const today = hkDateKey();
  const rows = filteredTasks();
  viewContainer.innerHTML = `${pageHeading("Monthly Task / 工作任務", "Keep monthly work visible, date-safe, and easy to complete.", `<div class="task-header-actions"><button class="button button-primary" type="button" id="add-task">${icon("plus")} Add Task / 新增</button><button class="button" type="button" id="import-task">Import Excel / 匯入</button><input id="task-file" type="file" accept=".xlsx,.xls" hidden><button class="button" type="button" id="rollover-task">Create Next Month / 建立下月</button></div>`)}<section class="task-summary" aria-label="Task counts"><button type="button" data-task-scope="today"><strong>${counts.today}</strong><span>Today outstanding / 今日未完成</span></button><button type="button" data-task-scope="overdue"><strong>${counts.overdue}</strong><span>Overdue / 逾期</span></button><button type="button" data-task-scope="monthly"><strong>${counts.completed} / ${counts.monthly}</strong><span>Monthly completed / total</span></button></section><section class="panel task-panel"><div class="task-tabs" role="tablist" aria-label="Task views">${TASK_SCOPES.map(([key, label]) => `<button type="button" role="tab" aria-selected="${ui.taskScope === key}" class="${ui.taskScope === key ? "is-active" : ""}" data-task-scope="${key}">${label}</button>`).join("")}</div><div class="task-filters"><label>Month / 月<select id="task-month">${taskMonths().map((month) => `<option value="${month}" ${month === ui.taskMonth ? "selected" : ""}>${month}</option>`).join("")}</select></label><label>Company / 公司<select id="task-company"><option value="">All / 全部</option>${companies.map((company) => `<option value="${escapeHtml(company)}" ${company === ui.taskCompany ? "selected" : ""}>${escapeHtml(company)}</option>`).join("")}</select></label><label>Status / 狀態<select id="task-status"><option value="">All / 全部</option>${TASK_STATUS.map((status) => `<option value="${status}" ${status === ui.taskStatus ? "selected" : ""}>${status === "Completed" ? "Completed / 已完成" : "Not Started / 未開始"}</option>`).join("")}</select></label><label class="task-keyword">Keyword / 關鍵字<input id="task-query" type="search" placeholder="Search tasks…" value="${escapeHtml(ui.taskQuery)}"></label><div class="task-file-actions"><button class="button button-quiet" type="button" id="export-task-csv">Export CSV</button><button class="button button-quiet" type="button" id="backup-task-json">Backup JSON</button><button class="button button-quiet" type="button" id="restore-task-json">Restore JSON</button><input id="task-json-file" type="file" accept=".json" hidden></div></div><p class="results-count" role="status">${rows.length} task${rows.length === 1 ? "" : "s"} · ${escapeHtml(ui.taskScope)} · ${escapeHtml(today)} Hong Kong time</p><div class="task-list">${rows.length ? rows.map(({ task }) => taskRowHtml(task, today)).join("") : emptyState("tasks", "No tasks in this view", "Try another filter or import the NOV2026 workbook.")}</div></section>`;
  bindTaskActions();
}

function bindTaskActions() {
  viewContainer.querySelectorAll("[data-task-scope]").forEach((button) => button.addEventListener("click", () => { ui.taskScope = button.dataset.taskScope; renderTasks(); }));
  viewContainer.querySelector("#task-month")?.addEventListener("change", (event) => { ui.taskMonth = event.target.value; renderTasks(); });
  viewContainer.querySelector("#task-company")?.addEventListener("change", (event) => { ui.taskCompany = event.target.value; renderTasks(); });
  viewContainer.querySelector("#task-status")?.addEventListener("change", (event) => { ui.taskStatus = event.target.value; renderTasks(); });
  viewContainer.querySelector("#task-query")?.addEventListener("input", (event) => { ui.taskQuery = event.target.value; renderTasks(); });
  viewContainer.querySelector("#add-task")?.addEventListener("click", () => openTaskDialog());
  viewContainer.querySelector("#import-task")?.addEventListener("click", () => viewContainer.querySelector("#task-file").click());
  viewContainer.querySelector("#task-file")?.addEventListener("change", (event) => { const file = event.target.files?.[0]; if (file) importTaskWorkbook(file); event.target.value = ""; });
  viewContainer.querySelector("#rollover-task")?.addEventListener("click", openTaskRolloverPreview);
  viewContainer.querySelector("#export-task-csv")?.addEventListener("click", exportTasksCsv);
  viewContainer.querySelector("#backup-task-json")?.addEventListener("click", backupTasksJson);
  viewContainer.querySelector("#restore-task-json")?.addEventListener("click", () => viewContainer.querySelector("#task-json-file").click());
  viewContainer.querySelector("#task-json-file")?.addEventListener("change", (event) => { const file = event.target.files?.[0]; if (file) restoreTasksJson(file); event.target.value = ""; });
  viewContainer.querySelectorAll("[data-task-edit]").forEach((button) => button.addEventListener("click", () => openTaskDialog(state.vault.tasks.findIndex((task) => task.id === button.dataset.taskEdit))));
  viewContainer.querySelectorAll("[data-task-complete], [data-task-reopen]").forEach((button) => button.addEventListener("click", () => updateTaskStatus(button.dataset.taskComplete || button.dataset.taskReopen, Boolean(button.dataset.taskComplete))));
  viewContainer.querySelectorAll("[data-task-delete]").forEach((button) => button.addEventListener("click", () => deleteTask(button.dataset.taskDelete)));
}

function openTaskDialog(index = null, defaults = {}) {
  const editing = index !== null && index >= 0 ? state.vault.tasks[index] : null;
  const task = editing || { planningMonth: ui.taskMonth, scheduledDate: hkDateKey(), company: "OTHER", status: "Not Started", recurring: false, ...defaults };
  const dialog = document.querySelector("#item-dialog");
  const content = document.querySelector("#dialog-content");
  content.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">MONTHLY TASK / 工作任務</p><h2 id="dialog-title">${editing ? "Edit task / 編輯任務" : "Add task / 新增任務"}</h2><p>Scheduled dates are date-only in Asia/Hong_Kong. Completion time can be the morning you finished.</p></div><button class="dialog-close" type="button" aria-label="Close dialog">×</button></div><form class="item-form task-form"><div class="form-row"><div class="field"><label for="task-planning-month">Planning month / 計劃月份 *</label><input id="task-planning-month" name="planningMonth" type="month" value="${escapeHtml(task.planningMonth)}" required></div><div class="field"><label for="task-company-field">Company / 公司 *</label><input id="task-company-field" name="company" value="${escapeHtml(task.company)}" required></div><div class="field"><label for="task-date-field">Scheduled date / 排程日期 *</label><input id="task-date-field" name="scheduledDate" type="date" value="${escapeHtml(task.scheduledDate)}" required></div><div class="field"><label for="task-status-field">Status / 狀態</label><select id="task-status-field" name="status">${TASK_STATUS.map((status) => `<option value="${status}" ${task.status === status ? "selected" : ""}>${status === "Completed" ? "Completed / 已完成" : "Not Started / 未開始"}</option>`).join("")}</select></div><div class="field field-wide" id="task-completed-wrap"${task.status === "Completed" ? "" : " hidden"}><label for="task-completed-field">Completed at / 完成時間 (Hong Kong)</label><input id="task-completed-field" name="completedAt" type="datetime-local" value="${task.completedAt ? escapeHtml(hkDateTimeLocal(task.completedAt)) : ""}"${task.status === "Completed" ? "" : " disabled"}><p class="form-help">Use the Hong Kong time the work was finished, including an earlier morning.</p></div><div class="field field-wide"><label for="task-description-field">Description / 任務描述 *</label><textarea id="task-description-field" name="description" required>${escapeHtml(task.description)}</textarea></div><div class="field field-wide"><label for="task-result-field">Doc / Result / 文件或結果</label><textarea id="task-result-field" name="docResult" placeholder="Files, references, amounts, notes, or results…">${escapeHtml(task.docResult)}</textarea></div><div class="field field-wide"><label class="task-recurring-label" for="task-recurring-field"><input id="task-recurring-field" name="recurring" type="checkbox" value="yes" ${task.recurring ? "checked" : ""}> Monthly recurring / 每月重複 — auto-create next month at month-end (title month and date update automatically)</label></div></div><p class="form-help" id="task-form-feedback">Completion does not require an attachment.</p><div class="form-footer"><button class="button button-quiet" type="button" id="cancel-edit">Cancel / 取消</button><button class="button button-primary" type="submit">${editing ? "Save changes / 儲存" : "Create task / 建立"}</button></div></form>`;
  const form = content.querySelector("form");
  const completedField = content.querySelector("#task-completed-field");
  const completedWrap = content.querySelector("#task-completed-wrap");
  const statusField = content.querySelector("#task-status-field");
  const syncCompletedField = () => {
    const completed = statusField.value === "Completed";
    completedWrap.hidden = !completed;
    completedField.disabled = !completed;
    completedField.required = completed;
    if (completed && !completedField.value) completedField.value = hkDateTimeLocal();
    if (!completed) completedField.value = "";
  };
  statusField.addEventListener("change", syncCompletedField);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const feedback = content.querySelector("#task-form-feedback");
    data.company = String(data.company || "").trim();
    data.description = String(data.description || "").trim();
    data.recurring = data.recurring === "yes";
    if (!data.company || !data.description || !/^\d{4}-\d{2}$/.test(data.planningMonth) || !/^\d{4}-\d{2}-\d{2}$/.test(data.scheduledDate)) {
      feedback.textContent = "Company, description, planning month, and date are required.";
      feedback.dataset.kind = "error";
      return;
    }
    let completedAt = null;
    if (data.status === "Completed") {
      completedAt = hkLocalInputToIso(data.completedAt);
      if (!completedAt || Date.parse(completedAt) > Date.now() + 26 * 60 * 60 * 1000) {
        feedback.textContent = completedAt
          ? "Completion time cannot be more than a day in the future."
          : "Enter the Hong Kong time the work was finished.";
        feedback.dataset.kind = "error";
        return;
      }
    }
    const now = new Date().toISOString();
    if (editing) {
      Object.assign(editing, data, { updatedAt: now, completedAt });
    } else {
      state.vault.tasks.push(normalizeTask({ ...data, id: uid(), createdAt: now, updatedAt: now, completedAt }));
    }
    markDirty();
    dialog.close();
    render();
    setStatus(`Task ${editing ? "updated" : "created"}. Saved on this device.`, "success");
  });
  content.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  content.querySelector("#cancel-edit").addEventListener("click", () => dialog.close());
  dialog.showModal();
}

function updateTaskStatus(id, complete) {
  const task = state.vault.tasks.find((item) => item.id === id);
  if (!task) return;
  task.status = complete ? "Completed" : "Not Started";
  task.completedAt = complete ? new Date().toISOString() : null;
  task.updatedAt = new Date().toISOString();
  markDirty();
  render();
  setStatus(complete ? "Task completed locally." : "Task reopened locally; Doc / Result preserved.", "success");
}

function deleteTask(id) {
  const index = state.vault.tasks.findIndex((task) => task.id === id);
  if (index < 0) return;
  const task = state.vault.tasks[index];
  if (!window.confirm(`Delete “${task.description}”?`)) return;
  state.vault.tasks.splice(index, 1);
  markDirty();
  render();
  setStatus("Task deleted locally.", "success");
}

function parseTaskDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return hkDateKey(value);
  if (typeof value === "number" && Number.isFinite(value)) return new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10);
  const text = String(value ?? "").trim();
  const match = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(text);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

function parsePlanningMonth(value, fallback = "") {
  const text = String(value ?? "").trim();
  const match = /^(\d{4})[\/-](\d{1,2})$/.exec(text);
  return match ? `${match[1]}-${match[2].padStart(2, "0")}` : fallback;
}

function importFingerprint(task) {
  const source = task.source || {};
  return [source.workbook, source.worksheet, source.row, task.company, task.description, task.scheduledDate].map((value) => String(value ?? "").trim().toLowerCase()).join("|");
}

async function importTaskWorkbook(file) {
  if (!globalThis.XLSX) {
    setStatus("Excel importer is unavailable. Reload the page and try again.", "error");
    return;
  }
  try {
    const workbook = XLSX.read(await file.arrayBuffer(), { cellDates: true, cellNF: false, cellText: false });
    const worksheetName = "NOV2026";
    const sheet = workbook.Sheets[worksheetName];
    if (!sheet) throw new Error(`Worksheet ${worksheetName} was not found.`);
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
    const planningMonth = parsePlanningMonth(rows[0]?.[0], "2026-11");
    const batch = uid();
    const imported = [];
    const invalid = [];
    const ambiguous = [];
    for (let rowIndex = 1; rowIndex < Math.min(rows.length, 47); rowIndex += 1) {
      const row = rows[rowIndex] || [];
      const company = String(row[0] ?? "").trim();
      const description = String(row[1] ?? "").trim();
      const scheduledDate = parseTaskDate(row[2]);
      const historicalStatus = String(row[3] ?? "").trim();
      if (!company && !description && !row[2] && !historicalStatus) continue;
      if (!company || !description || !scheduledDate) {
        invalid.push({ row: rowIndex + 1, reason: "Missing company, description, or valid date." });
        continue;
      }
      let status = "Not Started";
      let docResult = "";
      if (/^completed\b/i.test(historicalStatus)) status = "Completed";
      else if (/^(not\s*started|pending)\b/i.test(historicalStatus)) status = "Not Started";
      else if (historicalStatus) {
        ambiguous.push({ row: rowIndex + 1, value: historicalStatus });
        docResult = historicalStatus;
      }
      imported.push(normalizeTask({ id: uid(), planningMonth, company, description, scheduledDate, status, docResult, completedAt: status === "Completed" ? new Date().toISOString() : null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: { workbook: file.name, worksheet: worksheetName, row: rowIndex + 1, importBatch: batch } }));
    }
    const existing = new Map(state.vault.tasks.map((task) => [importFingerprint(task), task]));
    const duplicates = imported.filter((task) => existing.has(importFingerprint(task)) && JSON.stringify({ company: existing.get(importFingerprint(task)).company, description: existing.get(importFingerprint(task)).description, scheduledDate: existing.get(importFingerprint(task)).scheduledDate }) === JSON.stringify({ company: task.company, description: task.description, scheduledDate: task.scheduledDate }));
    const conflicts = imported.filter((task) => existing.has(importFingerprint(task)) && !duplicates.includes(task));
    openTaskImportPreview({ file, planningMonth, imported, duplicates, conflicts, invalid, ambiguous });
  } catch (error) {
    setStatus(`Excel import failed: ${error.message}`, "error");
  }
}

function openTaskImportPreview(result) {
  const dialog = document.querySelector("#item-dialog");
  const content = document.querySelector("#dialog-content");
  const previewRows = result.imported.slice(0, 12).map((task) => `<tr><td>${escapeHtml(task.company)}</td><td>${escapeHtml(task.description)}</td><td>${escapeHtml(task.scheduledDate)}</td><td>${escapeHtml(task.status)}</td></tr>`).join("");
  content.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">IMPORT PREVIEW / 匯入預覽</p><h2 id="dialog-title">${escapeHtml(result.file.name)}</h2><p>${result.imported.length} rows mapped from NOV2026. Rows 50–55 are not imported.</p></div><button class="dialog-close" type="button" aria-label="Close dialog">×</button></div><div class="import-summary"><span>New: <strong>${result.imported.length - result.duplicates.length}</strong></span><span>Exact duplicates: <strong>${result.duplicates.length}</strong></span><span>Invalid: <strong>${result.invalid.length}</strong></span><span>Ambiguous status: <strong>${result.ambiguous.length}</strong></span></div>${result.ambiguous.length ? `<p class="form-help" data-kind="warning">Ambiguous status text is preserved in Doc / Result and imported as Not Started for review.</p>` : ""}${result.invalid.length ? `<p class="form-help" data-kind="error">Skipped rows: ${result.invalid.map((item) => `${item.row} (${escapeHtml(item.reason)})`).join(", ")}</p>` : ""}<div class="import-table-wrap"><table class="import-table"><thead><tr><th>Company</th><th>Description</th><th>Date</th><th>Status</th></tr></thead><tbody>${previewRows}</tbody></table></div><p class="form-help">Exact re-imports will not duplicate tasks. Existing saved results and completion statuses are never overwritten.</p><div class="form-footer"><button class="button button-quiet" type="button" id="cancel-edit">Cancel / 取消</button><button class="button button-primary" type="button" id="confirm-task-import">Import ${result.imported.length - result.duplicates.length} new tasks</button></div>`;
  content.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  content.querySelector("#cancel-edit").addEventListener("click", () => dialog.close());
  content.querySelector("#confirm-task-import").addEventListener("click", () => {
    const duplicateFingerprints = new Set(result.duplicates.map(importFingerprint));
    const existingFingerprints = new Set(state.vault.tasks.map(importFingerprint));
    const toAdd = result.imported.filter((task) => !duplicateFingerprints.has(importFingerprint(task)) && !existingFingerprints.has(importFingerprint(task)));
    state.vault.tasks.push(...toAdd);
    if (toAdd.length) markDirty();
    ui.taskMonth = result.planningMonth;
    ui.taskScope = "monthly";
    dialog.close();
    render();
    setStatus(`${toAdd.length} tasks imported locally. Review them before saving to GitHub.`, "success");
  });
  dialog.showModal();
}

function openTaskRolloverPreview() {
  const sourceMonth = ui.taskMonth;
  const targetMonth = shiftMonth(sourceMonth, 1);
  const candidates = state.vault.tasks.filter((task) => task.planningMonth === sourceMonth && task.status !== "Completed");
  const dialog = document.querySelector("#item-dialog");
  const content = document.querySelector("#dialog-content");
  content.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">MONTHLY ROLLOVER / 每月延續</p><h2 id="dialog-title">${escapeHtml(sourceMonth)} → ${escapeHtml(targetMonth)}</h2><p>Select recurring unfinished tasks. New tasks reset to Not Started and clear Doc / Result. Dates move forward to the next Hong Kong workday (Mon–Fri, skipping public holidays).</p></div><button class="dialog-close" type="button" aria-label="Close dialog">×</button></div><div class="rollover-list">${candidates.length ? candidates.map((task) => `<label><input type="checkbox" name="rollover" value="${escapeHtml(task.id)}" checked><span><strong>${escapeHtml(task.company)}</strong> ${escapeHtml(task.description)}<small>${escapeHtml(task.scheduledDate)} → ${escapeHtml(rolloverDate(task.scheduledDate, targetMonth))}</small></span></label>`).join("") : '<p class="voice-empty">No unfinished tasks are available for rollover.</p>'}</div><div class="form-footer"><button class="button button-quiet" type="button" id="cancel-edit">Cancel / 取消</button><button class="button button-primary" type="button" id="confirm-rollover" ${candidates.length ? "" : "disabled"}>Create selected tasks</button></div>`;
  content.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  content.querySelector("#cancel-edit").addEventListener("click", () => dialog.close());
  content.querySelector("#confirm-rollover").addEventListener("click", () => {
    const selected = [...content.querySelectorAll("input[name=rollover]:checked")].map((input) => input.value);
    const existingCarry = new Set(state.vault.tasks.map((task) => `${task.carriedFromTaskId || ""}|${task.planningMonth}`));
    const now = new Date().toISOString();
    const additions = candidates.filter((task) => selected.includes(task.id) && !existingCarry.has(`${task.id}|${targetMonth}`)).map((task) => normalizeTask({ id: uid(), planningMonth: targetMonth, company: task.company, description: task.description, scheduledDate: rolloverDate(task.scheduledDate, targetMonth), status: "Not Started", docResult: "", createdAt: now, updatedAt: now, carriedFromTaskId: task.id, source: { rolloverFrom: sourceMonth, rolloverTo: targetMonth, holidayCoverage: "unverified" } }));
    state.vault.tasks.push(...additions);
    if (additions.length) markDirty();
    dialog.close();
    render();
    setStatus(`${additions.length} next-month tasks created locally. Review dates before saving.`, "success");
  });
  dialog.showModal();
}

function rolloverDate(dateKey, targetMonth) {
  const [, month, day] = String(dateKey).split("-").map(Number);
  const [year, target] = targetMonth.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, target, 0)).getUTCDate();
  const raw = new Date(Date.UTC(year, target - 1, Math.min(day || 1, lastDay))).toISOString().slice(0, 10);
  return nextHkWorkday(raw);
}

// Hong Kong general holidays (Mon–Fri only affect workday math; weekend dates kept for completeness).
// 2026 and 2027 are gazetted (gov.hk). 2028 entries are estimates — verify against the gazette when published.
const HK_HOLIDAYS = new Set([
  // 2026
  "2026-01-01", "2026-02-17", "2026-02-18", "2026-02-19",
  "2026-04-03", "2026-04-04", "2026-04-06", "2026-04-07",
  "2026-05-01", "2026-05-25", "2026-06-19", "2026-07-01",
  "2026-09-26", "2026-10-01", "2026-10-19", "2026-12-25", "2026-12-26",
  // 2027
  "2027-01-01", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09",
  "2027-03-26", "2027-03-27", "2027-03-29", "2027-04-05", "2027-05-01",
  "2027-05-13", "2027-06-09", "2027-07-01", "2027-09-16", "2027-10-01",
  "2027-10-08", "2027-12-25", "2027-12-27",
  // 2028 (estimate until gazetted)
  "2028-01-01", "2028-01-26", "2028-01-27", "2028-01-28", "2028-04-04",
  "2028-04-14", "2028-04-15", "2028-04-17", "2028-05-01", "2028-05-02",
  "2028-05-29", "2028-07-01", "2028-10-01", "2028-10-04", "2028-10-26",
  "2028-12-25", "2028-12-26",
]);

function isHkWorkday(dateKey) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  const weekday = date.getUTCDay();
  return weekday !== 0 && weekday !== 6 && !HK_HOLIDAYS.has(dateKey);
}

function nextHkWorkday(dateKey) {
  let current = String(dateKey);
  for (let guard = 0; guard < 15 && !isHkWorkday(current); guard += 1) {
    current = addDateDays(current, 1);
  }
  return current;
}

function shiftRecurringText(text, sourceMonth, targetMonth) {
  let output = String(text ?? "");
  if (!/^\d{4}-\d{2}$/.test(sourceMonth) || !/^\d{4}-\d{2}$/.test(targetMonth) || sourceMonth === targetMonth) return output;
  const [sourceYear, source] = sourceMonth.split("-");
  const [targetYear, target] = targetMonth.split("-");
  const names = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const sourceName = names[Number(source) - 1];
  const targetName = names[Number(target) - 1];
  const patterns = [
    [new RegExp(`${source}/${sourceYear}`, "g"), `${target}/${targetYear}`],
    [new RegExp(`${sourceYear}-${source}(?!-?\\d)`, "g"), `${targetYear}-${target}`],
    [new RegExp(`${sourceYear}/${source}(?!/?\\d)`, "g"), `${targetYear}/${target}`],
    [new RegExp(`\\b${sourceName}\\s*${sourceYear}\\b`, "gi"), `${targetName} ${targetYear}`],
  ];
  for (const [pattern, replacement] of patterns) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

// Generation window: the last 2 days of a month plus the first 3 days of the next
// (month-end day plus a small grace period in case the app is not opened exactly then).
function recurringTargetMonth(todayKey) {
  const [year, month, day] = String(todayKey).split("-").map(Number);
  if (!year || !month || !day) return "";
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day >= lastDay - 1) return shiftMonth(`${year}-${String(month).padStart(2, "0")}`, 1);
  if (day <= 3) return `${year}-${String(month).padStart(2, "0")}`;
  return "";
}

function taskLineageRoot(task, byId) {
  let root = task;
  const seen = new Set([task.id]);
  while (root.carriedFromTaskId && byId.has(root.carriedFromTaskId) && !seen.has(root.carriedFromTaskId)) {
    seen.add(root.carriedFromTaskId);
    root = byId.get(root.carriedFromTaskId);
  }
  return root.id;
}

function autoGenerateRecurringTasks(todayKey = hkDateKey()) {
  if (!state.vault || !Array.isArray(state.vault.tasks)) return [];
  const targetMonth = recurringTargetMonth(todayKey);
  if (!targetMonth) return [];
  const byId = new Map(state.vault.tasks.map((task) => [task.id, task]));
  const rootsInTarget = new Set(
    state.vault.tasks
      .filter((task) => task.planningMonth === targetMonth)
      .map((task) => taskLineageRoot(task, byId)),
  );
  const latestByRoot = new Map();
  for (const task of state.vault.tasks) {
    if (!task.recurring) continue;
    const rootId = taskLineageRoot(task, byId);
    const current = latestByRoot.get(rootId);
    if (!current || String(task.planningMonth).localeCompare(String(current.planningMonth)) > 0 ||
        (task.planningMonth === current.planningMonth && String(task.createdAt) > String(current.createdAt))) {
      latestByRoot.set(rootId, task);
    }
  }
  const now = new Date().toISOString();
  const additions = [];
  for (const [rootId, task] of latestByRoot) {
    if (rootsInTarget.has(rootId)) continue;
    if (String(task.planningMonth) >= targetMonth) continue;
    const [targetYear, target] = targetMonth.split("-").map(Number);
    const anchorDay = Number(String(task.scheduledDate).slice(8, 10)) || 1;
    const lastDay = new Date(Date.UTC(targetYear, target, 0)).getUTCDate();
    const raw = new Date(Date.UTC(targetYear, target - 1, Math.min(anchorDay, lastDay))).toISOString().slice(0, 10);
    additions.push(normalizeTask({
      id: uid(),
      planningMonth: targetMonth,
      company: task.company,
      description: shiftRecurringText(task.description, task.planningMonth, targetMonth),
      scheduledDate: nextHkWorkday(raw),
      status: "Not Started",
      docResult: "",
      recurring: true,
      createdAt: now,
      updatedAt: now,
      carriedFromTaskId: task.id,
      source: { autoRecurring: true, generatedFrom: task.id, generatedOn: todayKey },
    }));
  }
  if (additions.length) {
    state.vault.tasks.push(...additions);
    markDirty();
    render();
    setStatus(`Monthly recurring / 每月重複: ${additions.length} task(s) created for ${targetMonth}. Saved on this device.`, "success");
  }
  return additions;
}

function downloadText(filename, text, type = "text/plain") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

function exportTasksCsv() {
  const headers = ["id", "planningMonth", "company", "description", "scheduledDate", "status", "docResult", "completedAt", "createdAt", "updatedAt"];
  const csv = [headers, ...state.vault.tasks.map((task) => headers.map((header) => `"${String(task[header] ?? "").replaceAll('"', '""')}"`))].map((row) => row.join(",")).join("\r\n");
  downloadText(`myvault-monthly-tasks-${hkDateKey()}.csv`, csv, "text/csv;charset=utf-8");
}

function backupTasksJson() {
  downloadText(`myvault-tasks-backup-${hkDateKey()}.json`, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), tasks: state.vault.tasks }, null, 2), "application/json");
}

async function restoreTasksJson(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const tasks = Array.isArray(parsed) ? parsed : parsed.tasks;
    if (!Array.isArray(tasks)) throw new Error("Backup does not contain a tasks array.");
    if (!window.confirm(`Restore ${tasks.length} tasks? Existing task records will be replaced.`)) return;
    state.vault.tasks = tasks.map(normalizeTask);
    markDirty();
    render();
    setStatus(`${tasks.length} tasks restored locally.`, "success");
  } catch (error) {
    setStatus(`Task restore failed: ${error.message}`, "error");
  }
}

function validateVaultJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`Invalid JSON: ${error.message}`] };
  }

  const errors = [];
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push("Vault must be a JSON object.");
    return { ok: false, errors, parsed };
  }
  for (const key of ["skills", "projects", "docs", "cards", "chats", "reports", "tasks"]) {
    if (parsed[key] !== undefined && !Array.isArray(parsed[key])) {
      errors.push(`"${key}" should be an array.`);
    }
  }
  if (
    parsed.meta !== undefined &&
    (!parsed.meta ||
      typeof parsed.meta !== "object" ||
      Array.isArray(parsed.meta))
  ) {
    errors.push('"meta" should be an object.');
  }
  return { ok: errors.length === 0, errors, parsed };
}

function renderBuild() {
  viewContainer.innerHTML = `
    ${pageHeading("Build / Repair", "Inspect your vault, validate changes, and keep your workspace healthy.")}
    <section class="vault-panel" aria-labelledby="vault-heading">
      <div class="panel-heading">
        <h2 id="vault-heading">Vault data (raw JSON)</h2>
        <div class="actions">
          <button class="button" id="validate-button" type="button">Validate</button>
          <button class="button" id="repair-button" type="button">Repair</button>
          <button class="button button-primary" id="apply-json" type="button">Apply changes</button>
          <button class="button" id="reload-button" type="button" ${!localStorage.getItem(TOKEN_KEY) ? "disabled" : ""}>Reload from GitHub</button>
        </div>
      </div>
      <textarea id="vault-editor" aria-label="Vault data JSON" spellcheck="false">${escapeHtml(
        JSON.stringify(state.vault, null, 2),
      )}</textarea>
      <p class="diagnostics" id="diagnostics" data-kind="ok"></p>
    </section>`;

  const editor = viewContainer.querySelector("#vault-editor");
  const diagnostics = viewContainer.querySelector("#diagnostics");

  viewContainer.querySelector("#apply-json").addEventListener("click", () => {
    const { ok, errors, parsed } = validateVaultJson(editor.value);
    if (!ok) {
      diagnostics.dataset.kind = "error";
      diagnostics.textContent = errors.join("\n");
      return;
    }
    state.vault = normalizeVault(parsed);
    markDirty();
    render();
    setStatus(
      "JSON changes applied and saved on this device. Save to sync with GitHub.",
      "success",
    );
  });

  viewContainer
    .querySelector("#validate-button")
    .addEventListener("click", () => {
      const { ok, errors } = validateVaultJson(editor.value);
      diagnostics.dataset.kind = ok ? "ok" : "error";
      diagnostics.textContent = ok
        ? "JSON is valid and matches the vault shape."
        : errors.join("\n");
    });

  viewContainer
    .querySelector("#repair-button")
    .addEventListener("click", () => {
      const { parsed } = validateVaultJson(editor.value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        diagnostics.dataset.kind = "error";
        diagnostics.textContent =
          "Cannot repair: JSON must be an object. Fix it manually or reload from GitHub.";
        return;
      }
      const repaired = normalizeVault(parsed);
      state.vault = repaired;
      markDirty();
      render();
      setStatus(
        "Vault repaired into the standard shape. Review it, then save.",
        "success",
      );
    });

  viewContainer
    .querySelector("#reload-button")
    .addEventListener("click", () => refreshFromGitHub());
}

let constellationCleanup = null;
let constellationDataKey = "";
let constellationRequest = 0;
const CONSTELLATION_COLLECTIONS = ["projects", "skills", "docs", "chats", "reports", "tasks"];

function normalizeTags(value) {
  const list = Array.isArray(value)
    ? value
    : String(value ?? "")
        .split(",")
        .map((tag) => tag.trim());
  return list.filter(Boolean).map((tag) => String(tag).toLowerCase());
}

function constellationAlias(value) {
  return String(value ?? "")
    .split("|")[0]
    .split("/")
    .pop()
    .split("#")[0]
    .replace(/\.md$/i, "")
    .replace(/^(skill|project|reference)\s*[:\-–—]\s*/i, "")
    .normalize("NFKD")
    .replace(/[^a-z0-9\p{L}]+/giu, " ")
    .trim()
    .toLowerCase();
}

function buildConstellationModel() {
  const nodes = CONSTELLATION_COLLECTIONS.flatMap((kind) =>
    state.vault[kind].map((item, index) => {
      const name = kind === "tasks"
        ? String(item.description || "").trim() || "Untitled task"
        : itemTitle(item);
      const id = String(item.id || `missing-${index}`);
      const description = String(item.notes ?? item.docResult ?? "").replace(/^#+\s*/gm, "").trim();
      const meta = kind === "projects"
        ? String(item.status || "Project")
        : kind === "skills"
          ? String(item.level || "Skill")
          : kind === "docs"
            ? normalizeTags(item.tags).join(", ") || "Document"
            : kind === "chats"
              ? "Chat"
              : kind === "reports"
                ? [item.company, item.period, item.status].filter(Boolean).join(" · ") || "Report"
                : `${item.company || "OTHER"} · ${item.status || "Not Started"}`;
      return {
        key: `${kind}:${id}`,
        id,
        kind,
        name,
        meta,
        description: description.slice(0, 320),
        links: Array.isArray(item.links) ? item.links : [],
        safeName: escapeHtml(name),
        safeMeta: escapeHtml(meta),
        safeDescription: escapeHtml(description.slice(0, 320)),
      };
    }),
  );
  ACCOUNTING_COMPANIES.forEach((company) => {
    nodes.push({
      key: `accounting:${company.key}`,
      id: company.key,
      kind: "accounting",
      name: company.name,
      meta: company.code,
      description: company.description,
      links: [],
      safeName: escapeHtml(company.name),
      safeMeta: escapeHtml(company.code),
      safeDescription: escapeHtml(company.description),
    });
  });
  nodes.push({
    key: "games:neon-apex",
    id: "neon-apex",
    kind: "games",
    name: "Neon Apex",
    meta: "Arcade racer",
    description: "The built-in arcade racer — three maps, a fair grid, draft, drift, boost and local best laps.",
    links: [],
    safeName: "Neon Apex",
    safeMeta: "Arcade racer",
    safeDescription: "The built-in arcade racer — three maps, a fair grid, draft, drift, boost and local best laps.",
  });
  nodes.push({
    key: "games:warring-states",
    id: "warring-states",
    kind: "games",
    name: "春秋戰國 Warring States",
    meta: "Grand strategy",
    description: "Turn-based grand strategy across five historical scenarios (506–238 BC) — cities, officers, six troop types, diplomacy, calculated battles and unification.",
    links: [],
    safeName: "春秋戰國 Warring States",
    safeMeta: "Grand strategy",
    safeDescription: "Turn-based grand strategy across five historical scenarios (506–238 BC) — cities, officers, six troop types, diplomacy, calculated battles and unification.",
  });
  const aliases = new Map();
  nodes.forEach((node, index) => {
    const values = [node.name, constellationAlias(node.name)];
    values.forEach((value) => {
      const alias = constellationAlias(value);
      if (alias && !aliases.has(alias)) aliases.set(alias, index);
    });
  });
  const edges = [];
  const edgeKeys = new Set();
  nodes.forEach((node, source) => {
    node.links.forEach((link) => {
      const target = aliases.get(constellationAlias(link));
      if (target === undefined || target === source) return;
      const edgeKey = `${Math.min(source, target)}:${Math.max(source, target)}`;
      if (edgeKeys.has(edgeKey)) return;
      edgeKeys.add(edgeKey);
      edges.push({ source, target });
    });
  });
  return { nodes, edges };
}

async function updateConstellationBackground() {
  const container = document.querySelector("#constellation-background");
  if (!container || !state.vault) return;
  const dataKey = JSON.stringify(
    CONSTELLATION_COLLECTIONS.flatMap((kind) =>
      state.vault[kind].map((item) => [
        kind,
        item.id ?? "",
        kind === "tasks" ? item.description ?? "" : itemTitle(item),
        item.status ?? item.level ?? item.company ?? "",
        item.notes ?? item.docResult ?? "",
        item.links ?? [],
        item.tags ?? "",
      ]),
    ),
  );
  if (dataKey === constellationDataKey) return;
  constellationDataKey = dataKey;
  constellationCleanup?.();
  constellationCleanup = null;
  const request = ++constellationRequest;
  const model = buildConstellationModel();
  try {
    const { createMyVaultConstellation } = await import("./constellation.mjs?v=10");
    if (request !== constellationRequest) return;
    const constellation = createMyVaultConstellation({
      container,
      ...model,
      onNavigate: navigate,
      onCreate(kind) {
        navigate(kind);
        openItemDialog(kind);
      },
      onOpen(node) {
        if (node.kind === "accounting" || node.kind === "games") {
          navigate(node.kind);
          return;
        }
        const index = state.vault[node.kind].findIndex(
          (item) => String(item.id || "") === node.id,
        );
        if (index < 0) {
          setStatus("That vault record is no longer available.", "error");
          return;
        }
        navigate(node.kind);
        if (node.kind === "tasks") openTaskDialog(index);
        else openItemDialog(node.kind, index);
      },
    });
    constellationCleanup = () => constellation.dispose();
  } catch (error) {
    console.error("Constellation could not start", error);
    container.innerHTML = '<p class="constellation-load-error">The interactive constellation is unavailable. Open Projects or Skills from the side control.</p>';
  }
}

async function updateLegacyConstellationBackground() {
  const container = document.querySelector("#constellation-background");
  if (!container) return;
  const dataKey = JSON.stringify(
    CONSTELLATION_COLLECTIONS.flatMap((kind) =>
      state.vault[kind].map((item) => [
        kind,
        item.id ?? "",
        itemTitle(item),
        normalizeTags(item.tags),
        item.links ?? [],
      ]),
    ),
  );
  if (dataKey === constellationDataKey) return;
  constellationDataKey = dataKey;
  constellationCleanup?.();
  container.replaceChildren();
  const token = { cancelled: false };
  let disposeResources = () => {};
  constellationCleanup = () => {
    token.cancelled = true;
    disposeResources();
  };

  let THREE;
  try {
    THREE = await import("three");
  } catch {
    return;
  }
  if (token.cancelled) {
    return;
  }

  const KIND_COLOR = {
    skills: "#cfe8ff",
    projects: "#ffe3b3",
    docs: "#d7c8ff",
    chats: "#a8e8d7",
    cards: "#ffcdb9",
    reports: "#fff3c4",
  };
  const KIND_LABEL_COLOR = {
    skills: "#cfe6ff",
    projects: "#ffd9a8",
    docs: "#bdabf3",
    chats: "#8ed0bc",
    cards: "#e6a98e",
    reports: "#f5e6a8",
  };
  const nodes = CONSTELLATION_COLLECTIONS.flatMap((kind) =>
    state.vault[kind].map((item) => ({ item, kind })),
  ).map((node) => ({
    ...node,
    label: itemTitle(node.item),
    tags: normalizeTags(node.item.tags),
  }));

  const labelIndex = new Map();
  nodes.forEach((node, index) => {
    const key = node.label.toLowerCase();
    if (!labelIndex.has(key)) {
      labelIndex.set(key, index);
    }
  });
  const linkTarget = (value) => {
    const name = String(value)
      .split("|")[0]
      .split("/")
      .pop()
      .split("#")[0]
      .replace(/\.md$/i, "")
      .trim()
      .toLowerCase();
    return labelIndex.get(name);
  };
  const edges = [];
  const hasEdge = new Set();
  const addEdge = (a, b) => {
    const edgeKey = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (a === b || hasEdge.has(edgeKey)) {
      return;
    }
    hasEdge.add(edgeKey);
    edges.push([a, b]);
  };
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (nodes[i].tags.some((tag) => nodes[j].tags.includes(tag))) {
        addEdge(i, j);
      }
    }
  }
  nodes.forEach((node, index) => {
    for (const link of node.item.links ?? []) {
      const target = linkTarget(link);
      if (target !== undefined) {
        addEdge(index, target);
      }
    }
  });

  const count = nodes.length;
  const positions = new Float32Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const centerIndexes = [];
  const ringIndexes = [];
  nodes.forEach((node, index) =>
    (node.kind === "projects" ? centerIndexes : ringIndexes).push(index),
  );
  const projectRadius = Math.min(8, Math.max(3.5, Math.sqrt(centerIndexes.length) * 1.15));
  centerIndexes.forEach((nodeIndex, slot) => {
    const y = 1 - (2 * (slot + 0.5)) / centerIndexes.length;
    const horizontal = Math.sqrt(Math.max(0, 1 - y * y));
    const radius = centerIndexes.length === 1
      ? 0
      : projectRadius * Math.cbrt((slot + 0.5) / centerIndexes.length);
    const angle = golden * slot;
    positions[nodeIndex * 3] = Math.cos(angle) * horizontal * radius;
    positions[nodeIndex * 3 + 1] = y * radius;
    positions[nodeIndex * 3 + 2] = Math.sin(angle) * horizontal * radius;
  });
  const ringRadius = 22;
  const ringTilt = (65 * Math.PI) / 180;
  ringIndexes.forEach((nodeIndex, slot) => {
    const angle = golden * slot;
    const radius = ringRadius + ((slot % 5) - 2) * 0.35;
    const normalOffset = Math.sin(slot * 2.17) * 0.7;
    positions[nodeIndex * 3] = Math.cos(angle) * radius;
    positions[nodeIndex * 3 + 1] =
      -Math.sin(angle) * radius * Math.sin(ringTilt) + normalOffset * Math.cos(ringTilt);
    positions[nodeIndex * 3 + 2] =
      Math.sin(angle) * radius * Math.cos(ringTilt) + normalOffset * Math.sin(ringTilt);
  });

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.domElement.classList.add("constellation-canvas");
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const starSystem = new THREE.Group();
  scene.add(starSystem);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 600);
  camera.position.set(0, 6, 56);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    .matches;

  const glowTexture = (() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.3, "rgba(255,255,255,1)");
    gradient.addColorStop(0.6, "rgba(255,255,255,0.55)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  })();
  const dotTexture = (() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, "rgba(255,255,255,0.9)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(canvas);
  })();

  {
    const skyCount = 350;
    const skyPositions = new Float32Array(skyCount * 3);
    const sky = new THREE.Spherical(30 + Math.random() * 6, 0, 0);
    for (let i = 0; i < skyCount; i++) {
      sky.phi = Math.acos(2 * Math.random() - 1);
      sky.theta = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3().setFromSpherical(sky);
      skyPositions[i * 3] = v.x;
      skyPositions[i * 3 + 1] = v.y;
      skyPositions[i * 3 + 2] = v.z;
    }
    const skyGeometry = new THREE.BufferGeometry();
    skyGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(skyPositions, 3),
    );
    scene.add(
      new THREE.Points(
        skyGeometry,
        new THREE.PointsMaterial({
          size: 0.7,
          map: dotTexture,
          color: 0x93a7c9,
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    );
  }

  const magnitudeOf = (node) => {
    if (node.tags.length >= 3) return 0;
    if (node.tags.length >= 1) return 1;
    return 2;
  };
  const magnitudeSize = [6.5, 4.5, 3.0];
  const pointLayers = [];
  const pointGeometries = [];
  for (let mag = 0; mag < 3; mag++) {
    const indexes = nodes
      .map((node, index) => (magnitudeOf(node) === mag ? index : -1))
      .filter((index) => index >= 0);
    if (!indexes.length) continue;
    const layerPositions = new Float32Array(indexes.length * 3);
    const layerColors = new Float32Array(indexes.length * 3);
    indexes.forEach((nodeIndex, slot) => {
      layerPositions.set(
        positions.slice(nodeIndex * 3, nodeIndex * 3 + 3),
        slot * 3,
      );
      layerColors.set(
        new THREE.Color(KIND_COLOR[nodes[nodeIndex].kind]).toArray(),
        slot * 3,
      );
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(layerPositions, 3),
    );
    geometry.setAttribute("color", new THREE.BufferAttribute(layerColors, 3));
    geometry.userData.nodeIndexes = indexes;
    pointGeometries.push(geometry);
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: magnitudeSize[mag],
        map: glowTexture,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    starSystem.add(points);
    pointLayers.push(points);
  }

  const linePositions = new Float32Array(edges.length * 6);
  edges.forEach(([a, b], index) => {
    linePositions.set(positions.slice(a * 3, a * 3 + 3), index * 6);
    linePositions.set(positions.slice(b * 3, b * 3 + 3), index * 6 + 3);
  });
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(linePositions, 3),
  );
  starSystem.add(
    new THREE.LineSegments(
      lineGeometry,
      new THREE.LineBasicMaterial({
        color: 0xbdd6ff,
        transparent: true,
        opacity: 0.6,
      }),
    ),
  );

  const gridMaterial = new THREE.LineBasicMaterial({
    color: 0x5d7cae,
    transparent: true,
    opacity: 0.3,
  });
  const gridGeometries = [];
  {
    const ringRadius = 22;
    const makeRing = (plane) => {
      const segments = 96;
      const ring = new Float32Array(segments * 3);
      for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        const [x, y, z] =
          plane === "xy"
            ? [Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius, 0]
            : plane === "xz"
              ? [Math.cos(angle) * ringRadius, 0, Math.sin(angle) * ringRadius]
              : [0, Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius];
        ring[i * 3] = x;
        ring[i * 3 + 1] = y;
        ring[i * 3 + 2] = z;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(ring, 3));
      return geometry;
    };
    for (const plane of ["xz", "tilt1", "tilt2", "xy"]) {
      const geometry = makeRing(plane === "xy" ? "xy" : "xz");
      if (plane === "tilt1") geometry.rotateX(Math.PI / 3);
      if (plane === "tilt2") geometry.rotateX(-Math.PI / 3);
      if (plane === "xy") geometry.rotateY(Math.PI / 2.6);
      gridGeometries.push(geometry);
      starSystem.add(new THREE.LineLoop(geometry, gridMaterial));
    }
    for (let m = 0; m < 4; m++) {
      const geometry = makeRing("xy");
      geometry.rotateY((m / 4) * Math.PI);
      gridGeometries.push(geometry);
      starSystem.add(new THREE.LineLoop(geometry, gridMaterial));
    }
    const orbitGeometry = makeRing("xz");
    orbitGeometry.rotateX((65 * Math.PI) / 180);
    gridGeometries.push(orbitGeometry);
    starSystem.add(
      new THREE.LineLoop(
        orbitGeometry,
        new THREE.LineBasicMaterial({
          color: 0x71b49d,
          transparent: true,
          opacity: 0.38,
        }),
      ),
    );
  }

  const labelSprites = nodes.map((node, nodeIndex) => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 80;
    const ctx = canvas.getContext("2d");
    ctx.font = "600 34px Georgia, 'Times New Roman', serif";
    ctx.textAlign = "left";
    ctx.fillStyle = KIND_LABEL_COLOR[node.kind];
    ctx.shadowColor = "rgba(2,6,18,0.95)";
    ctx.shadowBlur = 8;
    ctx.fillText(node.label.slice(0, 30), 8, 52);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(canvas),
        transparent: true,
        opacity: 1,
        depthTest: false,
      }),
    );
    sprite.scale.set(11, 1.6, 1);
    sprite.position.set(
      positions[nodeIndex * 3] + 1.6,
      positions[nodeIndex * 3 + 1] + 1.1,
      positions[nodeIndex * 3 + 2],
    );
    starSystem.add(sprite);
    return sprite;
  });

  function resize() {
    const width = window.innerWidth || 600;
    const height = window.innerHeight || 560;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (reducedMotion) renderer.render(scene, camera);
  }
  resize();
  window.addEventListener("resize", resize);

  let frame = 0;
  function animate() {
    if (token.cancelled) {
      return;
    }
    if (!document.hidden && !reducedMotion) starSystem.rotation.y += 0.00035;
    renderer.render(scene, camera);
    if (!reducedMotion) frame = requestAnimationFrame(animate);
  }
  animate();

  disposeResources = () => {
    token.cancelled = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    pointGeometries.forEach((geometry) => geometry.dispose());
    lineGeometry.dispose();
    gridGeometries.forEach((geometry) => geometry.dispose());
    gridMaterial.dispose();
    labelSprites.forEach((sprite) => {
      sprite.material.map.dispose();
      sprite.material.dispose();
    });
    scene.traverse((object) => {
      object.geometry?.dispose();
      if (object.material && !Array.isArray(object.material))
        object.material.dispose();
    });
    glowTexture.dispose();
    dotTexture.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}

// Work Log 工作日誌 nav item: injected right after Accounting System so the
// static sidebar markup in index.html stays untouched. Must run before the
// nav click / icon / aria-label wiring below so the new button is included.
(() => {
  const accountingLink = document.querySelector('.nav-link[data-view="accounting"]');
  if (!accountingLink || document.querySelector('.nav-link[data-view="worklog"]')) return;
  const link = document.createElement("button");
  link.className = "nav-link";
  link.type = "button";
  link.dataset.view = "worklog";
  link.innerHTML =
    '<span data-icon="tasks"></span><span class="nav-label">Work Log <span lang="zh-Hant">工作日誌</span></span>';
  accountingLink.after(link);
})();

document.querySelectorAll(".nav-link").forEach((link) => {
  link.addEventListener("click", () => navigate(link.dataset.view));
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || state.view !== "accounting") return;
  if (accountingArea && !accountingArea.hidden && accountingArea.classList.contains("accounting-fill")) {
    setAccountingFullscreen(false);
    const fillButton = document.querySelector("#accounting-fill");
    if (fillButton) {
      fillButton.textContent = "Full screen";
      fillButton.setAttribute("aria-pressed", "false");
    }
  }
});

saveButton.addEventListener("click", () => saveVault());
loginButton.addEventListener("click", () => {
  if (localStorage.getItem(TOKEN_KEY)) {
    signOut();
  } else {
    startLogin();
  }
});

window.addEventListener("message", (event) => {
  if (event.origin !== window.location.origin) return;
  if (event.data?.type === "myvault-neon-apex") {
    if (
      neonApexFrame &&
      event.source === neonApexFrame.contentWindow &&
      event.data.action === "fullscreen"
    ) {
      setNeonApexFullscreen(Boolean(event.data.active));
    }
    return;
  }
  if (event.data?.type === "myvault-warring-states") {
    if (
      warringStatesFrame &&
      event.source === warringStatesFrame.contentWindow &&
      event.data.action === "fullscreen"
    ) {
      setWarringStatesFullscreen(Boolean(event.data.active));
    }
    return;
  }
  if (event.data?.type !== "myvault-oauth") return;
  if (event.data.error) {
    setStatus(event.data.error, "error");
    return;
  }
  loginButton.textContent = "Sign out";
  setStatus("Signed in with GitHub.", "success");
  updateSaveButton();
  if (state.vault && state.dirty) probeDirtyRemote();
  else loadVault({ silent: true });
});

handleOAuthCallback();

const SIDEBAR_KEY = "myvault_sidebar_collapsed";
const sidebarCollapseButton = document.querySelector("#sidebar-collapse");
function applySidebarState() {
  const collapsed = localStorage.getItem(SIDEBAR_KEY) === "1";
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  if (sidebarCollapseButton) {
    sidebarCollapseButton.innerHTML = collapsed
      ? "→"
      : "← <span>Collapse sidebar</span>";
    sidebarCollapseButton.setAttribute(
      "aria-label",
      collapsed ? "Expand sidebar" : "Collapse sidebar",
    );
    sidebarCollapseButton.setAttribute("aria-expanded", String(!collapsed));
  }
  return collapsed;
}
applySidebarState();
sidebarCollapseButton?.addEventListener("click", () => {
  const collapsed = document.body.classList.toggle("sidebar-collapsed");
  localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
  applySidebarState();
  window.dispatchEvent(new Event("resize"));
});

document.querySelectorAll("[data-icon]").forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});
document.querySelectorAll(".nav-link").forEach((el) => {
  el.setAttribute("aria-label", VIEWS[el.dataset.view].title);
  el.title = VIEWS[el.dataset.view].title;
});
document
  .querySelector(".brand")
  .addEventListener("click", () => navigate("home"));
document.querySelector("#workspace-date").textContent =
  new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
document.querySelector("#global-search").addEventListener("input", (event) => {
  // Ignore phantom input events (browser autofill / programmatic changes) when the
  // box is not focused — they were bouncing users back to #search after nav clicks.
  if (document.activeElement !== event.target) return;
  ui.globalQuery = event.target.value;
  navigate(ui.globalQuery.trim() ? "search" : "home");
});
window.addEventListener("hashchange", () => {
  const view = location.hash.slice(1);
  if (VIEWS[view] && view !== "search") navigate(view);
});
window.addEventListener("keydown", (event) => {
  const editing = event.target.closest(
    "input, textarea, select, [contenteditable], dialog",
  );
  if (
    event.key === "/" &&
    !editing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    event.preventDefault();
    document.querySelector("#global-search").focus();
  }
});
window.addEventListener("focus", () => {
  if (!state.vault) return;
  const before = lastReminderDate;
  refreshDailyReminder();
  if (before && before !== lastReminderDate) render();
  requestAutoRefresh();
});

if (localStorage.getItem(TOKEN_KEY)) {
  loginButton.textContent = "Sign out";
}

globalThis.myVaultAIBridge = Object.freeze({
  getVault: () => state.vault,
  isSignedIn: () => Boolean(localStorage.getItem(TOKEN_KEY)),
  getRevision: () => state.revision,
  uid,
  call,
  escapeHtml,
  applyLocalVault(nextVault, message) {
    state.vault = normalizeVault(nextVault);
    markDirty();
    render();
    setStatus(message, "success");
  },
});

const cached = readCache();
const initialView = location.hash.slice(1);
if (VIEWS[initialView] && initialView !== "search") state.view = initialView;
else if (initialView === "constellation") {
  state.view = "home";
  history.replaceState(null, "", "#home");
}
viewTitle.textContent = VIEWS[state.view].title;
document.title = `${VIEWS[state.view].title} · MyVault OS`;
document.querySelectorAll(".nav-link").forEach((el) => {
  if (el.dataset.view === state.view) el.setAttribute("aria-current", "page");
  else el.removeAttribute("aria-current");
});
state.remoteSha = localStorage.getItem(SHA_KEY) || null;
if (cached) {
  state.vault = cached;
  state.dirty = localStorage.getItem(DIRTY_KEY) === "1";
  render();
  updateSaveButton();
  if (localStorage.getItem(TOKEN_KEY)) {
    if (state.dirty) {
      setStatus("Local changes are ready. Checking GitHub…");
      probeDirtyRemote();
    } else {
      setStatus("Loaded from local cache. Refreshing from GitHub…");
      loadVault({ silent: true });
    }
  } else {
    setStatus("Loaded from local cache. Sign in to sync with GitHub.");
  }
  refreshDailyReminder();
} else if (localStorage.getItem(TOKEN_KEY)) {
  updateSaveButton();
  loadVault();
} else {
  state.vault = structuredClone(DEFAULT_VAULT);
  render();
  setStatus(
    "New local vault started. Sign in with GitHub to sync it to your myvault-data repo.",
  );
  refreshDailyReminder();
}
startVaultSync();
