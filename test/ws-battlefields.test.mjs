// Famous-battlefield maps (名戰場): hand-designed, original layouts for a few
// well-documented Warring States battles. Everywhere else keeps the generated map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { createBattle } from "../games/ws-battle.mjs";
import { createHexBattle, GRID_COLS, GRID_ROWS, WALL_COL, COUNCIL_ZONES } from "../games/ws-hexbattle.mjs";
import { BATTLEFIELDS, BATTLEFIELD_BY_ID, BATTLEFIELD_CHARS, battlefieldFor, battlefieldGrid } from "../games/ws-battlefields.mjs";

// Mirrors the board's MOVE_COST: chariots cannot enter mountain, pass or water.
const BLOCKED = { infantry: new Set(), chariot: new Set(["mountain", "pass", "river"]) };

function reachable(grid, type, maxCol = GRID_COLS - 1) {
  const seen = new Set(), queue = [];
  for (let r = 0; r < GRID_ROWS; r++) if (!BLOCKED[type].has(grid[r][0])) { queue.push([0, r]); seen.add(`0,${r}`); }
  while (queue.length) {
    const [c, r] = queue.shift();
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc, nr = r + dr, key = `${nc},${nr}`;
      if (nc < 0 || nr < 0 || nc > maxCol || nr >= GRID_ROWS || seen.has(key)) continue;
      if (BLOCKED[type].has(grid[nr][nc])) continue;
      seen.add(key); queue.push([nc, nr]);
    }
  }
  return seen;
}

test("every battlefield is a well-formed 13×9 map with bilingual notes and a tag", () => {
  assert.ok(BATTLEFIELDS.length >= 4);
  for (const bf of BATTLEFIELDS) {
    assert.equal(bf.rows.length, GRID_ROWS, bf.id);
    for (const row of bf.rows) {
      assert.equal(row.length, GRID_COLS, `${bf.id}: ${row}`);
      for (const ch of row) assert.ok(ch in BATTLEFIELD_CHARS, `${bf.id}: bad char ${ch}`);
    }
    assert.ok(["史實", "待考"].includes(bf.tag), `${bf.id} tag ${bf.tag}`);
    for (const k of ["name", "en", "battle", "battleEn", "year", "note", "noteEn", "source"]) assert.ok(bf[k], `${bf.id}.${k}`);
    assert.ok(/[\u4e00-\u9fff]/.test(bf.note) && /[A-Za-z]/.test(bf.noteEn), `${bf.id} bilingual`);
    assert.equal(BATTLEFIELD_BY_ID[bf.id], bf);
    for (const l of bf.labels ?? []) assert.ok(l.c >= 0 && l.c < GRID_COLS && l.r >= 0 && l.r < GRID_ROWS && l.text, `${bf.id} label`);
  }
});

test("deployment edges are open ground and the attacker can reach the defender", () => {
  for (const bf of BATTLEFIELDS) {
    const grid = battlefieldGrid(bf);
    for (let r = 0; r < GRID_ROWS; r++) assert.equal(grid[r][0], "plain", `${bf.id} r${r} c0`);
    for (const type of ["infantry", "chariot"]) {
      // Field battle: across the whole map. Siege: up to the wall column (city tiles are flattened).
      const seen = reachable(grid, type, bf.cities.length ? WALL_COL - 1 : GRID_COLS - 1);
      const goal = bf.cities.length ? WALL_COL - 1 : COUNCIL_ZONES.def.c0;
      let ok = false;
      for (let r = 0; r < GRID_ROWS; r++) if (seen.has(`${goal},${r}`)) ok = true;
      assert.ok(ok, `${bf.id}: ${type} cannot cross to column ${goal}`);
    }
  }
});

test("battlefield edges and cities refer to real, adjacent places on the strategic map", () => {
  const state = createGame("changping", "qin", "normal", 1);
  for (const bf of BATTLEFIELDS) {
    for (const id of bf.cities) assert.ok(state.cities[id], `${bf.id}: city ${id}`);
    for (const [a, b] of bf.edges) {
      assert.ok(state.cities[a] && state.cities[b], `${bf.id}: ${a}-${b}`);
      assert.ok(state.cities[a].adjacent.includes(b) || state.cities[b].adjacent.includes(a), `${bf.id}: ${a}-${b} not adjacent`);
    }
  }
  // No city or road is claimed by two battlefields.
  const cities = BATTLEFIELDS.flatMap((b) => b.cities);
  assert.equal(new Set(cities).size, cities.length);
  const edges = BATTLEFIELDS.flatMap((b) => b.edges.map((e) => [...e].sort().join("-")));
  assert.equal(new Set(edges).size, edges.length);
});

test("battlefieldFor matches sieges by city and field battles by road (either direction)", () => {
  const state = createGame("changping", "qin", "normal", 1);
  assert.equal(battlefieldFor(state, { cityId: "changping" })?.id, "changping");
  assert.equal(battlefieldFor(state, { cityId: "handan" })?.id, "handan");
  assert.equal(battlefieldFor(state, { cityId: "pingyang" }), null);
  const [a, b] = BATTLEFIELD_BY_ID.maling.edges[0];
  assert.equal(battlefieldFor(state, { army: { from: a, target: b } })?.id, "maling");
  assert.equal(battlefieldFor(state, { army: { from: b, target: a } })?.id, "maling");
  assert.equal(battlefieldFor(state, { army: { from: "anyi", target: "pingyang" } }), null);
  assert.equal(battlefieldFor(state, { cityId: "changping", battlefield: false }), null);
  assert.equal(battlefieldFor(state, { cityId: "pingyang", battlefield: "yique" })?.id, "yique");
});

test("a siege at 長平 uses the hand-made map; 平陽 keeps the generated one", () => {
  const state = createGame("changping", "qin", "normal", 5);
  const mk = (target, from) => ({ id: "a", state: "qin", commander: "baiqi", officers: ["baiqi"], troops: 30000, morale: 80, training: 70, food: 8000, from, target, kind: "attack", turnsLeft: 0, status: "marching" });
  state.cities.changping.state = "zhao";
  const famous = createHexBattle(state, createBattle(state, mk("changping", "shangdang")));
  assert.equal(famous.battlefield, "changping");
  const expect = battlefieldGrid(BATTLEFIELD_BY_ID.changping);
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < WALL_COL; c++) assert.equal(famous.grid[r][c], expect[r][c]);
  // Inside the wall is flattened; the fort tile mirrors the city terrain (長平 is a pass).
  for (let r = 0; r < GRID_ROWS; r++) for (let c = WALL_COL; c < GRID_COLS; c++) {
    if (famous.fort && famous.fort.c === c && famous.fort.r === r) assert.equal(famous.grid[r][c], "pass");
    else assert.equal(famous.grid[r][c], "plain", `city tile ${c},${r}`);
  }
  assert.ok(famous.log.some((l) => l.includes("名戰場") && l.includes("長平")));

  const plain = createHexBattle(state, createBattle(state, mk("pingyang", "anyi")));
  assert.equal(plain.battlefield, null);
});
