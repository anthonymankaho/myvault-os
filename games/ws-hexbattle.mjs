// Warring States — square-grid tactical battle layer (war-chess / 戰棋, RTK6-style
// but original). Sits on top of the strategic battle: units are split from each
// side's troop composition, move/attack on a square field with terrain, ZOC,
// morale, supply and a fort (city wall). Aggregates are synced back to
// battle.army / city so the strategic engine, saves and tests stay consistent.

import { TROOP_TYPES, TERRAIN_EFFECTS } from "./ws-data.mjs";
import { clamp, round, chance, jitter, randomInt } from "./ws-util.mjs";
import { traitMult, setTroops } from "./ws-engine.mjs";

export const GRID_COLS = 13;
export const GRID_ROWS = 9;
export const GRID_CELL_SIZE = 48;
export const GRID_MARGIN = 12;
// Keep these exports for older callers; battles now use square-grid helpers.
export const HEX_COLS = GRID_COLS;
export const HEX_ROWS = GRID_ROWS;
export const HEX_SIZE = 26;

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

function terrainFor(state, cityTerrain) {
  const weights = {
    plain: [["plain", 62], ["forest", 14], ["mountain", 10], ["river", 8], ["pass", 6]],
    mountain: [["mountain", 46], ["plain", 22], ["forest", 16], ["pass", 12], ["river", 4]],
    pass: [["pass", 30], ["mountain", 34], ["plain", 22], ["forest", 10], ["river", 4]],
    river: [["river", 34], ["plain", 34], ["forest", 16], ["mountain", 10], ["pass", 6]],
    forest: [["forest", 40], ["plain", 30], ["mountain", 16], ["river", 10], ["pass", 4]],
  }[cityTerrain] || [["plain", 70], ["forest", 15], ["mountain", 10], ["river", 5]];
  const total = weights.reduce((s, w) => s + w[1], 0);
  let roll = nextRoll(state) * total;
  for (const [t, w] of weights) { roll -= w; if (roll <= 0) return t; }
  return "plain";
}
function nextRoll(state) {
  state.rngState = (state.rngState + 0x6d2b79f5) >>> 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function createHexBattle(state, battle) {
  const city = battle.cityId ? state.cities[battle.cityId] : null;
  const defArmy = battle.defArmy ?? null;
  const defSide = city ?? defArmy;
  const army = battle.army;
  const hb = {
    battle, grid: [], units: [], round: 1,
    phase: (battle.playerAttacker || battle.playerDefender) ? "council" : "player",
    policy: null, duel: null,
    selected: null, reachable: [], targets: [], log: [],
    concluded: false, result: null, retreat: false, starving: 0, naval: !!battle.naval,
    fort: city ? { c: GRID_COLS - 2, r: Math.floor(GRID_ROWS / 2), defense: city.defense } : null,
    maxRounds: 10,
    playerSide: battle.playerAttacker ? "att" : "def",
  };
  for (let r = 0; r < GRID_ROWS; r++) {
    const row = [];
    for (let c = 0; c < GRID_COLS; c++) row.push(terrainFor(state, battle.naval ? "river" : (city?.terrain ?? "plain")));
    hb.grid.push(row);
  }
  if (hb.fort) hb.grid[hb.fort.r][hb.fort.c] = city.terrain === "pass" ? "pass" : "plain";

  let uid = 0;
  const mkUnit = (side, type, troops, officerId, isCmd, c, r) => ({
    id: `u${uid++}`, side, type, troops, officerId, isCmd, vices: [],
    morale: side === "att" ? army.morale : defSide.morale,
    training: side === "att" ? army.training : defSide.training,
    c, r, moved: false, acted: false, hidden: false,
  });
  // RTK8-style per-general units: troop-type chunks keep the composition, and
  // officers lead them (lead desc → biggest chunk desc). Leftover officers
  // become vice-generals (≤2 per unit) whose stats/traits feed the unit.
  const buildSide = (side, comp, officers, total, enter) => {
    const chunks = Object.entries(comp || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const cmds = [...officers].filter((id) => state.officers[id]?.status === "active")
      .sort((a, b) => (state.officers[b]?.stats.lead ?? 0) - (state.officers[a]?.stats.lead ?? 0));
    if (!chunks.length) chunks.push(["infantry", total]);
    chunks.forEach(([type, n], i) => {
      const [c, r] = enter(i);
      hb.units.push(mkUnit(side, type, n, cmds[i] ?? null, i === 0, c, r));
    });
    const mine = hb.units.filter((u) => u.side === side);
    for (let k = chunks.length; k < cmds.length; k++) {
      const host = mine[(k - chunks.length) % mine.length];
      if (host && host.vices.length < 2) host.vices.push(cmds[k]);
    }
    if (mine[0]) mine[0].isCmd = true;
  };
  buildSide("att", army.comp, [army.commander, ...(army.officers || []).filter((id) => id !== army.commander)], army.troops, (i) => [0, clamp(1 + i * 2, 0, GRID_ROWS - 1)]);
  buildSide("def", defSide.comp, [battle.defenderCommander?.id, ...(defSide.officers || []).filter((id) => id !== battle.defenderCommander?.id)].filter(Boolean), defSide.troops, (i) => [GRID_COLS - 3, clamp(1 + i * 2, 0, GRID_ROWS - 1)]);
  hb.log.push(`戰棋戰場：${city?.name ?? "野戰"}。${battle.weather.name}。攻方自左入，${city ? "守方護城壘" : "守方自右入"}。`);
  syncAggregates(state, hb);
  return hb;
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
  army.troops = att.reduce((s, u) => s + u.troops, 0);
  army.morale = att.length ? round(att.reduce((s, u) => s + u.morale, 0) / att.length) : 0;
  defSide.troops = def.reduce((s, u) => s + u.troops, 0);
  defSide.morale = def.length ? round(def.reduce((s, u) => s + u.morale, 0) / def.length) : 0;
  if (city && hb.fort) city.defense = hb.fort.defense;
  // rebuild compositions from live units so the strategic layer stays consistent
  const rebuild = (units) => {
    const comp = {};
    for (const u of units) comp[u.type] = (comp[u.type] ?? 0) + u.troops;
    return comp;
  };
  army.comp = rebuild(att);
  defSide.comp = rebuild(def);
}

const unitAt = (hb, c, r) => hb.units.find((u) => u.c === c && u.r === r && u.troops > 0);
const adjacentEnemy = (hb, u) => gridNeighbors(u.c, u.r).some(([c, r]) => { const t = unitAt(hb, c, r); return t && t.side !== u.side && !t.hidden; });

// ---- Ambush (埋伏): hide in forest/mountain; first strike reveals at ×1.3 ----
export function hexHide(state, hb, u) {
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  if (u.acted || u.moved) return { ok: false, reason: "本回合已行動。" };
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

export function hexReachable(state, hb, u) {
  if (u.moved || u.acted) return [];
  let mp = MP[u.type] ?? 3;
  if (adjacentEnemy(hb, u)) mp = Math.min(mp, 1); // ZOC: pinned, only 1 tile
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
      seen.set(key, ncost);
      const occupant = unitAt(hb, nc, nr);
      const isFort = hb.fort && nc === hb.fort.c && nr === hb.fort.r;
      if (occupant && !(occupant.hidden && occupant.side !== u.side)) continue; // hidden foes don't block
      if (isFort && !(u.side === "att" && hb.fort.defense <= 0)) continue; // fort blocks until breached
      out.push([nc, nr]);
      queue.push([nc, nr, ncost]);
    }
  }
  return out;
}

export function hexAttackTargets(state, hb, u) {
  if (u.acted) return [];
  const range = RANGE[u.type] ?? 1;
  const targets = hb.units.filter((t) => t.side !== u.side && t.troops > 0 && !t.hidden && gridDist(u.c, u.r, t.c, t.r) <= range);
  if (hb.fort?.defense > 0 && u.side === "att" && gridDist(u.c, u.r, hb.fort.c, hb.fort.r) <= range) targets.push({ fort: true, c: hb.fort.c, r: hb.fort.r });
  return targets;
}

export function hexMove(state, hb, u, c, r) {
  u.c = c; u.r = r; u.moved = true;
  hb.log.push(`${nameOf(state, u)}移動至(${c},${r})。`);
  revealAround(state, hb, u);
  if (hb.fort && u.side === "att" && c === hb.fort.c && r === hb.fort.r && hb.fort.defense <= 0) {
    hb.concluded = true; hb.result = "attacker";
    hb.log.push(`攻軍入城壘，${state.cities[hb.battle.cityId]?.name ?? ""}陷落！`);
  }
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
  fire: { name: "火攻", desc: "智力判定；林/平原加成、雨/水減效；成×1.6+士氣16。" },
  stratagem: { name: "計略", desc: "智力較量；成×1.5+士氣14，敗×0.3。霧天加成。" },
  ram: { name: "衝撞", desc: "水軍水格專用：×1.4、自損1%、反擊×1.1。" },
  fireship: { name: "火船", desc: "水軍水格專用：對水軍×1.8、他×1.2；天氣節制；敗×0.25。" },
};

export function hexTacticOptions(state, hb, u) {
  const opts = ["assault", "charge", "fire", "stratagem"];
  if (u.type === "navy" && hb.grid[u.r][u.c] === "river") opts.push("ram", "fireship");
  return opts;
}

export function hexTactic(state, hb, u) {
  const o = u.officerId ? unitOfficer(state, u) : null;
  const terr = hb.grid[u.r][u.c];
  if (u.type === "navy" && terr === "river" && chance(state, 0.4)) return chance(state, 0.5) ? "fireship" : "ram";
  if (o && o.stats.int > 82 && chance(state, 0.5)) return terr === "forest" || terr === "plain" ? "fire" : "stratagem";
  if (o && o.stats.war > 80 && terr === "plain" && chance(state, 0.4)) return "charge";
  return "assault";
}

export function hexAttack(state, hb, u, target, tactic = "assault") {
  if (target.fort && (!hb.fort || hb.fort.defense <= 0)) return hb;
  u.acted = true; u.moved = true;
  const city = hb.battle.cityId ? state.cities[hb.battle.cityId] : null;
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
  const terrain = hb.grid[target.r][target.c];
  const aLead = (0.6 + (aOff?.stats.lead ?? 50) / 100 * 0.8) * traitMult(aOff, "battleLead");
  const dLead = (0.6 + (dOff?.stats.lead ?? 50) / 100 * 0.8) * traitMult(dOff, "battleLead");
  const aMor = 0.5 + u.morale / 100, dMor = 0.5 + target.morale / 100;
  const aTr = 0.6 + u.training / 200, dTr = 0.6 + target.training / 200;
  const terrA = aType.terrain[terrain] ?? 1, terrD = dType.terrain[terrain] ?? 1;
  let ambushMult = 1;
  if (u.hidden) { u.hidden = false; ambushMult = 1.3; hb.log.push(`${nameOf(state, u)}伏兵突襲！`); }
  const coop = coopBonus(hb, u, target);
  if (coop > 1) hb.log.push(`連攜攻擊×${coop.toFixed(2)}！`);
  // Tactic + weather modifiers apply on the square grid.
  const weather = hb.battle.weather ?? { fire: 1, charge: 1, stratagem: 1 };
  const terr = hb.grid[target.r][target.c];
  const aInt = aOff?.stats.int ?? 50, dInt = dOff?.stats.int ?? 50;
  let tacticMult = 1, selfLoss = 0, counterMult = 1, extraMorale = 0;
  if (tactic === "charge") {
    tacticMult = 1.3 * (TERRAIN_EFFECTS[terr]?.charge ?? 1) * (weather.charge ?? 1) * traitMult(aOff, "charge");
    selfLoss = 0.015; counterMult = 1.2;
  } else if (tactic === "fire") {
    const fireMult = (weather.fire ?? 1) * (terr === "forest" ? 1.4 : terr === "plain" ? 1.15 : terr === "river" ? 0.6 : 1);
    const ok = chance(state, clamp(0.4 + aInt / 200, 0.15, 0.85) * traitMult(aOff, "stratagem")) && fireMult > 0.5;
    if (ok) { tacticMult = 1.6 * fireMult; extraMorale = 16; hb.log.push(`火攻得手，${nameOf(state, target)}營寨火起！`); }
    else { tacticMult = 0.25; hb.log.push(`火攻不順（${weather.name ?? "晴"}）。`); }
  } else if (tactic === "stratagem") {
    const ok = chance(state, clamp(0.45 + (aInt - dInt) / 150, 0.1, 0.9) * traitMult(aOff, "stratagem") * (weather.stratagem ?? 1));
    if (ok) { tacticMult = 1.5; extraMorale = 14; hb.log.push(`${nameOf(state, u)}計略成功，敵軍混亂！`); }
    else { tacticMult = 0.3; hb.log.push(`${nameOf(state, u)}計略為敵所識。`); }
  } else if (tactic === "ram") {
    tacticMult = 1.4; selfLoss = 0.01; counterMult = 1.1;
  } else if (tactic === "fireship") {
    const ok = chance(state, clamp(0.4 + aInt / 200, 0.15, 0.85)) && (weather.fire ?? 1) > 0.5;
    if (ok) { tacticMult = target.type === "navy" ? 1.8 : 1.2; extraMorale = 12; hb.log.push(`火船突入，${nameOf(state, target)}舟艦火起！`); }
    else { tacticMult = 0.25; hb.log.push(`火船不順（${weather.name ?? "晴"}）。`); }
  }
  if (tactic !== "assault") hb.log.push(`${nameOf(state, u)}用${HEX_TACTICS[tactic]?.name ?? "強攻"}。`);
  let dmg = round(u.troops * 0.09 * aLead * aMor * aTr * aType.attack * terrA / (dType.defense * terrD) * jitter(state) * policyFactor(hb, u.side, "deal") * policyFactor(hb, target.side, "take") * ambushMult * coop * tacticMult);
  dmg = Math.max(1, dmg);
  if (selfLoss) setTroops(u, round(u.troops * (1 - selfLoss)));
  target.troops = Math.max(0, target.troops - dmg);
  target.morale = clamp(target.morale - round(dmg / Math.max(1, target.troops + dmg) * 30) - 3 - extraMorale, 0, 100);
  hb.log.push(`${nameOf(state, u)}擊${nameOf(state, target)}，殺${dmg}。`);
  // counter-attack (melee, defender survives, not crossbow-vs-range)
  if (target.troops > 0 && gridDist(u.c, u.r, target.c, target.r) <= (RANGE[target.type] ?? 1)) {
    let cd = round(target.troops * 0.06 * dLead * dMor * dTr * dType.attack * terrD / (aType.defense * terrA) * jitter(state) * policyFactor(hb, target.side, "deal") * policyFactor(hb, u.side, "take") * counterMult);
    cd = Math.max(1, cd);
    u.troops = Math.max(0, u.troops - cd);
    u.morale = clamp(u.morale - round(cd / Math.max(1, u.troops + cd) * 25) - 2, 0, 100);
    hb.log.push(`${nameOf(state, target)}反擊，殺${cd}。`);
  }
  if (target.troops <= 0) hb.log.push(`${nameOf(state, target)}潰滅。`);
  if (u.troops <= 0) hb.log.push(`${nameOf(state, u)}潰滅。`);
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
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

export function startDuel(state, hb, u, target) {
  if (hb.duel) return { ok: false, reason: "單挑進行中。" };
  if (hb.phase !== "player") return { ok: false, reason: "非戰鬥階段。" };
  const ao = u.officerId ? state.officers[u.officerId] : null;
  const doff = target.officerId ? state.officers[target.officerId] : null;
  if (!ao || !doff) return { ok: false, reason: "須雙方主將在场。" };
  if (unitStats(state, u).war <= 70 || unitStats(state, target).war <= 70) return { ok: false, reason: "武力須>70方可單挑。" };
  if (gridDist(u.c, u.r, target.c, target.r) > 1) return { ok: false, reason: "須相鄰部隊。" };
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
      loser.morale = clamp(loser.morale - 12, 0, 100);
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
  const pers = state.officers[aiUnit?.officerId]?.personality ?? "cautious";
  const r = nextRoll(state);
  const aiPick = pers === "bold" ? (r < 0.6 ? "fierce" : r < 0.8 ? "feint" : "guard")
    : pers === "cautious" ? (r < 0.5 ? "guard" : r < 0.8 ? "feint" : "fierce")
    : (r < 0.34 ? "fierce" : r < 0.67 ? "feint" : "guard");
  return computeDuelRound(state, hb, playerIsA ? pick : aiPick, playerIsA ? aiPick : pick);
}

export function finishDuel(state, hb) {
  hb.duel = null;
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

export function hexAiPhase(state, hb, side) {
  for (const u of hb.units.filter((x) => x.side === side && x.troops > 0)) {
    if (hb.concluded) break;
    // AI may challenge an adjacent player commander to a duel
    if (!hb.duel && u.officerId && chance(state, 0.1)) {
      const foe = hb.units.find((x) => x.side !== side && x.troops > 0 && x.officerId && gridDist(u.c, u.r, x.c, x.r) <= 1);
      if (foe && unitStats(state, u).war > 80 && unitStats(state, foe).war > 80 && startDuel(state, hb, u, foe).ok) return hb;
    }
    const targets = hexAttackTargets(state, hb, u);
    if (targets.length) {
      const best = targets.sort((a, b) => (a.fort ? 1 : 0) - (b.fort ? 1 : 0) || (a.troops ?? 0) - (b.troops ?? 0))[0];
      hexAttack(state, hb, u, best, best.fort ? "assault" : hexTactic(state, hb, u));
      continue;
    }
    // AI defenders may ambush in forest/mountain instead of advancing
    const terr = hb.grid[u.r][u.c];
    if (side === "def" && !u.hidden && (terr === "forest" || terr === "mountain") && chance(state, 0.3)) {
      hexHide(state, hb, u);
      continue;
    }
    const reach = hexReachable(state, hb, u);
    if (reach.length) {
      const enemies = hb.units.filter((x) => x.side !== side && x.troops > 0 && !x.hidden);
      const goal = side === "def" ? hb.fort : (enemies[0] ?? hb.fort);
      const bestHex = reach.sort((a, b) => gridDist(a[0], a[1], goal.c, goal.r) - gridDist(b[0], b[1], goal.c, goal.r))[0];
      hexMove(state, hb, u, bestHex[0], bestHex[1]);
    }
    u.acted = true; u.moved = true;
  }
}

export function hexEndPlayerPhase(state, hb) {
  if (hb.duel && !hb.duel.done) return hb; // duel must resolve first
  if (hb.phase === "council") return hb;
  const enemySide = hb.playerSide === "att" ? "def" : "att";
  hexAiPhase(state, hb, enemySide);
  if (hb.concluded) { syncAggregates(state, hb); return hb; }
  // supply + morale tick
  const army = hb.battle.army;
  const consume = round(army.troops * 0.03);
  army.food = Math.max(0, army.food - consume);
  if (army.food <= 0) { hb.starving += 1; for (const u of hb.units.filter((x) => x.side === "att")) u.morale = clamp(u.morale - 10, 0, 100); }
  else hb.starving = 0;
  hb.round += 1;
  for (const u of hb.units) { u.moved = false; u.acted = false; }
  hb.phase = "player"; hb.selected = null; hb.reachable = []; hb.targets = [];
  syncAggregates(state, hb);
  checkConclusion(state, hb);
  return hb;
}

export function checkConclusion(state, hb) {
  if (hb.concluded) return hb;
  const att = hb.units.filter((u) => u.side === "att" && u.troops > 0);
  const def = hb.units.filter((u) => u.side === "def" && u.troops > 0);
  const onFort = hb.fort && att.some((u) => u.c === hb.fort.c && u.r === hb.fort.r);
  if (onFort || def.length === 0) { hb.concluded = true; hb.result = "attacker"; }
  else if (att.length === 0) { hb.concluded = true; hb.result = "defender"; }
  else if (hb.retreat) { hb.concluded = true; hb.result = "retreat"; }
  else if (hb.starving >= 2) { hb.concluded = true; hb.result = "retreat"; hb.log.push("攻軍糧盡撤退。"); }
  else if (hb.round > hb.maxRounds) { hb.concluded = true; hb.result = "retreat"; hb.log.push("久攻不下，撤退。"); }
  if (hb.concluded) {
    syncAggregates(state, hb);
    hb.battle.concluded = true;
    hb.battle.result = hb.result;
    hb.battle.log.push(...hb.log.slice(-3));
  }
  return hb;
}
