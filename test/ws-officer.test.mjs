import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, endTurn, startPlayerPhase, develop, officersOf, citiesOf, transferOfficer, appointGovernor, resignOfficer, defectOfficer, recruitOfficer } from "../games/ws-engine.mjs";
import { GAME_VERSION } from "../games/ws-data.mjs";
import { serialize, deserialize } from "../games/ws-save.mjs";
import { taskProgress, declineTask, issueTasks, resolveTasks, promoteByMerit } from "../games/ws-court.mjs";
import { finalizeBattle } from "../games/ws-battle.mjs";

const mk = (officerId) => createGame("changping", "qin", "normal", 99, officerId);

test("createGame accepts player officer; career fields; version 3", () => {
  assert.equal(GAME_VERSION, 3);
  const s = mk("baiqi");
  assert.equal(s.playerOfficerId, "baiqi");
  assert.equal(s.officers.baiqi.merit, 0);
  assert.equal(s.officers.baiqi.trust, 60);
  assert.deepEqual(s.tasks, []);
  const d = mk();
  assert.equal(d.playerOfficerId, d.states.qin.ruler);
  assert.equal(d.officers[d.playerOfficerId].trust, 100);
});

test("lord issues <=2 tasks with baselines and deadlines; completion pays merit+trust", () => {
  const s = mk("baiqi");
  issueTasks(s);
  assert.ok(s.tasks.length >= 1 && s.tasks.length <= 2);
  for (const t of s.tasks) {
    assert.ok(t.deadline > s.turn);
    assert.ok(t.merit > 0);
    assert.ok(["develop", "recruit", "attack", "defend", "diplomacy"].includes(t.type));
  }
  // force a develop task and complete it
  s.tasks = [{ id: "t1", type: "develop", city: "xianyang", stat: "agriculture", baseline: s.cities.xianyang.agriculture, deadline: s.turn + 6, merit: 40, status: "active" }];
  const trustBefore = s.officers.baiqi.trust;
  s.cities.xianyang.agriculture += 10;
  resolveTasks(s);
  assert.equal(s.tasks.length, 0);
  assert.equal(s.officers.baiqi.merit, 40);
  assert.equal(s.officers.baiqi.trust, trustBefore + 6);
});

test("decline one order once without spending an action; persists in v3", () => {
  const s = mk("baiqi");
  issueTasks(s);
  const [first, ...rest] = s.tasks;
  const po = s.officers.baiqi;
  assert.equal(declineTask(s, first.id), true);
  assert.equal(declineTask(s, first.id), false);
  assert.equal(po.acted, false);
  assert.equal(po.merit, 0);
  const saved = deserialize(serialize(s));
  assert.deepEqual(saved.tasks, rest);
  assert.equal(saved.officers.baiqi.trust, 56);
});

test("decline guards and trust floor", () => {
  const s = mk("baiqi");
  issueTasks(s);
  const t = s.tasks[0];
  for (const patch of [{ playerOfficerId: s.states.qin.ruler }, { turn: t.deadline + 1 }, { outcome: {} }]) {
    assert.equal(declineTask({ ...s, ...patch }, t.id), false);
  }
  assert.equal(s.officers.baiqi.trust, 60);
  s.officers.baiqi.trust = 2;
  assert.equal(declineTask(s, t.id), true);
  assert.equal(s.officers.baiqi.trust, 0);
});

test("AI peers cannot earn a player's new domestic orders; partial credit survives v3 reload", () => {
  const s = mk("baiqi");
  const city = s.cities.xianyang;
  city.agriculture = 20;
  city.troops = 9000;
  issueTasks(s);
  const task = s.tasks.find(t => t.type === "develop");
  const peers = city.officers.filter(id => id !== "baiqi");
  for (const id of peers.slice(0, 3)) assert.ok(develop(s, city.id, "agriculture", id).ok);
  assert.ok(city.agriculture >= task.baseline + 8);
  assert.equal(taskProgress(s, task), 0);
  const recruit = s.tasks.find(t => t.type === "recruit");
  assert.ok(develop(s, city.id, "recruit", peers[3]).ok);
  assert.equal(taskProgress(s, recruit), 0);
  resolveTasks(s);
  assert.equal(s.officers.baiqi.merit, 0);
  const result = develop(s, city.id, "agriculture", "baiqi");
  assert.ok(result.ok);
  assert.equal(taskProgress(s, task), result.gain / 8);
  assert.equal(taskProgress(s, recruit), 0);
  assert.equal(develop(s, city.id, "agriculture", "baiqi").ok, false);
  const saved = deserialize(serialize(s));
  assert.equal(taskProgress(saved, saved.tasks[0]), result.gain / 8);
  startPlayerPhase(saved);
  const raised = develop(saved, city.id, "recruit", "baiqi");
  assert.ok(raised.ok);
  assert.equal(taskProgress(saved, saved.tasks[1]), Math.min(1, raised.gain / 5000));
});

test("personal relief completes order once; capped gains do not grant unearned trust", () => {
  for (const capped of [false, true]) {
    const s = mk("baiqi");
    const city = s.cities.xianyang;
    city.order = 30;
    issueTasks(s);
    const task = s.tasks[0];
    assert.equal(task.stat, "order");
    s.tasks = [task];
    if (capped) city.order = 98;
    assert.ok(develop(s, city.id, "relief", "baiqi").ok);
    assert.equal(task.personal, capped ? 2 : 8);
    resolveTasks(s);
    resolveTasks(s);
    assert.equal(s.tasks.length, 0);
    assert.equal(s.officers.baiqi.trust, capped ? 60 : 66);
    assert.equal(s.officers.baiqi.merit, capped ? 0 : task.merit);
  }
});

test("expired task costs trust", () => {
  const s = mk("baiqi");
  s.tasks = [{ id: "t1", type: "develop", city: "xianyang", stat: "agriculture", baseline: 99, deadline: s.turn - 1, merit: 40, status: "active" }];
  const trustBefore = s.officers.baiqi.trust;
  resolveTasks(s);
  assert.equal(s.officers.baiqi.trust, trustBefore - 8);
  assert.equal(s.tasks.length, 0);
});

test("AI runs served state but never spends the player officer", () => {
  const s = mk("baiqi");
  s.officers.baiqi.location = "xianyang";
  endTurn(s);
  assert.equal(s.officers.baiqi.acted, false);
  const others = officersOf(s, "qin").filter((o) => o.id !== "baiqi");
  assert.ok(others.some((o) => o.acted), "AI used other officers");
  startPlayerPhase(s);
});

test("merit promotion grants highest free office <= earned grade", () => {
  const s = mk("baiqi");
  s.officers.baiqi.office = null;
  s.officers.baiqi.merit = 1000;
  promoteByMerit(s);
  assert.ok(s.officers.baiqi.office, "promoted");
  const ruler = s.states.qin.ruler;
  assert.notEqual(s.officers.baiqi.id, ruler);
});

test("transfer refuses wounded, acted, absent and hostile targets; a governor relinquishes the city", () => {
  const s = mk("baiqi");
  const from = s.cities.xianyang;
  const po = s.officers.baiqi;
  assert.equal(po.location, "xianyang");
  assert.ok(from.officers.includes("baiqi"));
  assert.ok(from.adjacent.includes("yueyang"));

  po.wounded = 2;
  assert.equal(transferOfficer(s, "baiqi", "yueyang").reason, `${po.name}傷病未癒。`);
  assert.equal(po.location, "xianyang");
  assert.equal(po.acted, false);
  po.wounded = 0;

  po.acted = true;
  assert.equal(transferOfficer(s, "baiqi", "yueyang").reason, "本回合已行動。");
  assert.equal(po.location, "xianyang");
  po.acted = false;

  po.location = null;
  assert.equal(transferOfficer(s, "baiqi", "yueyang").reason, "武將不在城中。");
  po.location = "xianyang";
  from.officers = from.officers.filter((id) => id !== "baiqi");
  assert.equal(transferOfficer(s, "baiqi", "yueyang").reason, "武將不在城中。");
  assert.equal(s.cities.yueyang.officers.includes("baiqi"), false);
  from.officers.push("baiqi");

  s.cities.yueyang.state = "zhao";
  assert.equal(transferOfficer(s, "baiqi", "yueyang").reason, "目標非己方城市。");
  assert.equal(po.location, "xianyang");
  assert.ok(from.officers.includes("baiqi"));
  s.cities.yueyang.state = "qin";

  assert.equal(appointGovernor(s, "xianyang", "baiqi").ok, true);
  const moved = transferOfficer(s, "baiqi", "yueyang");
  assert.equal(moved.ok, true);
  assert.equal(po.location, "yueyang");
  assert.equal(po.acted, true);
  assert.equal(po.position, null);
  assert.equal(from.governor, null);
  assert.equal(from.officers.includes("baiqi"), false);
  assert.ok(s.cities.yueyang.officers.includes("baiqi"));
});

test("resignation frees the player, voids orders, preserves the city and trust, and round-trips in v3", () => {
  const s = mk("baiqi");
  const city = s.cities.xianyang;
  const po = s.officers.baiqi;
  const owner = city.state;
  const basePol = po.baseStats.pol;
  po.trust = 73;
  po.office = "qing";
  po.stats.pol = basePol + 6;
  assert.equal(appointGovernor(s, city.id, po.id).ok, true);
  s.tasks = [
    { id: "task_a", status: "active", type: "develop" },
    { id: "task_b", status: "active", type: "recruit" },
  ];

  const result = resignOfficer(s);
  assert.deepEqual(result, { ok: true, voided: 2 });
  assert.equal(s.outcome.result, "resigned");
  assert.equal(po.status, "free");
  assert.equal(po.state, null);
  assert.equal(po.location, city.id);
  assert.equal(po.loyalty, 50);
  assert.equal(po.trust, 73);
  assert.equal(po.office, null);
  assert.equal(po.position, null);
  assert.equal(po.stats.pol, basePol);
  assert.equal(city.state, owner);
  assert.equal(city.governor, null);
  assert.equal(city.officers.includes(po.id), false);
  assert.deepEqual(s.tasks, []);

  const restored = deserialize(serialize(s));
  assert.equal(restored.version, GAME_VERSION);
  assert.equal(restored.outcome.result, "resigned");
  assert.equal(restored.officers.baiqi.status, "free");
  assert.equal(restored.officers.baiqi.location, city.id);
  assert.equal(restored.officers.baiqi.trust, 73);
  assert.equal(restored.cities[city.id].state, owner);
  assert.equal(restored.cities[city.id].governor, null);
  assert.deepEqual(restored.tasks, []);
});

test("resignation refuses rulers, inactive or absent officers and repeat requests", () => {
  const lord = mk();
  assert.equal(resignOfficer(lord).ok, false);
  assert.equal(lord.outcome, null);

  const inactive = mk("baiqi");
  inactive.officers.baiqi.status = "dead";
  assert.equal(resignOfficer(inactive).ok, false);
  assert.equal(inactive.outcome, null);

  const absent = mk("baiqi");
  absent.cities.xianyang.officers = absent.cities.xianyang.officers.filter((id) => id !== "baiqi");
  assert.equal(resignOfficer(absent).reason, "武將不在城中。");
  assert.equal(absent.officers.baiqi.status, "active");
  assert.equal(absent.outcome, null);

  const s = mk("baiqi");
  assert.equal(resignOfficer(s).ok, true);
  assert.equal(resignOfficer(s).reason, "本局已結束。");
  assert.equal(s.outcome.result, "resigned");
});

test("player defection moves into an adjacent state and transfers campaign control in v3", () => {
  const s = mk("baiqi");
  const po = s.officers.baiqi;
  const former = s.cities.xianyang;
  const from = s.cities.shangjun;
  const to = s.cities.jinyang;
  former.officers = former.officers.filter((id) => id !== po.id);
  po.location = from.id;
  from.officers.push(po.id);
  po.trust = 74;
  po.merit = 820;
  po.office = "qing";
  po.stats.pol = po.baseStats.pol + 6;
  assert.equal(appointGovernor(s, from.id, po.id).ok, true);
  s.tasks = [{ id: "task_a", status: "active", type: "develop" }];
  const fromOwner = from.state;
  const toOwner = to.state;
  const relationBefore = JSON.stringify(s.states.qin.relations.zhao);
  const result = defectOfficer(s, to.id);

  assert.deepEqual(result, { ok: true, fromState: "qin", toState: "zhao", voided: 1 });
  assert.equal(s.playerState, "zhao");
  assert.equal(s.playerOfficerId, "baiqi");
  assert.equal(po.state, "zhao");
  assert.equal(po.location, to.id);
  assert.equal(po.status, "active");
  assert.equal(po.acted, true);
  assert.equal(po.loyalty, 55);
  assert.equal(po.trust, 74);
  assert.equal(po.merit, 820);
  assert.equal(po.office, null);
  assert.equal(po.position, null);
  assert.equal(from.state, fromOwner);
  assert.equal(to.state, toOwner);
  assert.equal(from.governor, null);
  assert.equal(from.officers.includes(po.id), false);
  assert.equal(to.officers.includes(po.id), true);
  assert.deepEqual(s.tasks, []);
  assert.equal(JSON.stringify(s.states.qin.relations.zhao), relationBefore);

  const restored = deserialize(serialize(s));
  assert.equal(restored.version, GAME_VERSION);
  assert.equal(restored.playerState, "zhao");
  assert.equal(restored.playerOfficerId, "baiqi");
  assert.equal(restored.officers.baiqi.state, "zhao");
  assert.equal(restored.officers.baiqi.location, to.id);
  assert.equal(restored.cities[from.id].state, fromOwner);
  assert.equal(restored.cities[to.id].state, toOwner);
  assert.deepEqual(restored.tasks, []);
});

test("player defection refuses rulers, wounded/acted/absent officers and invalid targets", () => {
  const lord = mk();
  assert.equal(defectOfficer(lord, "jinyang").ok, false);
  assert.equal(lord.playerState, "qin");

  const s = mk("baiqi");
  const po = s.officers.baiqi;
  po.wounded = 1;
  assert.match(defectOfficer(s, "jinyang").reason, /傷病/);
  po.wounded = 0;
  po.acted = true;
  assert.match(defectOfficer(s, "jinyang").reason, /已行動/);
  po.acted = false;
  const home = s.cities.xianyang;
  home.officers = home.officers.filter((id) => id !== po.id);
  assert.match(defectOfficer(s, "jinyang").reason, /本國城中/);
  home.officers.push(po.id);

  assert.match(defectOfficer(s, "jinyang").reason, /相鄰/);
  assert.match(defectOfficer(s, "yueyang").reason, /另一存續國家/);
  const target = s.cities.yueyang;
  target.state = null;
  assert.match(defectOfficer(s, target.id).reason, /另一存續國家/);
  target.state = "zhao";
  target.active = false;
  assert.match(defectOfficer(s, target.id).reason, /另一存續國家/);
  assert.equal(s.playerState, "qin");
  assert.equal(po.state, "qin");
});

test("captured player waits three turns, receives no orders, then returns to the capital", () => {
  const s = mk("baiqi");
  const po = s.officers.baiqi;
  const qinHome = s.cities.xianyang;
  po.status = "captured";
  po.capturedBy = "zhao";
  po.capturedAtTurn = s.turn;
  po.capturedCityId = "jinyang";
  po.location = "jinyang";
  po.loyalty = 40;
  qinHome.officers = qinHome.officers.filter((id) => id !== po.id);
  s.tasks = [{ id: "task_a", status: "active", type: "develop" }];

  startPlayerPhase(s);
  assert.equal(s.outcome, null);
  assert.equal(po.status, "captured");
  assert.deepEqual(s.tasks, []);
  assert.equal(po.trust, 60);
  assert.equal(po.merit, 0);

  for (let i = 0; i < 3; i++) {
    endTurn(s);
    startPlayerPhase(s);
    if (i < 2) assert.equal(po.status, "captured");
  }
  assert.equal(s.outcome, null);
  assert.equal(po.status, "active");
  assert.equal(po.state, "qin");
  assert.equal(po.location, qinHome.id);
  assert.equal(po.capturedBy, null);
  assert.equal(po.capturedAtTurn, null);
  assert.equal(po.acted, true);
  assert.equal(po.loyalty, 40);
  assert.equal(qinHome.officers.includes(po.id), true);
  assert.deepEqual(s.tasks, []);
});

test("battle capture records custody and no longer ends the career at player phase", () => {
  const s = mk("baiqi");
  s.tasks = [{ id: "task_a", status: "active", type: "develop" }];
  const army = {
    id: "zhao_army", state: "zhao", commander: "lianpo", officers: [],
    comp: { infantry: 5000 }, troops: 5000, food: 1000, morale: 70,
  };
  finalizeBattle(s, {
    kind: "siege", army, cityId: "xianyang", result: "attacker",
    attackerState: "zhao", militia: 0, finalized: false,
  });
  assert.equal(s.officers.baiqi.status, "captured");
  assert.equal(s.officers.baiqi.capturedBy, "zhao");
  assert.equal(s.officers.baiqi.capturedAtTurn, s.turn);
  assert.equal(s.officers.baiqi.capturedCityId, "xianyang");
  assert.equal(s.cities.xianyang.state, "zhao");
  startPlayerPhase(s);
  assert.equal(s.outcome, null);
  assert.equal(s.officers.baiqi.status, "captured");
  assert.deepEqual(s.tasks, []);
});

test("captured player is released when the prison city is retaken; legacy v3 starts a timer", () => {
  const s = mk("baiqi");
  const po = s.officers.baiqi;
  const prison = s.cities.jinyang;
  po.status = "captured";
  po.capturedBy = "zhao";
  po.capturedCityId = prison.id;
  po.location = prison.id;
  prison.state = "qin";
  s.cities.xianyang.officers = s.cities.xianyang.officers.filter((id) => id !== po.id);

  startPlayerPhase(s);
  assert.equal(po.status, "active");
  assert.equal(po.location, prison.id);
  assert.equal(prison.officers.includes(po.id), true);
  assert.equal(po.capturedAtTurn, null);

  const legacy = mk("baiqi");
  legacy.officers.baiqi.status = "captured";
  legacy.officers.baiqi.capturedBy = "zhao";
  legacy.officers.baiqi.capturedCityId = "jinyang";
  legacy.officers.baiqi.location = "jinyang";
  delete legacy.officers.baiqi.capturedAtTurn;
  startPlayerPhase(legacy);
  assert.equal(legacy.officers.baiqi.status, "captured");
  assert.equal(legacy.officers.baiqi.capturedAtTurn, legacy.turn);
});

test("captured player cannot be recruited and death still ends the career", () => {
  const s = mk("baiqi");
  const city = s.cities.xianyang;
  const gold = city.gold;
  s.officers.baiqi.status = "captured";
  assert.equal(recruitOfficer(s, city.id, "baiqi", s.states.qin.ruler).reason, "玩家武將仍在羈押中。");
  assert.equal(city.gold, gold);

  s.officers.baiqi.status = "dead";
  startPlayerPhase(s);
  assert.equal(s.outcome.result, "defeat");
});

test("player officer death ends the career", () => {
  const s = mk("baiqi");
  s.officers.baiqi.status = "dead";
  startPlayerPhase(s);
  assert.ok(s.outcome);
  assert.equal(s.outcome.result, "defeat");
});

test("player ruler death hands control to the successor and voids personal tasks", () => {
  const s = createGame("changping", "qin", "normal", 991);
  const oldRulerId = s.playerOfficerId;
  const oldRuler = s.officers[oldRulerId];
  const city = s.cities[oldRuler.location];
  oldRuler.status = "dead";
  city.officers = city.officers.filter((id) => id !== oldRulerId);
  s.tasks = [{ id: "task_ruler", status: "active", type: "defend", city: city.id }];

  startPlayerPhase(s);

  const heir = s.officers[s.playerOfficerId];
  assert.equal(s.states.qin.ruler, heir.id);
  assert.notEqual(heir.id, oldRulerId);
  assert.equal(heir.status, "active");
  assert.equal(heir.state, "qin");
  assert.equal(s.playerState, "qin");
  assert.deepEqual(s.tasks, []);
  assert.equal(s.outcome, null);
  assert.ok(s.log.some((entry) => entry.kind === "succession" && entry.text.includes("1項未完任務作廢")));

  const restored = deserialize(serialize(s));
  assert.equal(restored.playerOfficerId, heir.id);
  assert.equal(restored.states.qin.ruler, heir.id);
  assert.equal(restored.outcome, null);
});

test("ordinary succession keeps control for a non-ruler player; ruler with no successor is defeated", () => {
  const officerPlayer = mk("baiqi");
  const currentPlayer = officerPlayer.playerOfficerId;
  const ruler = officerPlayer.officers[officerPlayer.states.qin.ruler];
  ruler.status = "dead";
  startPlayerPhase(officerPlayer);
  assert.equal(officerPlayer.playerOfficerId, currentPlayer);
  assert.equal(officerPlayer.outcome, null);

  const noHeir = createGame("changping", "qin", "normal", 992);
  const rulerId = noHeir.playerOfficerId;
  for (const officer of Object.values(noHeir.officers)) {
    if (officer.state === "qin") officer.status = "dead";
  }
  noHeir.officers[rulerId].status = "dead";
  startPlayerPhase(noHeir);
  assert.equal(noHeir.states.qin.alive, false);
  assert.equal(noHeir.outcome.result, "defeat");
});
