# 工作日誌 Work Log — design (2026-12-17)

Status: approved approach A (owner pick, 2026-12-17); awaiting doc approval.

## Intent / why

Anthony (owner) wants one place to review **every person's logins and changes** across the
five MEYER accounting systems (MPL · GPL · EIC · IDEAL · MCL): who logged in, when, and what
was revised or added, plus narrative notes. Today each system's activity lives only in that
person's browser `localStorage`, so nothing aggregates. The myvault-api Cloudflare Worker is
the single point every session converges on — the owner's GitHub door and the two-gate
Auditor & Team Portal (code sessions for auditor + teamplayers) both fetch system HTML
through `accounting-system`. The log therefore lives in the Worker, and the review view
lives in MyVault OS.

## Goals

- Central **owner-only** view in MyVault OS: new nav item **Work Log 工作日誌**.
- Automatic events from **all session types** (owner GitHub, portal code incl. AUDITOR and
  teamplayers): `login` (fresh credential entry), `resume` (page open restoring an existing
  session), `logout` (explicit sign-out), `save` (company data store written, coalesced).
- Scope: the **five MEYER systems only**. SAL and MINGS (independent owners) are excluded at
  the injection/token allowlist — their activity never enters this log.
- Manual narrative notes added by the owner in the same view (`note` events).
- Filters: date range (default last 7 days), person, system, event kind.
- Columns: Time (HK) · Person · System · Event · Detail/Narrative.
- Retention 180 days (KV per-key expiry).

## Non-goals / anti-goals

- NOT a tamper-proof security audit. Events report the username the system session claims;
  the per-session token proves system access, not identity. Same "workflow gate, not real
  security" philosophy as the systems themselves. Stated plainly in the view footer.
- No edits to the five system HTML files (capture is injected at serve time).
- No logging of balances, amounts, journal lines, account names or any store **values** —
  metadata only: store key label, byte size, username, timestamp, kind.
- Team/auditor never see the log (they never see MyVault).
- Not a sync mechanism for the books themselves.

## Approach (picked: A)

- **A (picked)**: Worker injects a capture bootstrap into every served system HTML; events
  post to a new Worker action; KV storage; central MyVault view. Zero system-file edits.
- B (rejected): per-system log tab — stays per-browser, five copies, portal sessions awkward.
- C (rejected): manual-only diary — no automatic trail of logins/revisions.

## Components

### 1. Capture bootstrap (injected by `handleAccountingSystem`)

Appended inside `<head>` of the served HTML (same technique as the portal's bootstrap),
**only for the five-system allowlist** (`mpl, gpl, eic, ideal, mcl`):

- Sets `window.__wl = { t: <token>, s: <systemKey> }`.
- **Frame-walking capture**: modules run in nested same-origin `srcdoc` iframes, and each
  realm has its own `Storage.prototype`, so the bootstrap patches **every realm**: its own
  window plus each same-origin child frame recursively, on frame `load` and via a
  MutationObserver for dynamically added iframes. Per-realm patching (not reliance on shared
  prototypes) is correct in Chrome/Edge/Firefox/Safari alike.
- Wraps `Storage.prototype.setItem` / `removeItem` per realm (calls original first, then
  fire-and-forget):
  - key === `{co}_hub_current_session`: set → `login` event (user = value); remove →
    `logout` **only if a login/resume was observed earlier in this page session** (in-memory
    flag; suppresses the portal's pre-login session clear).
  - key starts with `{co}_` and is a **data** key (not `_hub_accounts`, `_hub_current_session`,
    seed flags, AI/chat keys): buffered into a **2 s trailing coalescing window across keys**;
    one `save` event per window, detail = friendly labels + total bytes; if the window holds
    ≥ 8 stores, detail is prefixed "Snapshot restore/import 還原／匯入" (bulk restore reads as
    one event, not fifteen edits).
- On init, if the session key already holds a username → one `resume` event per page load
  (long-lived sessions still show daily access in the log).
- Never throws into the host page: whole wrapper in try/catch; fetch failures ignored.
- Local `file://` copies carry no valid token → events silently rejected (expected).

Friendly label map (Worker-side, shared with view): `acc_journal` Journal 日記帳,
`acc_coa` Chart of Accounts 科目表, `acc_tb` Trial Balance 試算表, `acc_draft` Draft journals
草稿分錄, `ivt_*` Investments 投資, `dn_list`/`cn_list`/`rc_list` DN/CN/Receipt 通知單／收據,
`property_master`/`lease_status` Property 物業, other `{co}_*` = raw key.

### 2. Per-session log token

- Worker signs `HMAC-SHA256(WORKLOG_SECRET, systemKey + "." + issuedAtMs + "." + nonce)`;
  token string `systemKey.issuedAtMs.nonce.sig`; TTL 12 h; verified on `worklog-event`.
- New Worker secret `WORKLOG_SECRET` (random, `wrangler secret put`).
- Binds system + freshness only; username is reported by the session (see non-goals).

### 3. Storage — new KV namespace `WORKLOG`

- Key: `wl:{YYYYMMDD}:{HHmmssSSS}:{rand6}` (UTC date prefix for day-range queries).
- Value JSON: `{ ts, system, user, kind, detail, bytes? }`.
- `expirationTtl: 15552000` (180 d).
- Unique key per event → no KV per-key write-rate contention.

### 4. Worker actions (src/worklog.js, router cases in index.js)

- `worklog-event` { token, user, kind, detail, bytes? }: origin allowlist; verify HMAC + TTL +
  system ∈ five-system allowlist; validate kind ∈ login/resume/logout/save; user ≤ 64 chars,
  detail ≤ 300; write KV; respond `{ok:true}`. No owner auth (bootstrap has no GitHub token).
- `worklog-list` { from, to, system?, user?, kind? }: origin + `verifyOwner`; list each day
  prefix in range (limit 1000/day), merge, sort desc, filter; cap 2000 rows returned.
- `worklog-note` { text, system?, user? }: origin + `verifyOwner`; kind `note`, user =
  payload.user || owner login, detail = text (≤ 500); write KV.

### 5. MyVault view (app.js)

- Nav button `data-view="worklog"`, label **Work Log 工作日誌** (after Accounting System).
- `renderWorklog()`: signed-in owner only (guests see a sign-in note, like other consoles).
  Controls: from/to date inputs (default today−6 → today), person/system/kind selects,
  Refresh; table Time (HK, `formatTime` existing helper) · Person · System · Event ·
  Detail; note form (text + optional person/system) posting `worklog-note`; footer states
  the operational-journal limitation bilingually.
- Styling follows existing MyVault table/console classes (no new design language).

## Constraints

- KV list is ascending + cursor; day-prefix keys make range queries bounded.
- Systems run in srcdoc iframes on `anthonymankaho.github.io` → bootstrap fetch carries that
  Origin (already in ALLOWED_ORIGINS).
- Bootstrap must not alter host behaviour: original storage methods called first; wrappers
  transparent; debounce trailing-edge so a burst of writes yields one event.
- `serializeSelf` saved copies may embed a stale token → rejected silently (acceptable).

## Testing

- vitest: token sign/verify/expiry/tamper; event validation; owner gate on list/note;
  day-range merge/filter; note write; bootstrap wrapper logic in a VM with localStorage +
  fetch mocks (login/resume/logout suppression, coalescing window, data-vs-session keys).
- Real-browser end-to-end after deploy: portal code session → team login → `worklog-list`
  shows the login; reopen with existing session → resume event; owner shell login → login
  event; **a save inside a nested module iframe** → one coalesced save event; bulk import →
  single restore-labelled event; owner adds a note → appears.

## Builder-check resolutions (2026-12-17)

1. **Nested-iframe capture** — modules write in child realms; bootstrap patches every
   same-origin realm recursively (load + MutationObserver). Per-realm patch is cross-browser;
   no reliance on shared prototypes. (My call; required by the intent.)
2. **SAL/MINGS** — excluded via allowlist; independent owners' activity never logged here.
   (Answered by the session scope: five MEYER systems.)
3. **Long-lived sessions** — added `resume` kind on page open with an existing session, so
   "who accessed when" is not under-reported. (My call; serves the stated intent.)
4. **Bulk restore bursts** — 2 s cross-key coalescing; ≥ 8 stores labelled restore/import.
   (My call; readability.)

## Rollout

1. `wrangler kv namespace create WORKLOG` → binding in wrangler.jsonc.
2. `wrangler secret put WORKLOG_SECRET`.
3. Implement src/worklog.js + bootstrap injection + router cases; app.js view.
4. vitest green → deploy Worker → push myvault-os (Pages serves the view).
5. Browser end-to-end; report.

## Left to the builder

- Exact debounce implementation and label-map completeness.
- View table markup within existing MyVault classes.
- Nonce generation (crypto.randomUUID).
