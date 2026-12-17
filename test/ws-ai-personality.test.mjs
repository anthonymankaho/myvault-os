import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../games/ws-engine.mjs";
import { runAiTurn } from "../games/ws-ai.mjs";
import { PERSONALITIES } from "../games/ws-data.mjs";

function diplomacyRun(seed, rulerPersonality) {
  const state = createGame("changping", "qin", "normal", seed, "baiqi");
  state.officers[state.states.qin.ruler].personality = rulerPersonality;
  for (const other of Object.values(state.states)) {
    if (other.key !== "qin" && other.key !== "zhao") other.alive = false;
  }
  const officers = Object.values(state.officers).filter((officer) => officer.state === "qin" && officer.status === "active");
  for (const officer of officers) officer.acted = true;
  const diplomat = officers.find((officer) => officer.id !== state.playerOfficerId && officer.id !== state.states.qin.ruler);
  assert.ok(diplomat, "fixture needs an AI diplomat");
  diplomat.acted = false;
  diplomat.location = null;
  diplomat.stats.cha = 95;

  const api = {
    appointOffice: () => ({ ok: false }),
    diplomacy: (action) => ({ ok: true, action }),
    setTaxRate: () => ({ ok: true }),
  };
  const actions = runAiTurn(state, "qin", api);
  return actions.filter((action) => action.includes("贈禮") || action.includes("欲結盟"));
}

test("diplomacy personalities are valid and deterministically scale AI diplomacy", () => {
  for (const profile of Object.values(PERSONALITIES)) {
    assert.ok(profile.diplomacy > 0 && profile.diplomacy <= 2);
  }

  assert.deepEqual(diplomacyRun(5101, "diplomatic"), diplomacyRun(5101, "diplomatic"));
  let diplomaticActions = 0;
  let cautiousActions = 0;
  for (let seed = 5101; seed <= 5200; seed += 1) {
    diplomaticActions += diplomacyRun(seed, "diplomatic").length;
    cautiousActions += diplomacyRun(seed, "cautious").length;
  }
  assert.ok(diplomaticActions > cautiousActions,
    `diplomatic ruler should use diplomacy more often (${diplomaticActions} <= ${cautiousActions})`);
});
