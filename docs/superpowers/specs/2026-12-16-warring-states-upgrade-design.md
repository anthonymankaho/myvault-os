# Warring States game upgrade — design (approved 2026-12-16)

## Intent
Upgrade the 春秋戰國 Warring States game (games/warring-states.html + ws-*.mjs) on
anthonymankaho.github.io/myvault-os per the user's six-point spec, plus a new
court-office system. User approved the design in conversation and said STARTING BUILD,
including commit + push to GitHub afterwards.

## Goals / non-goals
- Goals: the six spec items + office system below; keep the game fully offline
  (single-folder static files, no CDN, no external map assets); keep engine pure
  logic unit-testable in Node; keep provenance discipline (史實/演義/待考).
- Non-goals: no rewrite of battle/hex systems, no new scenarios, no AI overhaul
  beyond what the new systems require.
- Anti-goals: copyrighted map tiles; breaking existing saves silently (version bump
  is explicit); stat inflation beyond cap 100.

## Decisions (user-approved)
1. **Map**: keep hand-authored SVG base map; redraw more realistic coastline and
   terrain (mountain ranges, river courses, regional terrain tinting); territory
   shading raised from 10% to ~22–25% opacity using per-city influence blobs plus
   hull outline, so 勢力範圍 is clearly visible.
2. **Officer stats**: +10 to all five stats of every historical officer, capped at
   100. Implemented in the `O()` factory in ws-data.mjs (data level).
3. **Commander requirement**: remove the `lead > 40` filter in openMilitary
   (ws-ui.mjs) entirely — any active officer can command.
4. **Affinity 好感度**: relations keep internal −100…100 value; affinity shown and
   gated as `affinity = round((value + 100) / 2)` (0–100). Tiers exactly:
   同盟 >80, 普通 >50, 險惡 >30, 敵對 >10, ≤10 = 戰爭. Alliance action requires
   affinity >80 (value >60). War flag: on at affinity ≤10, off above 20 (hysteresis).
   Scenario relation values stay as authored (mapped at init/display).
5. **Ranks 爵位 (ruler-only bonus)**: per-state rank 王+10 / 公+7 / 伯+5 / 侯+3,
   applied to the **ruler's** five stats only, cap 100. Initial historical ranks:
   周=王(天子), 楚/吳/越=王(自稱), 宋=公, 秦/鄭=伯, others=侯. Rank stored on
   state; bonus recomputed from baseStats on rank change and succession.
6. **Zhou commands 天子令** (player-only when playing 周, cooldowns in turns):
   - 天子令・公敵: all other living states' relations with the target set to
     hostile (affinity ≈13, war=true), symmetric. Cooldown 12.
   - 天子令・封爵: target state's rank up one step (侯→伯→公→王); target's
     affinity toward 周 +20. Cooldown 6. Cannot target self or a 王.
   - 天子令・收稅: every living state with affinity toward 周 >30 pays 10% of its
     capital gold to 周's capital; states at affinity 11–30 refuse and lose 5
     affinity toward 周. Cooldown 12.
7. **Court offices 官員系統 (new)**: 10 grades, bonus to all five stats of the
   office holder, cap 100:
   相國(+10,1席) 上將軍(+9,1) 上卿(+8,2) 亞卿(+7,2) 卿(+6,3) 五大夫(+5,4)
   上大夫(+4,∞) 中大夫(+3,∞) 下大夫(+2,∞) 郎中(+1,∞).
   Chu's top civil office displays as 令尹. Player appoints/dismisses in the
   officer modal, fee 100–500金 by grade paid from capital. Ruler cannot hold an
   office. AI auto-appoints best officers. Historical seeding per scenario
   (e.g. 商鞅=相國秦, 廉頗=上將軍趙, 藺相如=上卿趙, 春申君=令尹楚).

## Architecture calls (builder)
- `officer.baseStats` snapshot at creation; `refreshStats(state, officer)` recomputes
  `stats = clamp(baseStats + rankBonus(if ruler) + officeBonus, 0, 100)`. Called on
  init, appoint/dismiss, rank change, succession, scripted ruler changes, defection
  and capture/release (office cleared on state change).
- New module `ws-court.mjs`: RANKS, OFFICES, affinity helpers (affinityOf, tierOf),
  appointOffice/dismissOffice, zhouCommand, seedCourt. Engine imports it; UI imports
  constants. Keeps ws-diplomacy focused on envoy actions.
- GAME_VERSION 1→2 (old saves rejected by existing validate() with clear message).
- AI: auto-appoint offices once per turn (cheap greedy by stats); AI does not use
  天子令 (Zhou AI stays passive — documented).
- Tests: extend node:test suite — stats +10 cap, no lead filter (UI-only, assert
  engine attack works with low-lead commander), affinity tiers & alliance gate,
  rank bonus ruler-only, office slots/fees/cap, zhou commands effects+cooldowns,
  save round-trip at version 2.

## Left to builder
Exact SVG geometry of the upgraded map; historical seeding lists per scenario;
office fee curve; UI placement details (diplomacy panel shows affinity+tier+rank;
officer modal shows office controls; Zhou commands card in diplomacy tab).