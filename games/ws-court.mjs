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
  { key: "chancellor", name: "相國", en: "Chancellor", bonus: 10, slots: 1, fee: 500 },
  { key: "generalissimo", name: "上將軍", en: "Generalissimo", bonus: 9, slots: 1, fee: 450 },
  { key: "shangqing", name: "上卿", en: "Senior Minister", bonus: 8, slots: 2, fee: 400 },
  { key: "yaqing", name: "亞卿", en: "Vice Minister", bonus: 7, slots: 2, fee: 350 },
  { key: "qing", name: "卿", en: "Minister", bonus: 6, slots: 3, fee: 300 },
  { key: "wudafu", name: "五大夫", en: "Grandee 5th", bonus: 5, slots: 4, fee: 250 },
  { key: "shangdafu", name: "上大夫", en: "Senior Grand Master", bonus: 4, slots: null, fee: 200 },
  { key: "zhongdafu", name: "中大夫", en: "Middle Grand Master", bonus: 3, slots: null, fee: 150 },
  { key: "xiadafu", name: "下大夫", en: "Junior Grand Master", bonus: 2, slots: null, fee: 120 },
  { key: "langzhong", name: "郎中", en: "Court Gentleman", bonus: 1, slots: null, fee: 100 },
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