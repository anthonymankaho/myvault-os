const API = "https://myvault-api.anthonym-354.workers.dev";
const TOKEN_KEY = "myvault_token";
const MODELS = new Set(["deepseek-flash", "deepseek-v4-pro"]);

function totals(state, key) {
  const cities = Object.values(state.cities).filter((city) => city.active && city.state === key);
  return {
    cities: cities.length,
    troops: cities.reduce((sum, city) => sum + city.troops, 0),
    gold: cities.reduce((sum, city) => sum + city.gold, 0),
    food: cities.reduce((sum, city) => sum + city.food, 0),
    lowOrder: cities.filter((city) => city.order < 45).length,
    weakDefense: cities.filter((city) => city.defense < 35).length,
  };
}

function summaryFor(state, faction) {
  const own = totals(state, faction);
  const neighbors = Object.values(state.states)
    .filter((other) => other.alive && other.key !== faction)
    .map((other) => ({
      cities: totals(state, other.key).cities,
      troops: totals(state, other.key).troops,
      relation: state.states[faction]?.relations?.[other.key]?.value ?? 0,
      atWar: state.states[faction]?.relations?.[other.key]?.war === true,
    }))
    .sort((a, b) => b.troops - a.troops)
    .slice(0, 5);
  return { own, strongestRivals: neighbors, difficulty: state.difficulty };
}

export async function requestModelObjectives(state, { fetcher = fetch, storage = globalThis.localStorage } = {}) {
  const controllers = state.factionControllers ?? {};
  const factions = Object.keys(state.states).filter((key) =>
    key !== state.playerState && state.states[key]?.alive && MODELS.has(controllers[key]),
  );
  if (!factions.length) return {};
  const token = storage?.getItem(TOKEN_KEY);
  if (!token) throw new Error("先登入 MyVault GitHub 帳戶，才能使用已設定的勢力 AI。");
  const entries = await Promise.all(factions.map(async (faction) => {
    const response = await fetcher(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        action: "game-ai",
        payload: {
          faction,
          model: controllers[faction],
          turn: state.turn,
          summary: summaryFor(state, faction),
        },
      }),
      signal: AbortSignal.timeout(25000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `勢力 AI 連線失敗（${response.status}）。`);
    if (!["develop", "defend", "expand", "diplomacy"].includes(result.objective))
      throw new Error("DeepSeek 回傳無效策略，今次回合未執行。");
    return [faction, result.objective];
  }));
  return Object.fromEntries(entries);
}
