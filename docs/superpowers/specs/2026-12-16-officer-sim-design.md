# Officer Sim (C) — full design, approved 2026-12-16

## Intent
Invert the player identity: play ONE officer inside an AI-run world (RTK8-style career),
not a state. Approved scope C (full sim), phased C1–C5, each shippable and tested.

## Core model
- `state.playerOfficerId` — the player's officer. `state.playerState` = the state served
  (derived from officer.state; changes on wander/rebel/employment).
- All states run `runAiTurn`, including the served state; AI skips the player officer.
- Player officer has one action/turn (like every officer) plus personal agency actions.
- Career stats on the officer: `merit` 功績, `trust` 信任 (lord→you), `loyalty` (you→lord,
  existing field reused). Office promotion by merit thresholds when slots free; 爵 grants
  by lord events (C4).
- Lord = state.states[playerState].ruler (AI). Relationship drives grants/punishment.

## Subsystems & phases
### C1 career core + lord tasks (this plan)
- Title screen: after state pick, officer picker (default ruler). `createGame(scenario,
  playerState, difficulty, seed, playerOfficerId)`.
- `state.tasks`: ≤2 active, issued at turn start by ruler AI from state needs
  (develop/recruit/attack/defend/diplomacy), each with baseline snapshot, deadline
  (+6 turns), merit reward. Completion checked at endTurn against baselines/outcomes;
  expired/failed → trust −; completed → merit + trust +.
- Merit also from develops/battle wins attributable to player officer; trust drifts with
  outcomes and loyalty.
- Office auto-promotion: merit thresholds [0,100,250,450,700,1000,1400,1900,2500,3200]
  map to OFFICES grades low→high; lord grants highest free slot ≤ earned grade.
- Action attribution: engine actions requiring an officer accept only playerOfficerId
  when called from UI (develop/recruit/search/reward/transfer/stratagem/diplomacy envoy/
  attack commander). Tax & state policy = lord AI only.
- UI: career card (merit/trust/loyalty/office/task list with progress), officer picker,
  tasks panel; endTurn flow: AI all states → tasks issue/resolve → upkeep → arrivals.
- C1 game-over: player officer dead/captured → outcome "career ended" (prisoner depth C3).
- GAME_VERSION 2→3 (old saves rejected; documented).
### C2 agency
request (office/transfer/command troops), resign (free in city), wander (free officer
moves to another state's city; employment interview = debate minigame reuse), rebel
(seize current city if loyalty<30 + troops support → new state or vassal offer), coup
(depose ruler if trust<25 + merit high + officers support → become ruler, stability hit).
### C3 personal war & prisoner
hex battles: player controls only own unit(s), rest AI; duels/debates personal; capture →
prisoner state with events (ransom/escape/employ by captor/execute); death/execution =
defeat; state fall → officer becomes free, game continues.
### C4 lord relationship & goals
ruler AI grants/dismisses/executes by trust+suspicion; succession purge risk; 爵 grants;
victory = unification by your lord while serving, or by you as ruler; defeat = death/
execution; career summary screen.
### C5 balance/polish/docs
task difficulty tuning, trust curves, event chains, help/README, provenance notes.

## Constraints
- Reuse existing engine/actions; no parallel economy. Pure logic node-testable.
- Offline single-folder; original code/art; provenance discipline unchanged.
- Saves versioned; ledger tracks phase progress across sessions.

## Left to builder
task baseline mechanics, merit/trust curves, UI placement, promotion slot handling,
AI task-choice heuristics.