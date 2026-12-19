// Warring States — famous battlefields (名戰場).
// Hand-drawn tactical maps for well-known Warring States battles, used when a
// battle is fought at (or on the road next to) the historical site. Every
// layout is an original abstraction drawn for this game from public history
// (史記 and 水經注 descriptions); nothing is taken from any commercial game. Other battles
// keep the procedurally generated maps in ws-hexbattle.mjs.
//
// Tags:
//   史實 — the site and its terrain are well attested (location agreed on).
//   待考 — the location itself is disputed; the map follows the classical
//          description of the ground, not a surveyed site.
//
// Map legend (13 columns × 9 rows, attacker enters from the left):
//   .  plain 平原   f  forest 林   m  mountain 山地   p  pass 關隘   w  water 水
// Sieges overwrite columns ≥ 9 with the city wall, gate and fort, so only
// columns 0–8 shape a siege; field battles use the whole board.
// Columns 0–1 stay open plain so the attacker can deploy.

export const BATTLEFIELD_CHARS = { ".": "plain", f: "forest", m: "mountain", p: "pass", w: "river" };

export const BATTLEFIELDS = [
  {
    id: "changping",
    name: "長平", en: "Changping", battle: "長平之戰", battleEn: "Battle of Changping", year: "前262–前260", tag: "史實",
    note: "今山西高平一帶。趙軍沿丹水築壘堅守，秦出奇兵斷趙糧道、分割趙營。圖中丹水自北而南縱貫谷地，兩側山嶺夾峙。",
    noteEn: "Around modern Gaoping, Shanxi. Zhao dug in along the Dan River; Qin sent flying columns to cut Zhao's supply line and split its camp. Here the Dan runs north to south down a valley between two ridges.",
    source: "《史記·白起王翦列傳》",
    cities: ["changping"],
    edges: [["changping", "shangdang"], ["changping", "wuan"]],
    rows: [
      "..mmmfmmmmm..",
      "..m..f.w.fm..",
      "....f..w.....",
      "...........f.",
      "..f....w.....",
      ".......w.....",
      "...f.........",
      "..m...fw..m..",
      "..mmmmmwmmm..",
    ],
    labels: [{ c: 7, r: 4, text: "丹水" }, { c: 4, r: 0, text: "山嶺" }],
  },
  {
    id: "yique",
    name: "伊闕", en: "Yique", battle: "伊闕之戰", battleEn: "Battle of Yique", year: "前293", tag: "史實",
    note: "今河南洛陽南龍門。伊水穿香山、龍門山之間北流，兩山對峙如闕，故名。白起於此大破韓魏聯軍。圖中兩山夾一水，北岸有大道，闕口各有淺灘可渡。",
    noteEn: "Longmen, south of modern Luoyang. The Yi River flows north between Xiang Hill and Longmen Hill, which face each other like gate towers (que). Bai Qi crushed the Han–Wei army here. On the map two mountain masses pinch a river, a road runs along the north bank, and there is a ford at each mouth of the gate.",
    source: "《史記·白起王翦列傳》《水經注·伊水》",
    cities: ["luoyang"],
    edges: [["luoyang", "yiyang"]], // Qin came from Yiyang (held since 前307)
    rows: [
      "..f.mmmmm.f..",
      "...mmmmmmm...",
      "...fmmmmmf...",
      ".............",  // 北岸大道 north-bank road
      "..ww.www.ww..",
      "....p...p....",
      "...fmmmmmf...",
      "...mmmmmmm...",
      "..f.mmmmm.f..",
    ],
    labels: [{ c: 6, r: 4, text: "伊水" }, { c: 6, r: 1, text: "香山" }, { c: 6, r: 7, text: "龍門山" }],
  },
  {
    id: "yanying",
    name: "鄢郢", en: "Yan–Ying", battle: "鄢郢之戰", battleEn: "Yan–Ying campaign", year: "前279–前278", tag: "史實",
    note: "今湖北宜城至荊州一帶，江漢水網密布。白起引西山谷水（夷水）灌鄢城，次年拔楚都郢。圖中一道引水渠直指城下，南有湖沼。",
    noteEn: "From modern Yicheng to Jingzhou, Hubei, a land of rivers and marsh. Bai Qi dammed a valley stream (the Yi) and turned it on Yan, then took the Chu capital Ying the next year. On the map a straight canal points at the walls, with marshland to the south.",
    source: "《史記·白起王翦列傳》《水經注·沔水》",
    cities: ["ying"],
    edges: [["ying", "wan"]],
    rows: [
      "...f...ww....",
      "..f...www.f..",
      "..wwwwwwww...",
      ".............",
      "....f....f...",
      "..ww.....ww..",
      "..www...www..",
      "..www.f.wwf..",
      "...w....w....",
    ],
    labels: [{ c: 5, r: 2, text: "引水渠" }, { c: 3, r: 6, text: "湖沼" }],
  },
  {
    id: "handan",
    name: "邯鄲", en: "Handan", battle: "邯鄲之戰", battleEn: "Siege of Handan", year: "前259–前257", tag: "史實",
    note: "趙都，背倚太行山東麓，沁水穿城而過。秦圍邯鄲兩年不下，魏信陵君竊符、楚春申君來救而解圍。圖中西側為太行餘脈，沁水斜貫城前平野。",
    noteEn: "The Zhao capital, on the eastern foot of the Taihang Mountains, with the Qinhe, a small stream, running through it. Qin besieged it for two years and failed; Lord Xinling of Wei and Lord Chunshen of Chu relieved it. On the map the Taihang foothills lie to the west and the stream cuts across the plain before the walls.",
    source: "《史記·平原君虞卿列傳》《史記·魏公子列傳》",
    cities: ["handan"],
    edges: [["handan", "wuan"], ["handan", "ye"]],
    rows: [
      "..mmf...w....",
      "..mf...w.....",
      "..f...w..f...",
      ".............",
      "...f...w.....",
      ".......w.....",
      "..f..........",
      "..mf....w....",
      "..mmf....w...",
    ],
    labels: [{ c: 2, r: 0, text: "太行" }, { c: 7, r: 4, text: "沁水" }],
  },
  {
    id: "jimo",
    name: "即墨", en: "Jimo", battle: "即墨之戰", battleEn: "Battle of Jimo", year: "前284–前279", tag: "史實",
    note: "齊東境，近墨水，故名。樂毅破齊後田單據即墨固守，以火牛夜襲燕營，復齊七十餘城。圖中燕營列於開闊田野、草木易燃，墨水繞城有淺灘。",
    noteEn: "On Qi's eastern edge, beside the Mo River that gives the town its name. After Yue Yi overran Qi, Tian Dan held Jimo and broke the Yan camp with a night attack of fire oxen, winning back more than seventy cities. On the map the Yan camp sits on open, burnable fields and the Mo loops past the walls with fords.",
    source: "《史記·田單列傳》",
    cities: ["jimo"],
    edges: [["jimo", "linzi"]],
    rows: [
      "...f....w....",
      ".......w.....",
      "..f.f..w..f..",
      "........w....",
      "...f.f.......",
      "........w....",
      "..f.f...w....",
      ".............",
      "...f....w....",
    ],
    labels: [{ c: 8, r: 3, text: "墨水" }, { c: 3, r: 4, text: "燕營" }],
  },
  {
    id: "guiling",
    name: "桂陵", en: "Guiling", battle: "桂陵之戰", battleEn: "Battle of Guiling", year: "前354–前353", tag: "待考",
    note: "「圍魏救趙」：龐涓圍邯鄲，孫臏引齊軍直趨大梁，魏軍回救，於桂陵受截擊。地望有今河南長垣、山東菏澤諸說，待考。圖依記載作丘陵夾道、齊軍據右側高地以逸待勞。",
    noteEn: "\"Besiege Wei to save Zhao\": while Pang Juan besieged Handan, Sun Bin marched on Daliang, and the Wei army racing home was intercepted at Guiling. The site is disputed (Changyuan in Henan or Heze in Shandong). The map follows the accounts: a road between low hills, with Qi rested on the high ground to the right.",
    source: "《史記·孫子吳起列傳》、銀雀山漢簡《孫臏兵法·擒龐涓》",
    cities: [],
    edges: [["daliang", "puyang"]],
    rows: [
      "....f..mm.f..",
      "..f...mmf....",
      "......f......",
      ".............",
      "..........f..",
      ".............",
      "......f......",
      "..ww...mmf...",
      "..www.f.mm...",
    ],
    labels: [{ c: 7, r: 0, text: "丘陵" }, { c: 3, r: 8, text: "澤" }],
  },
  {
    id: "maling",
    name: "馬陵", en: "Maling", battle: "馬陵之戰", battleEn: "Battle of Maling", year: "前342–前341", tag: "待考",
    note: "孫臏減灶誘敵，龐涓追至馬陵，「道陝而旁多阻隘」，齊萬弩夾道俱發，魏軍大亂。地望有今河北大名、河南范縣、山東郯城、莘縣諸說，待考。圖作林木山坡夾一狹道。",
    noteEn: "Sun Bin shrank his camp fires to lure Pang Juan on; at Maling \"the road was narrow and flanked by obstacles\", and ten thousand Qi crossbows loosed from both sides. The site is disputed (Daming, Fanxian, Tancheng and Shenxian are all proposed). The map is a single narrow road between wooded slopes.",
    source: "《史記·孫子吳起列傳》",
    cities: [],
    edges: [["puyang", "zhaoge"], ["ye", "zhaoge"]],
    rows: [
      "..mmmmmmmmm..",
      "..mffmmmffm..",
      "...fffmfff...",
      "....f.m.f....",
      ".............",
      "....f.m.f....",
      "...fffmfff...",
      "..mffmmmffm..",
      "..mmmmmmmmm..",
    ],
    labels: [{ c: 6, r: 4, text: "馬陵道" }],
  },
];

export const BATTLEFIELD_BY_ID = Object.fromEntries(BATTLEFIELDS.map((b) => [b.id, b]));

// Decode a battlefield's rows into the board's terrain grid.
export function battlefieldGrid(bf) {
  return bf.rows.map((row) => [...row].map((ch) => BATTLEFIELD_CHARS[ch] ?? "plain"));
}

const sameEdge = ([a, b], x, y) => (a === x && b === y) || (a === y && b === x);

// The famous battlefield for a battle, or null for an ordinary generated map.
// Sieges match on the besieged city; field battles match on the road
// (the two cities the armies were marching between).
export function battlefieldFor(state, battle) {
  if (!battle) return null;
  if (battle.battlefield === false) return null; // explicit opt-out
  if (typeof battle.battlefield === "string") return BATTLEFIELD_BY_ID[battle.battlefield] ?? null;
  if (battle.cityId) return BATTLEFIELDS.find((bf) => bf.cities.includes(battle.cityId)) ?? null;
  const from = battle.army?.from, to = battle.army?.target;
  if (!from || !to) return null;
  return BATTLEFIELDS.find((bf) => bf.edges.some((e) => sameEdge(e, from, to))) ?? null;
}
