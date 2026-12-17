// Reproducible C5 balance sample for the Warring States career loop.
// Run from the repository root: node tools/ws-balance-sim.mjs
import { createGame, develop, endTurn, startPlayerPhase, transferOfficer } from "../games/ws-engine.mjs";
import { battleRound, autoTactic, finalizeBattle } from "../games/ws-battle.mjs";
import { taskProgress } from "../games/ws-court.mjs";

const scenarios = [
  { id: "changping", state: "qin", officer: "baiqi" },
  { id: "shangyang", state: "qin", officer: "shangyang" },
  { id: "poqi", state: "yan", officer: "yueyi" },
];
const seeds = [4101, 4102, 4103, 4104, 4105];
const maxTurns = 30;

function citiesOf(state, key) {
  return Object.values(state.cities).filter((city) => city.active && city.state === key);
}

function runPolicy(state) {
  const officer = state.officers[state.playerOfficerId];
  if (!officer || officer.status !== "active" || officer.state !== state.playerState || officer.acted || officer.wounded > 0) return "wait";
  const task = (state.tasks ?? []).find((item) => item.status === "active" && item.personal != null && item.deadline >= state.turn && ["develop", "recruit"].includes(item.type));
  if (!task) return "wait";
  if (officer.location !== task.city) {
    const from = state.cities[officer.location];
    const to = state.cities[task.city];
    if (from?.adjacent.includes(task.city) && to?.state === officer.state) {
      const moved = transferOfficer(state, officer.id, task.city);
      if (moved.ok) return "transfer";
    }
    return "wait";
  }
  const action = task.type === "recruit" ? "recruit" : task.stat === "order" ? "relief" : task.stat;
  const result = develop(state, task.city, action, officer.id);
  return result.ok ? action : "wait";
}

function resolveBattles(state, battles) {
  for (const battle of battles ?? []) {
    let guard = 0;
    while (!battle.concluded && guard++ < 80) {
      battleRound(state, battle, autoTactic(state, battle, "attacker"));
    }
    if (!battle.concluded) throw new Error(`Battle did not conclude: ${battle.id ?? battle.kind}`);
    finalizeBattle(state, battle);
  }
}

function campaign(scenario, seed) {
  const state = createGame(scenario.id, scenario.state, "normal", seed, scenario.officer);
  const initialOffice = state.officers[scenario.officer]?.office ?? null;
  const actions = [];
  const aiCounts = [];
  const cityCounts = [];
  let firstPromotionTurn = null;
  let previousOffice = state.officers[scenario.officer]?.office ?? null;
  let capturedTurns = 0;
  let taskCompletions = 0;
  let taskExpiries = 0;
  for (let i = 0; i < maxTurns && !state.outcome; i += 1) {
    actions.push(runPolicy(state));
    const tasksBeforeTurn = (state.tasks ?? []).filter((task) => task.status === "active").map((task) => ({
      id: task.id,
      complete: taskProgress(state, task) >= 1,
      expired: state.turn > task.deadline,
    }));
    const report = endTurn(state);
    const activeTaskIds = new Set((state.tasks ?? []).filter((task) => task.status === "active").map((task) => task.id));
    for (const task of tasksBeforeTurn) {
      if (activeTaskIds.has(task.id)) continue;
      if (task.complete) taskCompletions += 1;
      else if (task.expired) taskExpiries += 1;
    }
    aiCounts.push(report.aiActions.length);
    resolveBattles(state, report.pendingBattles);
    startPlayerPhase(state);
    const officer = state.officers[scenario.officer];
    if (officer?.status === "captured") capturedTurns += 1;
    if (!firstPromotionTurn && officer?.office && officer.office !== previousOffice) firstPromotionTurn = state.turn;
    if (officer?.office) previousOffice = officer.office;
    cityCounts.push(citiesOf(state, scenario.state).length);
  }
  const officer = state.officers[scenario.officer];
  return {
    scenario: scenario.id,
    state: scenario.state,
    officer: scenario.officer,
    seed,
    turns: actions.length,
    initialOffice,
    finalOffice: officer?.office ?? null,
    taskCompletions,
    taskExpiries,
    firstPromotionTurn,
    finalMerit: officer?.merit ?? null,
    finalTrust: officer?.trust ?? null,
    capturedTurns,
    finalOfficerStatus: officer?.status ?? "missing",
    outcome: state.outcome?.result ?? "ongoing",
    aiActionsPerTurn: aiCounts,
    meanAiActions: Number((aiCounts.reduce((a, b) => a + b, 0) / Math.max(1, aiCounts.length)).toFixed(2)),
    finalOwnedCities: citiesOf(state, scenario.state).length,
    ownedCitiesPerTurn: cityCounts,
    policyActions: actions,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Number(((sorted[middle - 1] + sorted[middle]) / 2).toFixed(1));
}

function range(values) {
  const finite = values.filter(Number.isFinite);
  return finite.length ? `${Math.min(...finite)}–${Math.max(...finite)}` : "none";
}

const rows = scenarios.flatMap((scenario) => seeds.map((seed) => campaign(scenario, seed)));
const summary = scenarios.map((scenario) => {
  const group = rows.filter((row) => row.scenario === scenario.id);
  return {
    scenario: scenario.id,
    preappointedCampaigns: group.filter((row) => row.initialOffice).length,
    completedMedian: median(group.map((row) => row.taskCompletions)),
    completedRange: range(group.map((row) => row.taskCompletions)),
    expiredMedian: median(group.map((row) => row.taskExpiries)),
    expiredRange: range(group.map((row) => row.taskExpiries)),
    promotionTurns: group.map((row) => row.firstPromotionTurn).filter(Number.isFinite),
    finalMeritMedian: median(group.map((row) => row.finalMerit)),
    meritRange: range(group.map((row) => row.finalMerit)),
    finalTrustMedian: median(group.map((row) => row.finalTrust)),
    trustRange: range(group.map((row) => row.finalTrust)),
    capturedCampaigns: group.filter((row) => row.capturedTurns > 0).length,
    meanAiActionsMedian: median(group.map((row) => row.meanAiActions)),
    survivingCitiesRange: range(group.map((row) => row.finalOwnedCities)),
  };
});

process.stdout.write(`${JSON.stringify({ config: { seeds, maxTurns, difficulty: "normal", policy: "complete reachable personal develop/recruit task; transfer one adjacent friendly city when required; otherwise wait" }, summary, campaigns: rows }, null, 2)}\n`);
