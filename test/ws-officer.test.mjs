import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, endTurn, startPlayerPhase, develop, officersOf, citiesOf } from "../games/ws-engine.mjs";
import { GAME_VERSION } from "../games/ws-data.mjs";
import { serialize, deserialize } from "../games/ws-save.mjs";
import { declineTask, issueTasks, resolveTasks, promoteByMerit } from "../games/ws-court.mjs";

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

test("player officer death ends the career", () => {
  const s = mk("baiqi");
  s.officers.baiqi.status = "dead";
  startPlayerPhase(s);
  assert.ok(s.outcome);
  assert.equal(s.outcome.result, "defeat");
});