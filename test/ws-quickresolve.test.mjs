// Quick-resolve (快速結算) and AI-vs-AI battles now run the tactical-board
// rules unattended. These tests check that quick results are statistically
// consistent with battles played out by hand on the board, and that each rule
// family (terrain, weather, counters, morale/rout, supply, walls, commander)
// still pushes quick results the right way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { createBattle, autoResolveBattle, finalizeBattle } from "../games/ws-battle.mjs";
import {
  createHexBattle, councilStart, hexAiPhase, hexEndPlayerPhase, duelRound, finishDuel, autoPlayHexBattle,
} from "../games/ws-hexbattle.mjs";
import { WEATHER_RULES, openingWeather, SEASON_WEATHER } from "../games/ws-battle-rules.mjs";

const TROOPS = 30000;
const STANCES = ["fierce", "feint", "guard"];

// A Qin siege of 平陽 (no famous battlefield there, so the generated map is used).
function siege(seed, o = {}) {
  const state = createGame("changping", "qin", "normal", seed);
  const city = state.cities.pingyang;
  city.troops = o.defTroops ?? 22000; city.comp = null;
  city.defense = o.defense ?? 50; city.morale = o.defMorale ?? 70;
  if (o.terrain) city.terrain = o.terrain;
  if (o.weakCommander) Object.assign(state.officers.baiqi.stats, { lead: 40, war: 40, int: 40 });
  const army = {
    id: "a1", state: "qin", commander: "baiqi", officers: ["baiqi"], troops: TROOPS, comp: o.comp ?? null,
    morale: o.morale ?? 75, training: 65, food: o.food ?? 6000, from: "anyi", target: "pingyang",
    kind: "attack", turnsLeft: 0, status: "marching",
  };
  const battle = createBattle(state, army);
  battle.battlefield = false;
  if (o.weather) battle.weather = { ...WEATHER_RULES[o.weather] };
  return { state, army, battle };
}

// An open-field clash between two single-type armies.
function field(seed, attType, defType, attCommander = null) {
  const state = createGame("changping", "qin", "normal", seed);
  const mk = (id, st, from, to, type, cmd = null) => ({
    id, state: st, commander: cmd, officers: cmd ? [cmd] : [], troops: 20000, comp: { [type]: 20000 }, morale: 70, training: 65,
    food: 5000, from, target: to, kind: "attack", turnsLeft: 0, status: "marching",
  });
  const army = mk("a1", "qin", "anyi", "pingyang", attType, attCommander);
  const def = mk("d1", "zhao", "pingyang", "anyi", defType);
  const battle = createBattle(state, army, def);
  battle.battlefield = false;
  return { state, army, def, battle };
}

function quick(seed, o) {
  const { state, army, battle } = siege(seed, o);
  autoResolveBattle(state, army, null, { existing: battle });
  return { result: battle.result, loss: 1 - army.troops / TROOPS };
}

// "By hand": drive the same UI entry points a player uses: pick a council
// policy, order every unit each day (via the AI order-giver as a stand-in
// for a player), answer duels round by round, then end the day.
function byHand(seed, o) {
  const { state, army, battle } = siege(seed, o);
  const hb = createHexBattle(state, battle);
  councilStart(state, hb, "assault");
  let k = 0;
  const duels = () => { while (hb.duel) { if (hb.duel.done) finishDuel(state, hb); else duelRound(state, hb, STANCES[k++ % 3]); } };
  for (let day = 0; day < 60 && !hb.concluded; day++) {
    for (let pass = 0; pass < 3 && !hb.concluded; pass++) {
      hexAiPhase(state, hb, hb.playerSide);
      if (!hb.duel) break;
      duels();
    }
    if (hb.concluded) break;
    hexEndPlayerPhase(state, hb);
    duels();
  }
  if (!battle.finalized) finalizeBattle(state, battle);
  return { result: battle.result, loss: 1 - army.troops / TROOPS };
}

function summarize(fn, o, n, base) {
  let wins = 0, loss = 0;
  for (let i = 0; i < n; i++) { const r = fn(base + i, o); if (r.result === "attacker") wins++; loss += r.loss; }
  return { win: wins / n, loss: loss / n };
}

test("quick-resolve is statistically consistent with hand-played board battles", () => {
  const N = 120;
  const q = summarize(quick, {}, N, 1000);
  const h = summarize(byHand, {}, N, 5000);
  // Different seed ranges, so this compares distributions, not replays.
  assert.ok(Math.abs(q.win - h.win) <= 0.1, `win rate quick ${q.win} vs hand ${h.win}`);
  assert.ok(Math.abs(q.loss - h.loss) <= 0.04, `attacker loss quick ${q.loss} vs hand ${h.loss}`);
});

test("quick-resolve uses the board: same seed replays to the same result", () => {
  const a = quick(4242, {}), b = quick(4242, {});
  assert.deepEqual(a, b);
  const { state, army, battle } = siege(4242);
  autoResolveBattle(state, army, null, { existing: battle });
  assert.equal(battle.auto, true);
  assert.ok(battle.report && battle.report.days >= 1, "board report attached");
});

test("quick-resolve finishes a half-played board instead of starting over", () => {
  const { state, army, battle } = siege(77);
  const hb = createHexBattle(state, battle);
  councilStart(state, hb, "assault");
  hexAiPhase(state, hb, hb.playerSide);
  while (hb.duel) { if (hb.duel.done) finishDuel(state, hb); else duelRound(state, hb, "guard"); }
  hexEndPlayerPhase(state, hb);
  while (hb.duel) { if (hb.duel.done) finishDuel(state, hb); else duelRound(state, hb, "guard"); }
  const dayBefore = hb.round;
  const out = autoResolveBattle(state, army, null, { hb });
  assert.equal(out, battle);
  assert.ok(battle.concluded && battle.finalized);
  assert.ok(hb.round >= dayBefore);
});

test("AI-vs-AI field battles keep the defending army and play on the board", () => {
  const { state, army, def, battle } = field(9, "infantry", "infantry");
  autoResolveBattle(state, army, def, { existing: battle });
  assert.equal(battle.defArmy, def);
  assert.ok(["attacker", "defender", "retreat"].includes(battle.result));
  assert.ok(def.troops < 20000 || army.troops < 20000, "someone took losses");
});

test("autoPlayHexBattle concludes every board within its step budget", () => {
  for (let i = 0; i < 20; i++) {
    const { state, battle } = siege(300 + i);
    const hb = createHexBattle(state, battle);
    autoPlayHexBattle(state, hb);
    assert.ok(hb.concluded, `seed ${300 + i}`);
  }
});

// ---- Each rule family moves quick results the right way --------------------
const N = 80;
const sweep = (o) => summarize(quick, o, N, 2000);

test("walls and gate: a strong wall is harder to take than a weak one", () => {
  const strong = sweep({ defense: 100 }), weak = sweep({ defense: 10 });
  assert.ok(strong.win < weak.win, `wall100 ${strong.win} vs wall10 ${weak.win}`);
  assert.ok(strong.loss > weak.loss, `wall100 loss ${strong.loss} vs wall10 ${weak.loss}`);
});

test("morale and rout: a demoralised army wins less and bleeds more", () => {
  const low = sweep({ morale: 30 }), high = sweep({ morale: 95 });
  assert.ok(low.win < high.win, `morale30 ${low.win} vs morale95 ${high.win}`);
  assert.ok(low.loss > high.loss);
});

test("supply: an army with no food cannot carry a siege", () => {
  const starved = sweep({ food: 0 }), fed = sweep({});
  assert.ok(starved.win <= 0.05, `starved win ${starved.win}`);
  assert.ok(fed.win > 0.8, `fed win ${fed.win}`);
});

test("terrain: a mountain city costs the attacker more than open ground", () => {
  const mountain = sweep({ terrain: "mountain" }), plain = sweep({ terrain: "plain" });
  assert.ok(mountain.win < plain.win, `mountain ${mountain.win} vs plain ${plain.win}`);
  assert.ok(mountain.loss > plain.loss);
});

test("weather: snow slows and chills the attacker compared with clear skies", () => {
  const snow = sweep({ weather: "snow" }), clear = sweep({ weather: "clear" });
  assert.ok(snow.win < clear.win, `snow ${snow.win} vs clear ${clear.win}`);
});

test("commander stats: Bai Qi wins an even field battle far more often than a weak commander", () => {
  const rate = (weak) => {
    let wins = 0;
    for (let i = 0; i < 60; i++) {
      const f = field(800 + i, "infantry", "infantry", "baiqi");
      if (weak) Object.assign(f.state.officers.baiqi.stats, { lead: 35, war: 35, int: 35 });
      autoResolveBattle(f.state, f.army, f.def, { existing: f.battle });
      if (f.battle.result === "attacker") wins++;
    }
    return wins / 60;
  };
  const strong = rate(false), weak = rate(true);
  assert.ok(strong - weak >= 0.2, `Bai Qi ${strong} vs weak ${weak}`);
});

test("troop counters: cavalry suffers more against ge halberds than crossbows", () => {
  let vsGe = 0, vsXbow = 0;
  for (let i = 0; i < 60; i++) {
    const a = field(700 + i, "cavalry", "ge"); autoResolveBattle(a.state, a.army, a.def, { existing: a.battle });
    vsGe += 1 - a.army.troops / 20000;
    const b = field(700 + i, "cavalry", "crossbow"); autoResolveBattle(b.state, b.army, b.def, { existing: b.battle });
    vsXbow += 1 - b.army.troops / 20000;
  }
  assert.ok(vsGe > vsXbow * 1.15, `loss vs ge ${vsGe / 60} vs crossbow ${vsXbow / 60}`);
});

test("opening weather follows the season", () => {
  for (const [season, weights] of SEASON_WEATHER.entries()) {
    const seen = new Set();
    for (let i = 0; i < 100; i++) seen.add(openingWeather(season, i / 100).id);
    assert.deepEqual([...seen].sort(), Object.keys(weights).sort(), `season ${season}`);
  }
  // Snow only in winter; a copy is returned so callers may mutate it.
  for (const s of [0, 1, 2]) for (let i = 0; i < 100; i++) assert.notEqual(openingWeather(s, i / 100).id, "snow");
  const w = openingWeather(3, 0.99); w.name = "x";
  assert.notEqual(WEATHER_RULES[w.id].name, "x");
});
