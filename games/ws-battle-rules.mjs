// Warring States — tactical battle rule tables (original design).
// Pure data + small pure helpers shared by the tactical board (ws-hexbattle.mjs),
// the AI and the UI. No DOM, no engine imports, so every rule is unit-testable.
//
// Design reference points are *genre ideas* only (terrain, weather, morale,
// troop counters, officer stratagems that scale with 智力, duels that scale with
// 武力, gated sieges, supply, reinforcements, capture). Numbers are our own.

import { clamp } from "./ws-util.mjs";

// ---- Weather (天候) --------------------------------------------------------
// `fire`/`charge`/`stratagem` keep the multiplier names used by ws-battle.mjs.
// `move` is a per-troop-class movement-point delta, `range` a ranged-attack
// range delta, `morale` a per-day morale drift for the *attacking* side
// (cold/wet camps), `fireSpread` boosts burning damage.
export const WEATHER_RULES = {
  clear: { id: "clear", name: "晴", fire: 1.0, charge: 1.0, stratagem: 1.0, move: {}, range: 0, morale: 0, desc: "視野良好，無特殊修正。" },
  rain: { id: "rain", name: "雨", fire: 0.4, charge: 0.85, stratagem: 1.0, move: { mounted: -1 }, range: 0, ranged: 0.85, morale: 0, desc: "火計難成；騎、車泥濘減速，弓弩威力-15%；水攻加成。" },
  snow: { id: "snow", name: "雪", fire: 0.6, charge: 0.7, stratagem: 1.0, move: { mounted: -1, foot: -1 }, range: 0, morale: -1, desc: "全軍減速；攻方每日士氣-1；火計減效。" },
  fog: { id: "fog", name: "霧", fire: 0.8, charge: 0.9, stratagem: 1.2, move: {}, range: -1, morale: 0, desc: "射程-1；計略、埋伏更易成功。" },
  wind: { id: "wind", name: "大風", fire: 1.35, charge: 1.0, stratagem: 1.0, move: {}, range: 0, ranged: 0.9, morale: 0, fireSpread: 1.5, desc: "火計威力大增且延燒；弓弩-10%。" },
};
export const WEATHER_ORDER = ["clear", "rain", "snow", "fog", "wind"];

export function weatherRule(weather) {
  return WEATHER_RULES[weather?.id] ?? WEATHER_RULES.clear;
}

const MOUNTED = new Set(["cavalry", "hu", "chariot"]);
export const isMounted = (type) => MOUNTED.has(type);
export const RANGED = new Set(["crossbow", "archer"]);
export const isRanged = (type) => RANGED.has(type);

export function weatherMoveDelta(weather, type) {
  const w = weatherRule(weather).move;
  return (isMounted(type) ? (w.mounted ?? 0) : (w.foot ?? 0));
}

// Opening weather (開戰天候) leans on the season: 春 windy/foggy, 夏 wet,
// 秋 clear, 冬 snowy. Weights are relative; `roll` is a uniform [0,1).
// SEASON_OF_MONTH (ws-util) maps month → 0 春 / 1 夏 / 2 秋 / 3 冬.
export const SEASON_WEATHER = [
  { clear: 45, rain: 15, fog: 20, wind: 20 },
  { clear: 45, rain: 35, fog: 5, wind: 15 },
  { clear: 60, rain: 15, fog: 10, wind: 15 },
  { clear: 45, snow: 30, fog: 10, wind: 15 },
];
export function openingWeather(season, roll) {
  const table = SEASON_WEATHER[season] ?? SEASON_WEATHER[2];
  const total = Object.values(table).reduce((s, n) => s + n, 0);
  let left = clamp(roll, 0, 0.999999) * total;
  for (const [id, w] of Object.entries(table)) { left -= w; if (left < 0) return { ...WEATHER_RULES[id] }; }
  return { ...WEATHER_RULES.clear };
}

// Weather may drift once per day (round): 18% chance, mostly to a neighbouring state.
export const WEATHER_DRIFT = {
  clear: ["rain", "fog", "wind"], rain: ["clear", "fog", "snow"], snow: ["clear", "fog"], fog: ["clear", "rain"], wind: ["clear", "rain"],
};
export function nextWeatherId(currentId, roll, pickRoll) {
  if (roll >= 0.18) return currentId;
  const options = WEATHER_DRIFT[currentId] ?? ["clear"];
  return options[Math.floor(pickRoll * options.length) % options.length];
}

// ---- Troop counters (兵種相剋) ---------------------------------------------
// COUNTER[attacker][defender] = damage multiplier for the attacker's strike.
const MOUNT = ["cavalry", "hu"];
const SHOOT = ["crossbow", "archer"];
const COUNTER_ROWS = [
  [MOUNT, ["crossbow", "archer"], 1.3, "騎衝弓弩"],
  [MOUNT, ["ge"], 0.7, "戈兵剋騎"],
  [MOUNT, ["chariot"], 0.85, ""],
  [["ge"], [...MOUNT, "chariot"], 1.35, "戈兵剋騎"],
  [["chariot"], ["infantry", "chu"], 1.2, "車碾步卒"],
  [["chariot"], ["ge"], 0.8, ""],
  [SHOOT, ["infantry", "elite", "chu", "guard"], 1.12, "弓弩殺傷"],
  [SHOOT, [...MOUNT, "chariot"], 1.15, "遠射制騎"],
  [["infantry", "chu"], SHOOT, 1.15, "步卒近身破射手"],
  [["infantry", "chu"], MOUNT, 0.9, ""],
  [["elite", "guard"], ["infantry", "chu", ...SHOOT], 1.12, "精銳壓制"],
  [["navy"], ["navy"], 1.0, ""],
];
export const COUNTER = {};
export const COUNTER_NOTE = {};
for (const [attackers, defenders, mult, note] of COUNTER_ROWS) {
  for (const a of attackers) for (const d of defenders) {
    (COUNTER[a] ??= {})[d] = mult;
    if (note) (COUNTER_NOTE[a] ??= {})[d] = note;
  }
}
export function counterMult(attackerType, defenderType) {
  return COUNTER[attackerType]?.[defenderType] ?? 1;
}
export function counterNote(attackerType, defenderType) {
  return COUNTER_NOTE[attackerType]?.[defenderType] ?? "";
}

// ---- Terrain defence (地利) -------------------------------------------------
// Multiplier on damage *taken* by a unit standing on the tile (lower = safer).
export const TERRAIN_TAKEN = { plain: 1.0, forest: 0.9, mountain: 0.78, pass: 0.7, river: 1.1, wall: 0.65 };
export const TERRAIN_NAMES = { plain: "平原", mountain: "山地", pass: "關隘", river: "水", forest: "林", wall: "城牆" };

// ---- Siege (攻城) -----------------------------------------------------------
// How well each troop type damages walls; rams only exist as a *tactic* ("衝撞").
export const SIEGE_POWER = { infantry: 1, chu: 1, ge: 0.9, elite: 1.25, guard: 1.2, chariot: 1.15, cavalry: 0.4, hu: 0.35, crossbow: 0.5, archer: 0.3, navy: 0.4 };
export const WALL_COL_FROM_RIGHT = 4; // wall column = GRID_COLS - 4
export function wallMaxFor(cityDefense) {
  return Math.max(30, Math.round(40 + cityDefense * 0.8));
}
export function gateMaxFor(cityDefense) {
  return Math.round(wallMaxFor(cityDefense) * 0.7);
}

// ---- Morale / training (士氣・訓練) -----------------------------------------
export const ROUT_AT = 15;      // morale at/below → unit routs
export const RALLY_AT = 40;     // morale at/above → routed unit rallies
// Better-trained troops lose less morale from the same blow.
export function moraleResilience(training) {
  return clamp(1.3 - (training ?? 50) / 200, 0.75, 1.3);
}

// ---- Stratagems (計策) ------------------------------------------------------
// Officer-driven, resolved on 智力 (int). `cost` is spent from the side's
// stratagem points (計策點). `kind` is the target class.
export const BATTLE_STRATAGEMS = {
  fire: { id: "fire", name: "火計", cost: 1, range: 3, minInt: 65, target: "enemy", desc: "縱火：目標及相鄰敵軍燃燒2日、士氣-10；林/平原/大風易燃，雨、水面難成。" },
  confuse: { id: "confuse", name: "混亂", cost: 1, range: 3, minInt: 65, target: "enemy", desc: "目標2日內無法行動且受創+20%；智力差距決定成敗，霧天加成。" },
  provoke: { id: "provoke", name: "挑撥", cost: 1, range: 3, minInt: 55, target: "enemy", desc: "激怒敵將：受創+20%、不能埋伏，AI 部隊必衝向你；對武高智低者易成。" },
  rockfall: { id: "rockfall", name: "落石", cost: 1, range: 2, minInt: 60, target: "enemy", desc: "須己方立於山地／關隘：落石砸傷目標6%兵力、士氣-12。" },
  flood: { id: "flood", name: "水攻", cost: 2, range: 3, minInt: 75, target: "enemy", desc: "目標2格內有水：洪水衝擊，損兵8%、緩行1日；雨天威力×1.5。" },
  inspire: { id: "inspire", name: "鼓舞", cost: 1, range: 2, minLead: 60, target: "ally", desc: "鼓舞己軍：範圍內己方士氣+14並解除混亂、潰走。必成。" },
};

// Fire spreads best through timber/grass; river tiles hardly burn.
export const FIRE_TERRAIN = { forest: 1.4, plain: 1.1, mountain: 0.8, pass: 0.7, river: 0.3, wall: 0.8 };

// Chance of a stratagem against a target. `ctx` carries the officer-derived
// numbers so this stays pure: { casterInt, targetInt, targetWar, targetTerrain,
// weather, traitMult }.
export function stratagemChance(kind, ctx) {
  const { casterInt, targetInt = 50, targetWar = 50, targetTerrain = "plain", weather, traitMult = 1 } = ctx;
  const w = weatherRule(weather);
  if (kind === "inspire") return 1;
  let p = 0.5 + (casterInt - targetInt) / 150;
  if (kind === "provoke") p += (targetWar - targetInt) / 300;
  if (kind === "fire") p = (0.4 + casterInt / 200 + (casterInt - targetInt) / 400) * (FIRE_TERRAIN[targetTerrain] ?? 1) * w.fire;
  else if (kind === "confuse") p *= w.stratagem * (targetTerrain === "forest" ? 1.1 : 1);
  else if (kind === "rockfall") p *= 1.05;
  else if (kind === "flood") p *= w.id === "rain" ? 1.2 : 1;
  return clamp(p * traitMult, 0.05, 0.92);
}

// ---- Capture (捕虜) ---------------------------------------------------------
// Chance that an officer whose unit is wiped out is taken prisoner.
export function captureChance({ war = 60, int = 60, isPlayer = false, duel = false }) {
  let p = 0.42 + (duel ? 0.15 : 0) - (war - 70) / 220 - (int - 70) / 400;
  if (isPlayer) p *= 0.5;
  return clamp(p, 0.1, 0.7);
}

// ---- Duel acceptance (單挑應戰) ---------------------------------------------
export function duelAcceptChance({ challengerWar, defenderWar, defenderBold = false, defenderMorale = 60 }) {
  let p = 0.55 + (defenderWar - challengerWar) / 60 + (defenderMorale - 50) / 250;
  if (defenderBold) p += 0.25;
  return clamp(p, 0.1, 0.95);
}

// ---- Day/supply ------------------------------------------------------------
// A board day is far shorter than a strategic month (a month of marching
// costs 3%), so a battle day costs 1%: the standard 12% ration then lasts
// about nine days on the board, and long sieges still need a fuller wagon.
export const FOOD_PER_DAY_ATTACKER = 0.01;   // share of troops consumed per day
export const FOOD_PER_DAY_DEFENDER = 0.007;
export const DEPOT_RAID_LOSS = 0.1;          // share of attacker food burned per day an enemy sits at the depot
