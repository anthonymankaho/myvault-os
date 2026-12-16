import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { createBattle } from "../games/ws-battle.mjs";
import { createHexBattle, syncAggregates, unitStats, unitOfficer } from "../games/ws-hexbattle.mjs";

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
