import { test } from "node:test";
import assert from "node:assert/strict";
import { RANKS, RANK_ORDER, OFFICES, OFFICE_BY_KEY, officeName, affinityOf, tierOf, INITIAL_RANKS, careerProspect } from "../games/ws-court.mjs";

test("affinityOf maps internal relation value to 0-100", () => {
  assert.equal(affinityOf({ value: -100 }), 0);
  assert.equal(affinityOf({ value: 100 }), 100);
  assert.equal(affinityOf({ value: 0 }), 50);
  assert.equal(affinityOf({ value: -80 }), 10);
  assert.equal(affinityOf({ value: 61 }), 81);
});

test("tierOf boundaries match spec: 同盟>80 普通>50 險惡>30 敵對>10 ≤10戰爭", () => {
  assert.equal(tierOf(81).key, "alliance");
  assert.equal(tierOf(80).key, "normal");
  assert.equal(tierOf(51).key, "normal");
  assert.equal(tierOf(50).key, "tense");
  assert.equal(tierOf(31).key, "tense");
  assert.equal(tierOf(30).key, "hostile");
  assert.equal(tierOf(11).key, "hostile");
  assert.equal(tierOf(10).key, "war");
  assert.equal(tierOf(0).key, "war");
  assert.equal(tierOf(81).name, "同盟");
  assert.equal(tierOf(10).name, "戰爭");
});

test("RANKS bonuses: 王+10 公+7 伯+5 侯+3", () => {
  assert.equal(RANKS.wang.bonus, 10);
  assert.equal(RANKS.gong.bonus, 7);
  assert.equal(RANKS.bo.bonus, 5);
  assert.equal(RANKS.hou.bonus, 3);
  assert.deepEqual(RANK_ORDER, ["hou", "bo", "gong", "wang"]);
});

test("OFFICES: 10 grades, bonuses 10 down to 1, slots and fees", () => {
  assert.equal(OFFICES.length, 10);
  assert.deepEqual(OFFICES.map((o) => o.bonus), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(OFFICE_BY_KEY.chancellor.slots, 1);
  assert.equal(OFFICE_BY_KEY.generalissimo.slots, 1);
  assert.equal(OFFICE_BY_KEY.shangqing.slots, 2);
  assert.equal(OFFICE_BY_KEY.yaqing.slots, 2);
  assert.equal(OFFICE_BY_KEY.qing.slots, 3);
  assert.equal(OFFICE_BY_KEY.wudafu.slots, 4);
  assert.equal(OFFICE_BY_KEY.shangdafu.slots, null);
  assert.equal(OFFICE_BY_KEY.chancellor.fee, 5000);
  assert.equal(OFFICE_BY_KEY.langzhong.fee, 1000);
});

test("career prospect shows merit gap, open promotion and named rivals for a full slot", () => {
  const s = createGame("changping", "qin", "normal", 99, "baiqi");
  const po = s.officers.baiqi;
  po.office = "langzhong";
  po.merit = 40;
  let prospect = careerProspect(s);
  assert.equal(prospect.status, "earning");
  assert.equal(prospect.office, "xiadafu");
  assert.equal(prospect.remaining, 60);

  po.merit = 100;
  prospect = careerProspect(s);
  assert.equal(prospect.status, "ready");
  assert.equal(prospect.office, "xiadafu");
  assert.equal(prospect.required, 100);

  po.office = "wudafu";
  po.merit = 1000;
  const peers = officersOf(s, "qin").filter((o) => o.id !== po.id && o.id !== s.states.qin.ruler).slice(0, OFFICE_BY_KEY.qing.slots);
  assert.equal(peers.length, OFFICE_BY_KEY.qing.slots);
  peers.forEach((o) => { o.office = "qing"; });
  prospect = careerProspect(s);
  assert.equal(prospect.status, "blocked");
  assert.equal(prospect.office, "qing");
  assert.deepEqual(prospect.incumbents.map((o) => o.name), peers.map((o) => o.name));

  peers[0].office = null;
  prospect = careerProspect(s);
  assert.equal(prospect.status, "ready");
  assert.equal(prospect.office, "qing");
});

test("officeName: Chu chancellor displays as 令尹", () => {
  assert.equal(officeName("chancellor", "chu"), "令尹");
  assert.equal(officeName("chancellor", "qin"), "相國");
  assert.equal(officeName("shangqing", "chu"), "上卿");
});

test("INITIAL_RANKS historical defaults", () => {
  assert.equal(INITIAL_RANKS.zhou, "wang");
  assert.equal(INITIAL_RANKS.chu, "wang");
  assert.equal(INITIAL_RANKS.wu, "wang");
  assert.equal(INITIAL_RANKS.yue, "wang");
  assert.equal(INITIAL_RANKS.song, "gong");
  assert.equal(INITIAL_RANKS.qin, "bo");
  assert.equal(INITIAL_RANKS.zheng, "bo");
  assert.equal(INITIAL_RANKS.qi, "hou");
  assert.equal(INITIAL_RANKS.zhao, "hou");
});
// ---- Task 3: engine integration ----
import { createGame, succeedRuler, eliminateState, citiesOf, officersOf } from "../games/ws-engine.mjs";
import { refreshStats, appointOffice, dismissOffice, zhouCommand } from "../games/ws-court.mjs";

const mk = (player = "qin") => createGame("changping", player, "normal", 12345);

test("rank bonus applies to ruler only (qin=bo+5)", () => {
  const s = mk();
  const ruler = s.officers[s.states.qin.ruler]; // king_zhaoxiang [80,55,90,98,92] after +10
  assert.equal(s.states.qin.rank, "bo");
  assert.equal(ruler.stats.lead, 85);
  assert.equal(ruler.stats.pol, 100); // 98+5 capped
  const wanghe = s.officers.wanghe; // unseeded, no office
  assert.equal(wanghe.office, null);
  assert.equal(wanghe.stats.war, 85); // 75+10, NO rank bonus
  assert.equal(s.officers.baiqi.baseStats.war, 98); // base preserved under seed
});

test("appointOffice adds bonus; dismiss restores exact base even at cap", () => {
  const s = mk();
  dismissOffice(s, "baiqi"); // clear historical seed first
  const before = s.cities.xianyang.gold;
  const res = appointOffice(s, "baiqi", "generalissimo");
  assert.ok(res.ok, res.reason);
  assert.equal(s.officers.baiqi.office, "generalissimo");
  assert.equal(s.officers.baiqi.stats.war, 100); // 98+9 capped
  assert.equal(s.officers.baiqi.stats.int, 99);  // 90+9
  assert.equal(s.cities.xianyang.gold, before - 4500);
  const dis = dismissOffice(s, "baiqi");
  assert.ok(dis.ok);
  assert.equal(s.officers.baiqi.office, null);
  assert.equal(s.officers.baiqi.stats.war, 98); // exact restore, no clamp drift
  assert.equal(s.officers.baiqi.stats.lead, 100);
});

test("office slots enforced; ruler cannot hold office; fee required", () => {
  const s = mk();
  const qinOfficers = officersOf(s, "qin").filter((o) => o.id !== s.states.qin.ruler && !o.office);
  assert.ok(appointOffice(s, qinOfficers[0].id, "yaqing").ok);
  assert.ok(appointOffice(s, qinOfficers[1].id, "yaqing").ok);
  const third = appointOffice(s, qinOfficers[2].id, "yaqing");
  assert.equal(third.ok, false); // slots=2
  const rulerRes = appointOffice(s, s.states.qin.ruler, "langzhong");
  assert.equal(rulerRes.ok, false);
  s.cities.xianyang.gold = 0;
  const poor = appointOffice(s, qinOfficers[2].id, "langzhong");
  assert.equal(poor.ok, false);
});

test("zhouCommand enfeoff raises rank and ruler bonus, adds affinity", () => {
  const s = mk("zhou");
  const relBefore = s.states.qin.relations.zhou.value;
  const leadBefore = s.officers[s.states.qin.ruler].stats.lead;
  const res = zhouCommand(s, "enfeoff", "qin");
  assert.ok(res.ok, res.reason);
  assert.equal(s.states.qin.rank, "gong");
  assert.equal(s.officers[s.states.qin.ruler].stats.lead, leadBefore + 2);
  assert.equal(s.states.qin.relations.zhou.value, relBefore + 20);
  const again = zhouCommand(s, "enfeoff", "qin");
  assert.equal(again.ok, false); // cooldown
});

test("zhouCommand enfeoff rejects wang target and non-zhou player", () => {
  const s = mk("zhou");
  assert.equal(zhouCommand(s, "enfeoff", "chu").ok, false); // chu already wang
  const s2 = mk("qin");
  assert.equal(zhouCommand(s2, "enfeoff", "zhao").ok, false);
});

test("zhouCommand publicEnemy makes all states hostile to target", () => {
  const s = mk("zhou");
  const res = zhouCommand(s, "publicEnemy", "zhao");
  assert.ok(res.ok, res.reason);
  for (const st of Object.values(s.states)) {
    if (!st.alive || st.key === "zhao") continue;
    const r = st.relations.zhao;
    assert.equal(r.war, true, `${st.key} at war with zhao`);
    assert.ok(affinityOf(r) <= 15, `${st.key} affinity ${affinityOf(r)}`);
    assert.equal(s.states.zhao.relations[st.key].war, true);
  }
});

test("zhouCommand tax collects from affinity>30, refusers lose affinity", () => {
  const s = mk("zhou");
  const zhouCap = citiesOf(s, "zhou").find((c) => c.tier === "capital") ?? citiesOf(s, "zhou")[0];
  const goldBefore = zhouCap.gold;
  s.states.zhao.relations.zhou.value = -75; // affinity 13 → refuses
  const relBefore = s.states.zhao.relations.zhou.value;
  const res = zhouCommand(s, "tax", null);
  assert.ok(res.ok, res.reason);
  assert.ok(zhouCap.gold > goldBefore);
  assert.equal(s.states.zhao.relations.zhou.value, relBefore - 5);
});

test("succession transfers rank bonus; elimination clears offices", () => {
  const s = mk();
  appointOffice(s, "baiqi", "generalissimo");
  const oldRuler = s.officers[s.states.qin.ruler];
  succeedRuler(s, "qin");
  const newRuler = s.officers[s.states.qin.ruler];
  assert.notEqual(newRuler.id, oldRuler.id);
  assert.equal(oldRuler.stats.lead, oldRuler.baseStats.lead); // bonus removed
  assert.equal(newRuler.stats.lead, Math.min(100, newRuler.baseStats.lead + 5));
  eliminateState(s, "qin");
  assert.equal(s.officers.baiqi.office, null);
  assert.equal(s.officers.baiqi.stats.war, s.officers.baiqi.baseStats.war);
});

test("historical office seeding present at game start", () => {
  const s = mk();
  assert.equal(s.officers.baiqi.office, "generalissimo");
  assert.equal(s.officers.lianpo.office, "generalissimo");
  assert.equal(s.officers.chunshenjun.office, "chancellor");
});

// ---- Task 4: diplomacy affinity gates ----
import { diplomacy } from "../games/ws-engine.mjs";

test("alliance requires affinity >80 (value >60)", () => {
  const s = mk();
  const envoy = officersOf(s, "qin").find((o) => o.id !== s.states.qin.ruler && !o.acted);
  s.states.qin.relations.wei.value = 60; // affinity 80
  const r1 = diplomacy(s, "alliance", "qin", "wei", envoy.id);
  assert.equal(r1.ok, true);
  assert.equal(r1.success, false);
  assert.ok(r1.reason === undefined); // finish(false) path, gate message in log
  s.states.qin.relations.wei.value = 61; // affinity 81
  const envoy2 = officersOf(s, "qin").find((o) => o.id !== s.states.qin.ruler && !o.acted);
  const r2 = diplomacy(s, "alliance", "qin", "wei", envoy2.id);
  assert.equal(r2.ok, true); // attempted, not gate-rejected
});

test("war flag: on at affinity<=10, off above 20 (hysteresis)", () => {
  const s = mk();
  const rel = s.states.qin.relations.wei;
  rel.value = -45; rel.war = false;
  const envoy = officersOf(s, "qin").find((o) => o.id !== s.states.qin.ruler && !o.acted);
  diplomacy(s, "breakAlliance", "qin", "wei", envoy.id); // -40 → -85, affinity 8
  assert.equal(rel.war, true);
  for (const c of citiesOf(s, "qin")) c.gold = 90000;
  const envoy2 = officersOf(s, "qin").find((o) => o.id !== s.states.qin.ruler && !o.acted);
  diplomacy(s, "gift", "qin", "wei", envoy2.id, { amount: 20000 }); // +80 → -5, affinity 48
  assert.equal(rel.war, false);
});

test("initial war only at affinity<=10: qin:zhao=-80 wars, qin:han=-60 does not", () => {
  const s = mk();
  assert.equal(s.states.qin.relations.zhao.war, true);
  assert.equal(s.states.qin.relations.han.war, false);
});

// ---- Task 5: AI office auto-appointment ----
import { endTurn, startPlayerPhase } from "../games/ws-engine.mjs";
import { battleRound, autoTactic, finalizeBattle } from "../games/ws-battle.mjs";

test("AI auto-appoints offices during its turn", () => {
  const s = mk(); // player qin; wei has no historical seeds in changping
  const before = officersOf(s, "wei").filter((o) => o.office).length;
  assert.equal(before, 0);
  endTurn(s);
  for (const b of s.pendingBattles) {
    let guard = 0;
    while (!b.concluded && guard < 40) { battleRound(s, b, autoTactic(s, b, "attacker")); guard++; }
    if (!b.concluded) { b.concluded = true; b.result = "retreat"; }
    finalizeBattle(s, b);
  }
  startPlayerPhase(s);
  const after = officersOf(s, "wei").filter((o) => o.office).length;
  assert.ok(after > before, `wei offices ${before} -> ${after}`);
});

// ---- Command capacity (領兵上限) ----
import { commandCap, armyCap, RANK_CAP, DEFAULT_CAP } from "../games/ws-court.mjs";
import { moveArmy } from "../games/ws-engine.mjs";

test("commandCap: rank for ruler, office grade for holders, 5000 plain", () => {
  const s = mk();
  assert.equal(commandCap(s, s.states.qin.ruler), RANK_CAP.bo); // 14000
  assert.equal(commandCap(s, "baiqi"), 9000); // generalissimo
  const plain = officersOf(s, "qin").find((o) => !o.office && o.id !== s.states.qin.ruler);
  assert.equal(commandCap(s, plain.id), DEFAULT_CAP);
});

test("moveArmy clamps troops to sum of officer caps", () => {
  const s = mk();
  const cmd = officersOf(s, "qin").find((o) => o.location === "xianyang" && o.office === "generalissimo");
  const vice = officersOf(s, "qin").find((o) => o.location === "xianyang" && o.office === "shangqing");
  const res = moveArmy(s, "xianyang", "yong", 30000, cmd.id, vice ? [vice.id] : [], null);
  assert.ok(res.ok, res.reason);
  const army = s.armies.find((a) => a.id === res.armyId);
  const cap = armyCap(s, [cmd.id, ...(vice ? [vice.id] : [])]);
  assert.ok(army.troops <= cap && army.troops >= cap - 5, `troops ${army.troops} vs cap ${cap} (comp rounding)`);
});

test("economy x10: capital reserves and recruit costs scaled", () => {
  const s = mk();
  assert.equal(s.cities.xianyang.gold, 60000); // override 6000 x10
  assert.ok(s.cities.xianyang.population >= 3000000);
});

// ---- 稱帝 (Proclaim Emperor) ----
import { proclaimEmperor, resolveAllegiance, applyAllegiance, isSonHolder } from "../games/ws-court.mjs";

test("proclaim gates: rank wang, not zhou, not already emperor", () => {
  const s = mk("qin");
  assert.equal(proclaimEmperor(s, "qin").ok, false); // qin rank bo
  assert.equal(proclaimEmperor(s, "zhou").ok, false);
  const s2 = mk("chu");
  assert.ok(proclaimEmperor(s2, "chu").ok);
  assert.equal(s2.states.chu.emperor, true);
  assert.equal(proclaimEmperor(s2, "chu").ok, false);
});

test("proclaim reactions: zhou always punishes (affinity 0 both ways), others submit or punish", () => {
  const s = mk("chu");
  proclaimEmperor(s, "chu");
  const zr = s.states.zhou.relations.chu, rz = s.states.chu.relations.zhou;
  assert.equal(zr.value, -100); assert.equal(rz.value, -100);
  assert.equal(zr.war, true); assert.equal(rz.war, true);
  assert.equal(affinityOf(zr), 0);
  for (const st of Object.values(s.states)) {
    if (!st.alive || st.key === "chu" || st.key === "zhou") continue;
    const submitted = st.vassalOf === "chu";
    const punished = st.relations.chu.value === -100 && st.relations.chu.war;
    assert.ok(submitted || punished, `${st.key} must choose`);
  }
});

test("player state gets pending allegiance choice; resolve both ways", () => {
  const s = mk("qin");
  proclaimEmperor(s, "chu");
  assert.ok(s.pendingAllegiance);
  assert.equal(s.pendingAllegiance.emperor, "chu");
  assert.ok(resolveAllegiance(s, "submit").ok);
  assert.equal(s.states.qin.vassalOf, "chu");
  assert.equal(s.pendingAllegiance, null);
  const s2 = mk("qin");
  proclaimEmperor(s2, "chu");
  resolveAllegiance(s2, "punish");
  assert.equal(s2.states.qin.relations.chu.value, -100);
  assert.equal(s2.states.chu.relations.qin.value, -100);
});

test("emperor holds the same three commands; cooldowns per holder", () => {
  const s = mk("chu");
  proclaimEmperor(s, "chu");
  assert.ok(isSonHolder(s, "chu"));
  const relBefore = s.states.qin.relations.chu.value;
  const res = zhouCommand(s, "enfeoff", "qin");
  assert.ok(res.ok, res.reason);
  assert.equal(s.states.qin.relations.chu.value, relBefore + 20);
  assert.equal(zhouCommand(s, "enfeoff", "qin").ok, false); // cooldown
  // zhou (AI here) keeps its own separate cooldown track
  const s2 = mk("zhou");
  assert.ok(zhouCommand(s2, "enfeoff", "qin").ok);
});

test("affinity rebuilds after punish via gifts", () => {
  const s = mk("qin");
  proclaimEmperor(s, "chu");
  resolveAllegiance(s, "punish");
  for (const c of citiesOf(s, "qin")) c.gold = 900000;
  const envoy = officersOf(s, "qin").find((o) => !o.acted);
  diplomacy(s, "gift", "qin", "chu", envoy.id, { amount: 20000 });
  assert.ok(s.states.qin.relations.chu.value > -100);
});

// ---- P3: debates (舌戰) ----
import { DEBATE_CARDS, cardBeats, debateRound, DIPLOMACY_ACTIONS as DA } from "../games/ws-diplomacy.mjs";

test("debate card cycle: 義>利>情>威>義", () => {
  assert.equal(cardBeats("yi", "li"), true);
  assert.equal(cardBeats("li", "qing"), true);
  assert.equal(cardBeats("qing", "wei"), true);
  assert.equal(cardBeats("wei", "yi"), true);
  assert.equal(cardBeats("yi", "qing"), false);
  assert.equal(Object.keys(DEBATE_CARDS).length, 4);
});

test("player envoy with debate option opens a debate; AI does not", () => {
  const s = mk("qin");
  const envoy = officersOf(s, "qin").find((o) => !o.acted);
  const res = diplomacy(s, "persuade", "qin", "wei", envoy.id, { debate: true });
  assert.ok(res.ok && res.debate, "debate opened");
  assert.ok(res.debate.foeId);
  const s2 = mk("qin");
  const e2 = officersOf(s2, "qin").find((o) => !o.acted);
  const res2 = diplomacy(s2, "persuade", "wei", "qin", e2.id, { debate: true });
  assert.ok(!res2.debate, "AI sender gets formula");
});

test("debate rounds damage resolve; traits boost; 5 rounds decide", () => {
  const s = mk("qin");
  const envoy = officersOf(s, "qin").find((o) => !o.acted);
  const { debate: db } = diplomacy(s, "persuade", "qin", "wei", envoy.id, { debate: true });
  const before = db.dResolve;
  debateRound(s, db, "yi");
  assert.ok(db.dResolve < before || db.aResolve < before);
  assert.ok(db.log.length >= 1);
  let guard = 0;
  while (!db.done && guard < 8) { debateRound(s, db, "yi"); guard++; }
  assert.ok(db.done);
  assert.ok(["envoy", "foe"].includes(db.winner));
});

test("force success/fail bypasses the roll but keeps gates", () => {
  const s = mk("qin");
  s.states.qin.relations.wei.value = 61; // affinity 81 > 80 gate ok
  const envoy = officersOf(s, "qin").find((o) => !o.acted);
  const win = diplomacy(s, "alliance", "qin", "wei", envoy.id, { force: "success" });
  assert.ok(win.ok && win.success);
  assert.equal(s.states.qin.relations.wei.alliance, true);
  const s2 = mk("qin");
  s2.states.qin.relations.wei.value = 61;
  const e2 = officersOf(s2, "qin").find((o) => !o.acted);
  const lose = diplomacy(s2, "alliance", "qin", "wei", e2.id, { force: "fail" });
  assert.ok(lose.ok && !lose.success);
  const s3 = mk("qin");
  s3.states.qin.relations.wei.value = 0; // affinity 50, gate fails
  const e3 = officersOf(s3, "qin").find((o) => !o.acted);
  const gated = diplomacy(s3, "alliance", "qin", "wei", e3.id, { force: "success" });
  assert.ok(!gated.success, "gate still applies");
});
