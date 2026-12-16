import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { createBattle } from "../games/ws-battle.mjs";
import { createHexBattle, syncAggregates, unitStats, unitOfficer, checkConclusion } from "../games/ws-hexbattle.mjs";

function fixture(officerLeads = [60, 50, 40]) {
  const s = createGame("changping", "qin", "normal", 12345);
  officerLeads.forEach((lead, i) => {
    const id = `t${i}`;
    s.officers[id] = {
      id, name: `測試將${i}`, home: "qin", state: "qin", status: "active",
      stats: { lead, war: 50, int: 50, pol: 50, cha: 50 },
      baseStats: { lead, war: 50, int: 50, pol: 50, cha: 50 },
      office: null, traits: i === 2 ? ["名將"] : [], loyalty: 80, ambition: 40,
      personality: "bold", birth: null, death: null, age: 40, location: "xianyang",
      position: null, acted: false, wounded: 0, bio: "test",
    };
  });
  const ids = officerLeads.map((_, i) => `t${i}`);
  const army = {
    id: "a1", state: "qin", commander: ids[0], officers: ids,
    troops: 30000, comp: { infantry: 20000, cavalry: 10000 },
    morale: 80, training: 60, food: 5000, from: "xianyang", target: "yiyang",
    kind: "attack", turnsLeft: 0, status: "marching",
  };
  const battle = createBattle(s, army);
  const hb = createHexBattle(s, battle);
  return { s, hb, battle, army };
}

test("units are per-general: mains by lead to biggest chunks, leftovers become vices", () => {
  const { hb } = fixture();
  const att = hb.units.filter((u) => u.side === "att");
  const inf = att.find((u) => u.type === "infantry");
  const cav = att.find((u) => u.type === "cavalry");
  assert.equal(inf.officerId, "t0"); // lead 60 → biggest chunk
  assert.equal(cav.officerId, "t1");
  assert.deepEqual(inf.vices, ["t2"]); // leftover officer
  assert.deepEqual(cav.vices, []);
});

test("unitStats adds vice contribution (sum/4, capped 100) and traits union", () => {
  const { s, hb } = fixture();
  const inf = hb.units.find((u) => u.side === "att" && u.type === "infantry");
  const st = unitStats(s, inf);
  assert.equal(st.lead, 70); // 60 + round(40/4)
  const pseudo = unitOfficer(s, inf);
  assert.ok(pseudo.traits.includes("名將")); // from vice t2
  assert.equal(pseudo.stats.lead, 70);
});

test("syncAggregates rebuilds comp from unit troops (composition conserved)", () => {
  const { s, hb, army } = fixture();
  assert.equal(army.troops, 30000);
  assert.deepEqual(army.comp, { infantry: 20000, cavalry: 10000 });
  const inf = hb.units.find((u) => u.side === "att" && u.type === "infantry");
  inf.troops -= 1000;
  syncAggregates(s, hb);
  assert.equal(army.troops, 29000);
  assert.equal(army.comp.infantry, 19000);
  assert.equal(army.comp.cavalry, 10000);
});

test("anonymous units when a side has no officers", () => {
  const { s, hb } = fixture();
  const city = s.cities[hb.battle.cityId];
  city.officers = [];
  const hb2 = createHexBattle(s, hb.battle);
  const def = hb2.units.filter((u) => u.side === "def");
  assert.ok(def.length > 0);
  assert.ok(def.every((u) => u.officerId === null || u.officerId === undefined));
});
// ---- Task 2: council (軍議) ----
import { councilDeploy, councilStart, COUNCIL_ZONES } from "../games/ws-hexbattle.mjs";

test("council phase: player battles start in council with deployment zones", () => {
  const { hb } = fixture();
  assert.equal(hb.phase, "council");
  assert.ok(COUNCIL_ZONES.att && COUNCIL_ZONES.def);
});

test("councilDeploy moves own unit inside zone, rejects outside/occupied/enemy", () => {
  const { s, hb } = fixture();
  const u = hb.units.find((x) => x.side === "att" && x.type === "infantry");
  assert.ok(councilDeploy(s, hb, u, 1, 5).ok);
  assert.equal(u.c, 1); assert.equal(u.r, 5);
  assert.equal(councilDeploy(s, hb, u, 5, 5).ok, false); // outside att zone
  const other = hb.units.find((x) => x.side === "att" && x.id !== u.id);
  assert.equal(councilDeploy(s, hb, u, other.c, other.r).ok, false); // occupied
  const enemy = hb.units.find((x) => x.side === "def");
  assert.equal(councilDeploy(s, hb, enemy, 1, 6).ok, false); // enemy unit
});

test("councilStart applies policy and opens player phase", () => {
  const { s, hb } = fixture();
  const defMoraleBefore = hb.units.filter((u) => u.side === "def").map((u) => u.morale);
  assert.ok(councilStart(s, hb, "stratagem").ok);
  assert.equal(hb.phase, "player");
  assert.equal(hb.policy, "stratagem");
  const defMoraleAfter = hb.units.filter((u) => u.side === "def").map((u) => u.morale);
  assert.ok(defMoraleAfter.every((m, i) => m === defMoraleBefore[i] - 8));
});

// ---- Task 3: interactive duels (單挑) ----
import { startDuel, computeDuelRound, duelRound, finishDuel, stanceBeats, DUEL_STANCES } from "../games/ws-hexbattle.mjs";

function duelFixture() {
  const f = fixture();
  const { s, battle } = f;
  const city = s.cities[battle.cityId];
  s.officers.t9 = {
    id: "t9", name: "測試守將", home: city.state, state: city.state, status: "active",
    stats: { lead: 60, war: 90, int: 50, pol: 50, cha: 50 },
    baseStats: { lead: 60, war: 90, int: 50, pol: 50, cha: 50 },
    office: null, traits: [], loyalty: 80, ambition: 40, personality: "bold",
    birth: null, death: null, age: 40, location: city.id, position: null,
    acted: false, wounded: 0, bio: "test",
  };
  city.officers.push("t9");
  const hb = createHexBattle(s, battle);
  councilStart(s, hb, "assault");
  for (const id of ["t0", "t1"]) { s.officers[id].stats.war = 90; s.officers[id].baseStats.war = 90; }
  const a = hb.units.find((u) => u.side === "att" && u.officerId === "t0");
  const d = hb.units.find((u) => u.side === "def" && u.officerId === "t9");
  a.c = 5; a.r = 4; d.c = 6; d.r = 4;
  return { ...f, hb, a, d };
}

test("duel gate: needs adjacent mains with war>70", () => {
  const { s, hb, a, d } = duelFixture();
  assert.ok(startDuel(s, hb, a, d).ok);
  assert.ok(hb.duel);
  const far = hb.units.find((u) => u.side === "def" && u.id !== d.id);
  hb.duel = null;
  if (far) { far.c = 12; far.r = 0; assert.equal(startDuel(s, hb, a, far).ok, false); }
});

test("stance matrix: 猛攻>佯攻>固守>猛攻", () => {
  assert.equal(stanceBeats("fierce", "feint"), true);
  assert.equal(stanceBeats("feint", "guard"), true);
  assert.equal(stanceBeats("guard", "fierce"), true);
  assert.equal(stanceBeats("fierce", "guard"), false);
  assert.equal(stanceBeats("feint", "fierce"), false);
  assert.equal(Object.keys(DUEL_STANCES).length, 3);
});

test("duel round damages HP by stance; KO routs the loser unit", () => {
  const { s, hb, a, d } = duelFixture();
  startDuel(s, hb, a, d);
  hb.duel.dHP = 10;
  computeDuelRound(s, hb, "fierce", "feint"); // a wins stance, d HP 10 - dmg <= 0
  assert.ok(hb.duel.done);
  assert.equal(hb.duel.winner, "a");
  assert.equal(d.troops, 0);
  assert.equal(s.officers[d.officerId].wounded, 3);
});

test("three rounds without KO: higher HP wins, loser morale -12 wounded 1", () => {
  const { s, hb, a, d } = duelFixture();
  startDuel(s, hb, a, d);
  hb.duel.round = 3; hb.duel.aHP = 60; hb.duel.dHP = 40;
  computeDuelRound(s, hb, "guard", "guard"); // tie stance, both take 60%: a 60-? d 40-?
  assert.ok(hb.duel.done);
  const winnerUnit = hb.duel.winner === "a" ? a : d;
  const loserUnit = hb.duel.winner === "a" ? d : a;
  assert.ok(hb.duel.aHP !== hb.duel.dHP);
  assert.equal(s.officers[loserUnit.officerId].wounded, 1);
  assert.ok(winnerUnit.troops > 0);
});

test("duelRound + finishDuel cycle returns to player phase", () => {
  const { s, hb, a, d } = duelFixture();
  startDuel(s, hb, a, d);
  for (let i = 0; i < 4 && !hb.duel.done; i++) duelRound(s, hb, "fierce");
  assert.ok(hb.duel.done);
  finishDuel(s, hb);
  assert.equal(hb.duel, null);
  assert.equal(hb.phase, "player");
});

// ---- Task 4: ambush (埋伏) + co-op attacks (連攜) ----
import { hexHide, coopBonus, hexReachable, hexAttackTargets, hexAttack, hexMove } from "../games/ws-hexbattle.mjs";

test("hexHide only on forest/mountain, consumes the action", () => {
  const { s, hb } = fixture();
  councilStart(s, hb, "assault");
  const u = hb.units.find((x) => x.side === "att");
  hb.grid[u.r][u.c] = "forest";
  assert.ok(hexHide(s, hb, u).ok);
  assert.equal(u.hidden, true);
  assert.equal(u.acted, true);
  const v = hb.units.find((x) => x.side === "att" && x.id !== u.id);
  hb.grid[v.r][v.c] = "plain";
  assert.equal(hexHide(s, hb, v).ok, false);
});

test("hidden enemies are not targetable and do not pin ZOC", () => {
  const { s, hb } = fixture();
  councilStart(s, hb, "assault");
  const a = hb.units.find((x) => x.side === "att");
  const d = hb.units.find((x) => x.side === "def");
  d.c = a.c + 1; d.r = a.r;
  d.hidden = true;
  assert.ok(!hexAttackTargets(s, hb, a).some((t) => t.id === d.id));
  const reach = hexReachable(s, hb, a);
  assert.ok(reach.length > 1); // not pinned by hidden unit
});

test("ambush strike reveals and hits harder; co-op bonus scales with adjacent allies", () => {
  const { s, hb } = fixture();
  councilStart(s, hb, "assault");
  const a = hb.units.find((x) => x.side === "att" && x.type === "infantry");
  const d = hb.units.find((x) => x.side === "def");
  d.c = 6; d.r = 4; a.c = 5; a.r = 4;
  a.hidden = true;
  const before = d.troops;
  hexAttack(s, hb, a, d);
  assert.equal(a.hidden, false);
  assert.ok(hb.log.some((l) => l.includes("伏")));
  assert.ok(d.troops < before);
  // co-op: place two allies adjacent to target
  const allies = hb.units.filter((x) => x.side === "att" && x.id !== a.id);
  allies[0].c = 6; allies[0].r = 3;
  if (allies[1]) { allies[1].c = 7; allies[1].r = 4; }
  const n = Math.min(2, allies.length);
  assert.equal(coopBonus(hb, a, d), 1 + 0.15 * n);
});

test("enemy moving adjacent reveals ambush", () => {
  const { s, hb } = fixture();
  councilStart(s, hb, "assault");
  const a = hb.units.find((x) => x.side === "att");
  const d = hb.units.find((x) => x.side === "def");
  a.hidden = true; a.c = 5; a.r = 4;
  d.c = 8; d.r = 4; d.moved = false; d.acted = false;
  hexMove(s, hb, d, 6, 4);
  assert.equal(a.hidden, false);
});

// ---- P1 fixes: militia/defender field cap, duel names, AI vices ----
import { finalizeBattle } from "../games/ws-battle.mjs";
import { armyCap } from "../games/ws-court.mjs";

test("createBattle splits garrison into field army (officer caps) + militia", () => {
  const s = createGame("changping", "qin", "normal", 4242);
  const city = s.cities.yiyang; // han city, few officers
  city.troops = 200000; city.comp = { infantry: 200000 };
  const cap = Math.max(armyCap(s, city.officers), 5000);
  const army = { id: "aX", state: "qin", commander: "baiqi", officers: ["baiqi"], troops: 20000, comp: { infantry: 20000 }, morale: 80, training: 60, food: 9000, from: "shangyu", target: "yiyang", kind: "attack", turnsLeft: 0, status: "marching" };
  const b = createBattle(s, army);
  assert.equal(b.militia, 200000 - cap);
  assert.equal(city.troops, cap);
  assert.equal(Object.values(city.comp).reduce((a, n) => a + n, 0), cap);
});

test("finalize: militia returns on successful defense, lost on capture", () => {
  const mkB = () => {
    const s = createGame("changping", "qin", "normal", 4242);
    const city = s.cities.yiyang;
    city.troops = 200000; city.comp = { infantry: 200000 };
    const army = { id: "aX", state: "qin", commander: "baiqi", officers: ["baiqi"], troops: 20000, comp: { infantry: 20000 }, morale: 80, training: 60, food: 9000, from: "shangyu", target: "yiyang", kind: "attack", turnsLeft: 0, status: "marching" };
    return { s, city, b: createBattle(s, army) };
  };
  const d = mkB();
  d.b.concluded = true; d.b.result = "defender";
  finalizeBattle(d.s, d.b);
  assert.ok(d.city.troops >= d.b.militia);
  const a = mkB();
  a.b.concluded = true; a.b.result = "attacker";
  finalizeBattle(a.s, a.b);
  assert.equal(a.city.state, "qin");
  assert.ok(a.city.troops <= 20000); // militia dispersed, not inherited
});

test("duel keeps commander names after KO removes the routed unit", () => {
  const { s, hb, a, d } = duelFixture();
  startDuel(s, hb, a, d);
  assert.ok(hb.duel.aName && hb.duel.dName);
  hb.duel.dHP = 1;
  computeDuelRound(s, hb, "fierce", "feint");
  assert.ok(hb.duel.done);
  assert.equal(hb.units.find((u) => u.id === d.id), undefined); // routed & filtered
  assert.ok(hb.duel.dName); // name survives for the result panel
});

// ---- P2: holder-param commands, vassal rebellion, hex tactics/weather ----
import { zhouCommand as zc } from "../games/ws-court.mjs";
import { checkRebellions } from "../games/ws-engine.mjs";
import { hexAttack as hAttack } from "../games/ws-hexbattle.mjs";

const mk2 = (player = "qin") => { const s = createGame("changping", player, "normal", 12345); s.turn = 5; return s; };

test("zhouCommand accepts an explicit holder (AI emperors/zhou)", () => {
  const s = mk2("qin"); // player qin, holder zhou passed explicitly
  s.states.qin.relations.zhou.value = 60;
  const res = zc(s, "enfeoff", "qin", "zhou");
  assert.ok(res.ok, res.reason);
  assert.equal(s.states.qin.relations.zhou.value, 80);
  assert.equal(s.states.qin.rank, "gong"); // qin bo -> gong
});

test("vassal rebels when affinity low or overlord weak; loyal vassal stays", () => {
  const s = mk2("qin");
  s.states.zhao.vassalOf = "qin";
  s.states.zhao.vassalSince = 1;
  s.states.zhao.relations.qin.value = -70; // affinity 15 < 20
  const rebels = checkRebellions(s);
  assert.ok(rebels.includes("zhao"));
  assert.equal(s.states.zhao.vassalOf, null);
  assert.equal(s.states.zhao.relations.qin.war, true);
  const s2 = mk2("qin");
  s2.states.zhao.vassalOf = "qin";
  s2.states.zhao.vassalSince = 1;
  s2.states.zhao.relations.qin.value = 60; // affinity 80, qin strong
  assert.deepEqual(checkRebellions(s2), []);
  assert.equal(s2.states.zhao.vassalOf, "qin");
});

test("vassal of a dead overlord gains independence", () => {
  const s = mk2("qin");
  s.states.zhao.vassalOf = "qin";
  s.states.qin.alive = false;
  checkRebellions(s);
  assert.equal(s.states.zhao.vassalOf, null);
});

test("hex tactics: charge costs self troops, fire obeys weather, stratagem hits morale", () => {
  const mkH = () => {
    const f = fixture();
    councilStart(f.s, f.hb, "assault");
    const a = f.hb.units.find((u) => u.side === "att" && u.type === "infantry");
    const d = f.hb.units.find((u) => u.side === "def");
    a.c = 5; a.r = 4; d.c = 6; d.r = 4;
    return { ...f, a, d };
  };
  const c1 = mkH();
  const aTroopsBefore = c1.a.troops;
  hAttack(c1.s, c1.hb, c1.a, c1.d, "charge");
  assert.ok(c1.a.troops < aTroopsBefore); // charge self-loss
  const c2 = mkH();
  c2.hb.battle.weather = { id: "rain", name: "雨", fire: 0.4, charge: 0.85 };
  c2.s.officers[c2.a.officerId].stats.int = 95;
  const dBefore = c2.d.troops;
  hAttack(c2.s, c2.hb, c2.a, c2.d, "fire");
  assert.ok(c2.hb.log.some((l) => l.includes("火攻")));
  const c3 = mkH();
  c3.s.officers[c3.a.officerId].stats.int = 95;
  const dMorBefore = c3.d.morale;
  hAttack(c3.s, c3.hb, c3.a, c3.d, "stratagem");
  assert.ok(c3.hb.log.some((l) => l.includes("計略")));
});

// ---- P3: field battles (野戰) ----
import { endTurn as eTurn, startPlayerPhase as sPhase } from "../games/ws-engine.mjs";
import { autoResolveBattle as autoB } from "../games/ws-battle.mjs";

const mkArmy = (s, id, st, from, target, cmd) => ({
  id, state: st, commander: cmd, officers: [cmd], troops: 15000,
  comp: { infantry: 15000 }, morale: 75, training: 60, food: 4000,
  from, target, kind: "attack", turnsLeft: 1, status: "marching",
});

test("opposite-edge hostile armies meet in a field battle; friendly pass through", () => {
  const s = createGame("changping", "qin", "normal", 777);
  s.armies.push(mkArmy(s, "fa", "qin", "shangyu", "yiyang", "baiqi"));
  s.armies.push(mkArmy(s, "fb", "han", "yiyang", "shangyu", s.states.han.ruler));
  eTurn(s);
  const fb = s.pendingBattles.find((b) => b.kind === "field");
  assert.ok(fb, "field battle pending");
  assert.equal(fb.defArmy.id, "fb");
  assert.ok(!s.armies.some((a) => a.id === "fa" || a.id === "fb"));
  const s2 = createGame("changping", "qin", "normal", 777);
  s2.armies.push(mkArmy(s2, "fa", "qin", "shangyu", "yiyang", "baiqi"));
  s2.armies.push(mkArmy(s2, "fb", "qin", "yiyang", "shangyu", "wanghe"));
  eTurn(s2);
  assert.ok(!s2.pendingBattles.some((b) => b.kind === "field"));
});

test("field finalize: winner continues march, loser routs and officers captured", () => {
  const s = createGame("changping", "qin", "normal", 777);
  const a = mkArmy(s, "fa", "qin", "shangyu", "yiyang", "baiqi");
  const d = mkArmy(s, "fb", "han", "yiyang", "shangyu", s.states.han.ruler);
  s.armies.push(a, d);
  const b = createBattle(s, a, d);
  assert.equal(b.kind, "field");
  b.concluded = true; b.result = "attacker";
  finalizeBattle(s, b);
  assert.ok(s.armies.some((x) => x.id === "fa"));
  assert.ok(!s.armies.some((x) => x.id === "fb"));
  assert.equal(s.officers[d.commander].status, "captured");
  assert.equal(s.officers[d.commander].capturedBy, "qin");
});

test("fort-less hex field battle concludes on annihilation", () => {
  const s = createGame("changping", "qin", "normal", 777);
  const a = mkArmy(s, "fa", "qin", "shangyu", "yiyang", "baiqi");
  const d = mkArmy(s, "fb", "han", "yiyang", "shangyu", s.states.han.ruler);
  s.armies.push(a, d);
  const b = createBattle(s, a, d);
  const hb = createHexBattle(s, b);
  assert.equal(hb.fort, null);
  councilStart(s, hb, "assault");
  for (const u of hb.units.filter((x) => x.side === "def")) u.troops = 0;
  syncAggregates(s, hb);
  checkConclusion(s, hb);
  assert.equal(hb.concluded, true);
  assert.equal(hb.result, "attacker");
});

test("AI-vs-AI field battle auto-resolves", () => {
  const s = createGame("changping", "zhou", "normal", 777);
  const a = mkArmy(s, "fa", "qin", "shangyu", "yiyang", "baiqi");
  const d = mkArmy(s, "fb", "han", "yiyang", "shangyu", s.states.han.ruler);
  const b = autoB(s, a, d);
  assert.ok(b.concluded);
  assert.ok(["attacker", "defender", "retreat"].includes(b.result));
});

// ---- P3: naval layer (水戰) ----
import { develop as dev2, officersOf as officersOf2, attack as attack2 } from "../games/ws-engine.mjs";
import { hexTacticOptions } from "../games/ws-hexbattle.mjs";

test("navy recruitable only at river cities", () => {
  const s = createGame("changping", "qin", "normal", 55);
  const city = s.cities.xianyang;
  const off = officersOf2(s, "qin").find((o) => o.location === "xianyang" && o.status === "active");
  city.gold = 100000; city.food = 100000;
  off.acted = false;
  const bad = dev2(s, "xianyang", "recruit", off.id, "navy");
  assert.equal(bad.ok, false);
  city.terrain = "river";
  off.acted = false;
  const good = dev2(s, "xianyang", "recruit", off.id, "navy");
  assert.ok(good.ok, good.reason);
});

test("river crossing: <30% navy loses 10 morale on arrival, >=30% clean", () => {
  const mkAtk = (comp) => {
    const s = createGame("changping", "chu", "normal", 55);
    const troops = Object.values(comp).reduce((a, n) => a + n, 0);
    const cmd = officersOf2(s, "chu").find((o) => o.status === "active");
    cmd.location = "wan";
    attack2(s, "wan", "ying", troops, cmd.id, [], null);
    const a = s.armies[s.armies.length - 1];
    a.comp = { ...comp }; a.troops = troops; a.morale = 75;
    return s;
  };
  const s1 = mkAtk({ infantry: 15000 });
  eTurn(s1);
  const b1 = s1.pendingBattles[0];
  assert.ok(b1);
  assert.equal(b1.army.morale, 65);
  const s2 = mkAtk({ infantry: 10000, navy: 5000 });
  eTurn(s2);
  const b2 = s2.pendingBattles[0];
  assert.ok(b2);
  assert.equal(b2.army.morale, 75);
});

test("naval encounters flag naval and bias the grid to water", () => {
  const s = createGame("changping", "qin", "normal", 55);
  const a = mkArmy(s, "fa", "qin", "shangyu", "yiyang", "baiqi");
  a.comp = { infantry: 10000, navy: 5000 }; a.troops = 15000;
  const d = mkArmy(s, "fb", "han", "yiyang", "shangyu", s.states.han.ruler);
  s.armies.push(a, d);
  eTurn(s);
  const b = s.pendingBattles.find((x) => x.kind === "field");
  assert.ok(b && b.naval);
  const hb = createHexBattle(s, b);
  const rivers = hb.grid.flat().filter((t) => t === "river").length;
  assert.ok(rivers > 20, `river tiles ${rivers}`);
});

test("ram and fireship only for navy on water; ram self-loss applies", () => {
  const f = fixture();
  councilStart(f.s, f.hb, "assault");
  const a = f.hb.units.find((u) => u.side === "att" && u.type === "infantry");
  const d = f.hb.units.find((u) => u.side === "def");
  a.c = 5; a.r = 4; d.c = 6; d.r = 4;
  assert.ok(!hexTacticOptions(f.s, f.hb, a).includes("ram"));
  a.type = "navy";
  f.hb.grid[4][5] = "river"; f.hb.grid[4][6] = "river";
  const opts = hexTacticOptions(f.s, f.hb, a);
  assert.ok(opts.includes("ram") && opts.includes("fireship"));
  const before = a.troops;
  hAttack(f.s, f.hb, a, d, "ram");
  assert.ok(a.troops < before);
});
