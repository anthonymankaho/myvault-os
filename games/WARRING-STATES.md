# 春秋戰國 · Warring States — MyVault OS Grand Strategy

An original, self-contained, turn-based historical grand-strategy game for the
MyVault OS HTML platform. It studies the *strategy philosophy* of classic
historical simulators (KOEI Romance of the Three Kingdoms VI) — officer/city
management, domestic affairs, diplomacy, calculated battle, score-based AI —
and re-implements it as an original engine. **No copyrighted code, art, music,
portraits, maps, UI, text or data tables from any commercial game are used.**

- Era: Eastern Zhou → Spring & Autumn → Warring States (six scenarios, 506–238 BC).
- Platform: browser HTML5/CSS/JS ES-modules, desktop-first, zero external dependencies.
- Opens inside the MyVault OS **Games** view (embedded iframe) or standalone.

## Run / preview

The game uses ES modules, so serve the repo over HTTP (modules do not load from `file://`):

```
cd myvault-os
npx serve .            # or: python -m http.server 8000
# hub:      http://localhost:8000/#games  → "Start a campaign"
# standalone: http://localhost:8000/games/warring-states.html
```

Live (after deploy): `https://anthonymankaho.github.io/myvault-os/games/warring-states.html`.

## Architecture (data → state → logic → UI)

Game State is the single source of truth; the UI only renders it and calls engine actions.

| Module | Role |
|---|---|
| `ws-data.mjs` | States, 40 cities on approximate real geography (lon/lat projected) + adjacency, ~150 officers, traits, personalities, **troop types**, terrain effects |
| `ws-scenarios.mjs` | 5 scenarios (ownership/placements/relations), scripted + random **event library** (provenance-tagged) |
| `ws-util.mjs` | Seeded RNG (mulberry32), clamp/round/jitter, calendar helpers |
| `ws-engine.mjs` | State creation, turn flow, economy, domestic, personnel, armies/logistics, intelligence, troop composition, victory |
| `ws-battle.mjs` | Battle record (`createBattle`), finalize/captures, and `autoResolveBattle` (快速結算 / AI-vs-AI), which plays the battle out on the tactical board unattended. The older abstract formula (`battleRound`/`autoTactic`) is kept for the classic tactic modal and tools |
| `ws-battle-rules.mjs` | Pure battle-rule data + formulas: weather (incl. seasonal opening weather), counters, terrain, walls, morale, stratagems, supply rates |
| `ws-battlefields.mjs` | Famous-battlefield maps 名戰場 (hand-made, original 13×9 layouts) and `battlefieldFor` lookup |
| `ws-hexbattle.mjs` | **Square-grid war-chess (戰棋) battlefield layer** (RTK6-style, original): square terrain tiles, troop-type miniatures, move points / range / ZOC, fort (city wall) breach & occupation, commander duels, supply/morale ticks; aggregates synced back to the strategic battle |
| `ws-ai.mjs` | Score-based AI: candidate → evaluate → score → strategic modifier → risk → execute |
| `ws-diplomacy.mjs` | gift/alliance/nap/trade/threaten/persuade/coalition/break/aid/surrender; affinity-gated (alliance needs 好感>80) |
| `ws-court.mjs` | **Court system (v2)**: Zhou ranks 爵位 (ruler-only bonus 王+10/公+7/伯+5/侯+3), 10-grade court offices 官階 (holder bonus +1…+10, slots, fees), affinity tiers 好感度 (同盟>80/普通>50/險惡>30/敵對>10/≤10戰爭), 天子令 (公敵/封爵/收稅, Zhou-player-only with cooldowns), `refreshStats` recomputes effective stats from `baseStats` (cap 100) |
| `ws-events.mjs` | Scripted historical chains + random events; effect interpreter |
| `ws-save.mjs` | Full-state serialize/validate/deserialize; 9 manual slots + separate autosave; export/import JSON |
| `ws-ui.mjs` + `warring-states.html` | SVG strategic map over an **original antique geographic base map** (coast/Bohai/Yellow/East seas; 河水/江水/淮水/濟水/渭水/汾水/漢水; 雲夢澤/洞庭/彭蠡澤/具區; 太行/秦嶺/泰山/華山/巫山/燕山), panels, dialogs, battle screen, save/load, help |

### Strategic map & city icons / 大地圖與城池圖示 (2026-12-19)

- **Map**: roads between adjacent cities, state territory fills (cached Voronoi clipped to land) with glowing borders, faint state names, animated march banners with route dashes, siege ⚔ markers.
- **Zoom/pan**: 1×–4× wheel zoom toward the cursor, double-click zoom, drag pan, two-finger pinch, +/−/arrow keys, animated zoom buttons. Pan/zoom only rewrites the SVG `viewBox` (no re-render).
- **Level of detail**: `data-lod` 0/1/2 scales city labels and hides minor-city troop counts / defense rings when zoomed out; state names fade in close-up. Troop counts use `18k` style.
- **City icons**: original SVG glyphs by tier (capital = palace towers, major = walled keep, minor = small fort) tinted by owner, with a defense ring and a siege pulse.
- Screenshots: `docs/screenshots/ws-san7/`.

### Tactical board update / 戰棋改版

- The tactical board is a 13×9 square grid with four-direction movement and Manhattan range. Legacy `hex*` exports remain for older callers; gameplay uses `grid*` helpers.
- Each troop type renders as an original, beveled SVG miniature with its own silhouette (horse, bow/crossbow, chariot, ship, spear/guard). No external art or runtime dependencies.
- At city defense 0, the gate is a reachable movement tile and is no longer an attack target. Moving an attacker onto it concludes the siege and captures the city. Direct attacks against a breached fort are ignored.
- Field-battle council deployment now safely handles battles without a city fort.

### Battle depth upgrade / 戰棋深化 (2026-12-19)

Rules live in `games/ws-battle-rules.mjs` (pure data + formulas, covered by `test/ws-battle-depth.test.mjs`); `ws-hexbattle.mjs` applies them. Ideas are generic strategy-genre mechanics; all code and art are original.

- **Walls & gate 城牆/城門**: a wall column (col 9) with a gate (row 5). Segment HP = `wallMaxFor(city defense)`; gate = 70% of it. 破城 (breach) rams do ×1.6 (gate ×2.2) at a 3% self-loss; 火攻 vs walls/gate only works in dry weather. Defenders can stand on wall cells; a destroyed segment/gate opens the line. City defense mirrors the remaining wall.
- **Weather 天候** (晴/雨/雪/霧/大風, drifting daily with a one-day forecast): rain/snow slow mounted/foot units and spoil fire, snow also drains attacker morale, fog cuts range and favours stratagems, 大風 boosts fire. Opening weather follows the season (`openingWeather`): snow only in winter, rain mostly in summer, clear skies most often in autumn.
- **Counters 兵種相剋** (`COUNTER` table): cavalry/胡 ×1.3 vs archers/crossbow, 戈 ×1.35 vs cavalry/chariots, chariots ×1.2 vs infantry, archers/crossbow ×1.15 vs mounted, infantry ×1.15 vs shooters, elite/guard ×1.12 vs infantry/shooters; shown as `相剋×1.30` in the log and in the damage preview.
- **Stratagems 計策 (SP-limited)**: 火計 / 混亂 / 挑撥 / 落石 / 水攻 / 鼓舞. Cost 1–2 計策點 (SP grows with commander 智力), success = f(caster 智力 vs target 智力/武力, terrain, weather), statuses (burning, confused, provoked) last a few turns.
- **Morale, training, rout 士氣/潰走**: morale drives damage and rout; routed units flee and rally; a unit can withdraw (撤出本隊) from the retreat zone with its troops preserved.
- **Supply 糧**: each side's depot (糧倉) feeds its units; a depot raid or an empty larder causes starvation attrition and morale loss.
- **Reinforcements 援軍**: defender reserve arrives on day 3, attacker reserve on day 4 when the source city can pay; countdown is shown in the info pills.
- **Duel 單挑**: needs both officers present, 武力>70 and adjacency; the target may refuse (chance from relative 武力, boldness, morale) which costs them 士氣-6 — so duels cannot be farmed. 3 rounds of 猛攻/佯攻/固守.
- **Capture 俘虜**: defeated enemy officers can be captured after the battle (`captureChance`, `applyBattleCaptures` in `ws-battle.mjs`).
- Battles are transient (not saved). Since the unification below, 快速結算 and AI-vs-AI battles use all of these rules too.
- Not done: covert ops, empty-fort gambit, rough-road morale penalty.

### Unified battle rules + famous battlefields / 戰法統一與名戰場 (2026-12-19)

**One rule set for every battle 所有戰鬥同一套規則.** `autoResolveBattle` no longer runs the old abstract formula. It builds the tactical board (`createHexBattle`) and plays it out unattended (`autoPlayHexBattle`): council with the 強攻 policy, the board AI giving orders for both sides each day, and duels fought with each officer's personality stance (`aiDuelStance`, `autoDuel`). So quick-resolve and AI-vs-AI battles now use terrain, weather, troop counters, morale and rout, depot supply, walls and gate, reinforcements, stratagems and commander stats, the same as a battle played by hand. In a battle you are watching, 快速結算 finishes the current board from where it stands instead of starting a fresh abstract fight. AI field battles keep the defending army. A full AI-vs-AI battle takes about 4 ms.

快速結算與 AI 之間的戰鬥不再使用舊的抽象公式，而是建立戰棋盤並自動下完：軍議取強攻、雙方每日由戰棋 AI 下令、單挑按武將性格選招。因此地形、天候、兵種相剋、士氣潰走、糧倉補給、城牆城門、援軍、計策及武將能力全部生效，與親自指揮一致。親征時按「快速結算」會由當前局面續下，不會重開。

- **Supply rate 糧耗**: a board day is far shorter than a strategic month, so daily food use is now 1% of troops for the attacker and 0.7% for the defender (was 3% / 2%). At 3%, armies starved by day 5 and almost every AI siege ended in retreat. 攻方每日耗糧 1%、守方 0.7%（原 3%／2%），否則 AI 攻城幾乎全數斷糧撤退。
- **Consistency check 一致性**: `test/ws-quickresolve.test.mjs` runs 120 seeded quick-resolves and 120 battles driven through the player's own entry points (council, daily orders, duel rounds, end day) and requires win rate within 10 points and attacker losses within 4 points. Measured: quick 94% wins / 4.0% losses, by hand 97% / 5.3%. Directional tests then confirm that walls, morale, food, terrain, weather (snow), commander stats and troop counters each move quick results the right way.
- **Campaign effect 戰役影響**: in a 6-seed × 60-turn AI campaign sample, city changes stayed level with the old resolver (6 vs 6). `tools/ws-balance-sim.mjs` results are unchanged in every scenario.
- **Known limit 已知限制**: sieges of river cities (水城, e.g. 濮陽, 郢 off the famous map) use an almost all-water board, so land armies crawl and most AI sieges there end in retreat. A land-with-river board for those sieges would fix it, but it would also change hand-played river sieges, so it is left as a follow-up.

**Famous battlefields 名戰場.** Seven hand-made maps are used when a battle happens at or near the place; every other battle keeps the generated map. A siege matches the besieged city; a field battle matches the road the armies were marching along (either direction). The board shows a banner with the battle, year, tag and a bilingual note, and place labels (rivers, hills, camps) on the map. Layouts are original, drawn from the written accounts below; no KOEI or other game material was used. 七幅手繪戰場，戰鬥發生於該地或附近時使用，其餘戰鬥照舊隨機生成。地圖為依史籍文字原創，未用任何 KOEI 或其他遊戲素材。

| Map 戰場 | Year | Tag | Used for | Layout 佈局 | Source |
|---|---|---|---|---|---|
| 長平 Changping | 前262–前260 | 史實 | siege of 長平; roads 長平–上黨, 長平–武安 | 丹水 runs north–south down a valley between two ridges, with two fords | 《史記·白起王翦列傳》 |
| 伊闕 Yique | 前293 | 史實 | siege of 洛陽; road 洛陽–宜陽 | 香山 and 龍門山 pinch the 伊水; road on the north bank, fords at both mouths | 《史記·白起王翦列傳》《水經注·伊水》 |
| 鄢郢 Yan–Ying | 前279–前278 | 史實 | siege of 郢; road 郢–宛 | a straight canal 引水渠 aimed at the walls, marsh to the south | 《史記·白起王翦列傳》《水經注·沔水》 |
| 邯鄲 Handan | 前259–前257 | 史實 | siege of 邯鄲; roads 邯鄲–武安, 邯鄲–鄴 | 太行 foothills to the west, 沁河 cutting across the plain before the walls | 《史記·平原君虞卿列傳》《魏公子列傳》 |
| 即墨 Jimo | 前284–前279 | 史實 | siege of 即墨; road 即墨–臨淄 | 燕營 on open, burnable fields; 墨水 loops past the walls with fords | 《史記·田單列傳》 |
| 桂陵 Guiling | 前354–前353 | 待考 | road 大梁–濮陽 | a road between low hills, Qi on the high ground to the right | 《史記·孫子吳起列傳》, 銀雀山漢簡《孫臏兵法·擒龐涓》 |
| 馬陵 Maling | 前342–前341 | 待考 | roads 濮陽–朝歌, 鄴–朝歌 | one narrow road between wooded slopes (「道陝而旁多阻隘」) | 《史記·孫子吳起列傳》 |

史實 = the battle and its terrain are described in the sources. 待考 = the battle is recorded but its site is disputed (桂陵: 長垣 or 菏澤; 馬陵: 大名, 范縣, 郯城 or 莘縣), so the map follows the written description and the road it is attached to is a game choice. Set `battle.battlefield = false` to force a generated map, or an id string to force a famous one.

## Core rules

- **Turn = one month.** Player commands → End Turn → AI states act → events → upkeep (income/consumption/growth/loyalty/aging) → marches arrive → battles → next player phase.
- **Domestic** (each consumes one officer action/turn): 開墾/商業/城防/治安/訓練/徵兵/賑濟. Gains scale with 政治/統率/武力/魅力 and traits (屯田×1.5, 築城×1.5, 商才×1.5, 兵家×1.5, 法家+15%).
- **Troop cap = RECRUITMENT limit, not garrison limit.** `troopCap = population × 20%`. New recruitment can never push troops above it (the math accounts for population shrinking as you recruit). Existing garrison — historical standing armies, reinforcements, captured troops merged in — **may exceed** 20%; it is never force-disbanded.
- **Troop types (兵種)** with attack/defense/cost/terrain: 步兵 1.0/1.0, 騎兵 1.3/0.8 (plain↑), 弩兵 1.15/1.15 (pass↑), 車兵 1.25/0.9 (Spring-Autumn plain↑), 水軍 1.0/1.05 (river↑), 銳士 1.35/1.25 (elite, costly). **State-specific special troops (特殊兵種, user-specified ratings)**: 周「近」9 (royal guards), 秦「胡」6 (Hu cavalry) +「射」7 (archers, range 2), 趙「胡」6, 韓/魏/齊「戈」5 (halberdiers), 楚「卒」6 (Chu levy). Each is recruitable only by its listed states and appears in that state's starting composition. Composition is conserved through recruitment, marches, merges and battle losses; battle damage is weighted by each side's composition and terrain.
- **Battle** is calculated, not pure RNG: troop size × commander leadership × morale × training × tactic × terrain × supply × wall × weather × troop-type × ±15% jitter. Player-involved battles open a **square-grid war-chess battlefield** (`ws-hexbattle.mjs`): units split by troop type, square movement / range (crossbow 2) / ZOC, terrain tiles, fort breach then occupation = capture, duels, supply/morale ticks; each troop type has a distinct miniature. A breached fort is a movement destination and is removed from attack targets. Walls/gate, weather, stratagems, morale/rout, depot supply, reinforcements, retreat, officer capture and duel refusal are described in *Battle depth upgrade* above. A 快速結算 button finishes the current board unattended under the same rules; AI-vs-AI battles are played on the board unattended too (see *Unified battle rules* above).
- **Victory**: own every active city (unification). **Defeat**: lose all cities.

## Court upgrade (v2, 2026-12-16)

- **Officer stats +10**: every historical officer's five stats raised by 10 at the data level, capped at 100.
- **No commander gate**: any active officer may lead an army (the old 統率>40 filter is removed).
- **好感度 Affinity**: relations display as 0–100 affinity (`(value+100)/2`); tiers 同盟>80・普通>50・險惡>30・敵對>10・≤10戰爭. Alliance requires >80; war flag on at ≤10, off above 20 (hysteresis).
- **爵位 Ranks**: per-state rank, bonus applies to the **ruler only**. Initial historical ranks: 周/楚/吳/越=王 (楚吳越 self-styled), 宋=公, 秦/鄭=伯, others=侯. Bonus follows the throne on succession.
- **官階 Offices**: 相國(楚稱令尹)+10・上將軍+9・上卿+8・亞卿+7・卿+6・五大夫+5・上大夫+4・中大夫+3・下大夫+2・郎中+1. Limited top slots (1/1/2/2/3/4), appointment fee 100–500金 from the capital; ruler cannot hold an office; historical seeding per scenario; AI auto-appoints. Effective stats always recomputed from `baseStats` so dismissal restores exact values.
- **天子令** (playing 周 only): 公敵 (all states turn hostile/war with the target, cooldown 12), 封爵 (target rank +1 step, its affinity toward 周 +20, cooldown 6), 收稅 (states with affinity>30 pay 10% of capital gold; refusers at 11–30 lose 5 affinity, cooldown 12).
- **Map**: real-terrain base map upgraded (Liaodong/Shandong peninsulas, Bohai bay, regional terrain tinting). Territories are **contiguous bloc fills (RTK8 style)**: each city owns a Voronoi cell, cells of one state merge into one region; thick dark strokes = state borders, hairlines = internal province lines; fills clipped to an irregular land silhouette (coast as east border). Terrain (ridges/rivers/forests) renders above the fills so relief shows through. Terrain layer (2026-12-16, RTK8-style road language, all original SVG): shaded ridge belts for 太行/秦嶺/燕山/巫山/泰山/大別山/南嶺/隴山/江南丘陵/遼東, forest glyphs, river tributaries (湘/贛/嘉陵/洛/海/汝), ivory curved **roads** between adjacent cities (dashed = mountain trail), pass-gate icons at 關隘 cities, terrain legend chips.
- **Saves**: `GAME_VERSION` 1→2; v1 saves are rejected by validation (start a new game or import a v2 export).

## RTK8 battle parity + economy scale (2026-12-16)

- **Per-general units**: square-grid units are troop-type chunks led by officers (lead desc → biggest chunk); leftover officers become **vice-generals** (≤2/unit, ¼ stats summed into the unit, traits shared). `syncAggregates` rebuilds army/city comp from live units.
- **Interactive duels 單挑**: stance triangle 猛攻>佯攻>固守>猛攻; HP 100 each, 3 rounds; KO routs the loser unit (officer wounded 3); AI may challenge adjacent player commanders.
- **Council 軍議**: player battles open in a deployment phase (att cols 0–2 / def cols 10–12) with policy choice: 全軍突擊 (+8% dmg dealt) / 穩守陣腳 (−8% dmg taken) / 計略先聲 (enemy morale −8 at start).
- **Ambush 埋伏**: hide in forest/mountain (consumes action); invisible to enemy targeting/ZOC/render; first strike reveals at ×1.3; enemy moving adjacent reveals; AI defenders ambush at 30%.
- **Co-op attacks 連攜**: +15% damage per visible ally adjacent to the target (max 2).
- **Command capacity 領兵上限**: ruler by rank 王20,000/公16,000/伯14,000/侯12,000; office holders 相國10,000→郎中2,000; plain officers 1,000. Army total cap = sum of its officers' caps; attack/moveArmy clamp to it.
- **Economy ×10**: population/gold/food reserves, income, costs, fees, tributes and troop recruitment prices all ×10; **troops unchanged**. Recruit cap remains population×20%.

## 稱帝 Proclaim Emperor (2026-12-16)

- A non-Zhou ruler at rank 王 may **稱帝** (irreversible, confirmation modal). The new emperor holds the same three 天子令 (公敵/封爵/收稅) with **per-holder cooldowns**; Zhou keeps its own.
- Every other living state answers: **臣服** (vassalOf emperor, tribute via applyTribute, affinity +20, nap) or **討伐** (stay with Zhou: affinity 0 both directions + war). **Zhou always punishes.** AI chooses by affinity (>50 submits), power ratio (>2.2 submits), personality (cautious/diplomatic 35% submit); the **player state gets a 臣服/討伐 choice card** (`pendingAllegiance` → `resolveAllegiance`).
- Punished affinity rebuilds normally via gifts/persuade/enfeoff (war clears above affinity 20).
- AI kings with ≥5 cities may proclaim at 3%/turn (`proclaimEmperor` via api).
- UI: 稱帝 card (rank 王, non-emperor, non-Zhou), allegiance card, 帝令/天子令 card, 帝 pill in relations list.

## P1 fixes (2026-12-16)

- **Vice-generals playable**: military modal now has a vice checkbox list (each shows its cap); army cap = commander + vices; AI attacks/reinforcements auto-attach up to 2 vices.
- **Defender field cap + militia**: at battle creation the garrison splits into field army (sum of defender officers' caps, min 5,000) and militia; militia returns to the garrison on successful defense/retreat and disperses on capture. Keeps sieges winnable in both square-grid and auto-resolve layers.
- **Duel result names** survive KO (names/sides stored on the duel object, not looked up from routed units).

## P2 (2026-12-16)

- **AI son-holder commands**: Zhou and emperor AI use 收稅 when gold-poor, 封爵 on the friendliest sub-王 state, 公敵 on a weaker war enemy (50%/turn gate, per-holder cooldowns). `zhouCommand(state, cmd, target, holderKey)` now takes an explicit holder.
- **Vassal rebellion 臣服叛離**: after 3 turns of vassalage, a vassal breaks free (war, affinity 25) if affinity <20 or its power >1.2× the overlord's; a dead overlord frees vassals immediately. Checked each upkeep (`checkRebellions`).
- **Square-grid tactics + weather 戰棋戰法+天氣**: per-attack tactics 強攻/突擊/火攻/計略 with the strategic formula's multipliers (charge self-loss + counter ×1.2, fire weather/terrain gates, stratagem int duel); weather now matters on the square board; AI picks tactics heuristically; tactic buttons appear when a target is selected.

## P3 field battles 野戰 (2026-12-16)

- Hostile armies (war flag or affinity ≤30) traversing the **same edge in opposite directions** meet mid-route at turn resolution (`resolveArrivals` pre-pass) → `battle.kind="field"` with two army refs, no city.
- Player-involved → fort-less square-grid battle (council deployment, tactics, weather, ambush, co-op, duels all apply); win = annihilation or morale rout. AI-vs-AI → strategic auto-resolve with wall factor 1 (since 2026-12-19: played on the board unattended).
- Aftermath: winner re-enters `state.armies` and continues its original march; loser routs (officers captured by winner); retreat merges the attacker home and the defender marches on.
- `battleRound`/`autoTactic`/`syncAggregates`/square-grid layer parameterized via a `def = city ?? defArmy` accessor; UI shows 野戰 label and 無城壘 pill.

## P3 debates 舌戰 (2026-12-16)

- Player-envoy 說服/同盟/互不侵犯/通商/合縱/勸降 opens a card minigame (`options.debate` → `res.debate`); gates pre-checked so no debate is wasted. AI diplomacy keeps the formula.
- Cards 義>利>情>威>義; damage to resolve 詞鋒 = 15+(智+魅)/8 ×(辯士1.2/名士1.1); cycle winner full / loser 40% / tie 60%; resolve ≤0 or 5 rounds decides; win → `options.force="success"` guarantees the action, loss → `"fail"`.
- `proposeDiplomacy` gained a `roll()` helper honoring `options.force` plus pre-gates; UI debate modal mirrors the duel overlay with 罷論 (abort, no cost).

## P3 naval layer 水戰 (2026-12-16)

- **Shipyards**: navy has `riverOnly: true` — recruitable only at river-terrain cities; recruit modal disables it elsewhere with a 限水鄉 pill.
- **River crossing**: attacking a river-terrain city with <30% navy → arriving army morale −10 (渡河受擊); ≥30% crosses clean.
- **Naval battles**: `battle.naval` when a field encounter involves navy on either side (or a siege at a river city); square grid biases to water tiles; header shows 水戰.
- **Naval tactics**: navy units on water tiles gain 衝撞 (ram ×1.4, self-loss 1%, counters ×1.1) and 火船 (fireship ×1.8 vs navy / ×1.2 otherwise, weather.fire-gated, fail ×0.25); `hexTacticOptions` gates the buttons; AI uses them at 40%.

## Officer sim C1 — career core + lord tasks (2026-12-16)

- `createGame(..., playerOfficerId)`; title screen officer picker (default ruler). `state.playerOfficerId`, officer `merit`/`trust`, `state.tasks`. GAME_VERSION 3 (v2 saves rejected).
- Non-ruler career: served state runs on AI (AI never spends your action); ruler issues ≤2 tasks/turn (develop/recruit/attack/defend/diplomacy) with baselines, 6-turn deadlines, merit rewards; completion → merit+trust+6, expiry → trust−8; merit also from your develops and battle outcomes.
- `promoteByMerit`: merit thresholds [0,100,250,450,700,1000,1400,1900,2500,3200] → highest free office slot ≤ earned grade, granted by the lord (no fee).
- Attribution: non-ruler player acts only as themselves (one action/turn); ruler play unchanged (multi-officer commands, tax).
- 仕官 tab: career card (merit/trust/loyalty/office/next grade) + task list with live progress. Death → defeat; capture starts temporary custody with release if the prison city is retaken or after three turns. C2b–C5 follow (agency, personal war/prisoner, lord relationship/goals, balance).
- C2a (2026-12-17): 仕官 → 拒令 → 確認拒令。信任最多扣 4，不耗行動，日後可能再收到相同任務。Decline an unfinished order for up to 4 trust, without spending an action or earning merit. See [upgrade plan](UPGRADE_PLAN.md).
- C2b.1: New development and recruitment orders target your city or a friendly neighbour. Only your own gains count. Use 仕官 → 辦理任務 to open the matching command when available. If a development goal becomes impossible at the stat cap, it is waived at turn end. Existing v3 orders retain city-based progress.
  新內政及徵兵任務只計本人貢獻，目標為駐地或相鄰友城。可於「仕官 → 辦理任務」開啟對應指令。若城市數值上限令內政目標無法達成，回合結束時免令。舊存檔原有任務沿用城市進度。
- C2b.2 (2026-12-17): A non-ruler moves only themselves, from the officer card (移駐相鄰己城) or from 仕官 when a personal order is one friendly hop away (移駐). The move spends the action. A governor who leaves relinquishes that city. Wounded, already-acted, absent and enemy targets are refused. Rewards, court office, 將軍/謀士 and 太守 stay with the ruler. Checked in headless Chrome over HTTP: 白起 saw only the self-move control; 募兵於漢中 offered 移駐漢中 and the click spent the action. Hub and mobile were not retested.
  非君主只可移駐自己至相鄰己城：武將卡，或仕官任務旁的「移駐」。消耗一次行動；太守離城即卸任。傷病、已行動、不在城中、敵城皆不可。褒賞、任官、任將軍、任謀士、任命太守仍只限君主。已用無頭 Chrome 經 HTTP 核對白起與漢中移駐。主平台與手機未再測。
- C2b.3: A serving non-ruler may confirm resignation from the 仕官 card. The officer becomes free in the same city, loses office and position, leaves the active roster, relinquishes any governorship, and loyalty returns to 50. Active orders are voided without merit or trust penalty; trust and city ownership stay unchanged. The run ends with a voluntary retirement outcome, which is retained by v3 saves. Ruler abdication and continued play as a free officer are not included. Headless Chrome over HTTP confirmed cancel, confirmation, distinct outcome, and autosave restore; the 133-test suite passes.
  C2b.3：在職非君主可於「仕官」頁確認辭官。武將留在原城成為在野武將，解除官職與職位，從在職名冊移除並卸任太守；忠誠回復 50。未完任務作廢，不扣功績或信任；信任及城池歸屬不變。本局以自願退隱結束，v3 存檔保留結局。君主退位及在野後繼續遊玩不在此範圍。無頭 Chrome 經 HTTP 檢查取消、確認、自願退隱結局及讀取自動存檔；133 項測試通過。
- C2b.4: A serving non-ruler may confirm a one-hop move into an adjacent active city of another living state and defect there. Player control follows them to the new state; the former state returns to AI control. They spend their action, keep merit and trust, set loyalty to 55, lose office/governorship and void active orders without penalty. City ownership and state-to-state relations do not change. Version 3 saves retain the new player state and officer location. Headless Chrome over HTTP confirmed Sun Wu's move from Wu into Chu at Ying, action consumption, control handoff and autosave reload; the 133-test suite passes.
  C2b.4：在職非君主可確認移駐至相鄰他國城池並改投該國；玩家控制隨之轉至新國，原國交由 AI。消耗本回合行動；保留功績及信任，忠誠設為 55，解除官職與太守，未完任務作廢且無懲罰。城池歸屬及國際關係不變。v3 存檔保留新玩家國及駐地。無頭 Chrome 經 HTTP 檢查孫武由吳移至楚國郢城、消耗行動、控制權交接及自動存檔讀取；133 項測試通過。
- C3: A captured player officer is held instead of immediately losing the run. Orders are voided without penalty and no new orders issue during custody. Advance turns while the employer state runs on AI. Retaking the prison city releases the officer there; otherwise release occurs after three turns at the capital/first surviving home city. Return preserves trust/merit and capture-reduced loyalty; no action is available in the release phase. An optional timestamp keeps the version-3 schema and older saves begin the timer on first custody phase. Death or loss of the employer state still ends the run. Headless Chrome over HTTP verified a seeded v3 custody save, order voiding, no immediate defeat, three-turn release at Xianyang, action lock and trust/merit preservation. Actual siege capture is covered by engine tests; browser used seeded custody state. The 133-test suite passes.
  C3：玩家仕官被俘不即時敗亡；未完任務作廢且無懲罰，在押期間不接新令，原國由 AI 運行。收復羈押城即於該城獲釋，否則三回合後於都城或首座存城返回。保留信任、功績及被俘後忠誠，獲釋回合不能行動。以可選時間欄位兼容 v3，舊存檔首次進入在押回合開始倒數。身死或原國亡仍結束本局。無頭 Chrome 驗證由 v3 在押存檔載入、任務作廢、不即時敗亡、三回合後於咸陽獲釋、獲釋回合不可行動及保留信任／功績；瀏覽器使用預置在押狀態，實際攻城捕獲另由引擎測試覆蓋。133 項測試通過。
- C4: The 仕官 card labels current trust without adding new thresholds and explains task trust changes (+6 completion, −8 expiry, up to −4 decline). It shows the next merit office, remaining merit, slot availability and named incumbents when a slot is full. Ruler dismissal now previews exact five-stat changes and released slot before confirmation; trust, loyalty and merit stay unchanged. Headless Chrome over HTTP confirmed the current trust/goal panel, dismissal preview, cancellation preservation and confirmed dismissal; the 133-test suite passes.
  C4：「仕官」頁顯示信任狀態及任務信任變化（完成+6、逾期−8、拒令最多−4），不新增信任門檻；並顯示下一官階、所需功績、名額及滿額時的在任競爭者。君主罷官前可預覽五項能力變化與釋出名額；信任、忠誠、功績不變。無頭 Chrome 經 HTTP 檢查信任／仕途目標、罷官預覽、取消後保持官職及確認罷免；133 項測試通過。
- B1: Career tasks show remaining turns and merit reward together, state current action availability, and expose progress as a semantic progress bar. Long names/rewards wrap safely; keyboard focus has a high-contrast ring. Headless Chrome over HTTP checked the task summary at desktop and 360px width, long injected names without horizontal overflow, and keyboard-visible focus (3px outline); no page errors. The 133-test game suite passes. This does not reverify the earlier resignation, defection, custody, or dismissal flows.
  B1：「仕官」任務列同時顯示剩餘回合與功績，標示目前可用行動，進度條提供無障礙語意。長名稱及獎勵可換行，鍵盤焦點有高對比外框。無頭 Chrome 經 HTTP 檢查桌面及 360px 寬度、長文字無水平溢位、鍵盤焦點可見（3px 外框）；沒有頁面錯誤。遊戲 133 項測試通過。這次未重新檢查先前的辭官、投效、被俘或罷免流程。
- B2: Collision-aware city labels prioritize the selected city and capitals, avoid other labels/city markers/troop counts, and use leader lines when displaced. City nodes expose button semantics, labels and Enter/Space selection; the selected city remains marked after panel/tab redraws. The selection outline is static and reduced-motion mode disables decorative transitions. Headless Chrome checked 41 Changping labels (zero label-label intersections), keyboard selection and persistence across tabs, reduced-motion styling, 360px viewport width, and zero page errors. No zoom or moving-camera feature was added.
- B2.2: Replace city dots with original inline SVG Chinese-style walled-town icons; capitals and major cities use larger roof silhouettes, while pass-terrain sites use a distinct fortified gatehouse with wall and arched opening. Existing state colors, labels, city selection, troop counts and keyboard behavior remain on the same nodes. Uses vector markup only; no external art or generated image files. Syntax/diff checks passed; browser QA pending.
- B3: Original transparent 512px portraits for all 409 officers are in `games/portraits/`. The career card and officer detail modal display a mapped portrait; a failed image load still shows the initials/name fallback. The batch from Wu Zixu through Hou Ying is 100 files. The final batch from Mang Mao through Duke Min of Lu is 150 files, all RGBA WebP at 512×512 with transparent corners, with a separate manifest and contact sheet in `games/portrait-review/batch-final-150/`. `OFFICER_PORTRAITS` holds 409 ids. Gongzi Qian's portrait shows a cheek scar; the recorded nose amputation did not render. Si Qu was regenerated after a magenta cast remained in the hair. Earlier browser smoke checks confirmed King Xiao's portrait and Wang Jian's career portrait; this batch was not reopened in the browser. `node --check games/ws-ui.mjs` passed.
  B3：`games/portraits/` 現有全部 409 張原創 512px 透明肖像。仕官卡與武將詳情顯示已映射肖像；圖片載入失敗時仍用姓名縮寫。伍子胥至侯嬴一批為 100 張。最後一批由芒卯至魯湣公共 150 張，皆為 512×512、帶透明角的 RGBA WebP，清單與聯絡表在 `games/portrait-review/batch-final-150/`。`OFFICER_PORTRAITS` 有 409 個 id。公子虔肖像是面頰疤，史載的劓刑沒有畫出。寺區因頭髮殘留洋紅而重繪。先前瀏覽器曾確認秦孝公與王翦肖像；這一批沒有重新開頁檢查。`node --check games/ws-ui.mjs` 已通過。
- Save slots: 9 manual slots use `slot1`-`slot9`; the separate `auto` key and schema version 3 remain unchanged. Existing keys are retained without rewriting. Storage tests verified slot 1/9 and autosave independence. Headless Chrome verified 10 rows, 9 manual-save controls, slot 9 save/load/delete, restored turn 1 after advancing to turn 2, autosave at turn 2, and no 360px horizontal overflow.
- Player-ruler succession: if the player's ruler dies and an active successor is selected by existing succession rules, campaign control passes to the heir in the same state; unfinished personal tasks are voided and logged. A v3 serialize/deserialize round-trip preserves the heir as `playerOfficerId`. Non-ruler death still ends the career, and a ruler with no eligible successor still results in state elimination/defeat. Headless Chrome loaded the successor save and showed the heir in the game view without an outcome screen or page errors. Automated game suite: 136/136.
- Ruler personalities: the existing diplomacy personality multiplier now scales AI gift and alliance chances, alongside the existing aggression/development effects. A fixed 100-seed comparison confirms diplomatic rulers take more diplomacy actions than cautious rulers; repeated same-seed runs match. The 15-campaign, 30-turn balance sample ended with no capture or terminal outcome and a task-completion median of 11 per scenario. No save-schema or UI change.

## Historical sources & provenance

Every event and uncertain datum is tagged:

- **史實** — verified against 《左傳》《史記》《戰國策》; framework from 楊寬《戰國史》 and 童書業《春秋史》.
- **演義** — dramatized material from 《東周列國志》 (馮夢龍/蔡元放). It is a *novel*: such events are labelled literary, never presented as fact.
- **待考** — "Historical verification required": contested dates/attributions/names are flagged, not invented.

Scenarios: 前506 柏舉之戰 (春秋, 《左傳》), 前350 商鞅變法, 前318 合縱連橫 (蘇秦/張儀), 前284 樂毅破齊／田單復齊 (樂毅/田單/燕昭王), 前260 長平之戰, 前238 秦王親政 (秦始皇/王翦/李牧). Covers 孫臏、龐涓、商鞅、蘇秦、張儀、樂毅、田單、白起、廉頗、李牧、王翦、秦始皇 etc.

**Disclaimers:** officer ability scores are *game-design estimates*, not historical data; the map is an *original antique-style base map on approximate real geography* (city coordinates projected from lon/lat; coast, rivers, lakes and ranges hand-authored, no copyrighted map assets) and state borders are approximate; officers with unknown birth years use estimated ages (flagged 待考); minor-state rosters are sparse where records are sparse.

## Testing

```
node --test test/ws-*.test.mjs   # 178 tests (incl. 23 in ws-battle-depth, 13 in ws-quickresolve, 5 in ws-battlefields)
node C:\Users\User\playwright-verify\myvault_warring_states_verify.js   # standalone game, 23 checks
node C:\Users\User\playwright-verify\myvault_ws_hub_verify.js           # hub Games-view integration
```

Game tests cover: adjacency symmetry, ID uniqueness, scenario/officer era validity, event provenance, develop/recruit formulas, the 20% recruitment cap, march/merge, battle determinism + capture, quick-resolve vs hand-played consistency and per-rule direction checks, famous-battlefield map validity/reachability/lookup, troop-type attack/defense/terrain + composition conservation, 60-turn stability, save round-trip + validation.

## Hub integration

- `app.js renderGames()` adds a second cover + `#ws-play-area` iframe; `setWarringStatesFullscreen` + `myvault-warring-states` postMessage fullscreen.
- Constellation node `games:warring-states`.
- Cache busters bumped `study-1 → ws-1` (index.html app.js/styles.css); game shell loads `ws-ui.mjs?v=ws-2` (court upgrade).
- `styles.css` `.ws-art/.ws-seal/.ws-rivers` cover art.

## Roadmap / known limits (Phase 6 polish)

- C5 balance baseline: 15 seeded, 30-turn career campaigns across Changping, Shang Yang, and Poqi. The runner, seed-level results, and interpretation are in `tools/ws-balance-sim.mjs` and `reports/Warring-States-C5-Balance-2026-12-17.md`. The sample found no repeatable reason to tune balance yet; this is a fixed-policy simulation, not browser or human-play QA.
- Sound hooks, richer animations, tooltips, difficulty balance pass.
- More scripted event chains (e.g. 284 BC 樂毅破齊 scenario), vassal/tribute upkeep, field battles between marching armies.
- Some minor-state rulers and a few city attributions remain 待考 (flagged in data `note` fields).

## Per-faction model control

- New campaigns can assign one state to the human player and set each other living state to the existing local strategy AI, DeepSeek Flash (`deepseek-flash`), or DeepSeek V4 Pro (`deepseek-v4-pro`). These controller selections are stored in the game save; API credentials are not.
- Each DeepSeek-controlled state makes one authenticated Worker request before a turn. DeepSeek chooses one high-level objective (`develop`, `defend`, `expand`, or `diplomacy`); the existing game engine still validates and executes all concrete actions. The Worker sends aggregate economy, city-stability, and strongest-rival summaries, not the full save.
- The DeepSeek credential is stored as the `DEEPSEEK_API_KEY` Worker Secret. Calls require the signed-in MyVault owner and an allowed site origin. A one-million-token monthly Worker budget applies when the `QWEN_USAGE` KV binding is available.
- Qwen Token Plan is not connected to the custom game; the provider's usage rules exclude custom applications and backends. Qwen options require a QwenCloud Pay-as-you-go key and backend path.
- Local implementation only: JavaScript syntax checks, `git diff --check`, and Wrangler `--dry-run` passed. No model request or gameplay/browser test was run, and the Worker code/game UI have not been published.
