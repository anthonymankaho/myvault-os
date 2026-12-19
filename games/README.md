# MyVault OS · Games 遊戲

Browser games that live inside the MyVault OS workspace. Everything here is
self-contained HTML/CSS/JS served from this repo (GitHub Pages) — no install, no
game client, no external CDN. Open the hub's **Games** nav, or open a game
standalone.

| Game | Type | File | Status |
|---|---|---|---|
| **春秋戰國 Warring States** | Turn-based grand strategy + hex war-chess battles | `warring-states.html` | Live, playable |
| Neon Apex | Arcade lane-racer (Three.js) | `neon-apex.html` | Live, playable |

---

## 春秋戰國 Warring States 春秋戰國

An original, self-contained, turn-based historical grand-strategy game for the
Spring & Autumn / Warring States period (Eastern Zhou). It studies the *strategy
philosophy* of classic historical simulators (KOEI Romance of the Three Kingdoms
VI) — officer & city management, domestic affairs, diplomacy, calculated
battle, score-based AI — and re-implements it as an **original engine**.
**No copyrighted code, art, music, portraits, maps, UI, text or data tables from
any commercial game are used.**

- **Platform:** browser HTML5 / CSS / ES-modules, desktop-first, zero external dependencies.
- **Where:** hub `/#games` → "Start a campaign", or standalone `games/warring-states.html`.
- **Live:** <https://anthonymankaho.github.io/myvault-os/games/warring-states.html>
- **Design / sources deep-dive:** [`WARRING-STATES.md`](WARRING-STATES.md).

### Quick start 快速開始

ES modules do not load from `file://`, so serve the repo over HTTP:

```bash
cd myvault-os
npx serve .            # or: python -m http.server 8000
# hub:        http://localhost:8000/#games
# standalone: http://localhost:8000/games/warring-states.html
```

New Game → pick a **scenario** → pick a **state** → pick **difficulty** → start.
Progress autosaves to this browser; use 保存/讀取 for manual slots or JSON export/import.

### The loop 回合流程

Each turn = one month. You issue commands (each officer acts once per turn), then
**結束回合**: AI states act → historical/random events fire → income/upkeep →
marching armies arrive → battles resolve → next month. Win by owning every city
(unification 一統天下); lose if you lose all cities.

### Commands 指令

- **內政 Domestic** (cost → officer → formula → result → side-effect): 開墾 agriculture, 商業 commerce, 城防 defense, 治安 order, 訓練 drill, 徵兵 recruit, 賑濟 relief. Gains scale with 政治/統率/武力/魅力 and traits (屯田/築城/商才/兵家/法家…).
  - **Recruitment cap = 20% of city population** — a *recruitment* limit, not a garrison limit. Existing garrison (historical armies, reinforcements, captured merges) may exceed it.
- **人事 Personnel**: 探索 search, 登用 recruit officers, 褒賞 reward (loyalty), 移動 transfer, 任命太守 governor, 將軍/謀士 positions.
- **軍事 Military**: 出陣 attack an adjacent enemy city, 移駐 move to an adjacent own city, 運輸 transport gold/food. Armies march one turn and carry supply.
- **計略 Intelligence**: 流言 rumor, 破壞 sabotage, 離間 discord (intelligence contests).
- **外交 Diplomacy**: 贈禮 gift, 同盟 alliance, 互不侵犯 NAP, 通商 trade, 威脅 threaten, 說服 persuade, 合縱 coalition, 破盟 break, 求援 aid, 勸降 surrender (vassalage + tribute).
- **稅率 Tax**: low/normal/high trades gold income against public order.

### Troop types 兵種

Composition is conserved through recruit/march/merge/battle and weights battle damage.

| Type | 攻/防 | Notes |
|---|---|---|
| 步兵 Infantry | 1.0 / 1.0 | balanced, cheap |
| 騎兵 Cavalry | 1.3 / 0.8 | plain↑, mobile |
| 弩兵 Crossbow | 1.15 / 1.15 | pass↑, range 2 |
| 車兵 Chariot | 1.25 / 0.9 | Spring-Autumn plain↑, weak in hills |
| 水軍 Navy | 1.0 / 1.05 | river↑ |
| 銳士 Elite | 1.35 / 1.25 | costly elite |

**State-specific special troops 特殊兵種** (rating = strength grade; only the listed states may recruit them, and they appear in that state's starting composition):

| State | Unit | Rating | Role |
|---|---|---|---|
| 周 | 近 | 9 | royal guards 近衛 |
| 秦 | 胡 / 射 | 6 / 7 | Hu cavalry 胡騎 / archers 射士 (range 2) |
| 趙 | 胡 | 6 | 胡服騎射 |
| 韓·魏·齊 | 戈 | 5 | halberdiers 戈戟 (anti-cavalry) |
| 楚 | 卒 | 6 | Chu levy 楚卒 (river/forest) |

### Battle 戰鬥 — hex war-chess 戰棋

Player-involved battles open a **hex-grid tactical battlefield** (RTK6-style,
original UI): 13×9 hexes with terrain tiles (平原/山地/關隘/水/林); troops split
by type into unit tokens (兵力/士氣, commander ★). Click your unit → green hex =
move, red ring = attack. Move points per type (騎/胡 5, 步 3, 弩/射 2…); crossbow/
archer range 2; **ZOC** (pinned next to an enemy you move only 1 hex). Attack has
counter-attack and commander **duels 單挑**. The **fort 城壘** = city wall: breach
its 城防 then occupy the fort hex to capture. Supply and morale tick each round;
starvation/routs/round-cap cause retreat. Buttons: 結束回合 / 撤退 / 快速結算.
AI-vs-AI battles auto-resolve. Damage = troops × leadership × morale × training ×
type atk/def × terrain × supply × weather × ±15% jitter — **calculated, not pure RNG**.

### Scenarios 劇本 (6)

| Year | Scenario | Focus |
|---|---|---|
| 前506 | 柏舉之戰 (春秋) | 吳入郢、申包胥哭秦庭、孫武/伍子胥 |
| 前350 | 商鞅變法 | 秦變法、桂陵/馬陵、孫臏/龐涓 |
| 前318 | 合縱連橫 | 蘇秦/張儀、五國伐秦、燕噲讓 |
| 前284 | 樂毅破齊 | 樂毅破齊→田單火牛陣復齊 |
| 前260 | 長平之戰 | 白起/廉頗/趙括、信陵君竊符救趙 |
| 前238 | 秦王親政 | 秦始皇/王翦/李牧、滅六國 |

### Officers & historical provenance 武將與史料

~400 officers with 統率/武力/智力/政治/魅力 + loyalty/ambition/personality/traits/
relationships. Every event and uncertain datum is tagged:

- **史實** — verified vs 《左傳》《史記》《戰國策》《國語》; framework 楊寬《戰國史》、童書業《春秋史》.
- **演義** — dramatized from 《東周列國志》(馮夢龍/蔡元放) / 《吳越春秋》 / 《越絕書》 / 《燕丹子》; labelled literary, never presented as fact.
- **待考** — "Historical verification required": contested dates/names/attributions flagged, not invented.

Officer ability scores are **game-design estimates**, not historical data. The
strategic map is an **original antique-style base map on approximate real
geography** (coast, 渤海/黃海/東海, 河水/江水/淮水/濟水/渭水/汾水/漢水, 雲夢澤/洞庭/
彭蠡澤/具區, 太行/秦嶺/泰山/華山/巫山/燕山); city coordinates are lon/lat-projected;
state borders are approximate.

### Save system 存檔

3 manual slots + autosave in browser localStorage; full Game State serialized
with schema validation; JSON export/import for backup/transfer.

### Architecture 架構

Game State is the single source of truth; UI only renders it and calls engine actions.

| Module | Role |
|---|---|
| `ws-data.mjs` | states, 40 cities (geographic), ~400 officers, traits, troop types, terrain |
| `ws-scenarios.mjs` | 6 scenarios + scripted/random event library (provenance-tagged) |
| `ws-util.mjs` | seeded RNG, math, calendar |
| `ws-engine.mjs` | state, turn flow, economy, domestic, personnel, armies, intel, tribute, victory |
| `ws-battle.mjs` | strategic tactical battle (tactics/terrain/supply/morale/duels) |
| `ws-hexbattle.mjs` | hex war-chess layer (grid/move/range/ZOC/fort) |
| `ws-ai.mjs` | score-based AI (candidate→score→modifier→risk→execute) |
| `ws-diplomacy.mjs` | diplomacy actions & outcomes |
| `ws-events.mjs` | event triggers + effect interpreter (incl. city transfers) |
| `ws-save.mjs` | serialize/validate/deserialize, slots, export/import |
| `ws-ui.mjs` + `warring-states.html` | map, panels, dialogs, hex battle, save/load, help, sound hooks |

### Testing 測試

```bash
node --test test/*.test.*                       # 278 tests (100 hub + 178 game)
node <playwright-verify>/myvault_warring_states_verify.js   # standalone, 26 checks
node <playwright-verify>/myvault_ws_hub_verify.js           # hub embed, 8 checks
node <playwright-verify>/myvault_ws_live_verify.js          # live Pages, 7 checks
```

### Roadmap 路線圖

Field battles between marching armies 行軍野戰; more event chains; vassal/tribute
depth; balance & AI-difficulty tuning; richer animation/tooltips.

---

## Neon Apex

Arcade lane-racer built on a pinned local Three.js module (`games/vendor/`, MIT
license retained). Three maps, draft/drift/boost, local best laps; installable as
a standalone web app on iPad (Share → Add to Home Screen). Source:
`neon-apex.html` + `neon-apex-race.mjs` / `-input.mjs` / `-tracks.mjs`; offline cache
via `games/sw.js` (bump its cache name when assets change).
