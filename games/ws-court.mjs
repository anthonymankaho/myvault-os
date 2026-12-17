// Warring States — court system: Zhou ranks (爵位), court offices (官階),
// affinity tiers (好感度), and the Son-of-Heaven commands (天子令).
// Pure logic (no DOM), unit-testable in Node. Rank bonuses apply to the RULER
// only; office bonuses apply to the office holder only. All effective stats
// are capped at 100 and recomputed from officer.baseStats (never incremental).
// Office/rank names are historical; bonus numbers are game-design estimates.

export const RANKS = {
  wang: { key: "wang", name: "王", en: "King", bonus: 10 },
  gong: { key: "gong", name: "公", en: "Duke", bonus: 7 },
  bo: { key: "bo", name: "伯", en: "Earl", bonus: 5 },
  hou: { key: "hou", name: "侯", en: "Marquis", bonus: 3 },
};
export const RANK_ORDER = ["hou", "bo", "gong", "wang"];

// Initial ranks per state (historical approximation; 楚吳越 self-styled 王).
export const INITIAL_RANKS = {
  zhou: "wang", chu: "wang", wu: "wang", yue: "wang",
  song: "gong", qin: "bo", zheng: "bo",
  qi: "hou", yan: "hou", zhao: "hou", wei: "hou", han: "hou",
  lu: "hou", wey: "hou", zhongshan: "hou", jin: "hou", chen: "hou", cai: "hou",
};

// Court offices, highest first. slots=null means unlimited. fee in gold.
export const OFFICES = [
  { key: "chancellor", name: "相國", en: "Chancellor", bonus: 10, slots: 1, fee: 5000 },
  { key: "generalissimo", name: "上將軍", en: "Generalissimo", bonus: 9, slots: 1, fee: 4500 },
  { key: "shangqing", name: "上卿", en: "Senior Minister", bonus: 8, slots: 2, fee: 4000 },
  { key: "yaqing", name: "亞卿", en: "Vice Minister", bonus: 7, slots: 2, fee: 3500 },
  { key: "qing", name: "卿", en: "Minister", bonus: 6, slots: 3, fee: 3000 },
  { key: "wudafu", name: "五大夫", en: "Grandee 5th", bonus: 5, slots: 4, fee: 2500 },
  { key: "shangdafu", name: "上大夫", en: "Senior Grand Master", bonus: 4, slots: null, fee: 2000 },
  { key: "zhongdafu", name: "中大夫", en: "Middle Grand Master", bonus: 3, slots: null, fee: 1500 },
  { key: "xiadafu", name: "下大夫", en: "Junior Grand Master", bonus: 2, slots: null, fee: 1200 },
  { key: "langzhong", name: "郎中", en: "Court Gentleman", bonus: 1, slots: null, fee: 1000 },
];
export const OFFICE_BY_KEY = Object.fromEntries(OFFICES.map((o) => [o.key, o]));

// Chu's chief minister was titled 令尹, not 相國.
export function officeName(officeKey, stateKey) {
  const spec = OFFICE_BY_KEY[officeKey];
  if (!spec) return "—";
  if (officeKey === "chancellor" && stateKey === "chu") return "令尹";
  return spec.name;
}

// Affinity: internal relation value stays -100..100; affinity is 0..100.
export function affinityOf(relation) {
  return Math.round(((relation?.value ?? 0) + 100) / 2);
}

// Tiers per user spec: 同盟>80 普通>50 險惡>30 敵對>10 ≤10=戰爭.
export function tierOf(affinity) {
  if (affinity > 80) return { key: "alliance", name: "同盟", color: "#2dd4bf" };
  if (affinity > 50) return { key: "normal", name: "普通", color: "#a0d080" };
  if (affinity > 30) return { key: "tense", name: "險惡", color: "#e6c65a" };
  if (affinity > 10) return { key: "hostile", name: "敵對", color: "#f0a060" };
  return { key: "war", name: "戰爭", color: "#e05252" };
}
// ---------------------------------------------------------------------------
// Effective stats. baseStats is the snapshot after the global +10 (data level);
// rank (ruler-only) and office (holder-only) bonuses are recomputed, never
// incremental, so dismissal restores exact base values even at the 100 cap.
// ---------------------------------------------------------------------------
import { clamp, chance } from "./ws-util.mjs";
import { log, citiesOf, officersOf, stateTotals, troopCap, TROOP_POP_RATIO } from "./ws-engine.mjs";

const capitalOf = (state, key) => citiesOf(state, key).find((c) => c.tier === "capital") ?? citiesOf(state, key)[0];

export function refreshStats(state, officer) {
  if (!officer) return;
  if (!officer.baseStats) officer.baseStats = { ...officer.stats };
  if (officer.status !== "active" || !officer.state) officer.office = null;
  const st = officer.state ? state.states[officer.state] : null;
  const rankBonus = st && st.ruler === officer.id ? (RANKS[st.rank]?.bonus ?? 0) : 0;
  const officeBonus = officer.office ? (OFFICE_BY_KEY[officer.office]?.bonus ?? 0) : 0;
  for (const k of ["lead", "war", "int", "pol", "cha"]) {
    officer.stats[k] = clamp(officer.baseStats[k] + rankBonus + officeBonus, 0, 100);
  }
}

export function appointOffice(state, officerId, officeKey) {
  const officer = state.officers[officerId];
  const spec = OFFICE_BY_KEY[officeKey];
  if (!officer || officer.status !== "active" || !officer.state) return { ok: false, reason: "武將不在職。" };
  if (!spec) return { ok: false, reason: "無效官階。" };
  if (state.states[officer.state]?.ruler === officerId) return { ok: false, reason: "君主不任官職（爵位自有加成）。" };
  if (officer.office) return { ok: false, reason: "已任官職，須先罷免。" };
  if (spec.slots != null) {
    const held = officersOf(state, officer.state).filter((o) => o.office === officeKey).length;
    if (held >= spec.slots) return { ok: false, reason: `${spec.name}名額已滿（${spec.slots}席）。` };
  }
  const cap = capitalOf(state, officer.state);
  if (!cap || cap.gold < spec.fee) return { ok: false, reason: `任官須${spec.fee}金，國都庫金不足。` };
  cap.gold -= spec.fee;
  officer.office = officeKey;
  refreshStats(state, officer);
  log(state, `${state.states[officer.state].name}任${officer.name}為${officeName(officeKey, officer.state)}（全能力+${spec.bonus}）。`, "personnel");
  return { ok: true };
}

export function dismissOffice(state, officerId) {
  const officer = state.officers[officerId];
  if (!officer?.office) return { ok: false, reason: "未任官職。" };
  const name = officeName(officer.office, officer.state);
  officer.office = null;
  refreshStats(state, officer);
  if (officer.state && state.states[officer.state]) log(state, `${state.states[officer.state].name}罷${officer.name}之${name}。`, "personnel");
  return { ok: true };
}

// Historical seeding at scenario start (no fee). Silently skips officers not
// placed in the scenario, rulers, and full slots.
export function seedCourt(state, scenario) {
  for (const [key, seeds] of Object.entries(scenario.officeSeeds ?? {})) {
    if (!state.states[key]?.alive) continue;
    for (const [officerId, officeKey] of Object.entries(seeds)) {
      const o = state.officers[officerId];
      const spec = OFFICE_BY_KEY[officeKey];
      if (!o || !spec || o.status !== "active" || o.state !== key || o.office) continue;
      if (state.states[key].ruler === officerId) continue;
      if (spec.slots != null && officersOf(state, key).filter((x) => x.office === officeKey).length >= spec.slots) continue;
      o.office = officeKey;
      refreshStats(state, o);
    }
  }
}

// ---------------------------------------------------------------------------
// 天子令 — Son-of-Heaven commands. Player-only, Zhou-only, with cooldowns.
// ---------------------------------------------------------------------------
export const ZHOU_COMMANDS = {
  publicEnemy: { name: "天子令・公敵", en: "Public Enemy", cooldown: 12, desc: "詔告天下共討之：全部勢力與目標轉為敵對開戰。" },
  enfeoff: { name: "天子令・封爵", en: "Enfeoff", cooldown: 6, desc: "冊封爵位升一級（侯→伯→公→王），其對周好感+20。" },
  tax: { name: "天子令・收稅", en: "Royal Tax", cooldown: 12, desc: "徵貢諸侯：對周好感>30者納其國都金10%，拒者（好感11–30）對周好感-5。" },
};

export function zhouCommand(state, cmd, targetKey, holderKey = state.playerState) {
  const spec = ZHOU_COMMANDS[cmd];
  if (!spec) return { ok: false, reason: "未知天子令。" };
  if (!isSonHolder(state, holderKey)) return { ok: false, reason: "天子令唯周室或稱帝之國可用。" };
  const holder = state.states[holderKey];
  if (!holder?.alive) return { ok: false, reason: "朝廷已亡。" };
  state.zhouCooldowns ??= {};
  const cdKey = `${holderKey}:${cmd}`;
  if ((state.zhouCooldowns[cdKey] ?? 0) > state.turn) return { ok: false, reason: `${spec.name}冷卻中，第${state.zhouCooldowns[cdKey]}回合後可用。` };
  const zhouCap = capitalOf(state, holderKey);

  if (cmd === "enfeoff") {
    const st = state.states[targetKey];
    if (!st?.alive || targetKey === "zhou") return { ok: false, reason: "對象不存在或已亡。" };
    const idx = RANK_ORDER.indexOf(st.rank ?? "hou");
    if (idx >= RANK_ORDER.length - 1) return { ok: false, reason: `${st.name}已爵至王，無可再封。` };
    const oldRuler = state.officers[st.ruler];
    st.rank = RANK_ORDER[idx + 1];
    refreshStats(state, oldRuler);
    const r = st.relations[holderKey];
    if (r) r.value = clamp(r.value + 20, -100, 100);
    state.zhouCooldowns[cdKey] = state.turn + spec.cooldown;
    log(state, `天子冊封${st.name}為${RANKS[st.rank].name}，${st.name}感戴${holder.name}（好感+20）。`, "diplomacy");
    return { ok: true, text: `${st.name}晉爵${RANKS[st.rank].name}。` };
  }

  if (cmd === "publicEnemy") {
    const st = state.states[targetKey];
    if (!st?.alive || targetKey === "zhou") return { ok: false, reason: "對象不存在或已亡。" };
    for (const other of Object.values(state.states)) {
      if (!other.alive || other.key === targetKey) continue;
      for (const [a, b] of [[other.key, targetKey], [targetKey, other.key]]) {
        const r = state.states[a].relations[b];
        if (!r) continue;
        r.value = -75; r.war = true; r.alliance = false; r.nap = false; r.trade = false;
      }
    }
    state.zhouCooldowns[cdKey] = state.turn + spec.cooldown;
    log(state, `天子詔曰：${st.name}不臣，天下共擊之！諸侯皆與${st.name}敵對開戰。`, "diplomacy");
    return { ok: true, text: `天下共討${st.name}。` };
  }

  if (cmd === "tax") {
    if (!zhouCap) return { ok: false, reason: "周無城邑。" };
    let collected = 0, refusers = 0;
    for (const st of Object.values(state.states)) {
      if (!st.alive || st.key === holderKey) continue;
      const r = st.relations[holderKey];
      if (!r) continue;
      const aff = affinityOf(r);
      if (aff > 30) {
        const cap = capitalOf(state, st.key);
        if (!cap) continue;
        const tribute = Math.round(cap.gold * 0.1);
        cap.gold -= tribute; zhouCap.gold += tribute; collected += tribute;
      } else if (aff > 10) {
        r.value = clamp(r.value - 5, -100, 100);
        refusers += 1;
      }
    }
    state.zhouCooldowns[cdKey] = state.turn + spec.cooldown;
    log(state, `天子收稅於諸侯，得贡金${collected}；拒貢者${refusers}國（好感-5）。`, "diplomacy");
    return { ok: true, text: `得貢金${collected}，拒貢${refusers}國。` };
  }

  return { ok: false, reason: "未知天子令。" };
}

// ---------------------------------------------------------------------------
// Command capacity (領兵上限): how many troops an officer may lead.
// Rulers by rank (王20,000 → 侯12,000); office holders by grade (相國10,000 →
// 郎中2,000); plain officers 1,000. An army's total cap = sum of its officers'.
// ---------------------------------------------------------------------------
export const RANK_CAP = { wang: 20000, gong: 16000, bo: 14000, hou: 12000 };
export const DEFAULT_CAP = 1000;
const OFFICE_CAP = {
  chancellor: 10000, generalissimo: 9000, shangqing: 8000, yaqing: 7000,
  qing: 6000, wudafu: 5000, shangdafu: 4000, zhongdafu: 3000, xiadafu: 2500, langzhong: 2000,
};

export function commandCap(state, officerId) {
  const o = state.officers[officerId];
  if (!o || o.status !== "active" || !o.state) return 0;
  const st = state.states[o.state];
  if (st?.ruler === officerId) return RANK_CAP[st.rank ?? "hou"] ?? DEFAULT_CAP;
  if (o.office) return OFFICE_CAP[o.office] ?? DEFAULT_CAP;
  return DEFAULT_CAP;
}

export function armyCap(state, officerIds) {
  return officerIds.reduce((s, id) => s + commandCap(state, id), 0);
}

// ---------------------------------------------------------------------------
// 稱帝 (Proclaim Emperor): a non-Zhou ruler at rank 王 may claim the Mandate.
// The new emperor holds the same 天子令 as Zhou. Every other state answers:
// 臣服 (vassalage + tribute) or 討伐 (stay with Zhou, affinity 0 + war).
// Zhou itself always punishes. Affinity can be rebuilt afterwards by gifts,
// enfeoffment, etc.
// ---------------------------------------------------------------------------
export function isSonHolder(state, key) {
  return key === "zhou" || !!state.states[key]?.emperor;
}

function powerOf(state, key) {
  const t = stateTotals(state, key);
  return t.troops + t.gold * 0.5 + t.cities * 5000;
}

export function applyAllegiance(state, stKey, empKey, choice) {
  const st = state.states[stKey], emp = state.states[empKey];
  if (!st?.alive || !emp?.alive) return { ok: false, reason: "對象已亡。" };
  const r = st.relations[empKey], rr = emp.relations[stKey];
  if (choice === "submit") {
    st.vassalOf = empKey;
    st.vassalSince = state.turn;
    if (r) { r.war = false; r.nap = true; r.alliance = false; r.value = clamp(r.value + 20, -100, 100); }
    if (rr) { rr.war = false; rr.nap = true; }
    log(state, `${st.name}臣服於${emp.name}，歲貢納賦。`, "diplomacy");
  } else {
    if (r) { r.value = -100; r.war = true; r.alliance = false; r.nap = false; r.trade = false; }
    if (rr) { rr.value = -100; rr.war = true; rr.alliance = false; rr.nap = false; rr.trade = false; }
    log(state, `${st.name}奉周室之詔討伐${emp.name}，兩國好感歸零、開戰！`, "diplomacy");
  }
  return { ok: true };
}

export function proclaimEmperor(state, key) {
  const st = state.states[key];
  if (!st?.alive) return { ok: false, reason: "國已亡。" };
  if (key === "zhou") return { ok: false, reason: "周本天子，無須稱帝。" };
  if (st.emperor) return { ok: false, reason: "已稱帝。" };
  if ((st.rank ?? "hou") !== "wang") return { ok: false, reason: "爵須至王方可稱帝。" };
  st.emperor = true;
  log(state, `${st.name}君${state.officers[st.ruler]?.name ?? ""}稱帝！建元改制，詔行天下。`, "diplomacy");
  state.pendingAllegiance = null;
  const pEmp = powerOf(state, key);
  for (const other of Object.values(state.states)) {
    if (!other.alive || other.key === key) continue;
    if (other.key === state.playerState) { state.pendingAllegiance = { emperor: key }; continue; }
    if (other.key === "zhou") { applyAllegiance(state, other.key, key, "punish"); continue; }
    const aff = affinityOf(other.relations[key]);
    const pers = other.personality ?? "cautious";
    const submit = aff > 50 || pEmp > 2.2 * powerOf(state, other.key) || ((pers === "cautious" || pers === "diplomatic") && chance(state, 0.35));
    applyAllegiance(state, other.key, key, submit ? "submit" : "punish");
  }
  return { ok: true };
}

export function resolveAllegiance(state, choice) {
  const p = state.pendingAllegiance;
  if (!p) return { ok: false, reason: "無待決之臣服/討伐。" };
  if (choice !== "submit" && choice !== "punish") return { ok: false, reason: "無效選擇。" };
  const res = applyAllegiance(state, state.playerState, p.emperor, choice);
  state.pendingAllegiance = null;
  return res;
}

// ---------------------------------------------------------------------------
// C1 officer career: lord-issued tasks, merit/trust, promotion by merit.
// ---------------------------------------------------------------------------
const TASK_MERIT = { develop: 40, recruit: 50, attack: 120, defend: 60, diplomacy: 70 };
export const MERIT_GRADES = [
  ["langzhong", 0], ["xiadafu", 100], ["zhongdafu", 250], ["shangdafu", 450],
  ["wudafu", 700], ["qing", 1000], ["yaqing", 1400], ["shangqing", 1900],
  ["generalissimo", 2500], ["chancellor", 3200],
];

export function careerProspect(state, officerId = state.playerOfficerId) {
  const officer = state.officers[officerId];
  if (!officer || officer.status !== "active" || !officer.state || state.states[officer.state]?.ruler === officerId) {
    return { status: "none", office: null, required: null, remaining: 0, incumbents: [] };
  }
  const current = MERIT_GRADES.findIndex(([key]) => key === officer.office);
  const earned = MERIT_GRADES.reduce((best, [, threshold], index) => officer.merit >= threshold ? index : best, -1);
  let blocked = null;
  for (let index = earned; index > current; index--) {
    const [key, required] = MERIT_GRADES[index];
    const spec = OFFICE_BY_KEY[key];
    const incumbents = officersOf(state, officer.state).filter((candidate) => candidate.office === key);
    if (spec.slots == null || incumbents.length < spec.slots) {
      return { status: "ready", office: key, required, remaining: 0, incumbents };
    }
    if (!blocked) blocked = { status: "blocked", office: key, required, remaining: 0, incumbents };
  }
  if (blocked) return blocked;
  const nextIndex = current + 1;
  if (nextIndex >= MERIT_GRADES.length) return { status: "max", office: null, required: null, remaining: 0, incumbents: [] };
  const [office, required] = MERIT_GRADES[nextIndex];
  const incumbents = officersOf(state, officer.state).filter((candidate) => candidate.office === office);
  return { status: "earning", office, required, remaining: Math.max(0, required - officer.merit), incumbents };
}

export function issueTasks(state) {
  const key = state.playerState;
  const po = state.officers[state.playerOfficerId];
  if (!po || po.status !== "active" || po.state !== key || state.states[key]?.ruler === state.playerOfficerId) return; // no serving officer or you are the lord
  state.tasks ??= [];
  const active = state.tasks.filter((t) => t.status === "active");
  const cities = citiesOf(state, key);
  if (!cities.length) return;
  const cands = [];
  const home = cities.find(c => c.id === po.location);
  const nearby = home ? [home, ...cities.filter(c => home.adjacent.includes(c.id))] : [];
  const weak = nearby.find(c => Math.min(c.agriculture, c.commerce, c.order) < 75);
  if (weak) {
    const stat = ["agriculture", "commerce", "order"].sort((a, b) => weak[a] - weak[b])[0];
    if (weak[stat] < 75) cands.push({ type: "develop", city: weak.id, stat, baseline: weak[stat], personal: 0 });
  }
  const short = nearby.find(c => c.troops < 15000 &&
    troopCap(c) - c.troops >= 5000 * (1 + 0.5 * TROOP_POP_RATIO));
  if (short) cands.push({ type: "recruit", city: short.id, amount: 5000, baseline: short.troops, personal: 0 });
  for (const c of cities) {
    const foe = c.adjacent.map((id) => state.cities[id]).find((n) => n?.active && n.state && n.state !== key && n.troops < c.troops * 0.6);
    if (foe) { cands.push({ type: "attack", target: foe.id, baseline: 0 }); break; }
  }
  const dip = Object.values(state.states).find((x) => x.alive && x.key !== key && (state.states[key].relations[x.key]?.value ?? 0) < 0);
  if (dip) cands.push({ type: "diplomacy", to: dip.key, baseline: state.states[key].relations[dip.key].value });
  const cap = cities.find((c) => c.tier === "capital") ?? cities[0];
  cands.push({ type: "defend", city: cap.id, baseline: cap.troops });
  let i = 0;
  while (active.length < 2 && i < cands.length) {
    const c = cands[i++];
    const dup = active.some((t) => t.type === c.type && (t.city === c.city || t.target === c.target || t.to === c.to));
    if (dup) continue;
    const t = { id: `task_${state.turn}_${i}`, ...c, deadline: state.turn + 6, merit: TASK_MERIT[c.type], status: "active" };
    state.tasks.push(t);
    active.push(t);
    log(state, `主公令：${taskDesc(state, t)}（限期第${t.deadline}回合，功${t.merit}）。`, "personnel");
  }
}

export function taskDesc(state, t) {
  const cn = (id) => state.cities[id]?.name ?? id;
  if (t.type === "develop") return `治${cn(t.city)}之${{ agriculture: "農", commerce: "商", order: "治安" }[t.stat]}+8`;
  if (t.type === "recruit") return `募兵於${cn(t.city)}+${t.amount}`;
  if (t.type === "attack") return `克${cn(t.target)}`;
  if (t.type === "defend") return `守${cn(t.city)}不失`;
  return `修好於${state.states[t.to]?.name ?? t.to}（好感+15）`;
}

export function creditDomestic(state, cityId, action, gain) {
  for (const t of state.tasks ?? []) {
    if (t.personal == null || t.status !== "active" || t.city !== cityId || state.turn > t.deadline) continue;
    if (t.type === "develop" && t.stat === action) t.personal = Math.min(8, t.personal + gain);
    if (t.type === "recruit" && action === "recruit") t.personal = Math.min(t.amount, t.personal + gain);
  }
}

export function taskProgress(state, t) {
  // Existing v3 orders have no counter: retain their original city-based progress.
  if (t.personal != null) return t.personal / (t.type === "develop" ? 8 : t.amount);
  if (t.type === "develop") return clamp((state.cities[t.city]?.[t.stat] ?? 0) - t.baseline, 0, 8) / 8;
  if (t.type === "recruit") return clamp((state.cities[t.city]?.troops ?? 0) - t.baseline, 0, t.amount) / t.amount;
  if (t.type === "attack") return state.cities[t.target]?.state === state.playerState ? 1 : 0;
  if (t.type === "defend") return state.cities[t.city]?.state === state.playerState ? 1 : 0;
  return clamp((state.states[state.playerState]?.relations[t.to]?.value ?? 0) - t.baseline, 0, 15) / 15;
}

export const DECLINE_COST = 4;

export function canDeclineTask(state, task) {
  const po = state.officers[state.playerOfficerId];
  return !state.outcome && po?.status === "active" && po.state === state.playerState &&
    state.states[po.state]?.ruler !== po.id && task?.status === "active" &&
    state.turn <= task.deadline && taskProgress(state, task) < 1;
}

export function declineTask(state, id) {
  const task = state.tasks?.find((t) => t.id === id);
  if (!canDeclineTask(state, task)) return false;
  const po = state.officers[state.playerOfficerId];
  const cost = Math.min(po.trust, DECLINE_COST);
  po.trust -= cost;
  state.tasks.splice(state.tasks.indexOf(task), 1);
  log(state, `拒令：${taskDesc(state, task)}。信任-${cost}。`, "personnel");
  return true;
}

export function resolveTasks(state) {
  const po = state.officers[state.playerOfficerId];
  if (!po) return;
  for (const t of state.tasks ?? []) {
    if (t.status !== "active") continue;
    if (taskProgress(state, t) >= 1) {
      t.status = "done";
      po.merit += t.merit;
      po.trust = clamp(po.trust + 6, 0, 100);
      log(state, `任務成：${taskDesc(state, t)}。功+${t.merit}、信任+6。`, "personnel");
    } else if (t.personal != null && t.type === "develop" && state.turn <= t.deadline &&
               state.cities[t.city]?.[t.stat] + 8 - t.personal > 100) {
      t.status = "cancelled";
      log(state, `城政已近上限，免令：${taskDesc(state, t)}。信任不變。`, "personnel");
    } else if (state.turn > t.deadline) {
      t.status = "failed";
      po.trust = clamp(po.trust - 8, 0, 100);
      log(state, `任務逾限：${taskDesc(state, t)}。信任-8。`, "personnel");
    }
  }
  state.tasks = (state.tasks ?? []).filter((t) => t.status === "active");
  promoteByMerit(state);
}

export function promoteByMerit(state) {
  const po = state.officers[state.playerOfficerId];
  if (!po || po.status !== "active" || !po.state) return;
  if (state.states[po.state]?.ruler === po.id) return;
  let earned = -1;
  MERIT_GRADES.forEach(([key, th], i) => { if (po.merit >= th) earned = i; });
  const cur = MERIT_GRADES.findIndex(([key]) => key === po.office);
  if (earned <= cur) return;
  for (let i = earned; i > cur; i--) {
    const key = MERIT_GRADES[i][0];
    const spec = OFFICE_BY_KEY[key];
    if (spec.slots != null && officersOf(state, po.state).filter((o) => o.office === key).length >= spec.slots) continue;
    po.office = key;
    refreshStats(state, po);
    log(state, `主公拜${po.name}為${officeName(key, po.state)}（功績${po.merit}）。`, "personnel");
    return;
  }
}
