# Warring States Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (user ordered STARTING BUILD; native inline execution — no background agents on this PC per user's standing note). Steps use checkbox syntax.

**Goal:** Six-point game upgrade (real-terrain map + visible territories, +10 officer stats, no commander lead gate, 0–100 affinity tiers, ruler-only Zhou ranks, three 天子令) plus a 10-grade court-office system.

**Architecture:** New pure-logic module `games/ws-court.mjs` (ranks, offices, affinity helpers, Zhou commands) imported by engine/UI; `officer.baseStats` + `refreshStats()` recompute effective stats (cap 100); map stays hand-authored SVG in ws-ui.mjs.

**Tech Stack:** Vanilla ES modules, node:test (Node 24), static GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-16-warring-states-upgrade-design.md`

## Global Constraints
- Fully offline: no CDN, no external assets; hand-authored SVG only.
- All effective stats capped at 100; bonuses never double-count (recompute from baseStats).
- Affinity = round((value+100)/2); tiers 同盟>80 普通>50 險惡>30 敵對>10 ≤10戰爭; alliance gate affinity>80; war on ≤10, off >20.
- Rank bonus ruler-only: 王+10 公+7 伯+5 侯+3. Office bonus holder-only, grades +1…+10.
- GAME_VERSION 1→2; old saves rejected with clear message (existing validate()).
- Provenance discipline: office/rank names historical; game-balance numbers are design estimates.
- Commit messages end with `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

## Review Focus
- Low-lead commander (lead 10) must be able to attack/move — engine has no gate, UI filter removed.
- Stat cap: 白起 lead 98+10→100; rank/office removal must restore exact base (no clamp drift).
- Ruler succession/death/defection: rank bonus follows the office of ruler, not the person; offices cleared on defection/capture.
- Zhou commands when Zhou dead or player not Zhou → rejected; cooldowns enforced; 封爵 at 王 rejected.
- Save round-trip v2 with baseStats/office/rank fields; old v1 save rejected cleanly.

---

### Task 1: ws-court.mjs — constants + affinity helpers
**Files:** Create `games/ws-court.mjs`; Test `test/ws-court.test.mjs`
**Interfaces (produces):**
- `RANKS = { wang:{name:"王",bonus:10}, gong:{name:"公",bonus:7}, bo:{name:"伯",bonus:5}, hou:{name:"侯",bonus:3} }`, `RANK_ORDER=["hou","bo","gong","wang"]`
- `OFFICES` ordered array of `{key,name,bonus,slots,fee}`: chancellor 相國+10/1/500, generalissimo 上將軍+9/1/450, shangqing 上卿+8/2/400, yaqing 亞卿+7/2/350, qing 卿+6/3/300, wudafu 五大夫+5/4/250, shangdafu 上大夫+4/∞(null)/200, zhongdafu 中大夫+3/∞/150, xiadafu 下大夫+2/∞/120, langzhong 郎中+1/∞/100. `OFFICE_BY_KEY` map. Chu display override: `officeName(key,stateKey)` → 令尹 for chancellor of chu.
- `affinityOf(relation)` → round((value+100)/2); `tierOf(affinity)` → {key:"alliance"|"normal"|"tense"|"hostile"|"war", name:"同盟"|"普通"|"險惡"|"敵對"|"戰爭", color}
- `INITIAL_RANKS` per state key (zhou/wu/yue/chu=wang, song=gong, qin/zheng=bo, rest hou)
- [ ] Test: affinityOf({value:-100})=0, {value:100}=100, {value:0}=50; tierOf boundaries 81/80/51/50/31/30/11/10; RANKS bonuses; OFFICES length 10, bonuses 10…1.
- [ ] Run `node --test test/ws-court.test.mjs` → fail (module missing), implement, pass. Commit.

### Task 2: ws-data.mjs — +10 stats, version 2
**Files:** Modify `games/ws-data.mjs` (O factory ~line 120, GAME_VERSION line 14); Test `test/ws-data.test.mjs` (extend)
- [ ] Test: every OFFICERS entry stats = min(100, authored+10) — assert 白起 lead 100, 商鞅 pol 100, 孔子 cha 100, low officer 衛元君 lead 20; GAME_VERSION===2.
- [ ] O() adds +10 clamped; bump version. Run ws-data tests pass. Commit.

### Task 3: engine — baseStats, refreshStats, ranks, offices, Zhou commands
**Files:** Modify `games/ws-engine.mjs` (createGame, place, succeedRuler, defectOfficer, eliminateState, buildApi), `games/ws-events.mjs` (ruler effect); Create functions in `games/ws-court.mjs`; Test `test/ws-court.test.mjs` + `test/ws-engine.test.mjs`
**Interfaces (produces):**
- `refreshStats(state, officer)` — stats = clamp(baseStats + (ruler? RANKS[state.rank].bonus:0) + (office? OFFICE_BY_KEY[office].bonus:0), 0, 100)
- `appointOffice(state, officerId, officeKey)` → {ok,reason?}; checks: active, not ruler, slot free (count officers of same state with same office), fee from capital gold; sets officer.office, refreshStats. `dismissOffice(state, officerId)` free, clears office, refreshStats.
- `zhouCommand(state, cmd, targetKey)` → {ok,reason?,text?}; cmds "publicEnemy"|"enfeoff"|"tax"; requires playerState==="zhou" && zhou alive; cooldowns `state.zhouCooldowns={cmd:turnAvailable}` (12/6/12); effects per spec; logs via engine log().
- `seedCourt(state, scenario)` — scenario.officeSeeds `{stateKey:{officerId:officeKey}}` applied at createGame (no fee); AI greedy fill in Task 5.
- createGame: state.states[key].rank = scenario.ranks?.[key] ?? INITIAL_RANKS[key] ?? "hou"; officer.baseStats={...stats}; officer.office=null; after rulers set → refreshStats ruler; seedCourt.
- succeedRuler / events "ruler" effect / defectOfficer / eliminateState / capture paths: clear office on state loss, refreshStats old+new ruler.
- [ ] Tests: ruler of qin (bo+5) stats = base+5 while non-ruler officers unchanged; appoint 相國 on officer → +10 all stats; dismiss → exact base restored even at cap (use 白起 lead 100 case); slot limit rejects 2nd chancellor; ruler appoint rejected; fee deducted; enfeoff qin bo→gong ruler +2 more; publicEnemy sets all relations war & affinity≤15; tax moves gold & refuses low-affinity; cooldown rejects immediate reuse; non-zhou player rejected; succession transfers rank bonus.
- [ ] Implement, run `node --test test/ws-court.test.mjs test/ws-engine.test.mjs` pass. Commit.

### Task 4: diplomacy affinity gates
**Files:** Modify `games/ws-diplomacy.mjs` (adjustRelation, alliance gate, nap/trade gates use affinity), `games/ws-engine.mjs` attack war check unchanged; Test `test/ws-court.test.mjs`
- [ ] Tests: alliance rejected at affinity 80 (value 60), allowed attempt at 81+; war flag set when value drops to ≤-80, cleared above -60; gift still raises value.
- [ ] adjustRelation: war on affinity≤10, off >20; alliance gate `affinityOf(r) <= 80 → reject "好感度未足（須>80）"`. Update DIPLOMACY_ACTIONS.alliance.desc. Run tests. Commit.

### Task 5: AI office auto-appointment
**Files:** Modify `games/ws-ai.mjs` (runAiTurn step 0), `games/ws-engine.mjs` buildApi (add appointOffice); Test `test/ws-engine.test.mjs`
- [ ] Test: after endTurn, AI state has ≥1 office holder when it has ≥2 non-ruler officers and gold.
- [ ] Greedy: sort non-ruler officers by stat sum, fill highest free slot affordable (fee from capital), once per turn, max 3 appointments. Commit.

### Task 6: UI — gates, affinity, offices, ranks, Zhou commands
**Files:** Modify `games/ws-ui.mjs`
- [ ] openMilitary: drop `o.stats.lead > 40` filter + toast text (any officer).
- [ ] renderDiplomacyPanel: show affinity 0–100 + tier name/color + state rank pill; hint text updated (同盟須好感>80).
- [ ] openDiplomacy target dropdown: affinity+tier instead of raw value.
- [ ] openOfficer: show 官階 row + office select/appoint/dismiss buttons (mine, active, not ruler); show ruler rank bonus note.
- [ ] Diplomacy tab: when playerState==="zhou", 天子令 card with 3 buttons + target select + cooldown display, wired to zhouCommand.
- [ ] Officers/city tables: office column next to 職.
- [ ] Help text: add affinity tiers, ranks, offices, 天子令 paragraphs.
- [ ] Verify: `node --test` all green; browser smoke via headless check (Task 8). Commit.

### Task 7: map upgrade
**Files:** Modify `games/ws-ui.mjs` renderBaseMap + renderMap territories
- [ ] Redraw coastline (Bohai bay indent, Shandong peninsula, Liaodong), add terrain tint regions (mountain belts 太行/秦嶺/巫山/燕山/泰山, forest south, plains), keep rivers/lakes/labels; territories: per-city circle r≈48 fill-opacity 0.22 + hull stroke 0.5 opacity; legend unchanged.
- [ ] Headless render check: node script imports ws-ui? (DOM-dependent — instead extract nothing; verify via browser screenshot in Task 8). Commit.

### Task 8: verification + ship
- [ ] `node --test test/ws-*.test.mjs` full suite green.
- [ ] Headless browser smoke if available (playwright/puppeteer in repo? else `start` local server + manual instructions); at minimum node syntax check `node --check` each modified .mjs and a jsdom-free import test of ws-court/ws-data/ws-engine.
- [ ] Update games/WARRING-STATES.md + README feature notes (project-progress-doc-updater discipline).
- [ ] Commit all, push to GitHub (user pre-approved), confirm Pages deploy.