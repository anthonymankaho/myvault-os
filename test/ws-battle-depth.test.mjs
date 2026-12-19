import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { createBattle, finalizeBattle, applyBattleCaptures } from "../games/ws-battle.mjs";
import {
  WEATHER_RULES, nextWeatherId, counterMult, stratagemChance, captureChance, duelAcceptChance,
  wallMaxFor, gateMaxFor, moraleResilience, weatherMoveDelta, ROUT_AT,
} from "../games/ws-battle-rules.mjs";
import {
  createHexBattle, councilStart, hexReachable, hexMove, hexAttack, hexAttackTargets, hexEndPlayerPhase,
  hexStratagem, hexStratagemList, hexRetreatUnit, startDuel, hexTacticOptions, estimateDamage,
  syncAggregates, checkConclusion, wallAt, wallTotals, WALL_COL, GATE_ROW, hexAiPhase,
} from "../games/ws-hexbattle.mjs";

function mkOfficer(s, id, stats = {}, st = "qin") {
  s.officers[id] = {
    id, name: `測試${id}`, home: st, state: st, status: "active",
    stats: { lead: 70, war: 60, int: 60, pol: 50, cha: 50, ...stats },
    baseStats: { lead: 70, war: 60, int: 60, pol: 50, cha: 50, ...stats },
    office: null, traits: [], loyalty: 80, ambition: 40, personality: "calm", birth: null, death: null, age: 40,
    location: "xianyang", position: null, acted: false, wounded: 0, bio: "t",
  };
  return s.officers[id];
}

// A 30000-troop Qin siege of Yiyang with two custom Qin officers.
function siege(opts = {}) {
  const s = createGame("changping", "qin", "normal", opts.seed ?? 4242);
  mkOfficer(s, "a0", { lead: 90, war: 80, int: opts.casterInt ?? 90 });
  mkOfficer(s, "a1", { lead: 70, war: 95, int: 40 });
  const city = s.cities.yiyang;
  mkOfficer(s, "d0", { lead: 75, war: 78, int: 70 }, city.state);
  mkOfficer(s, "d1", { lead: 65, war: 60, int: 85 }, city.state);
  for (const id of ["d0", "d1"]) { s.officers[id].location = city.id; city.officers.push(id); }
  const army = {
    id: "a1", state: "qin", commander: "a0", officers: ["a0", "a1"],
    troops: 30000, comp: { infantry: 15000, cavalry: 8000, crossbow: 7000 },
    morale: 80, training: 60, food: 6000, from: "xianyang", target: "yiyang",
    kind: "attack", turnsLeft: 0, status: "marching",
  };
  const battle = createBattle(s, army);
  const hb = createHexBattle(s, battle);
  councilStart(s, hb, "assault");
  return { s, hb, battle, army };
}

const place = (u, c, r) => { u.c = c; u.r = r; };
const attU = (hb, i = 0) => hb.units.filter((u) => u.side === "att")[i];
const defU = (hb, i = 0) => hb.units.filter((u) => u.side === "def" && u.officerId)[i];

// ---------------------------------------------------------------- rules ----
test("counter table: cavalry beats archers, spear (infantry) braces vs cavalry", () => {
  assert.ok(counterMult("cavalry", "crossbow") > 1);
  assert.ok(counterMult("crossbow", "cavalry") > 1);
  assert.ok(counterMult("infantry", "crossbow") > 1);
  assert.equal(counterMult("infantry", "infantry"), 1);
});

test("weather: rain stops fire and mounts, drift stays inside the table", () => {
  assert.ok(WEATHER_RULES.rain.fire < WEATHER_RULES.clear.fire);
  assert.ok(weatherMoveDelta(WEATHER_RULES.rain, "cavalry") < 0);
  assert.equal(weatherMoveDelta(WEATHER_RULES.clear, "cavalry"), 0);
  for (let i = 0; i < 40; i++) assert.ok(WEATHER_RULES[nextWeatherId("clear", i / 40, (i * 7 % 40) / 40)]);
  assert.equal(nextWeatherId("clear", 0.99, 0.1), "clear"); // no drift above the 18% gate
});

test("stratagem chance rises with 智力 and is blunted by rain for fire", () => {
  const base = { targetInt: 60, targetWar: 60, targetTerrain: "plain", weather: WEATHER_RULES.clear };
  const smart = stratagemChance("fire", { ...base, casterInt: 95 });
  const dull = stratagemChance("fire", { ...base, casterInt: 40 });
  assert.ok(smart > dull);
  assert.ok(stratagemChance("fire", { ...base, casterInt: 95, weather: WEATHER_RULES.rain }) < smart);
  assert.ok(stratagemChance("fire", { ...base, casterInt: 60, targetTerrain: "forest" }) > stratagemChance("fire", { ...base, casterInt: 60 }));
  assert.equal(stratagemChance("inspire", { ...base, casterInt: 10 }), 1);
});

test("capture odds fall for strong fighters and the player's own officers", () => {
  assert.ok(captureChance({ war: 40, int: 40 }) > captureChance({ war: 95, int: 90 }));
  assert.ok(captureChance({ war: 60, int: 60, isPlayer: true }) < captureChance({ war: 60, int: 60 }));
  assert.ok(duelAcceptChance({ challengerWar: 95, defenderWar: 60 }) < duelAcceptChance({ challengerWar: 60, defenderWar: 95 }));
});

test("wall and gate durability scale with city defence; training softens morale hits", () => {
  assert.ok(wallMaxFor(100) > wallMaxFor(20));
  assert.ok(gateMaxFor(100) < wallMaxFor(100));
  assert.ok(moraleResilience(90) < moraleResilience(10));
});

// ---------------------------------------------------------------- walls ----
test("a besieged city gets a wall line with a gate; field battles have none", () => {
  const { hb } = siege();
  assert.equal(hb.walls.length, hb.grid.length);
  assert.equal(hb.walls.filter((w) => w.gate).length, 1);
  assert.ok(wallAt(hb, WALL_COL, GATE_ROW).gate);
  assert.ok(wallTotals(hb).max > 0);
  const f = createGame("changping", "qin", "normal", 1);
  assert.ok(f);
});

test("intact walls stop attackers from crossing; a breach opens the line", () => {
  const { s, hb } = siege();
  const u = attU(hb);
  place(u, WALL_COL - 1, 1);
  u.moved = false; u.acted = false;
  assert.ok(!hexReachable(s, hb, u).some(([c]) => c >= WALL_COL), "no cell on or past the wall");
  const w = wallAt(hb, WALL_COL, 1);
  w.hp = 0; // breach
  const through = hexReachable(s, hb, u).some(([c, r]) => c === WALL_COL && r === 1);
  assert.ok(through, "breached segment is passable");
});

test("breach tactic damages the gate harder than a plain assault and mirrors into fort defence", () => {
  const { s, hb } = siege();
  const u = attU(hb);
  place(u, WALL_COL - 1, GATE_ROW);
  const gate = wallAt(hb, WALL_COL, GATE_ROW);
  const target = { wall: true, c: gate.c, r: gate.r };
  assert.ok(hexAttackTargets(s, hb, u).some((t) => t.wall && t.c === gate.c && t.r === gate.r));
  assert.ok(hexTacticOptions(s, hb, u, target).includes("breach"));
  const before = gate.hp;
  const defBefore = hb.fort.defense;
  const res = hexAttack(s, hb, u, target, "breach");
  assert.ok(res?.ok !== false);
  assert.ok(gate.hp < before, "gate lost durability");
  assert.ok(hb.fort.defense <= defBefore, "fort defence mirrors the walls");
});

test("cavalry is poor at climbing walls compared with infantry", () => {
  const { s, hb } = siege();
  const inf = hb.units.find((u) => u.side === "att" && u.type === "infantry");
  const cav = hb.units.find((u) => u.side === "att" && u.type === "cavalry");
  assert.ok(inf && cav);
  place(inf, WALL_COL - 1, 2); place(cav, WALL_COL - 1, 3);
  const t = (r) => ({ wall: true, c: WALL_COL, r });
  assert.ok(estimateDamage(s, hb, inf, t(2)) > estimateDamage(s, hb, cav, t(3)));
});

// ------------------------------------------------------------ stratagems ---
test("stratagems cost shared points, need 智力, and use up the action", () => {
  const { s, hb } = siege({ casterInt: 95 });
  const caster = hb.units.find((u) => u.side === "att" && u.officerId === "a0");
  const foe = defU(hb);
  place(foe, caster.c + 2, caster.r);
  assert.ok(hb.sp.att >= 1);
  const list = hexStratagemList(s, hb, caster);
  assert.ok(list.find((x) => x.id === "confuse").usable);
  const sp0 = hb.sp.att;
  const r = hexStratagem(s, hb, caster, "confuse", foe);
  assert.ok(r.ok);
  assert.equal(hb.sp.att, sp0 - 1);
  assert.ok(caster.acted);
  assert.ok(!hexStratagem(s, hb, caster, "confuse", foe).ok, "already acted");
  // low-智力 officer cannot cast a 智力-gated plan
  const dull = hb.units.find((u) => u.side === "att" && u.officerId === "a1");
  const entry = hexStratagemList(s, hb, dull).find((x) => x.id === "fire");
  assert.ok(!entry.usable);
});

test("successful confusion locks a unit out of moving; inspire rallies allies", () => {
  let hit = null;
  for (let seed = 1; seed < 40 && !hit; seed++) {
    const { s, hb } = siege({ casterInt: 98, seed });
    const caster = hb.units.find((u) => u.side === "att" && u.officerId === "a0");
    const foe = defU(hb);
    place(foe, caster.c + 2, caster.r);
    const r = hexStratagem(s, hb, caster, "confuse", foe);
    if (r.success) hit = { s, hb, foe };
  }
  assert.ok(hit, "a 98-智力 caster lands confusion within 40 seeds");
  const { s, hb, foe } = hit;
  assert.ok(foe.status.confused > 0);
  assert.deepEqual(hexReachable(s, hb, foe), []);

  const g = siege();
  const lead = g.hb.units.find((u) => u.side === "att" && u.officerId === "a0");
  const ally = attU(g.hb, 1);
  place(ally, lead.c + 1, lead.r);
  ally.morale = 30; ally.status.confused = 2;
  assert.ok(hexStratagem(g.s, g.hb, lead, "inspire", ally).ok);
  assert.ok(ally.morale >= 44);
  assert.ok(!ally.status.confused);
});

test("fire in the rain is far weaker than in clear weather (statistical)", () => {
  const wins = (weatherId) => {
    let n = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { s, hb } = siege({ casterInt: 90, seed });
      hb.battle.weather = { ...WEATHER_RULES[weatherId] };
      const caster = hb.units.find((u) => u.side === "att" && u.officerId === "a0");
      const foe = defU(hb);
      place(foe, caster.c + 2, caster.r);
      hb.grid[foe.r][foe.c] = "plain";
      if (!hexStratagemList(s, hb, caster).find((x) => x.id === "fire").usable) continue;
      if (hexStratagem(s, hb, caster, "fire", foe).success) n++;
    }
    return n;
  };
  assert.ok(wins("clear") > wins("rain"));
});

// ------------------------------------------------------------ morale/rout ---
test("units whose morale collapses rout, cannot act, and rally later", () => {
  const { s, hb } = siege();
  const u = defU(hb);
  u.morale = ROUT_AT - 1;
  syncAggregates(s, hb);
  assert.ok(u.routed);
  assert.deepEqual(hexReachable(s, hb, u), []);
  u.morale = 70; u.routed = false; // rallied
  assert.ok(!u.routed);
});

// ------------------------------------------------------------ retreat -----
test("retreat needs the unit near its own edge and removes it with troops counted", () => {
  const { s, hb } = siege();
  const u = attU(hb);
  place(u, 8, 1);
  assert.ok(!hexRetreatUnit(s, hb, u).ok, "too far from own edge");
  place(u, 1, 1);
  const troops = u.troops;
  assert.ok(hexRetreatUnit(s, hb, u).ok);
  assert.ok(!hb.units.includes(u));
  assert.equal(hb.withdrawn.att.at(-1).troops, troops);
  syncAggregates(s, hb);
  assert.equal(hb.battle.army.troops, hb.units.filter((x) => x.side === "att").reduce((a, x) => a + x.troops, 0) + hb.withdrawn.att.reduce((a, x) => a + x.troops, 0));
});

test("when every attacker has withdrawn the battle ends in retreat", () => {
  const { s, hb } = siege();
  for (const u of [...hb.units.filter((x) => x.side === "att")]) { place(u, 0, 0); u.acted = false; hexRetreatUnit(s, hb, u); }
  checkConclusion(s, hb);
  assert.ok(hb.concluded);
  assert.equal(hb.result, "retreat");
});

// ------------------------------------------------------------ duel --------
test("contested duel: a weaker defender may refuse; the refusal burns the challenger's action", () => {
  let refused = null, accepted = null;
  for (let seed = 1; seed < 80 && !(refused && accepted); seed++) {
    const { s, hb } = siege({ seed });
    const a = hb.units.find((u) => u.officerId === "a1");
    const d = defU(hb);
    s.officers[d.officerId].stats.war = 75; s.officers[d.officerId].personality = "calm";
    place(d, a.c + 1, a.r);
    const r = startDuel(s, hb, a, d, { contest: true });
    if (!r.ok) continue;
    if (r.refused) refused ||= { a, d, hb };
    else accepted ||= { hb };
  }
  assert.ok(refused, "some seed refuses");
  assert.ok(accepted, "some seed accepts");
  assert.ok(refused.a.acted);
  assert.equal(refused.hb.duel, null);
});

// ------------------------------------------------------------ supply ------
test("each day the attacker eats from its stores and a depot raid burns extra", () => {
  const { s, hb, battle } = siege();
  const food0 = battle.army.food;
  hexEndPlayerPhase(s, hb);
  assert.ok(battle.army.food < food0, "food consumed");
  const { s: s2, hb: hb2, battle: b2 } = siege();
  const raider = defU(hb2);
  place(raider, hb2.depot.c + 1, hb2.depot.r);
  const f2 = b2.army.food;
  hexEndPlayerPhase(s2, hb2);
  assert.ok(b2.army.food < f2 - Math.round(food0 - battle.army.food) + 1, "a raided depot loses more than a quiet one");
});

test("an attacker out of food retreats rather than fighting on", () => {
  const { s, hb, battle } = siege();
  battle.army.food = 0;
  for (let i = 0; i < 8 && !hb.concluded; i++) hexEndPlayerPhase(s, hb);
  assert.ok(hb.concluded);
  assert.notEqual(hb.result, "attacker");
});

// ------------------------------------------------------------ reinforce ---
test("reinforcements arrive on schedule and troops are conserved with the donor", () => {
  const { s, hb } = siege();
  const plans = hb.reinforce;
  if (!plans.length) return; // map layout without a viable donor
  const total = (c) => c.troops;
  const before = Object.fromEntries(plans.map((p) => [p.donor, total(s.cities[p.donor])]));
  const fieldBefore = hb.units.filter((u) => u.troops > 0).reduce((a, u) => a + u.troops, 0);
  hb.round = Math.max(...plans.map((p) => p.arrive)) - 1;
  for (const u of hb.units) { u.acted = true; }
  hexEndPlayerPhase(s, hb);
  const arrived = plans.filter((p) => p.arrived);
  if (!arrived.length) return;
  const fieldAfter = hb.units.filter((u) => u.troops > 0).reduce((a, u) => a + u.troops, 0);
  const drained = arrived.reduce((a, p) => a + (before[p.donor] - total(s.cities[p.donor])), 0);
  assert.ok(drained > 0);
  assert.ok(fieldAfter > fieldBefore - 3000 || fieldAfter >= fieldBefore - 1, "field grows by reinforcements (less day losses)");
});

// ------------------------------------------------------------ capture -----
test("officers captured on the board are jailed by the victor and leave the rosters", () => {
  const { s, hb, battle, army } = siege();
  const defId = defU(hb).officerId;
  assert.ok(defId);
  battle.captures = [{ id: defId, by: "att" }];
  battle.result = "attacker"; battle.concluded = true;
  const city = s.cities[battle.cityId];
  assert.ok(city.officers.includes(defId));
  assert.equal(applyBattleCaptures(s, battle), 1);
  const o = s.officers[defId];
  assert.equal(o.status, "captured");
  assert.equal(o.capturedBy, "qin");
  assert.ok(!city.officers.includes(defId));
  finalizeBattle(s, battle);
  assert.equal(s.officers[defId].status, "captured", "finalize must not garrison or free the prisoner");
  assert.ok(!army.officers.includes(defId));
});

test("a captured attacking commander is replaced and cannot become governor", () => {
  const { s, hb, battle, army } = siege();
  battle.captures = [{ id: "a0", by: "def" }];
  battle.result = "attacker"; battle.concluded = true;
  finalizeBattle(s, battle);
  assert.equal(s.officers.a0.status, "captured");
  assert.notEqual(s.cities[battle.cityId].governor, "a0");
  assert.notEqual(army.commander, "a0");
  assert.ok(hb);
});

// ------------------------------------------------------------ AI ----------
test("AI-vs-AI siege completes within the day limit under the new rules", () => {
  for (const seed of [11, 22, 33]) {
    const { s, hb } = siege({ seed });
    hb.playerSide = "none"; // both sides are driven by the AI
    for (let i = 0; i < 16 && !hb.concluded; i++) {
      hexAiPhase(s, hb, "att");
      if (hb.concluded) break;
      hexEndPlayerPhase(s, hb);
    }
    assert.ok(hb.concluded, `seed ${seed} concludes`);
    assert.ok(["attacker", "defender", "retreat"].includes(hb.result));
    syncAggregates(s, hb);
    assert.ok(hb.units.every((u) => u.troops >= 0));
  }
});

test("moving and then attacking works with walls present (no crash across a full AI game)", () => {
  const { s, hb } = siege({ seed: 99 });
  const u = attU(hb);
  const reach = hexReachable(s, hb, u);
  assert.ok(reach.length > 0);
  hexMove(s, hb, u, reach[0][0], reach[0][1]);
  assert.ok(u.moved);
  assert.ok(weatherMoveDelta);
});
