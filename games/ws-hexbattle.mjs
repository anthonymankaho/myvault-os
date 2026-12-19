// Warring States — square-grid tactical battle layer (war-chess / 戰棋, original
// design). Sits on top of the strategic battle: units are split from each side's
// troop composition and fight on a square field with coherent terrain, weather,
// troop counters, morale/rout, officer stratagems (計策), duels, a walled city
// with a gate (攻城), supply lines, reinforcements and officer capture.
// Aggregates are synced back to battle.army / city so the strategic engine,
// saves and tests stay consistent. Rule tables live in ws-battle-rules.mjs.

import { TROOP_TYPES, TERRAIN_EFFECTS } from "./ws-data.mjs";
import { clamp, round, chance, jitter, nextRandom } from "./ws-util.mjs";
import { traitMult, setTroops, takeTroops, mergeComp, compTotal } from "./ws-engine.mjs";
import { battlefieldFor, battlefieldGrid } from "./ws-battlefields.mjs";
import {
  WEATHER_RULES, weatherRule, weatherMoveDelta, nextWeatherId, isRanged, isMounted,
  counterMult, counterNote, TERRAIN_TAKEN, SIEGE_POWER, WALL_COL_FROM_RIGHT, wallMaxFor, gateMaxFor,
  ROUT_AT, RALLY_AT, moraleResilience, BATTLE_STRATAGEMS, stratagemChance, captureChance, duelAcceptChance,
  FOOD_PER_DAY_ATTACKER, FOOD_PER_DAY_DEFENDER, DEPOT_RAID_LOSS,
} from "./ws-battle-rules.mjs";

export { BATTLE_STRATAGEMS, counterNote, counterMult, TERRAIN_TAKEN };

export const GRID_COLS = 13;
export const GRID_ROWS = 9;
export const GRID_CELL_SIZE = 48;
export const GRID_MARGIN = 12;
// Keep these exports for older callers; battles now use square-grid helpers.
export const HEX_COLS = GRID_COLS;
export const HEX_ROWS = GRID_ROWS;
export const HEX_SIZE = 26;

export const WALL_COL = GRID_COLS - WALL_COL_FROM_RIGHT; // column of the city wall
export const GATE_ROW = Math.floor(GRID_ROWS / 2);        // row of the gate
export const RETREAT_ZONE = 3;                            // columns from own edge where units may disengage

const SQUARE_NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function gridNeighbors(c, r) {
  return SQUARE_NB.map(([dc, dr]) => [c + dc, r + dr]).filter(([c2, r2]) => c2 >= 0 && c2 < GRID_COLS && r2 >= 0 && r2 < GRID_ROWS);
}
export function gridPixel(c, r) {
  return { x: GRID_MARGIN + (c + 0.5) * GRID_CELL_SIZE, y: GRID_MARGIN + (r + 0.5) * GRID_CELL_SIZE };
}
export function gridDist(c1, r1, c2, r2) {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2);
}

// Legacy geometry helpers remain available to older callers and data tools.
const EVEN_NB = [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
const ODD_NB = [[1, 0], [-1, 0], [1, -1], [0, -1], [1, 1], [0, 1]];
export function hexNeighbors(c, r) {
  const d = (r & 1) ? ODD_NB : EVEN_NB;
  return d.map(([dc, dr]) => [c + dc, r + dr]).filter(([c2, r2]) => c2 >= 0 && c2 < HEX_COLS && r2 >= 0 && r2 < HEX_ROWS);
}
export function hexPixel(c, r) {
  return { x: HEX_SIZE * Math.sqrt(3) * (c + 0.5 * (r & 1)) + HEX_SIZE * 1.2, y: HEX_SIZE * 1.5 * r + HEX_SIZE * 1.2 };
}
export function hexDist(c1, r1, c2, r2) {
  const ax = c1 - (r1 - (r1 & 1)) / 2, az = r1, ay = -ax - az;
  const bx = c2 - (r2 - (r2 & 1)) / 2, bz = r2, by = -bx - bz;
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

const MOVE_COST = {
  plain: { infantry: 1, cavalry: 1, crossbow: 1, chariot: 1, navy: 2, elite: 1, guard: 1, hu: 1, archer: 1, ge: 1, chu: 1 },
  mountain: { infantry: 2, cavalry: 2, crossbow: 2, chariot: 99, navy: 99, elite: 2, guard: 2, hu: 2, archer: 2, ge: 2, chu: 2 },
  pass: { infantry: 2, cavalry: 2, crossbow: 1, chariot: 99, navy: 99, elite: 2, guard: 1, hu: 2, archer: 1, ge: 1, chu: 2 },
  river: { infantry: 2, cavalry: 2, crossbow: 2, chariot: 99, navy: 1, elite: 2, guard: 2, hu: 2, archer: 2, ge: 2, chu: 1 },
  forest: { infantry: 2, cavalry: 2, crossbow: 2, chariot: 2, navy: 99, elite: 2, guard: 2, hu: 2, archer: 2, ge: 2, chu: 1 },
};
const MP = { infantry: 3, cavalry: 5, crossbow: 2, chariot: 4, navy: 3, elite: 3, guard: 3, hu: 5, archer: 2, ge: 3, chu: 3 };
const RANGE = { infantry: 1, cavalry: 1, crossbow: 2, chariot: 1, navy: 1, elite: 1, guard: 1, hu: 1, archer: 2, ge: 1, chu: 1 };
export const TERRAIN_HEX_LABEL = { plain: "平原", mountain: "山地", pass: "關隘", river: "水", forest: "林" };
export const STATUS_LABELS = {
  burning: { icon: "燃", name: "燃燒", tip: "每日損兵5%、士氣-4" },
  confused: { icon: "亂", name: "混亂", tip: "無法行動、受創+20%" },
  provoked: { icon: "怒", name: "被激怒", tip: "受創+20%、不能埋伏" },
  slowed: { icon: "緩", name: "緩行", tip: "移動力-2" },
};
const STATUS_KEYS = Object.keys(STATUS_LABELS);

const nextRoll = nextRandom;
const ri = (state, a, b) => a + Math.floor(nextRoll(state) * (b - a + 1));
const enemyOf = (side) => (side === "att" ? "def" : "att");
const sideUnits = (hb, side) => hb.units.filter((u) => u.side === side && u.troops > 0);
export const hasStatus = (u, k) => (u.status?.[k] ?? 0) > 0;
const disabled = (u) => hasStatus(u, "confused") || !!u.routed;

// ---------------------------------------------------------------------------
// Terrain generation: coherent blobs (forest / mountain), a meandering river
// with fords, a pass line for mountain passes; naval battles are mostly water.
// Deployment edges stay open so both armies can form up.
// ---------------------------------------------------------------------------
const TERRAIN_PROFILE = {
  plain: { forest: [1, 2], mountain: [0, 1], river: 0.22, wall: false },
  mountain: { forest: [1, 2], mountain: [3, 4], river: 0.1, wall: false },
  pass: { forest: [1, 1], mountain: [2, 3], river: 0.05, wall: true },
  river: { forest: [1, 2], mountain: [0, 1], river: 0.9, wall: false },
  forest: { forest: [3, 4], mountain: [1, 1], river: 0.12, wall: false },
};

function blob(state, grid, type, c0, c1, radius) {
  const cc = ri(state, c0, c1), cr = ri(state, 0, GRID_ROWS - 1);
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < GRID_COLS; c++) {
    if (gridDist(c, r, cc, cr) <= radius - (nextRoll(state) < 0.25 ? 1 : 0)) grid[r][c] = type;
  }
}

function generateTerrain(state, cityTerrain, naval, hasWalls) {
  const grid = [];
  for (let r = 0; r < GRID_ROWS; r++) grid.push(new Array(GRID_COLS).fill(naval ? "river" : "plain"));
  const prof = TERRAIN_PROFILE[cityTerrain] ?? TERRAIN_PROFILE.plain;
  const cMin = 2, cMax = hasWalls ? WALL_COL - 1 : GRID_COLS - 4;
  if (naval) {
    // islands / shoals: land blobs in an otherwise open water field
    const n = ri(state, 2, 4);
    for (let i = 0; i < n; i++) blob(state, grid, ["forest", "plain", "mountain"][ri(state, 0, 2)], cMin, cMax, ri(state, 1, 2));
  } else {
    const nF = ri(state, prof.forest[0], prof.forest[1]), nM = ri(state, prof.mountain[0], prof.mountain[1]);
    for (let i = 0; i < nF; i++) blob(state, grid, "forest", cMin, cMax, ri(state, 1, 2));
    for (let i = 0; i < nM; i++) blob(state, grid, "mountain", cMin, cMax, ri(state, 1, 2));
    if (prof.wall) { // mountain pass: a ridge across the field with a narrow gap
      const gap = ri(state, 2, GRID_ROWS - 3);
      const col = ri(state, 4, 6);
      for (let r = 0; r < GRID_ROWS; r++) grid[r][col] = Math.abs(r - gap) <= 0 ? "pass" : "mountain";
    }
    if (nextRoll(state) < prof.river) { // meandering river with two fords
      let col = ri(state, 3, Math.min(7, cMax - 1));
      const fords = new Set([ri(state, 0, GRID_ROWS - 1), ri(state, 0, GRID_ROWS - 1)]);
      for (let r = 0; r < GRID_ROWS; r++) {
        grid[r][col] = fords.has(r) ? "plain" : "river";
        const w = nextRoll(state);
        col = clamp(col + (w < 0.25 ? -1 : w > 0.75 ? 1 : 0), 3, Math.min(8, cMax));
      }
    }
  }
  // deployment edges: always open land (water battles keep their water)
  if (!naval) {
    for (let r = 0; r < GRID_ROWS; r++) { grid[r][0] = "plain"; grid[r][1] = "plain"; grid[r][GRID_COLS - 1] = "plain"; }
  }
  if (hasWalls) for (let r = 0; r < GRID_ROWS; r++) for (let c = WALL_COL; c < GRID_COLS; c++) grid[r][c] = "plain";
  return grid;
}

// ---------------------------------------------------------------------------
// Battle construction
// ---------------------------------------------------------------------------
const ATT_SLOTS = [[0, 1], [0, 3], [0, 5], [0, 7], [1, 2], [1, 6], [1, 4], [1, 0], [1, 8], [0, 0], [0, 8], [2, 3], [2, 5]];
const DEF_SLOTS = [[10, 1], [10, 3], [10, 5], [10, 7], [11, 2], [11, 6], [12, 3], [12, 5], [11, 0], [11, 8], [12, 1], [12, 7], [10, 4]];

function freeSlot(hb, side, hint) {
  const slots = side === "att" ? ATT_SLOTS : DEF_SLOTS;
  const free = (c, r) => !hb.units.some((u) => u.troops > 0 && u.c === c && u.r === r) && !(hb.fort && hb.fort.c === c && hb.fort.r === r);
  if (hint && free(hint[0], hint[1])) return hint;
  return slots.find(([c, r]) => free(c, r)) ?? null;
}

export function createHexBattle(state, battle) {
  const city = battle.cityId ? state.cities[battle.cityId] : null;
  const defArmy = battle.defArmy ?? null;
  const defSide = city ?? defArmy;
  const army = battle.army;
  const hasWalls = !!city;
  const hb = {
    battle, grid: [], units: [], round: 1,
    phase: (battle.playerAttacker || battle.playerDefender) ? "council" : "player",
    policy: null, duel: null,
    selected: null, reachable: [], targets: [], log: [],
    concluded: false, result: null, retreat: false, starving: 0, naval: !!battle.naval,
    fort: city ? { c: GRID_COLS - 2, r: GRID_ROWS >> 1, defense: city.defense } : null,
    startDefense: city ? city.defense : 0,
    walls: null, depot: null,
    maxRounds: city ? 12 : 10,
    // AI-vs-AI boards count the attacker as the first mover ("player" slot).
    playerSide: battle.playerDefender && !battle.playerAttacker ? "def" : "att",
    // depth layers
    sp: { att: 0, def: 0 }, spMax: { att: 0, def: 0 },
    captured: [], withdrawn: { att: [], def: [] }, reinforce: [],
    defStarving: 0, forecast: null, settled: false,
    stats: { casts: 0, duels: 0, routs: 0, raids: 0 },
  };
  const famous = battlefieldFor(state, battle);
  hb.battlefield = famous?.id ?? null;
  hb.grid = famous ? battlefieldGrid(famous) : generateTerrain(state, battle.naval ? "river" : (city?.terrain ?? "plain"), !!battle.naval, hasWalls);
  if (famous && hasWalls) for (let r = 0; r < GRID_ROWS; r++) for (let c = WALL_COL; c < GRID_COLS; c++) hb.grid[r][c] = "plain";
  if (hb.fort) hb.grid[hb.fort.r][hb.fort.c] = city.terrain === "pass" ? "pass" : "plain";
  if (hasWalls) {
    const wallHp = Math.round(wallMaxFor(city.defense) * 2.5), gateHp = Math.round(gateMaxFor(city.defense) * 2.5);
    hb.walls = [];
    for (let r = 0; r < GRID_ROWS; r++) hb.walls.push({ c: WALL_COL, r, gate: r === GATE_ROW, hp: r === GATE_ROW ? gateHp : wallHp, max: r === GATE_ROW ? gateHp : wallHp });
  }
  hb.depot = { c: 0, r: GRID_ROWS >> 1 };

  let uid = 0;
  const mkUnit = (side, type, troops, officerId, isCmd, c, r) => ({
    id: `u${uid++}`, side, type, troops, officerId, isCmd, vices: [],
    morale: side === "att" ? army.morale : defSide.morale,
    training: side === "att" ? army.training : defSide.training,
    c, r, moved: false, acted: false, hidden: false,
    status: {}, routed: false, lastHit: 0, dead: false,
  });
  // RTK8-style per-general units: troop-type chunks keep the composition, and
  // officers lead them (lead desc → biggest chunk desc). Leftover officers
  // become vice-generals (≤2 per unit) whose stats/traits feed the unit.
  const buildSide = (side, comp, officers, total) => {
    const chunks = Object.entries(comp || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const cmds = [...officers].filter((id) => state.officers[id]?.status === "active")
      .sort((a, b) => (state.officers[b]?.stats.lead ?? 0) - (state.officers[a]?.stats.lead ?? 0));
    if (!chunks.length) chunks.push(["infantry", total]);
    chunks.forEach(([type, n], i) => {
      const [c, r] = freeSlot(hb, side, side === "att" ? [0, clamp(1 + i * 2, 0, GRID_ROWS - 1)] : [GRID_COLS - 3, clamp(1 + i * 2, 0, GRID_ROWS - 1)]) ?? [0, 0];
      hb.units.push(mkUnit(side, type, n, cmds[i] ?? null, i === 0, c, r));
    });
    const mine = hb.units.filter((u) => u.side === side);
    for (let k = chunks.length; k < cmds.length; k++) {
      const host = mine[(k - chunks.length) % mine.length];
      if (host && host.vices.length < 2) host.vices.push(cmds[k]);
    }
    if (mine[0]) mine[0].isCmd = true;
  };
  buildSide("att", army.comp, [army.commander, ...(army.officers || []).filter((id) => id !== army.commander)], army.troops);
  buildSide("def", defSide.comp, [battle.defenderCommander?.id, ...(defSide.officers || []).filter((id) => id !== battle.defenderCommander?.id)].filter(Boolean), defSide.troops);
  hb.nextUid = uid;
  initStratagemPoints(state, hb);
  planReinforcements(state, hb);
  hb.forecast = rollForecast(state, battle.weather?.id ?? "clear");
  if (famous) hb.log.push(`名戰場・${famous.battle}（${famous.year}，${famous.tag}）：${famous.note}`);
  hb.log.push(`戰棋戰場：${city?.name ?? "野戰"}。${battle.weather.name}。攻方自左入，${city ? "守方據城牆與城門" : "守方自右入"}。`);
  if (hb.reinforce.length) hb.log.push(hb.reinforce.map((r) => `${r.side === "att" ? "攻方後備" : "守方援軍"}${r.amount}兵將於第${r.arrive}日抵達`).join("；") + "。");
  syncAggregates(state, hb);
  return hb;
}

function rollForecast(state, currentId) {
  const roll = nextRoll(state), pickRoll = nextRoll(state);
  return nextWeatherId(currentId, roll, pickRoll);
}

// Side stratagem points (計策點): quick-witted officers give a deeper deck.
function initStratagemPoints(state, hb) {
  for (const side of ["att", "def"]) {
    const ints = sideUnits(hb, side).filter((u) => u.officerId).map((u) => unitStats(state, u).int).sort((a, b) => b - a).slice(0, 3);
    const sp = 2 + Math.floor(ints.reduce((s, n) => s + n, 0) / 100);
    hb.sp[side] = sp; hb.spMax[side] = sp + 2;
  }
}

// Relief columns: defenders may be reinforced from an adjacent friendly city,
// attackers from the city they marched from. Troops are taken on arrival.
function planReinforcements(state, hb) {
  const city = hb.battle.cityId ? state.cities[hb.battle.cityId] : null;
  if (!city) return;
  const army = hb.battle.army;
  const donor = (city.adjacent || []).map((id) => state.cities[id])
    .filter((c) => c && c.state === city.state && c.troops >= 8000 && c.officers.some((id) => state.officers[id]?.status === "active"))
    .sort((a, b) => b.troops - a.troops)[0];
  if (donor) hb.reinforce.push({ id: "rd", side: "def", donor: donor.id, amount: Math.min(8000, Math.floor(donor.troops * 0.2)), arrive: 3, arrived: false });
  const home = state.cities[army.from];
  if (home && home.state === army.state && home.id !== city.id && home.troops >= 6000 && home.officers.some((id) => state.officers[id]?.status === "active")) {
    hb.reinforce.push({ id: "ra", side: "att", donor: home.id, amount: Math.min(6000, Math.floor(home.troops * 0.15)), arrive: 4, arrived: false });
  }
}

function arriveReinforcements(state, hb) {
  for (const r of hb.reinforce) {
    if (r.arrived || r.arrive > hb.round) continue;
    r.arrived = true;
    const donor = state.cities[r.donor];
    if (!donor || donor.state !== (r.side === "att" ? hb.battle.army.state : state.cities[hb.battle.cityId]?.state)) continue;
    const amount = Math.min(r.amount, Math.floor(donor.troops * 0.5));
    if (amount < 1500) { hb.log.push(`${donor.name}後備不足，援軍未至。`); continue; }
    const slot = freeSlot(hb, r.side);
    if (!slot) { hb.log.push("陣內無隙，援軍延後。"); r.arrived = false; r.arrive = hb.round + 1; continue; }
    const comp = takeTroops(donor, amount);
    const total = compTotal(comp);
    const big = Object.keys(comp).sort((a, b) => comp[b] - comp[a])[0] ?? "infantry";
    const off = donor.officers.map((id) => state.officers[id]).filter((o) => o && o.status === "active" && !(o.wounded > 0)
      && !hb.units.some((u) => u.officerId === o.id)).sort((a, b) => b.stats.lead - a.stats.lead)[0];
    const side = r.side;
    const ref = sideUnits(hb, side)[0];
    const unit = {
      id: `u${hb.nextUid++}`, side, type: big, troops: total, officerId: off?.id ?? null, isCmd: false, vices: [],
      morale: clamp((ref?.morale ?? 70) + 6, 0, 100), training: ref?.training ?? 60, c: slot[0], r: slot[1], moved: true, acted: true, hidden: false,
      status: {}, routed: false, lastHit: 0, dead: false, reinfId: r.id, comp,
    };
    hb.units.push(unit);
    hb.log.push(`${side === "att" ? "攻方後備" : "守方援軍"}自${donor.name}趕到：${nameOf(state, unit)}${total}兵入陣！`);
    if (side === "att") {
      // reserve joins the field army for good (aggregates are rebuilt from live units)
      if (off && !hb.battle.army.officers.includes(off.id)) { hb.battle.army.officers.push(off.id); off.location = null; }
    }
  }
}

// Reinforcements that survive go home when the battle ends (defenders).
function settleReinforcements(state, hb) {
  if (hb.settled) return;
  hb.settled = true;
  for (const r of hb.reinforce) {
    if (!r.arrived || r.side !== "def") continue;
    const donor = state.cities[r.donor];
    if (!donor) continue;
    const back = {};
    for (const u of hb.units.filter((x) => x.reinfId === r.id)) back[u.type] = (back[u.type] ?? 0) + u.troops;
    for (const w of hb.withdrawn.def.filter((x) => x.reinfId === r.id)) back[w.type] = (back[w.type] ?? 0) + w.troops;
    mergeComp(donor.comp, back); donor.troops = compTotal(donor.comp);
  }
  const relief = (u) => u.side === "def" && u.reinfId;
  hb.units = hb.units.filter((u) => !relief(u));
  hb.withdrawn.def = hb.withdrawn.def.filter((w) => !w.reinfId);
}

// Vice-generals contribute a quarter of their stats (summed, capped 100);
// the unit inherits the union of main+vice traits.
export function unitStats(state, u) {
  const main = u.officerId ? state.officers[u.officerId] : null;
  const base = main?.stats ?? { lead: 50, war: 50, int: 50, pol: 50, cha: 50 };
  const vices = (u.vices ?? []).map((id) => state.officers[id]).filter(Boolean);
  const add = (k) => clamp(base[k] + round(vices.reduce((s, v) => s + v.stats[k], 0) / 4), 0, 100);
  return { lead: add("lead"), war: add("war"), int: add("int"), pol: add("pol"), cha: add("cha") };
}

export function unitOfficer(state, u) {
  const main = u.officerId ? state.officers[u.officerId] : null;
  const traits = new Set(main?.traits ?? []);
  for (const id of u.vices ?? []) for (const t of state.officers[id]?.traits ?? []) traits.add(t);
  return { id: u.officerId, name: main?.name ?? "", stats: unitStats(state, u), traits: [...traits] };
}

export function syncAggregates(state, hb) {
  const army = hb.battle.army;
  const city = hb.battle.cityId ? state.cities[hb.battle.cityId] : null;
  const defSide = city ?? hb.battle.defArmy;
  hb.units = hb.units.filter((u) => u.troops > 0);
  const att = hb.units.filter((u) => u.side === "att");
  const def = hb.units.filter((u) => u.side === "def");
  // units whose nerve is gone break and run (handled each day in endDay)
  for (const u of hb.units) {
    if (u.morale <= ROUT_AT && !u.routed) { u.routed = true; u.hidden = false; hb.stats.routs++; hb.log.push(`${nameOf(state, u)}士氣崩潰，潰走！`); }
  }
  const wdAtt = hb.withdrawn?.att ?? [], wdDef = hb.withdrawn?.def ?? [];
  army.troops = att.reduce((s, u) => s + u.troops, 0) + wdAtt.reduce((s, w) => s + w.troops, 0);
  army.morale = att.length ? round(att.reduce((s, u) => s + u.morale, 0) / att.length) : 0;
  defSide.troops = def.reduce((s, u) => s + u.troops, 0) + wdDef.reduce((s, w) => s + w.troops, 0);
  defSide.morale = def.length ? round(def.reduce((s, u) => s + u.morale, 0) / def.length) : 0;
  if (city && hb.fort) city.defense = hb.fort.defense;
  // rebuild compositions from live units so the strategic layer stays consistent
  const rebuild = (units, withdrawn) => {
    const comp = {};
    for (const u of units) comp[u.type] = (comp[u.type] ?? 0) + u.troops;
    for (const w of withdrawn) comp[w.type] = (comp[w.type] ?? 0) + w.troops;
    return comp;
  };
  army.comp = rebuild(att, wdAtt);
  defSide.comp = rebuild(def, wdDef);
}

const unitAt = (hb, c, r) => hb.units.find((u) => u.c === c && u.r === r && u.troops > 0);
const adjacentEnemy = (hb, u) => gridNeighbors(u.c, u.r).some(([c, r]) => { const t = unitAt(hb, c, r); return t && t.side !== u.side && !t.hidden; });
const adjacentEnemyAt = (hb, side, c, r) => gridNeighbors(c, r).some(([nc, nr]) => { const t = unitAt(hb, nc, nr); return t && t.side !== side && !t.hidden; });

// ---- Walls (城牆) ----------------------------------------------------------
export function wallAt(hb, c, r) { return hb.walls?.find((w) => w.c === c && w.r === r) ?? null; }
export function wallUp(hb, c, r) { const w = wallAt(hb, c, r); return w && w.hp > 0 ? w : null; }
export function wallTotals(hb) {
  const segs = hb.walls ?? [];
  return { hp: segs.reduce((s, w) => s + Math.max(0, w.hp), 0), max: segs.reduce((s, w) => s + w.max, 0), breached: segs.some((w) => w.hp <= 0), gateOpen: segs.some((w) => w.gate && w.hp <= 0) };
}
function syncFort(hb) {
  if (!hb.fort || !hb.walls) return;
  const { hp, max } = wallTotals(hb);
  hb.fort.defense = max > 0 ? round(hb.startDefense * hp / max) : 0;
}

// Terrain a unit actually fights on (defenders atop an intact wall get 城牆).
export function standTerrain(hb, u) {
  return u.side === "def" && wallUp(hb, u.c, u.r) ? "wall" : hb.grid[u.r][u.c];
}
export function rangeOf(hb, u) {
  let r = RANGE[u.type] ?? 1;
  if (isRanged(u.type)) {
    r += weatherRule(hb.battle.weather).range;
    if (u.side === "def" && wallUp(hb, u.c, u.r)) r += 1;
  }
  return Math.max(1, r);
}
export function moveAllowance(hb, u) {
  let mp = (MP[u.type] ?? 3) + weatherMoveDelta(hb.battle.weather, u.type);
  if (hasStatus(u, "slowed")) mp -= 2;
  return Math.max(1, mp);
}

// ---- Ambush (埋伏): hide in forest/mountain; first strike reveals at ×1.3 ----
export function hexHide(state, hb, u) {
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  if (u.acted || u.moved) return { ok: false, reason: "本回合已行動。" };
  if (disabled(u)) return { ok: false, reason: "部隊混亂或潰走，無法埋伏。" };
  if (hasStatus(u, "provoked")) return { ok: false, reason: "被激怒，無法埋伏。" };
  const t = hb.grid[u.r][u.c];
  if (t !== "forest" && t !== "mountain") return { ok: false, reason: "埋伏須在林／山地。" };
  u.hidden = true; u.acted = true; u.moved = true;
  hb.log.push(`${nameOf(state, u)}於${TERRAIN_HEX_LABEL[t]}埋伏。`);
  return { ok: true };
}

// Co-op attack (連攜): +15% per visible ally adjacent to the target, max 2.
export function coopBonus(hb, u, target) {
  const n = gridNeighbors(target.c, target.r).filter(([c, r]) => {
    const a = unitAt(hb, c, r);
    return a && a.side === u.side && a.id !== u.id && !a.hidden;
  }).length;
  return 1 + 0.15 * Math.min(2, n);
}

function revealAround(state, hb, mover) {
  for (const [c, r] of gridNeighbors(mover.c, mover.r)) {
    const t = unitAt(hb, c, r);
    if (t && t.hidden && t.side !== mover.side) {
      t.hidden = false;
      hb.log.push(`${nameOf(state, t)}伏兵現形！`);
    }
  }
}

// ---- Council (軍議): pre-battle deployment + policy ----
export const COUNCIL_ZONES = { att: { c0: 0, c1: 2 }, def: { c0: GRID_COLS - 3, c1: GRID_COLS - 1 } };
export const POLICIES = {
  assault: { name: "全軍突擊", desc: "己方攻擊+8%。" },
  hold: { name: "穩守陣腳", desc: "己方受擊-8%。" },
  stratagem: { name: "計略先聲", desc: "開戰時敵軍士氣-8。" },
};

export function councilDeploy(state, hb, u, c, r) {
  if (hb.phase !== "council") return { ok: false, reason: "非軍議階段。" };
  if (u.side !== hb.playerSide) return { ok: false, reason: "只能部署己方部隊。" };
  const z = COUNCIL_ZONES[u.side];
  if (c < z.c0 || c > z.c1 || r < 0 || r >= GRID_ROWS) return { ok: false, reason: "須在己方佈陣區內。" };
  if (hb.fort && c === hb.fort.c && r === hb.fort.r) return { ok: false, reason: "城壘格不可佈陣。" };
  if (hb.units.some((x) => x !== u && x.troops > 0 && x.c === c && x.r === r)) return { ok: false, reason: "該格已有部隊。" };
  if (MOVE_COST[hb.grid[r][c]]?.[u.type] >= 99) return { ok: false, reason: "此兵種無法立足該地形。" };
  u.c = c; u.r = r;
  return { ok: true };
}

export function councilStart(state, hb, policy) {
  if (hb.phase !== "council") return { ok: false, reason: "非軍議階段。" };
  hb.policy = POLICIES[policy] ? policy : "assault";
  if (hb.policy === "stratagem") {
    for (const u of hb.units.filter((x) => x.side !== hb.playerSide)) u.morale = clamp(u.morale - 8, 0, 100);
    hb.log.push("軍議：計略先聲，敵軍士氣受挫-8。");
  } else {
    hb.log.push(`軍議：${POLICIES[hb.policy].name}。`);
  }
  hb.phase = "player";
  syncAggregates(state, hb);
  return { ok: true };
}

// Policy modifiers: assault boosts player-side damage dealt, hold reduces
// damage taken by player-side units.
export function policyFactor(hb, side, kind) {
  if (side !== hb.playerSide || !hb.policy) return 1;
  if (kind === "deal" && hb.policy === "assault") return 1.08;
  if (kind === "take" && hb.policy === "hold") return 0.92;
  return 1;
}

// ---- Movement ---------------------------------------------------------------
// Shared flood fill. `zoc` stops movement on entering an enemy's reach.
function floodCells(state, hb, u, mp, { zoc = true, passEnemyWall = false } = {}) {
  const seen = new Map([[`${u.c},${u.r}`, 0]]);
  const queue = [[u.c, u.r, 0]];
  const out = [];
  while (queue.length) {
    const [c, r, cost] = queue.shift();
    for (const [nc, nr] of gridNeighbors(c, r)) {
      const terrain = hb.grid[nr][nc];
      const step = MOVE_COST[terrain]?.[u.type] ?? 99;
      if (step >= 99) continue;
      const ncost = cost + step;
      if (ncost > mp) continue;
      const key = `${nc},${nr}`;
      if (seen.has(key) && seen.get(key) <= ncost) continue;
      const occupant = unitAt(hb, nc, nr);
      if (occupant) continue; // units (incl. hidden ones) block the tile
      if (wallUp(hb, nc, nr) && u.side === "att" && !passEnemyWall) continue; // intact wall blocks attackers
      const isFort = hb.fort && nc === hb.fort.c && nr === hb.fort.r;
      // with a wall system the keep is only reachable through a breach; legacy
      // fort-less-wall boards need the fort integrity to hit zero first.
      if (isFort && u.side === "att" && !hb.walls && hb.fort.defense > 0) continue;
      seen.set(key, ncost);
      out.push([nc, nr]);
      if (zoc && adjacentEnemyAt(hb, u.side, nc, nr)) continue; // entering enemy reach ends the move
      queue.push([nc, nr, ncost]);
    }
  }
  return out;
}

export function hexReachable(state, hb, u) {
  if (u.moved || u.acted || disabled(u)) return [];
  let mp = moveAllowance(hb, u);
  if (adjacentEnemy(hb, u)) mp = Math.min(mp, 1); // ZOC: pinned, only 1 tile
  return floodCells(state, hb, u, mp);
}

// Hypothetical target scan from cell (c, r) — used by the AI and by hexAttackTargets.
function targetsFrom(state, hb, u, c, r) {
  const range = rangeOf(hb, u);
  const out = hb.units.filter((t) => t.side !== u.side && t.troops > 0 && !t.hidden && gridDist(c, r, t.c, t.r) <= range);
  if (u.side === "att") {
    if (hb.walls) {
      for (const w of hb.walls) if (w.hp > 0 && gridDist(c, r, w.c, w.r) <= range) out.push({ wall: true, c: w.c, r: w.r, gate: w.gate, hp: w.hp, max: w.max });
    } else if (hb.fort?.defense > 0 && gridDist(c, r, hb.fort.c, hb.fort.r) <= range) {
      out.push({ fort: true, c: hb.fort.c, r: hb.fort.r });
    }
  }
  return out;
}

export function hexAttackTargets(state, hb, u) {
  if (u.acted || disabled(u)) return [];
  return targetsFrom(state, hb, u, u.c, u.r);
}

export function hexMove(state, hb, u, c, r) {
  u.c = c; u.r = r; u.moved = true;
  hb.log.push(`${nameOf(state, u)}移動至(${c},${r})。`);
  revealAround(state, hb, u);
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

function nameOf(state, u) {
  const o = u.officerId ? state.officers[u.officerId] : null;
  const vn = (u.vices ?? []).length;
  return `${o ? o.name : ""}${vn ? `(副${vn})` : ""}${TROOP_TYPES[u.type]?.name ?? u.type}`;
}

export const HEX_TACTICS = {
  assault: { name: "強攻", desc: "正規攻擊。" },
  charge: { name: "突擊", desc: "×1.3傷害、自損1.5%、反擊×1.2；平原/天氣加成。" },
  fire: { name: "火攻", desc: "智力判定；林/平原加成、雨/水減效；成×1.6+士氣16並使目標燃燒。對城門×2.5。" },
  stratagem: { name: "計略", desc: "智力較量；成×1.5+士氣14，敗×0.3。霧天加成。" },
  ram: { name: "衝撞", desc: "水軍水格專用：×1.4、自損1%、反擊×1.1。" },
  fireship: { name: "火船", desc: "水軍水格專用：對水軍×1.8、他×1.2；天氣節制；敗×0.25。" },
  breach: { name: "攻城", desc: "專攻城牆／城門：城門×2.2、城牆×1.6；自損3%（箭矢）。" },
};

export function hexTacticOptions(state, hb, u, target = null) {
  if (target?.wall) return ["assault", "breach", "fire"];
  const opts = ["assault", "charge", "fire", "stratagem"];
  if (u.type === "navy" && hb.grid[u.r][u.c] === "river") opts.push("ram", "fireship");
  return opts;
}

export function hexTactic(state, hb, u, target = null) {
  const o = u.officerId ? unitOfficer(state, u) : null;
  const terr = hb.grid[u.r][u.c];
  if (target?.wall) {
    if (o && o.stats.int > 72 && target.gate && weatherRule(hb.battle.weather).fire > 0.8 && chance(state, 0.4)) return "fire";
    return isRanged(u.type) || isMounted(u.type) ? "assault" : "breach";
  }
  if (u.type === "navy" && terr === "river" && chance(state, 0.4)) return chance(state, 0.5) ? "fireship" : "ram";
  if (o && o.stats.int > 82 && chance(state, 0.5)) return terr === "forest" || terr === "plain" ? "fire" : "stratagem";
  if (o && o.stats.war > 80 && terr === "plain" && chance(state, 0.4)) return "charge";
  return "assault";
}

// ---------------------------------------------------------------------------
// Damage model
// ---------------------------------------------------------------------------
function statusTake(t) {
  return 1 + (hasStatus(t, "confused") ? 0.2 : 0) + (hasStatus(t, "provoked") ? 0.2 : 0);
}
function rangedWeather(hb, u) {
  return isRanged(u.type) ? (weatherRule(hb.battle.weather).ranged ?? 1) : 1;
}

function damageCalc(state, hb, u, target, mods = {}) {
  const aOff = u.officerId ? unitOfficer(state, u) : null;
  const dOff = target.officerId ? unitOfficer(state, target) : null;
  const aType = TROOP_TYPES[u.type], dType = TROOP_TYPES[target.type];
  const terrain = hb.grid[target.r][target.c];
  const aLead = (0.6 + (aOff?.stats.lead ?? 50) / 100 * 0.8) * traitMult(aOff, "battleLead");
  const aMor = 0.5 + u.morale / 100;
  const aTr = 0.6 + u.training / 200;
  const terrA = aType.terrain[hb.grid[u.r][u.c]] ?? 1, terrD = dType.terrain[terrain] ?? 1;
  void dOff;
  const base = u.troops * 0.09 * aLead * aMor * aTr * aType.attack * terrA / (dType.defense * terrD);
  const mult = policyFactor(hb, u.side, "deal") * policyFactor(hb, target.side, "take")
    * counterMult(u.type, target.type) * (TERRAIN_TAKEN[standTerrain(hb, target)] ?? 1)
    * statusTake(target) * (target.routed ? 1.25 : 1) * rangedWeather(hb, u)
    * (mods.ambush ?? 1) * (mods.coop ?? 1) * (mods.tactic ?? 1) * (mods.jit ?? 1);
  return base * mult;
}

// Deterministic preview used by the UI and the AI (no jitter, no rolls).
export function estimateDamage(state, hb, u, target, tactic = "assault") {
  if (target.wall) return wallDamage(state, hb, u, target, tactic, 1).dmg;
  return Math.max(1, round(damageCalc(state, hb, u, target, { coop: coopBonus(hb, u, target), ambush: u.hidden ? 1.3 : 1, tactic: tactic === "charge" ? 1.3 : 1 })));
}

function moraleHit(state, hb, u, amount) {
  if (amount <= 0) return;
  u.morale = clamp(u.morale - Math.round(amount * moraleResilience(u.training)), 0, 100);
}

// Wall / gate damage. Returns { dmg, selfLoss, ok } without mutating anything.
function wallDamage(state, hb, u, seg, tactic, jit) {
  const st = unitStats(state, u);
  const w = hb.walls ? wallAt(hb, seg.c, seg.r) : null;
  const isGate = !!(w?.gate ?? seg.gate);
  let dmg = u.troops * 0.011 * (0.6 + st.lead / 100) * (SIEGE_POWER[u.type] ?? 0.8) * jit;
  let selfLoss = 0;
  if (tactic === "breach") { dmg *= isGate ? 2.2 : 1.6; selfLoss = 0.03; }
  return { dmg: Math.max(1, round(dmg)), selfLoss, isGate };
}

function attackWall(state, hb, u, target, tactic) {
  const seg = wallAt(hb, target.c, target.r);
  if (!seg || seg.hp <= 0) return hb;
  u.acted = true; u.moved = true; u.hidden = false;
  const off = u.officerId ? unitOfficer(state, u) : null;
  let { dmg, selfLoss, isGate } = wallDamage(state, hb, u, seg, tactic, jitter(state));
  if (tactic === "fire") {
    const fireW = weatherRule(hb.battle.weather).fire;
    const ok = fireW > 0.5 && chance(state, clamp(0.4 + (off?.stats.int ?? 50) / 200, 0.15, 0.85) * traitMult(off, "stratagem"));
    if (ok) { dmg = round(dmg * (isGate ? 2.5 : 1.1) * fireW); hb.log.push(`${nameOf(state, u)}火攻${isGate ? "城門" : "城牆"}，烈焰沖天！`); }
    else { dmg = Math.max(1, round(dmg * 0.2)); hb.log.push(`${nameOf(state, u)}火攻不順（${hb.battle.weather.name ?? "晴"}）。`); }
  } else if (tactic === "breach") hb.log.push(`${nameOf(state, u)}用攻城槌撞${isGate ? "城門" : "城牆"}。`);
  seg.hp = Math.max(0, seg.hp - dmg);
  // arrows from the wall: any live defender archer/crossbow within reach thins the attackers
  const shooters = hb.units.some((t) => t.side === "def" && t.troops > 0 && isRanged(t.type) && gridDist(t.c, t.r, u.c, u.r) <= rangeOf(hb, t) + 1);
  const loss = selfLoss + (shooters ? 0.02 : 0);
  if (loss > 0) setTroops(u, round(u.troops * (1 - loss)));
  // a defender standing on the breached stretch takes a share of the blow
  const onWall = unitAt(hb, seg.c, seg.r);
  if (onWall && onWall.side === "def") {
    const splash = Math.max(1, round(onWall.troops * 0.04));
    onWall.troops = Math.max(0, onWall.troops - splash); moraleHit(state, hb, onWall, 3); onWall.lastHit = hb.round;
    if (onWall.troops <= 0) onUnitDestroyed(state, hb, onWall, {});
  }
  hb.log.push(`${nameOf(state, u)}攻${isGate ? "城門" : "城牆"}，耐久-${dmg}（餘${seg.hp}／${seg.max}）。`);
  if (seg.hp <= 0) hb.log.push(isGate ? "城門被攻破！攻軍可由此湧入。" : `城牆(${seg.r + 1}列)崩塌，缺口已開！`);
  syncFort(hb);
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

export function hexAttack(state, hb, u, target, tactic = "assault") {
  if (disabled(u)) return hb;
  if (target.wall) return attackWall(state, hb, u, target, tactic === "breach" || tactic === "fire" ? tactic : "assault");
  if (target.fort && (!hb.fort || hb.fort.defense <= 0 || hb.walls)) return hb;
  u.acted = true; u.moved = true;
  if (target.fort) {
    const dmg = round(u.troops * 0.02 * (0.6 + unitStats(state, u).lead / 100) * jitter(state));
    hb.fort.defense = clamp(hb.fort.defense - dmg, 0, 100);
    hb.log.push(`${nameOf(state, u)}攻城壘，城防-${dmg}（餘${hb.fort.defense}）。`);
    if (hb.fort.defense <= 0) hb.log.push("城壘已破！攻軍可入城。");
    syncAggregates(state, hb); checkConclusion(state, hb); return hb;
  }
  const aOff = u.officerId ? unitOfficer(state, u) : null;
  const dOff = target.officerId ? unitOfficer(state, target) : null;
  const aType = TROOP_TYPES[u.type], dType = TROOP_TYPES[target.type];
  const aInt = aOff?.stats.int ?? 50, dInt = dOff?.stats.int ?? 50;
  const terrain = hb.grid[target.r][target.c];
  let ambushMult = 1;
  if (u.hidden) { u.hidden = false; ambushMult = 1.3; hb.log.push(`${nameOf(state, u)}伏兵突襲！`); }
  const coop = coopBonus(hb, u, target);
  if (coop > 1) hb.log.push(`連攜攻擊×${coop.toFixed(2)}！`);
  const cm = counterMult(u.type, target.type);
  if (cm !== 1) hb.log.push(`${cm > 1 ? "相剋" : "被剋"}×${cm.toFixed(2)}${counterNote(u.type, target.type) ? `（${counterNote(u.type, target.type)}）` : ""}。`);
  // Tactic + weather modifiers apply on the square grid.
  const weather = hb.battle.weather ?? { fire: 1, charge: 1, stratagem: 1 };
  let tacticMult = 1, selfLoss = 0, counterBoost = 1, extraMorale = 0, igniteTarget = false;
  if (tactic === "charge") {
    tacticMult = 1.3 * (TERRAIN_EFFECTS[terrain]?.charge ?? 1) * (weather.charge ?? 1) * traitMult(aOff, "charge");
    selfLoss = 0.015; counterBoost = 1.2;
  } else if (tactic === "fire") {
    const fireMult = (weather.fire ?? 1) * (terrain === "forest" ? 1.4 : terrain === "plain" ? 1.15 : terrain === "river" ? 0.6 : 1);
    const ok = chance(state, clamp(0.4 + aInt / 200, 0.15, 0.85) * traitMult(aOff, "stratagem")) && fireMult > 0.5;
    if (ok) { tacticMult = 1.6 * fireMult; extraMorale = 16; igniteTarget = true; hb.log.push(`火攻得手，${nameOf(state, target)}營寨火起！`); }
    else { tacticMult = 0.25; hb.log.push(`火攻不順（${weather.name ?? "晴"}）。`); }
  } else if (tactic === "stratagem") {
    const ok = chance(state, clamp(0.45 + (aInt - dInt) / 150, 0.1, 0.9) * traitMult(aOff, "stratagem") * (weather.stratagem ?? 1));
    if (ok) { tacticMult = 1.5; extraMorale = 14; hb.log.push(`${nameOf(state, u)}計略成功，敵軍混亂！`); }
    else { tacticMult = 0.3; hb.log.push(`${nameOf(state, u)}計略為敵所識。`); }
  } else if (tactic === "ram") {
    tacticMult = 1.4; selfLoss = 0.01; counterBoost = 1.1;
  } else if (tactic === "fireship") {
    const ok = chance(state, clamp(0.4 + aInt / 200, 0.15, 0.85)) && (weather.fire ?? 1) > 0.5;
    if (ok) { tacticMult = target.type === "navy" ? 1.8 : 1.2; extraMorale = 12; igniteTarget = target.type === "navy"; hb.log.push(`火船突入，${nameOf(state, target)}舟艦火起！`); }
    else { tacticMult = 0.25; hb.log.push(`火船不順（${weather.name ?? "晴"}）。`); }
  }
  if (tactic !== "assault") hb.log.push(`${nameOf(state, u)}用${HEX_TACTICS[tactic]?.name ?? "強攻"}。`);
  const wasRouted = !!target.routed;
  let dmg = Math.max(1, round(damageCalc(state, hb, u, target, { ambush: ambushMult, coop, tactic: tacticMult, jit: jitter(state) })));
  if (selfLoss) setTroops(u, round(u.troops * (1 - selfLoss)));
  target.troops = Math.max(0, target.troops - dmg);
  target.lastHit = hb.round;
  moraleHit(state, hb, target, round(dmg / Math.max(1, target.troops + dmg) * 30) + 3 + extraMorale);
  if (igniteTarget && target.troops > 0) target.status.burning = Math.max(target.status.burning ?? 0, 2);
  hb.log.push(`${nameOf(state, u)}擊${nameOf(state, target)}，殺${dmg}。`);
  // counter-attack (melee, defender survives, not against a rout or a confused unit)
  if (target.troops > 0 && !wasRouted && !hasStatus(target, "confused") && gridDist(u.c, u.r, target.c, target.r) <= rangeOf(hb, target)) {
    const tOff = dOff;
    const dLead = (0.6 + (tOff?.stats.lead ?? 50) / 100 * 0.8) * traitMult(tOff, "battleLead");
    const dMor = 0.5 + target.morale / 100, dTr = 0.6 + target.training / 200;
    const terrA = aType.terrain[hb.grid[u.r][u.c]] ?? 1, terrD = dType.terrain[terrain] ?? 1;
    let cd = round(target.troops * 0.06 * dLead * dMor * dTr * dType.attack * terrD / (aType.defense * terrA) * jitter(state)
      * policyFactor(hb, target.side, "deal") * policyFactor(hb, u.side, "take") * counterBoost
      * counterMult(target.type, u.type) * (TERRAIN_TAKEN[standTerrain(hb, u)] ?? 1) * statusTake(u) * rangedWeather(hb, target));
    cd = Math.max(1, cd);
    u.troops = Math.max(0, u.troops - cd);
    u.lastHit = hb.round;
    moraleHit(state, hb, u, round(cd / Math.max(1, u.troops + cd) * 25) + 2);
    hb.log.push(`${nameOf(state, target)}反擊，殺${cd}。`);
  } else if (wasRouted && target.troops > 0) hb.log.push("乘勝追擊潰兵，無人還手。");
  if (target.troops <= 0) { hb.log.push(`${nameOf(state, target)}潰滅。`); onUnitDestroyed(state, hb, target, { by: u }); }
  if (u.troops <= 0) { hb.log.push(`${nameOf(state, u)}潰滅。`); onUnitDestroyed(state, hb, u, { by: target }); }
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

// A wiped-out unit's officers are taken prisoner (or wounded); a fallen commander
// shakes the whole line (主將陣亡: -12 morale for all friends).
function onUnitDestroyed(state, hb, unit, { duel = false } = {}) {
  if (unit.dead) return;
  unit.dead = true;
  const enemySide = enemyOf(unit.side);
  for (const id of [unit.officerId, ...(unit.vices ?? [])].filter(Boolean)) {
    const o = state.officers[id];
    if (!o || hb.captured.some((x) => x.id === id)) continue;
    const p = captureChance({ war: o.stats.war, int: o.stats.int, isPlayer: id === state.playerOfficerId, duel });
    if (chance(state, p)) { hb.captured.push({ id, by: enemySide }); hb.log.push(`${o.name}力戰被擒！`); }
    else { o.wounded = Math.max(o.wounded ?? 0, 2); hb.log.push(`${o.name}負傷突圍。`); }
  }
  if (unit.isCmd) {
    const heir = hb.units.filter((x) => x.side === unit.side && x.troops > 0 && x !== unit).sort((a, b) => unitStats(state, b).lead - unitStats(state, a).lead)[0];
    if (heir) { heir.isCmd = true; hb.log.push(`${nameOf(state, unit)}主將陣亡，全軍動搖，${nameOf(state, heir)}接掌指揮。`); }
    for (const x of hb.units.filter((y) => y.side === unit.side && y.troops > 0 && y !== unit)) x.morale = clamp(x.morale - 12, 0, 100);
  }
}

// ---------------------------------------------------------------------------
// Stratagems (計策)
// ---------------------------------------------------------------------------
function stratagemCtx(state, hb, caster, target) {
  const off = unitOfficer(state, caster);
  const tSt = target ? unitStats(state, target) : { int: 50, war: 50 };
  return { casterInt: off.stats.int, targetInt: tSt.int, targetWar: tSt.war, targetTerrain: target ? standTerrain(hb, target) : "plain", weather: hb.battle.weather, traitMult: traitMult(off, "stratagem") };
}

function nearTerrain(hb, c, r, type, within) {
  for (let rr = 0; rr < GRID_ROWS; rr++) for (let cc = 0; cc < GRID_COLS; cc++) if (hb.grid[rr][cc] === type && gridDist(c, r, cc, rr) <= within) return true;
  return false;
}

export function stratagemTargets(state, hb, caster, kind) {
  const def = BATTLE_STRATAGEMS[kind];
  if (!def) return [];
  const inRange = (t) => gridDist(caster.c, caster.r, t.c, t.r) <= def.range;
  if (def.target === "ally") return hb.units.filter((t) => t.side === caster.side && t.troops > 0 && inRange(t));
  let list = hb.units.filter((t) => t.side !== caster.side && t.troops > 0 && !t.hidden && inRange(t));
  if (kind === "rockfall") {
    const stand = hb.grid[caster.r][caster.c];
    if (stand !== "mountain" && stand !== "pass") return [];
  }
  if (kind === "flood") list = list.filter((t) => nearTerrain(hb, t.c, t.r, "river", 2));
  if (kind === "fire") list = list.filter((t) => weatherRule(hb.battle.weather).fire > 0.3);
  return list;
}

// Menu for the UI/AI: which stratagems this unit's officer can use right now.
export function hexStratagemList(state, hb, u) {
  const st = unitStats(state, u);
  return Object.values(BATTLE_STRATAGEMS).map((s) => {
    let reason = "";
    if (!u.officerId) reason = "無主將";
    else if (u.acted) reason = "本回合已行動";
    else if (disabled(u)) reason = "混亂／潰走";
    else if (s.minInt && st.int < s.minInt) reason = `智力須≥${s.minInt}`;
    else if (s.minLead && st.lead < s.minLead) reason = `統率須≥${s.minLead}`;
    else if ((hb.sp[u.side] ?? 0) < s.cost) reason = "計策點不足";
    else if (!stratagemTargets(state, hb, u, s.id).length) reason = s.id === "rockfall" ? "須立於山地／關隘且敵在2格內" : s.id === "flood" ? "目標附近無水" : "射程內無目標";
    return { ...s, usable: !reason, reason };
  });
}

function addStatus(u, k, n) { u.status[k] = Math.max(u.status[k] ?? 0, n); }

export function hexStratagem(state, hb, caster, kind, target) {
  const def = BATTLE_STRATAGEMS[kind];
  if (!def) return { ok: false, reason: "未知計策。" };
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  const entry = hexStratagemList(state, hb, caster).find((s) => s.id === kind);
  if (!entry?.usable) return { ok: false, reason: entry?.reason || "不可用。" };
  if (!stratagemTargets(state, hb, caster, kind).some((t) => t.id === target?.id)) return { ok: false, reason: "目標不合。" };
  hb.sp[caster.side] -= def.cost;
  caster.acted = true; caster.moved = true; caster.hidden = false;
  hb.stats.casts++;
  const cName = nameOf(state, caster);
  if (kind === "inspire") {
    for (const a of hb.units.filter((x) => x.side === caster.side && x.troops > 0 && gridDist(caster.c, caster.r, x.c, x.r) <= 2)) {
      a.morale = clamp(a.morale + 14, 0, 100);
      delete a.status.confused; delete a.status.provoked;
      if (a.routed && a.morale >= RALLY_AT) { a.routed = false; hb.log.push(`${nameOf(state, a)}重整旗鼓。`); }
    }
    hb.log.push(`${cName}鼓舞三軍，士氣大振！`);
    syncAggregates(state, hb);
    return { ok: true, success: true };
  }
  const p = stratagemChance(kind, stratagemCtx(state, hb, caster, target));
  const success = chance(state, p);
  const tName = nameOf(state, target);
  if (!success) {
    hb.log.push(`${cName}施${def.name}於${tName}，為敵識破。`);
    if (unitStats(state, target).int >= 90) { moraleHit(state, hb, caster, 6); hb.log.push(`${tName}智謀過人，反噬己軍士氣-6。`); }
    syncAggregates(state, hb);
    return { ok: true, success: false, chance: p };
  }
  const w = weatherRule(hb.battle.weather);
  if (kind === "fire") {
    const dmg = Math.max(1, round(target.troops * 0.06));
    target.troops = Math.max(0, target.troops - dmg); target.lastHit = hb.round;
    addStatus(target, "burning", 2); moraleHit(state, hb, target, 10);
    hb.log.push(`${cName}火計得手，${tName}營中火起，損兵${dmg}！`);
    // fire jumps to dry neighbours (stronger in wind)
    for (const [nc, nr] of gridNeighbors(target.c, target.r)) {
      const n = unitAt(hb, nc, nr);
      if (n && n.side === target.side && !n.hidden && ["forest", "plain"].includes(hb.grid[nr][nc]) && chance(state, 0.4 * (w.fireSpread ?? 1))) {
        addStatus(n, "burning", 2); hb.log.push(`火勢蔓延，${nameOf(state, n)}亦陷火海。`);
      }
    }
  } else if (kind === "confuse") {
    addStatus(target, "confused", 2); moraleHit(state, hb, target, 6);
    hb.log.push(`${cName}使${tName}陣腳大亂，兩日內無法行動！`);
  } else if (kind === "provoke") {
    addStatus(target, "provoked", 2); target.hidden = false; target.provokedBy = caster.id;
    hb.log.push(`${cName}激怒${tName}，其將失去冷靜。`);
  } else if (kind === "rockfall") {
    const dmg = Math.max(1, round(target.troops * 0.06));
    target.troops = Math.max(0, target.troops - dmg); target.lastHit = hb.round; moraleHit(state, hb, target, 12);
    hb.log.push(`${cName}推落滾石，砸傷${tName}${dmg}兵。`);
  } else if (kind === "flood") {
    const dmg = Math.max(1, round(target.troops * 0.08 * (w.id === "rain" ? 1.5 : 1)));
    target.troops = Math.max(0, target.troops - dmg); target.lastHit = hb.round; addStatus(target, "slowed", 1); moraleHit(state, hb, target, 8);
    hb.log.push(`${cName}決水灌敵，${tName}損兵${dmg}且行動遲緩。`);
  }
  if (target.troops <= 0) { hb.log.push(`${tName}潰滅。`); onUnitDestroyed(state, hb, target, { by: caster }); }
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return { ok: true, success: true, chance: p };
}

// ---------------------------------------------------------------------------
// Disengage (撤退): a unit near its own edge slips off the board in good order.
// ---------------------------------------------------------------------------
export function retreatZoneOk(hb, u) {
  return u.side === "att" ? u.c < RETREAT_ZONE : u.c >= GRID_COLS - RETREAT_ZONE;
}

function withdrawUnit(state, hb, u, why) {
  hb.withdrawn[u.side].push({ type: u.type, troops: u.troops, officerId: u.officerId, vices: [...(u.vices ?? [])], morale: u.morale, reinfId: u.reinfId ?? null });
  hb.units = hb.units.filter((x) => x !== u);
  hb.log.push(`${nameOf(state, u)}${why}，退出戰場（${u.troops}兵）。`);
}

export function hexRetreatUnit(state, hb, u) {
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  if (u.acted) return { ok: false, reason: "本回合已行動。" };
  if (hasStatus(u, "confused")) return { ok: false, reason: "混亂中，無法撤退。" };
  if (!retreatZoneOk(hb, u)) return { ok: false, reason: "須退至己方邊緣三列內方可撤出。" };
  if (adjacentEnemy(hb, u)) {
    const loss = Math.max(1, round(u.troops * 0.06));
    u.troops = Math.max(1, u.troops - loss);
    hb.log.push(`${nameOf(state, u)}脫離接觸，後衛折損${loss}。`);
  }
  withdrawUnit(state, hb, u, "有序撤退");
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return { ok: true };
}

// ---- Interactive duels (單挑): stance triangle 猛攻>佯攻>固守>猛攻 ----
export const DUEL_STANCES = {
  fierce: { name: "猛攻", desc: "剋佯攻，被固守剋。" },
  feint: { name: "佯攻", desc: "剋固守，被猛攻剋。" },
  guard: { name: "固守", desc: "剋猛攻，被佯攻剋。" },
};
export function stanceBeats(a, b) {
  return (a === "fierce" && b === "feint") || (a === "feint" && b === "guard") || (a === "guard" && b === "fierce");
}

// `opts.contest` makes the defender roll to accept (a refusal costs the refuser
// morale and uses the challenger's action, so it cannot be farmed).
export function startDuel(state, hb, u, target, opts = {}) {
  if (hb.duel) return { ok: false, reason: "單挑進行中。" };
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  const ao = u.officerId ? state.officers[u.officerId] : null;
  const doff = target.officerId ? state.officers[target.officerId] : null;
  if (!ao || !doff) return { ok: false, reason: "須雙方主將在场。" };
  if (unitStats(state, u).war <= 70 || unitStats(state, target).war <= 70) return { ok: false, reason: "武力須>70方可單挑。" };
  if (gridDist(u.c, u.r, target.c, target.r) > 1) return { ok: false, reason: "須相鄰部隊。" };
  if (opts.contest) {
    const p = duelAcceptChance({ challengerWar: unitStats(state, u).war, defenderWar: unitStats(state, target).war, defenderBold: doff.personality === "bold" || hasStatus(target, "provoked"), defenderMorale: target.morale });
    if (!chance(state, p)) {
      u.acted = true; u.moved = true;
      u.morale = clamp(u.morale + 4, 0, 100); target.morale = clamp(target.morale - 6, 0, 100);
      hb.log.push(`${ao.name}邀${doff.name}單挑，${doff.name}拒不應戰，軍中譏之（士氣-6）。`);
      syncAggregates(state, hb);
      return { ok: true, refused: true };
    }
  }
  hb.stats.duels++;
  hb.duel = { aId: u.id, dId: target.id, aName: ao.name, dName: doff.name, aSide: u.side, dSide: target.side, round: 1, aHP: 100, dHP: 100, log: [], done: false, winner: null, ko: false };
  hb.log.push(`單挑！${ao.name}對${doff.name}，三回合決勝。`);
  return { ok: true };
}

export function computeDuelRound(state, hb, aPick, dPick) {
  const D = hb.duel;
  if (!D || D.done) return hb;
  const a = hb.units.find((u) => u.id === D.aId), d = hb.units.find((u) => u.id === D.dId);
  const baseA = 25 + round(unitStats(state, a).war / 4);
  const baseD = 25 + round(unitStats(state, d).war / 4);
  let toD, toA;
  if (stanceBeats(aPick, dPick)) { toD = baseA * jitter(state, 0.15); toA = baseD * 0.4 * jitter(state, 0.15); }
  else if (stanceBeats(dPick, aPick)) { toA = baseD * jitter(state, 0.15); toD = baseA * 0.4 * jitter(state, 0.15); }
  else { toD = baseA * 0.6 * jitter(state, 0.15); toA = baseD * 0.6 * jitter(state, 0.15); }
  D.dHP = round(D.dHP - toD); D.aHP = round(D.aHP - toA);
  D.log.push(`第${D.round}回合：${DUEL_STANCES[aPick].name}對${DUEL_STANCES[dPick].name}。攻將HP${Math.max(0, D.aHP)}・守將HP${Math.max(0, D.dHP)}。`);
  const rout = (unit) => {
    unit.troops = 0;
    if (unit.officerId && state.officers[unit.officerId]) state.officers[unit.officerId].wounded = 3;
    for (const x of hb.units.filter((y) => y.side === unit.side)) x.morale = clamp(x.morale - 10, 0, 100);
    onUnitDestroyed(state, hb, unit, { duel: true });
  };
  if (D.aHP <= 0 || D.dHP <= 0) {
    D.done = true; D.ko = true;
    if (D.aHP <= 0 && D.dHP <= 0) { D.winner = "draw"; rout(a); rout(d); D.log.push("雙雙落馬，兩軍奪氣！"); }
    else {
      D.winner = D.dHP <= 0 ? "a" : "d";
      const loser = D.winner === "a" ? d : a, winner = D.winner === "a" ? a : d;
      rout(loser);
      winner.morale = clamp(winner.morale + 8, 0, 100);
      D.log.push(`${nameOf(state, loser)}主將落馬，部隊潰滅！`);
    }
  } else if (D.round >= 3) {
    D.done = true;
    D.winner = D.aHP === D.dHP ? "draw" : (D.aHP > D.dHP ? "a" : "d");
    if (D.winner === "draw") { a.morale = clamp(a.morale - 6, 0, 100); d.morale = clamp(d.morale - 6, 0, 100); D.log.push("三回合不分勝負。"); }
    else {
      const loser = D.winner === "a" ? d : a;
      moraleHit(state, hb, loser, 12);
      if (loser.officerId && state.officers[loser.officerId]) state.officers[loser.officerId].wounded = Math.max(1, state.officers[loser.officerId].wounded);
      D.log.push(`${nameOf(state, loser)}力怯敗退，士氣-12。`);
    }
  } else D.round += 1;
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

export function duelRound(state, hb, pick) {
  const D = hb.duel;
  if (!D || D.done) return hb;
  const aSide = hb.units.find((u) => u.id === D.aId)?.side;
  const playerIsA = aSide === hb.playerSide;
  const aiUnit = hb.units.find((u) => u.id === (playerIsA ? D.dId : D.aId));
  const aiPick = aiDuelStance(state, aiUnit);
  return computeDuelRound(state, hb, playerIsA ? pick : aiPick, playerIsA ? aiPick : pick);
}

// Stance the AI picks for a duelling unit: bold officers favour 猛攻,
// cautious ones 固守, everyone else is even.
export function aiDuelStance(state, unit) {
  const pers = state.officers[unit?.officerId]?.personality ?? "cautious";
  const r = nextRoll(state);
  return pers === "bold" ? (r < 0.6 ? "fierce" : r < 0.8 ? "feint" : "guard")
    : pers === "cautious" ? (r < 0.5 ? "guard" : r < 0.8 ? "feint" : "fierce")
    : (r < 0.34 ? "fierce" : r < 0.67 ? "feint" : "guard");
}

// Fight any open duel to the end with the AI choosing both stances.
export function autoDuel(state, hb) {
  let guard = 0;
  while (hb.duel && guard++ < 8) {
    if (hb.duel.done) { finishDuel(state, hb); break; }
    const D = hb.duel;
    const a = hb.units.find((u) => u.id === D.aId), d = hb.units.find((u) => u.id === D.dId);
    computeDuelRound(state, hb, aiDuelStance(state, a), aiDuelStance(state, d));
  }
  if (hb.duel) finishDuel(state, hb);
  return hb;
}

export function finishDuel(state, hb) {
  hb.duel = null;
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

// ---------------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------------
function unitTargetScore(state, hb, u, t) {
  const est = Math.min(estimateDamage(state, hb, u, t), t.troops);
  let s = est / 150;
  if (est >= t.troops) s += 25; // kill
  if (t.isCmd) s += 8;
  if (t.routed) s += 12;
  if (t.morale < 35) s += 5;
  if (hasStatus(u, "provoked") && u.provokedBy === t.id) s += 30;
  if (gridDist(u.c, u.r, t.c, t.r) <= rangeOf(hb, t) && !t.routed) s -= estimateDamage(state, hb, t, u) * 0.6 / 150; // expected retaliation
  return s;
}
function wallTargetScore(state, hb, u, w) {
  const sp = SIEGE_POWER[u.type] ?? 0.8;
  return (w.gate ? 14 : 6) * sp;
}

function aiStratagems(state, hb, side) {
  let casts = 0;
  const casters = sideUnits(hb, side).filter((u) => u.officerId && !u.acted && !disabled(u)).sort((a, b) => unitStats(state, b).int - unitStats(state, a).int);
  for (const u of casters) {
    if (casts >= 2 || hb.sp[side] <= 0 || hb.concluded) break;
    const options = hexStratagemList(state, hb, u).filter((s) => s.usable);
    if (!options.length) continue;
    let best = null;
    for (const s of options) {
      const targets = stratagemTargets(state, hb, u, s.id);
      if (s.id === "inspire") {
        const shaken = targets.filter((t) => t.morale < 45 || t.routed || hasStatus(t, "confused")).length;
        if (shaken >= 2) { const v = 10 + shaken * 4; if (!best || v > best.v) best = { s, t: u, v }; }
        continue;
      }
      for (const t of targets) {
        const p = stratagemChance(s.id, stratagemCtx(state, hb, u, t));
        if (p < 0.45) continue;
        let gain = Math.min(t.troops, 12000) / 1000;
        if (s.id === "fire") gain *= (standTerrain(hb, t) === "forest" ? 1.6 : 1) + (hasStatus(t, "burning") ? -9 : 0);
        if (s.id === "confuse") gain *= hasStatus(t, "confused") ? 0 : 1.2;
        if (s.id === "provoke") gain *= hasStatus(t, "provoked") || !(["mountain", "pass", "wall", "forest"].includes(standTerrain(hb, t))) ? 0 : 1.1;
        if (s.id === "flood" || s.id === "rockfall") gain *= 1.1;
        const v = gain * p * 3 / s.cost;
        if (v > 3 && (!best || v > best.v)) best = { s, t, v };
      }
    }
    if (best && (best.v > 6 || chance(state, 0.5))) {
      hexStratagem(state, hb, u, best.s.id, best.t);
      casts++;
    }
  }
}

function cellValue(state, hb, u, c, r, goal, holdWalls) {
  let s = 0;
  const probe = { ...u, c, r };
  let best = 0;
  for (const t of targetsFrom(state, hb, probe, c, r)) {
    const v = t.wall ? wallTargetScore(state, hb, u, t) : unitTargetScore(state, hb, probe, t);
    if (v > best) best = v;
  }
  s += best * 3;
  const terr = hb.grid[r][c];
  const onWall = u.side === "def" && wallUp(hb, c, r);
  s += (1 - (TERRAIN_TAKEN[onWall ? "wall" : terr] ?? 1)) * 20;
  if (goal) s -= gridDist(c, r, goal.c, goal.r) * 2.2;
  if (isRanged(u.type)) {
    const adj = gridNeighbors(c, r).filter(([nc, nr]) => { const e = unitAt(hb, nc, nr); return e && e.side !== u.side; }).length;
    s -= adj * 12;
  }
  if (holdWalls && onWall) s += 7;
  if (u.morale < 35) s += gridDist(c, r, ...(nearestFoeCell(hb, u))) * 1.5;
  return s;
}
function nearestFoeCell(hb, u) {
  let best = null, bd = 99;
  for (const t of hb.units) if (t.side !== u.side && t.troops > 0) { const d = gridDist(u.c, u.r, t.c, t.r); if (d < bd) { bd = d; best = t; } }
  return best ? [best.c, best.r] : [GRID_COLS >> 1, GRID_ROWS >> 1];
}

function aiGoal(state, hb, u, side) {
  const foes = hb.units.filter((x) => x.side !== side && x.troops > 0 && !x.hidden);
  const nearest = [...foes].sort((a, b) => gridDist(u.c, u.r, a.c, a.r) - gridDist(u.c, u.r, b.c, b.r))[0];
  if (hasStatus(u, "provoked")) {
    const p = hb.units.find((x) => x.id === u.provokedBy && x.troops > 0);
    if (p) return { c: p.c, r: p.r };
  }
  if (side === "att") {
    if (hb.walls) {
      if (nearest && gridDist(u.c, u.r, nearest.c, nearest.r) <= moveAllowance(hb, u) + rangeOf(hb, u) + 1) return nearest;
      const breach = hb.walls.filter((w) => w.hp <= 0).sort((a, b) => gridDist(u.c, u.r, a.c, a.r) - gridDist(u.c, u.r, b.c, b.r))[0];
      if (breach) return { c: breach.c, r: breach.r };
      const gate = hb.walls.find((w) => w.gate);
      const off = isRanged(u.type) ? 3 : 1;
      return { c: Math.max(0, WALL_COL - off), r: gate.r + (isRanged(u.type) ? ((u.r < gate.r) ? -1 : 1) : 0) };
    }
    return nearest ?? hb.fort ?? { c: GRID_COLS >> 1, r: GRID_ROWS >> 1 };
  }
  // defender
  if (hb.walls) {
    const ratio = sideUnits(hb, "def").reduce((s, x) => s + x.troops, 0) / Math.max(1, sideUnits(hb, "att").reduce((s, x) => s + x.troops, 0));
    if (ratio > 1.5 && nearest) return nearest; // sortie
    if (nearest && gridDist(u.c, u.r, nearest.c, nearest.r) <= moveAllowance(hb, u) + rangeOf(hb, u)) return nearest;
    const seg = hb.walls.filter((w) => w.hp > 0 && !unitAt(hb, w.c, w.r)).sort((a, b) => gridDist(u.c, u.r, a.c, a.r) - gridDist(u.c, u.r, b.c, b.r))[0];
    return seg ? { c: seg.c, r: seg.r } : { c: u.c, r: u.r };
  }
  return nearest ?? hb.fort ?? { c: 0, r: GRID_ROWS >> 1 };
}

export function hexAiPhase(state, hb, side) {
  aiStratagems(state, hb, side);
  const foeSide = enemyOf(side);
  const order = sideUnits(hb, side).sort((a, b) => (a.isCmd ? 1 : 0) - (b.isCmd ? 1 : 0));
  for (const u of order) {
    if (hb.concluded) break;
    if (u.troops <= 0 || (u.acted && u.moved)) continue;
    if (disabled(u)) { u.acted = true; u.moved = true; continue; }
    // AI may challenge an adjacent commander to a duel
    if (!hb.duel && u.officerId && !u.acted && chance(state, 0.1)) {
      const foe = hb.units.find((x) => x.side !== side && x.troops > 0 && x.officerId && gridDist(u.c, u.r, x.c, x.r) <= 1);
      if (foe && unitStats(state, u).war > 80 && unitStats(state, foe).war > 80 && startDuel(state, hb, u, foe).ok) return hb;
    }
    // a badly shaken unit near its edge withdraws rather than die
    if (u.morale < 28 && !u.acted && retreatZoneOk(hb, u) && sideUnits(hb, side).length > 1) {
      if (hexRetreatUnit(state, hb, u).ok) continue;
    }
    // AI defenders may ambush in forest/mountain instead of advancing
    const terr = hb.grid[u.r][u.c];
    if (side === "def" && !hb.walls && !u.hidden && !u.acted && !u.moved && (terr === "forest" || terr === "mountain") && !hasStatus(u, "provoked") && chance(state, 0.3)) {
      hexHide(state, hb, u);
      continue;
    }
    const goal = aiGoal(state, hb, u, side);
    const holdWalls = side === "def" && !!hb.walls;
    // pick the best cell (stay or move) by attack potential, terrain and objective
    let bestCell = [u.c, u.r], bestVal = cellValue(state, hb, u, u.c, u.r, goal, holdWalls) - 0.5;
    if (!u.moved) {
      for (const [c, r] of hexReachable(state, hb, u)) {
        const v = cellValue(state, hb, u, c, r, goal, holdWalls);
        if (v > bestVal) { bestVal = v; bestCell = [c, r]; }
      }
    }
    if (!u.moved && (bestCell[0] !== u.c || bestCell[1] !== u.r)) hexMove(state, hb, u, bestCell[0], bestCell[1]);
    if (hb.concluded) break;
    const targets = hexAttackTargets(state, hb, u);
    if (targets.length) {
      let best = null, bv = -Infinity;
      for (const t of targets) {
        const v = t.wall ? wallTargetScore(state, hb, u, t) : t.fort ? 1 : unitTargetScore(state, hb, u, t);
        if (v > bv) { bv = v; best = t; }
      }
      hexAttack(state, hb, u, best, best.fort ? "assault" : hexTactic(state, hb, u, best));
      continue;
    }
    u.acted = true; u.moved = true;
  }
  void foeSide;
  return hb;
}

// ---------------------------------------------------------------------------
// Day / round tick
// ---------------------------------------------------------------------------
function fleeUnit(state, hb, u) {
  const edge = u.side === "att" ? 0 : GRID_COLS - 1;
  if (u.c !== edge) {
    const cells = floodCells(state, hb, u, moveAllowance(hb, u) + 1, { zoc: false, passEnemyWall: true });
    let best = null;
    for (const [c, r] of cells) {
      const d = Math.abs(c - edge) * 2 + (adjacentEnemyAt(hb, u.side, c, r) ? 1 : 0);
      if (!best || d < best.d) best = { c, r, d };
    }
    if (best && Math.abs(best.c - edge) < Math.abs(u.c - edge)) { u.c = best.c; u.r = best.r; }
  }
  if (u.c === edge) withdrawUnit(state, hb, u, "潰逃出境");
}

function endDay(state, hb) {
  const army = hb.battle.army;
  const city = hb.battle.cityId ? state.cities[hb.battle.cityId] : null;
  // 1. weather drift (forecast is shown to the player a day ahead)
  const cur = hb.battle.weather?.id ?? "clear";
  if (hb.forecast && hb.forecast !== cur && WEATHER_RULES[hb.forecast]) {
    hb.battle.weather = { ...WEATHER_RULES[hb.forecast] };
    hb.log.push(`天候轉為${hb.battle.weather.name}：${hb.battle.weather.desc}`);
  }
  hb.forecast = rollForecast(state, hb.battle.weather?.id ?? "clear");
  const w = weatherRule(hb.battle.weather);
  // 2. burning + status countdown
  for (const u of [...hb.units]) {
    if (hasStatus(u, "burning")) {
      const dmg = Math.max(1, round(u.troops * 0.05 * (w.fireSpread ? 1.3 : 1)));
      u.troops = Math.max(0, u.troops - dmg); moraleHit(state, hb, u, 4); u.lastHit = hb.round;
      hb.log.push(`${nameOf(state, u)}身陷火勢，損兵${dmg}。`);
      if (u.troops <= 0) { hb.log.push(`${nameOf(state, u)}葬身火海。`); onUnitDestroyed(state, hb, u, {}); }
    }
    for (const k of STATUS_KEYS) if (u.status?.[k] > 0) { u.status[k] -= 1; if (u.status[k] <= 0) delete u.status[k]; }
  }
  // 3. weather morale (snow: cold attackers)
  if (w.morale) for (const u of sideUnits(hb, "att")) u.morale = clamp(u.morale + w.morale, 0, 100);
  // 4. supply
  const consume = round(army.troops * FOOD_PER_DAY_ATTACKER);
  army.food = Math.max(0, army.food - consume);
  if (hb.depot) {
    const raiders = sideUnits(hb, "def").filter((u) => !u.routed && gridDist(u.c, u.r, hb.depot.c, hb.depot.r) <= 1);
    if (raiders.length) {
      const burned = Math.round(army.food * DEPOT_RAID_LOSS);
      army.food = Math.max(0, army.food - burned); hb.stats.raids++;
      hb.log.push(`糧道被斷！敵騎襲擾輜重，焚糧${burned}。`);
      for (const u of sideUnits(hb, "att")) moraleHit(state, hb, u, 3);
    }
  }
  if (army.food <= 0) { hb.starving += 1; for (const u of sideUnits(hb, "att")) moraleHit(state, hb, u, 10); hb.log.push("攻軍斷糧，士氣大跌。"); }
  else hb.starving = 0;
  const defSide = city ?? hb.battle.defArmy;
  if (defSide && "food" in defSide) {
    const eat = round(defSide.troops * FOOD_PER_DAY_DEFENDER);
    defSide.food = Math.max(0, defSide.food - eat);
    if (defSide.food <= 0) { hb.defStarving += 1; for (const u of sideUnits(hb, "def")) moraleHit(state, hb, u, 6); hb.log.push("守軍糧盡，軍心浮動。"); }
    else hb.defStarving = 0;
  }
  // 5. morale recovery / rally / rout movement
  for (const u of hb.units) {
    const cmd = hb.units.find((x) => x.side === u.side && x.isCmd && x.troops > 0 && !x.routed);
    const nearCmd = cmd && gridDist(u.c, u.r, cmd.c, cmd.r) <= 2;
    if (u.lastHit < hb.round) u.morale = clamp(u.morale + (nearCmd ? 3 : 2), 0, 100);
    else if (nearCmd) u.morale = clamp(u.morale + 1, 0, 100);
    if (u.routed && nearCmd && u !== cmd) u.morale = clamp(u.morale + 8, 0, 100);
    if (u.routed && u.morale >= RALLY_AT) { u.routed = false; hb.log.push(`${nameOf(state, u)}重整陣腳，恢復戰鬥。`); }
  }
  for (const u of hb.units.filter((x) => x.routed && x.troops > 0)) fleeUnit(state, hb, u);
  // 6. defenders repair the wall (a clever 內政 officer helps)
  if (hb.walls) {
    const eng = sideUnits(hb, "def").filter((u) => u.officerId && !u.routed).map((u) => unitStats(state, u).pol).sort((a, b) => b - a)[0] ?? 0;
    if (eng >= 60) {
      const seg = hb.walls.filter((s) => s.hp > 0 && s.hp < s.max && !gridNeighbors(s.c, s.r).some(([c, r]) => { const e = unitAt(hb, c, r); return e && e.side === "att"; }))
        .sort((a, b) => a.hp / a.max - b.hp / b.max)[0];
      if (seg) { const fix = Math.round(seg.max * (eng >= 80 ? 0.1 : 0.06)); seg.hp = Math.min(seg.max, seg.hp + fix); hb.log.push(`守軍搶修${seg.gate ? "城門" : "城牆"}，+${fix}。`); syncFort(hb); }
    }
  }
  // 7. new day
  hb.round += 1;
  if (hb.round === 4 || hb.round === 7) for (const s of ["att", "def"]) hb.sp[s] = Math.min(hb.spMax[s], hb.sp[s] + 1);
  arriveReinforcements(state, hb);
  for (const u of hb.units) { u.moved = false; u.acted = false; }
  hb.phase = "player"; hb.selected = null; hb.reachable = []; hb.targets = [];
}

export function hexEndPlayerPhase(state, hb) {
  if (hb.duel && !hb.duel.done) return hb; // duel must resolve first
  if (hb.phase === "council") return hb;
  const enemySide = hb.playerSide === "att" ? "def" : "att";
  hexAiPhase(state, hb, enemySide);
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  if (hb.concluded) return hb;
  endDay(state, hb);
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

// 快速結算 / AI-vs-AI: play the rest of this board to the end with the AI
// commanding both sides. It drives exactly the calls a hand-played battle
// makes (軍議 → player phase → hexEndPlayerPhase each day), so every rule —
// terrain, weather, counters, morale/rout, supply, walls/gate, stratagems,
// duels, reinforcements and captures — applies unchanged. Works from any
// point: a fresh board, or one the player has already half-fought.
export function autoPlayHexBattle(state, hb, { maxSteps = 80 } = {}) {
  if (hb.concluded) return hb;
  if (hb.phase === "council") councilStart(state, hb, hb.policy ?? "assault");
  let steps = 0;
  while (!hb.concluded && steps++ < maxSteps) {
    autoDuel(state, hb);
    if (hb.concluded) break;
    // the side a player would move; a duel pauses it, then the rest act
    for (let k = 0; k < 3 && !hb.concluded; k++) {
      hexAiPhase(state, hb, hb.playerSide);
      if (!hb.duel) break;
      autoDuel(state, hb);
    }
    if (hb.concluded) break;
    syncAggregates(state, hb);
    checkConclusion(state, hb);
    if (hb.concluded) break;
    hexEndPlayerPhase(state, hb);           // the other side, then the day ends
    autoDuel(state, hb);
  }
  if (!hb.concluded) { hb.retreat = true; syncAggregates(state, hb); checkConclusion(state, hb); }
  return hb;
}

export function checkConclusion(state, hb) {
  if (hb.concluded) return hb;
  const att = hb.units.filter((u) => u.side === "att" && u.troops > 0);
  const def = hb.units.filter((u) => u.side === "def" && u.troops > 0);
  const onFort = hb.fort && att.some((u) => u.c === hb.fort.c && u.r === hb.fort.r);
  if (onFort) { hb.concluded = true; hb.result = "attacker"; hb.log.push(`攻軍入城壘，${state.cities[hb.battle.cityId]?.name ?? ""}陷落！`); }
  else if (def.length === 0) { hb.concluded = true; hb.result = "attacker"; }
  else if (att.length === 0) { hb.concluded = true; hb.result = hb.withdrawn.att.length ? "retreat" : "defender"; }
  else if (hb.retreat) { hb.concluded = true; hb.result = "retreat"; }
  else if (hb.starving >= 2) { hb.concluded = true; hb.result = "retreat"; hb.log.push("攻軍糧盡撤退。"); }
  else if (hb.round > hb.maxRounds) { hb.concluded = true; hb.result = "retreat"; hb.log.push("久攻不下，撤退。"); }
  if (hb.concluded) {
    settleReinforcements(state, hb);
    syncAggregates(state, hb);
    hb.battle.concluded = true;
    hb.battle.result = hb.result;
    hb.battle.captures = hb.captured.map((x) => ({ ...x }));
    hb.battle.report = { days: Math.min(hb.round, hb.maxRounds), casts: hb.stats.casts, duels: hb.stats.duels, routs: hb.stats.routs, raids: hb.stats.raids, captured: hb.captured.length };
    hb.battle.log.push(...hb.log.slice(-3));
  }
  return hb;
}
