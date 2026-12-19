// Warring States — UI layer. Renders entirely from Game State (single source of
// truth). No game logic here: every action calls the engine, then re-renders.

import { STATES, CITY_BY_ID, OFFICER_BY_ID, TERRAIN_LABELS, TRAITS, POSITIONS, TROOP_TYPES } from "./ws-data.mjs";
import { SCENARIOS, SCENARIO_BY_ID } from "./ws-scenarios.mjs";
import {
  createGame, develop, DOMESTIC, search, recruitOfficer, reward, transferOfficer, resignOfficer, defectOfficer,
  appointGovernor, assignPosition, moveArmy, transport, attack, stratagem, STRATAGEMS,
  diplomacy, endTurn, startPlayerPhase, citiesOf, officersOf, officersInCity,
  activeOfficersInCity, freeOfficersInCity, stateTotals, troopCap, TROOP_POP_RATIO,
  DIFFICULTIES, TAX_RATES, isPlayer, compTotal, compAttack, compDefense,
} from "./ws-engine.mjs";
import { DIPLOMACY_ACTIONS, DEBATE_CARDS, debateRound } from "./ws-diplomacy.mjs";
import { RANKS, OFFICES, OFFICE_BY_KEY, officeName, affinityOf, tierOf, appointOffice, dismissOffice, zhouCommand, ZHOU_COMMANDS, careerProspect } from "./ws-court.mjs";
import { battleRound, autoTactic, finalizeBattle, ATTACK_TACTICS, DEFEND_TACTICS } from "./ws-battle.mjs";
import { BATTLEFIELD_BY_ID } from "./ws-battlefields.mjs";
import { createHexBattle, hexReachable, hexAttackTargets, hexMove, hexAttack, hexEndPlayerPhase, gridPixel, gridDist, GRID_COLS, GRID_ROWS, GRID_CELL_SIZE, GRID_MARGIN, TERRAIN_HEX_LABEL, checkConclusion, councilDeploy, councilStart, COUNCIL_ZONES, POLICIES, startDuel, duelRound, finishDuel, DUEL_STANCES, hexHide, unitStats, HEX_TACTICS, hexTacticOptions, hexStratagem, hexStratagemList, stratagemTargets, hexRetreatUnit, retreatZoneOk, wallTotals, estimateDamage, BATTLE_STRATAGEMS, counterNote, STATUS_LABELS, autoPlayHexBattle } from "./ws-hexbattle.mjs";
import { WEATHER_RULES, stratagemChance } from "./ws-battle-rules.mjs";
import { commandCap, armyCap, RANK_CAP, proclaimEmperor, resolveAllegiance, isSonHolder, taskDesc, taskProgress, canDeclineTask, declineTask, DECLINE_COST, MERIT_GRADES } from "./ws-court.mjs";
import { checkBattleEvents } from "./ws-events.mjs";
import { SaveManager, localStorageAdapter } from "./ws-save.mjs";
import { formatNumber, yearLabel, MONTH_LABELS, SEASON_OF_MONTH, SEASON_LABELS, clamp } from "./ws-util.mjs";
import { requestModelObjectives } from "./ws-model-ai.mjs";

const app = document.getElementById("app");
const saves = new SaveManager(localStorageAdapter());
const ui = {
  screen: "title", state: null, selectedCity: null, tab: "city",
  scenario: "changping", playerState: "qin", difficulty: "normal", officerPick: null, factionControllers: {},
  officerSort: { key: "lead", dir: -1 }, modal: null, battle: null, debate: null,
  fullscreen: false, hex: null,
  mapZoom: 1, mapCenter: { x: 510, y: 290 },
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OFFICER_PORTRAITS = new Set(["baiqi", "shangyang", "yueyi", "king_xiao", "ganlong", "duzhi", "gongsunjia", "zhaoliang", "king_huiwen", "zhangyi", "gongsunyan", "suqin", "simacuo", "shuliji", "ganmao", "wanghe", "wangling", "wangjian", "wangben", "mengao", "huanyi", "lixin", "mengwu", "lisi", "weiliao", "yingzheng", "zhaogao", "laoai", "zhengguo", "marquis_cheng", "king_wuling", "feiyi", "king_xiaocheng", "lianpo", "zhaokuo", "pingyuanjun", "linxiangru", "limu", "zouyan", "king_wei_qi", "zouji", "tianji", "sunbin", "chunyukun", "tianying", "king_zhaoxiang", "fanju", "yangduanhe", "neishiteng", "qianghui", "fengting", "yuesheng", "zhaobao", "simashang", "guokai", "yanju", "king_qian", "king_xuan_qi", "kuangzhang", "mengchangjun", "mengke", "king_min_qi", "tiandan", "luzhonglian", "king_xiang_qi", "king_jian_qi", "housheng", "king_xuan_chu", "zhaoxixu", "jingshe", "king_huai", "quyuan", "zhaoyangchu", "king_kaolie", "chunshenjun", "jingyang", "zhuangxin", "king_you", "xiangyan", "liyuan", "king_zhao_chu", "nangwa", "shenyinshu", "wenzi", "fanli", "king_yunchang", "goujian", "king_hui_wei", "pangjuan", "gongziang", "longjia", "huishi", "king_xiang_wei", "king_anxi", "xinlingjun", "jinbi", "xujia", "king_jingmin", "marquis_zhao_han", "shenbuhai", "king_xuanhui", "gongzhong", "king_huanhui", "baoyuan", "zhangping", "king_an", "hanfei", "duke_wen_yan", "king_kuai", "zizhi", "shibei", "king_wucheng", "yuejian", "juxin", "lifu", "king_xi", "taizidan", "juwu", "jingke", "qinwuyang", "lord_ticheng", "king_yan_song", "zhuangzi", "duke_kang_lu", "duke_ping_lu", "duke_qing_lu", "marquis_cheng_wey", "lord_ping_wey", "lord_huai_wey", "lord_yuan_wey", "king_cuo", "king_wuqiang", "king_xian_zhou", "king_shenjing_zhou", "king_nan_zhou", "duke_ding_jin", "zhaoyang", "weishu", "weichi", "hanbuqi", "xunliang", "fanjishe", "duke_jing_qi", "yanying", "tianqi", "duke_ai_qin", "duke_ping_yan", "duke_ding_lu", "confucius", "jisunsi", "duke_jing_song", "duke_ling_wey", "quboyu", "duke_xian_zheng", "youji", "duke_hui_chen", "cai_zhao", "king_jing_zhou", "king_helu", "wuzixu", "sunwu", "boqi", "marquis_su_zhao", "king_wei_chu", "king_yi_yan", "king_qingxiang_chu", "king_huiwen_zhao", "king_zhao_wei", "king_xiaowen_qin", "king_zhuangxiang_qin", "king_daoxiang_zhao", "king_xiao_yan", "king_fuchu", "king_jia_wei", "zhongshan_jun", "zhiluo", "shiyang", "donganyu", "douchou", "simarangju", "baoguo", "guoxia", "gaozhang", "liangqiuju", "shenbaoxu", "zixi", "ziqi", "douxin", "wangsunyouyu", "zhongjian", "zipu", "zihu", "fuchai", "wangsunluo", "beili", "jiran", "kucheng", "gaoru", "mengsunheji", "shusunzhouchou", "yanghu", "gongshanbuniu", "zilu", "leqi", "ledaxin", "zhongji", "kongyu", "beigongxi", "gongshuxu", "shiqiu", "mizixia", "handa", "sichuan", "guocan", "yuanpo", "gongsunchen", "gongsunxing", "liujuan", "shanqi", "changhong", "gongziqian", "jingjian", "shijiao", "tianxu", "tanzi", "qianfu", "zhongshou", "tianpan", "duanganpeng", "jiangyi", "zhouhou", "dawuwu", "gongziexie", "lumaoshou", "simaxi", "zhujiu", "xiyoujun", "dongyoujun", "yanlv", "gongyixiu", "gongsunmimou", "jingcui", "zhouxiao", "gongshuhan", "guowei", "weiran", "xuantaihou", "wangji", "zhenganping", "mengao2", "chulong", "yuqing", "louhuan", "pangnuan", "diaobo", "junwanghou", "zhuangqiao", "zhuhai", "houying", "mangmao", "qingqin", "hanmin", "lvbuwei", "wangwan", "fengjie", "yaojia", "mengtian", "mengyi", "zhaojia", "fanzeng", "xiangliang", "duanganchong", "gaojianli", "tianguang", "fanyuqi", "zhangliang", "jitan", "nvshuqi", "shunhua", "fuxi", "youwuxu", "yikuan", "xianzhang", "lupugui", "zilv", "lanyinwei", "douhuai", "shenzhuliang", "wangsunyu", "guanshefu", "yixiang", "yihe", "jizha", "xumenchao", "xucheng", "wangzidi", "yeyong", "futong", "zhujiying", "linggufu", "ranqiu", "ranyong", "zaiyu", "zigong", "yanhui", "gonglianchufu", "houfan", "huangyuan", "xiangchao", "lehun", "bianang", "nanzi", "beigongjie", "dengxi", "pichen", "gongsunhuo", "gongjiangong", "ganhuangong", "yinwengong", "shaozhuanggong", "wangzichao", "shuzhangcao", "shuzhanggai", "pangcong", "zhucang", "tangmie", "zhaoyu", "zhaoju", "hanju", "qinkai", "xuejuzhou", "daiyingzhi", "siqu", "lezhengzi", "xiangshou", "gongsunshi", "weizhang", "chenzhen", "jingque", "yanchu", "wangdou", "lidui", "gongzicheng", "taiziping", "zhangqian", "miRong", "gongzishi", "gongzikui", "caize", "maosui", "gongsunlong", "liangyi", "litan", "yongmenzhou", "zhuying", "tangju", "dunruo", "weilin", "changpingjun", "changwenjun", "xinsheng", "liyou", "jingju", "xiangbo", "xiangzhuang", "chenying", "tiandan2", "tianrong", "tianheng", "xiafu", "songyi", "weijunjiao", "ganjiang", "moye", "ouyezi", "fenghuzi", "xuezhu", "yuenv", "chenyin", "huanshanv", "yuzhangren", "donggaogong", "huangfune", "mengying", "youmeng", "yihuan", "qiuhu", "qiliangqi", "xiangao", "zhuzhiwu", "guiguzi", "yangzhu", "gaozi", "xunzi", "songyu", "tangle", "jingcha", "fengxuan", "jimingke", "goudaoke", "xufu", "lusheng", "houshengfs", "king_zhao_yan", "king_hui_yan", "king_li_han", "lord_si_wey", "zhaoshe", "duke_min_lu"]);
function portraitMarkup(officerId, name, size = "") {
  const initials = Array.from(name ?? "?").slice(0, 2).join("");
  const file = OFFICER_PORTRAITS.has(officerId) ? `${officerId}.webp` : null;
  return `<span class="officer-portrait ${size}" aria-hidden="true"><span class="portrait-fallback">${esc(initials)}</span>${file ? `<img data-officer-portrait src="./portraits/${file}" alt="" loading="lazy">` : ""}</span>`;
}
function wirePortraits(root) {
  root.querySelectorAll("img[data-officer-portrait]").forEach((image) => {
    const showImage = () => image.closest(".officer-portrait")?.classList.add("has-image");
    image.addEventListener("load", showImage, { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    if (image.complete && image.naturalWidth > 0) showImage();
  });
}
function officerChoices() {
  const sc = SCENARIO_BY_ID[ui.scenario];
  const ids = [sc.rulers[ui.playerState]];
  for (const [oid, city] of sc.placements) {
    if (sc.ownership[city] === ui.playerState && !ids.includes(oid)) ids.push(oid);
  }
  return ids.filter((id) => OFFICER_BY_ID[id]);
}
const fmt = formatNumber;
// Compact troop count: 850, 1.2k, 18k (never rounds a small force down to 0k).
const kfmt = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(Math.round(n)));
const stateColor = (key) => STATES[key]?.color ?? "#888";
const stateName = (key) => STATES[key]?.name ?? "—";

function compSummary(comp) {
  if (!comp) return "—";
  const parts = Object.entries(comp).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${TROOP_TYPES[k]?.name ?? k}${kfmt(v)}`);
  return parts.join("・") || "無";
}

function toast(msg) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function postFullscreen(active) {
  ui.fullscreen = active;
  try { window.parent.postMessage({ type: "myvault-warring-states", action: "fullscreen", active }, window.location.origin); } catch {}
}

// ---- Sound hooks (procedural WebAudio, no external assets) ----
let audioCtx = null, soundOn = true;
function beep(freq = 440, dur = 0.09, type = "sine", gain = 0.04) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = gain;
    o.connect(g); g.connect(audioCtx.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.stop(audioCtx.currentTime + dur);
  } catch { /* audio unavailable */ }
}

// ---------------------------------------------------------------------------
// Rendering root
// ---------------------------------------------------------------------------
function render() {
  if (ui.screen === "title") renderTitle();
  else if (ui.screen === "game") renderGame();
  else if (ui.screen === "outcome") renderOutcome();
  renderModal();
}

// ---- Title / new game ----
function renderTitle() {
  const sc = SCENARIO_BY_ID[ui.scenario];
  if (!sc.states.includes(ui.playerState)) ui.playerState = sc.states[0];
  for (const key of sc.states) {
    if (!ui.factionControllers[key]) ui.factionControllers[key] = key === ui.playerState ? "player" : "local";
  }
  for (const key of sc.states) {
    if (key !== ui.playerState && ui.factionControllers[key] === "player") ui.factionControllers[key] = "local";
  }
  ui.factionControllers[ui.playerState] = "player";
  const autoMeta = saves.list().find((s) => s.slot === "auto")?.meta;
  app.innerHTML = `
    <div class="title-screen">
      <div class="title-hero">
        <h1>春秋戰國</h1>
        <div class="sub">SPRING &amp; AUTUMN · WARRING STATES</div>
        <div class="tag">原創歷史戰略模擬 · ターン制grand strategy。研究 KOEI《三國志VI》之策略哲學而重新設計，不使用其任何受版權保護內容。史料分級：史實／演義（《東周列國志》）／待考。能力值為遊戲設計估值，地圖為示意戰略圖。</div>
      </div>
      <div class="setup">
        <div class="setup-section">
          <h3>一・擇劇本 Select Scenario</h3>
          <div class="scenario-grid">
            ${SCENARIOS.map((s) => `
              <button class="scenario-card ${s.id === ui.scenario ? "sel" : ""}" data-scenario="${s.id}">
                <div class="yr">${yearLabel(s.year)}</div>
                <div class="nm">${esc(s.name)}</div>
                <div class="en">${esc(s.en)}</div>
              </button>`).join("")}
          </div>
          <div class="intro-box">${esc(sc.intro)}</div>
        </div>
        <div class="setup-section">
          <h3>二・設定各國控制者 Faction Controllers</h3>
          <div class="faction-controller-list">
            ${sc.states.map((key) => `<label class="faction-controller-row" style="--faction:${stateColor(key)}"><span class="faction-controller-name">${esc(stateName(key))}</span><select data-faction-controller="${key}" aria-label="${esc(stateName(key))} 控制者"><option value="player" ${ui.factionControllers[key] === "player" ? "selected" : ""}>玩家 Player</option><option value="local" ${ui.factionControllers[key] === "local" ? "selected" : ""}>本機策略 AI</option><option value="deepseek-flash" ${ui.factionControllers[key] === "deepseek-flash" ? "selected" : ""}>DeepSeek Flash</option><option value="deepseek-v4-pro" ${ui.factionControllers[key] === "deepseek-v4-pro" ? "selected" : ""}>DeepSeek V4 Pro</option></select></label>`).join("")}
          </div>
          <div class="hint" style="margin-top:10px">只選一國為玩家，其餘各國可獨立選策略 AI 或 DeepSeek 模型。DeepSeek 每回合先選擇該國策略方向，再由遊戲規則執行安全、合法的行動；API Key 保存在 Worker，不放入遊戲或存檔。每個 DeepSeek 勢力每回合各呼叫一次；若其中一國連線失敗，本回合不會推進，但已成功的 API 呼叫仍可能計費。</div>
          <div class="hint" style="margin-top:6px">玩家勢力：${esc(STATES[ui.playerState]?.desc ?? "")}</div>
        </div>
        <div class="setup-section">
          <h3>三・擇武將 Select Officer（仕官視角：你扮一名武將，主公之國由AI運行）</h3>
          <select id="off-pick">${officerChoices().map((id) => `<option value="${id}" ${id === (ui.officerPick ?? sc.rulers[ui.playerState]) ? "selected" : ""}>${esc(OFFICER_BY_ID[id]?.name ?? id)}${id === sc.rulers[ui.playerState] ? "（君主）" : ""}</option>`).join("")}</select>
          <div class="hint" style="margin-top:8px">預設君主。選其他武將=仕官循環：主公下任務、功績升官、信任決定賞罰；身死或被俘=仕途終結。</div>
        </div>
        <div class="setup-section">
          <h3>四・難度 Difficulty</h3>
          <div class="diff-row">
            ${Object.entries(DIFFICULTIES).map(([k, d]) => `<button class="btn ${k === ui.difficulty ? "sel" : ""}" data-diff="${k}">${d.name} ${d.en}</button>`).join("")}
          </div>
        </div>
        <div class="start-row">
          <button class="btn btn-primary" id="start-game" style="padding:12px 36px;font-size:16px">開新遊戲 New Game ▶</button>
          ${autoMeta ? `<button class="btn" id="continue-auto">繼續自動存檔（${esc(autoMeta.name)}・第${autoMeta.turn}回合）</button>` : ""}
          <button class="btn" id="title-load">讀取存檔 Load</button>
          <button class="btn btn-ghost" id="title-help">說明 Help</button>
        </div>
      </div>
    </div>`;
  app.querySelectorAll("[data-scenario]").forEach((b) => b.addEventListener("click", () => {
    ui.scenario = b.dataset.scenario;
    const s = SCENARIO_BY_ID[ui.scenario];
    if (!s.states.includes(ui.playerState)) ui.playerState = s.states[0];
    ui.factionControllers = Object.fromEntries(s.states.map((key) => [key, key === ui.playerState ? "player" : "local"]));
    ui.officerPick = null;
    render();
  }));
  app.querySelectorAll("[data-faction-controller]").forEach((select) => select.addEventListener("change", () => {
    const key = select.dataset.factionController;
    const value = select.value;
    if (value === "player") {
      if (ui.playerState !== key) ui.factionControllers[ui.playerState] = "local";
      ui.playerState = key;
      ui.officerPick = null;
    } else if (key === ui.playerState) {
      toast("請至少保留一個玩家勢力。");
      render();
      return;
    }
    ui.factionControllers[key] = value;
    render();
  }));
  app.querySelectorAll("[data-diff]").forEach((b) => b.addEventListener("click", () => { ui.difficulty = b.dataset.diff; render(); }));
  app.querySelector("#off-pick")?.addEventListener("change", (e) => { ui.officerPick = e.target.value; });
  app.querySelector("#start-game").addEventListener("click", () => {
    ui.state = createGame(ui.scenario, ui.playerState, ui.difficulty, undefined, ui.officerPick ?? undefined);
    ui.state.factionControllers = { ...ui.factionControllers };
    ui.selectedCity = citiesOf(ui.state, ui.playerState).find((c) => c.tier === "capital")?.id ?? citiesOf(ui.state, ui.playerState)[0]?.id;
    ui.screen = "game"; ui.tab = "city";
    saves.autosave(ui.state);
    render();
  });
  app.querySelector("#continue-auto")?.addEventListener("click", () => {
    try { ui.state = saves.load("auto"); ui.screen = ui.state.outcome ? "outcome" : "game"; ui.selectedCity = citiesOf(ui.state, ui.playerState = ui.state.playerState)[0]?.id; render(); }
    catch (e) { toast(e.message); }
  });
  app.querySelector("#title-load").addEventListener("click", () => openSaveLoad("load"));
  app.querySelector("#title-help").addEventListener("click", () => openHelp());
}

// ---- Main game ----
function renderGame() {
  const s = ui.state;
  const st = s.states[s.playerState];
  const totals = stateTotals(s, s.playerState);
  app.innerHTML = `
    <div class="game">
      <div class="topbar">
        <div class="seal" style="color:${st.color}">${st.name}</div>
        <div class="clock">${yearLabel(s.year)}${MONTH_LABELS[s.month - 1]}<small>${SEASON_LABELS[SEASON_OF_MONTH[s.month - 1]]}・第${s.turn}回合・${esc(SCENARIO_BY_ID[s.scenarioId].name)}</small></div>
        <div class="resources">
          <div class="res"><b style="color:#e6c65a">${fmt(totals.gold)}</b><small>金 GOLD</small></div>
          <div class="res"><b style="color:#a0d080">${fmt(totals.food)}</b><small>糧 FOOD</small></div>
          <div class="res"><b style="color:#f0a0a0">${fmt(totals.troops)}</b><small>兵 TROOPS</small></div>
          <div class="res"><b>${totals.cities}</b><small>城 CITIES</small></div>
          <div class="res"><b>${totals.officers}</b><small>將 OFFICERS</small></div>
        </div>
        <div class="spacer"></div>
        <div class="actions">
          <button class="btn btn-sm" id="tb-save">保存</button>
          <button class="btn btn-sm" id="tb-load">讀取</button>
          <button class="btn btn-sm" id="tb-sound" title="音效開關">${soundOn ? "🔊" : "🔇"}</button>
          <button class="btn btn-sm" id="tb-help">說明</button>
          <button class="btn btn-sm" id="tb-fullscreen">${ui.fullscreen ? "離開全螢幕" : "全螢幕"}</button>
          <button class="btn btn-sm btn-ghost" id="tb-title">主選單</button>
          <button class="btn btn-primary" id="tb-endturn">結束回合 ▶</button>
        </div>
      </div>
      <div class="main">
        <div class="map-wrap" id="map-wrap">${renderMap(s)}<div class="map-hint">點選城市以管理 · 地形底圖：山脈・江河・林地・關隘 · 象牙色曲線＝道路（虛線＝山道）· 整塊填色＝勢力範圍（黑線＝國界）</div></div>
        <div class="side">
          <div class="tabs">
            ${[["career", "仕官"], ["city", "城市"], ["officers", "武將"], ["military", "軍事"], ["diplomacy", "外交"], ["intel", "情報"], ["log", "事件"]].map(([k, label]) => `<button class="tab ${ui.tab === k ? "sel" : ""}" data-tab="${k}">${label}</button>`).join("")}
          </div>
          <div class="panel" id="panel">${renderPanel(s)}</div>
        </div>
      </div>
    </div>
    <button class="btn btn-sm fullscreen-btn" id="fs-corner" title="全螢幕">⛶</button>`;
  wireTopbar();
  wireMap();
  wireTabs();
  wirePanel();
  app.querySelector("#fs-corner").addEventListener("click", () => postFullscreen(!ui.fullscreen));
}

function wireTopbar() {
  app.querySelector("#tb-save").addEventListener("click", () => openSaveLoad("save"));
  app.querySelector("#tb-load").addEventListener("click", () => openSaveLoad("load"));
  app.querySelector("#tb-sound").addEventListener("click", (e) => { soundOn = !soundOn; e.currentTarget.textContent = soundOn ? "🔊" : "🔇"; if (soundOn) beep(660); });
  app.querySelector("#tb-help").addEventListener("click", () => openHelp());
  app.querySelector("#tb-fullscreen").addEventListener("click", () => postFullscreen(!ui.fullscreen));
  app.querySelector("#tb-title").addEventListener("click", () => { saves.autosave(ui.state); ui.screen = "title"; render(); });
  app.querySelector("#tb-endturn").addEventListener("click", doEndTurn);
  app.querySelectorAll("[data-decline]").forEach((b) => b.addEventListener("click", () => {
    const s = ui.state;
    const task = s.tasks.find((t) => t.id === b.dataset.decline);
    if (!canDeclineTask(s, task)) return;
    const trust = s.officers[s.playerOfficerId].trust;
    openModal("拒絕主公任務？", `<p>${esc(taskDesc(s, task))}</p><p>信任 ${trust} → ${Math.max(0, trust - DECLINE_COST)}。不獲功績，不消耗行動。主公日後可能再次下令。</p>`,
      '<button class="btn" id="modal-cancel">取消</button><button class="btn" id="confirm-decline">確認拒令</button>');
    document.querySelector("#confirm-decline").addEventListener("click", () => {
      closeModal();
      if (declineTask(s, task.id)) render();
    });
  }));
}

function wireTabs() {
  app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { ui.tab = b.dataset.tab; render(); }));
}

// ---- Map (SVG) ----
// Coastline with real-geography features: Liaodong peninsula, Bohai bay
// indent, Shandong peninsula, Yangtze estuary, Hangzhou bay. Shared by the
// base map and the land clip that keeps territory fills off the sea.
const COAST = "M862,0 L856,34 L848,62 L836,92 L818,112 L800,104 L786,80 L764,58 L726,58 L694,76 L668,102 L650,132 L646,156 L658,180 L692,190 L734,184 L772,192 L800,212 L786,234 L752,246 L716,252 L702,272 L708,300 L718,328 L732,354 L756,374 L780,386 L768,402 L784,418 L792,436 L802,462 L816,504 L830,560 L842,622 L852,700 L920,700 L920,0 Z";
const MAP_BBOX = [{ x: 110, y: 30 }, { x: 910, y: 30 }, { x: 910, y: 550 }, { x: 110, y: 550 }];
// Irregular land silhouette: jagged west/north/south limits + the coastline as
// the east border, so bloc fills end in a natural landmass edge, not a box.
const LAND = "M862,0 L856,34 L848,62 L836,92 L818,112 L800,104 L786,80 L764,58 L726,58 L694,76 L668,102 L650,132 L646,156 L658,180 L692,190 L734,184 L772,192 L800,212 L786,234 L752,246 L716,252 L702,272 L708,300 L718,328 L732,354 L756,374 L780,386 L768,402 L784,418 L792,436 L802,462 L816,504 L824,540 L800,548 L760,540 L720,550 L680,542 L640,552 L600,544 L560,552 L520,542 L480,550 L440,542 L400,552 L360,544 L320,552 L280,542 L240,550 L200,542 L160,534 L128,520 L118,470 L126,420 L114,370 L124,320 L116,270 L126,220 L118,170 L130,120 L150,80 L210,58 L280,46 L360,40 L430,50 L500,40 L560,46 L620,40 L700,44 L760,50 L820,44 Z";

// Voronoi cell of city c against every other active city: intersect the map
// box with the half-planes closer to c. Cells of one state tile into a single
// contiguous region (RTK8-style bloc fill), borders fall on city bisectors.
function clipHalfPlane(poly, c, o) {
  const dx = o.x - c.x, dy = o.y - c.y;
  const mx = (c.x + o.x) / 2, my = (c.y + o.y) / 2;
  const side = (p) => (p.x - mx) * dx + (p.y - my) * dy;
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i], prev = poly[(i + poly.length - 1) % poly.length];
    const sc = side(cur), sp = side(prev);
    const hit = () => { const t = sp / (sp - sc); return { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t }; };
    if (sc <= 0) { if (sp > 0) out.push(hit()); out.push(cur); }
    else if (sp <= 0) out.push(hit());
  }
  return out;
}

function voronoiCell(c, others) {
  let poly = MAP_BBOX;
  for (const o of others) {
    if (o.id === c.id) continue;
    poly = clipHalfPlane(poly, c, o);
    if (poly.length < 3) return [];
  }
  return poly;
}

// Cyrus–Beck: portion of segment p→q inside convex polygon (CCW or CW handled
// by signed-area orientation). Returns [a,b] points or null.
function segmentInPoly(poly, p, q) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a.x * b.y - b.x * a.y; }
  const sgn = area >= 0 ? 1 : -1;
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const nx = sgn * -(b.y - a.y), ny = sgn * (b.x - a.x);
    const den = nx * dx + ny * dy;
    const num = nx * (p.x - a.x) + ny * (p.y - a.y);
    if (den === 0) { if (num < 0) return null; continue; }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [{ x: p.x + dx * t0, y: p.y + dy * t0 }, { x: p.x + dx * t1, y: p.y + dy * t1 }];
}

const polyPath = (poly) => poly.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") + " Z";

// Original antique-style geographic base map of Spring-&-Autumn / Warring-States
// China (approximate real geography: lon 100-125E, lat 22-43N -> 920x700).
// Hand-authored SVG; no copyrighted map assets. Classical river/lake/sea names.
function renderBaseMap(under = "") {
  const sea = "#12303f";
  const river = "#3a6a8a";
  const lake = "#2a5a6a";
  const range = "#5a6a52";
  const lbl = "#5a8aaa";
  const mlbl = "#7a8a6a";
  const coast = COAST;
  const peaks = (x, y, n = 3) => {
    let d = "";
    for (let i = 0; i < n; i++) d += `M${x + i * 12},${y} l6,-11 l6,11 `;
    return `<path d="${d}" fill="none" stroke="${range}" stroke-width="2" stroke-linejoin="round" opacity="0.85"/>`;
  };
  // Shaded ridge belts along real range spines (original hand-authored art).
  const ridge = (pts, step = 11) => {
    let out = "";
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      const n = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / step));
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const x = x1 + (x2 - x1) * t + (((i * 7 + j * 13) % 5) - 2) * 2;
        const y = y1 + (y2 - y1) * t + (((i * 5 + j * 11) % 5) - 2) * 1.5;
        const h = 9 + ((i * 3 + j * 7) % 4) * 2;
        out += `<path d="M${(x - 8).toFixed(1)},${(y + 5).toFixed(1)} L${x.toFixed(1)},${(y - h).toFixed(1)} L${(x + 8).toFixed(1)},${(y + 5).toFixed(1)} Z" fill="#31402f" fill-opacity="0.8" stroke="#5a6a4a" stroke-width="1"/>`;
        out += `<path d="M${x.toFixed(1)},${(y - h).toFixed(1)} L${(x + 3.5).toFixed(1)},${(y - h + 5).toFixed(1)} L${(x + 0.5).toFixed(1)},${(y - h + 5).toFixed(1)} Z" fill="#93a383" fill-opacity="0.45"/>`;
      }
    }
    return out;
  };
  const trees = (x, y, n = 4) => {
    let out = "";
    for (let i = 0; i < n; i++) {
      const dx = (i % 3) * 9 - 9, dy = Math.floor(i / 3) * 8;
      out += `<path d="M${x + dx},${y + dy + 4} l4,-8 l4,8 z" fill="#2f4a2f" fill-opacity="0.9"/>`;
    }
    return out;
  };
  const ranges =
    ridge([[468, 105], [466, 150], [470, 190], [474, 225], [480, 250]]) +   // 太行
    ridge([[245, 320], [290, 318], [335, 316], [380, 318], [420, 322]]) +   // 秦嶺
    ridge([[560, 80], [600, 72], [640, 70], [675, 78]]) +                   // 燕山
    ridge([[320, 405], [345, 420], [365, 438]]) +                           // 巫山
    ridge([[620, 232], [640, 236], [658, 240]]) +                           // 泰山
    ridge([[520, 360], [560, 368], [600, 372]]) +                           // 大別山
    ridge([[430, 540], [480, 548], [530, 545], [580, 540]]) +               // 南嶺
    ridge([[150, 300], [180, 330], [200, 360]]) +                           // 隴山
    ridge([[120, 375], [160, 368], [200, 375]]) +                           // 蜀北山地
    ridge([[700, 440], [730, 455], [760, 470]]) +                           // 江南丘陵
    ridge([[820, 50], [840, 80]]);                                          // 遼東山地
  const forests =
    trees(450, 500, 6) + trees(510, 512, 5) + trees(560, 498, 4) +          // 楚南
    trees(720, 452, 5) + trees(752, 470, 4) +                               // 江東
    trees(830, 62, 4) + trees(852, 92, 3) +                                 // 遼東
    trees(140, 432, 4) + trees(182, 442, 3) +                               // 蜀
    trees(600, 452, 4);                                                     // 彭蠡以南
  // Regional terrain tinting (original hand-authored regions, approximate).
  const terrainTint = `
    <g stroke="none">
      <path d="M150,120 L420,100 L470,160 L450,250 L380,270 L300,260 L220,230 Z" fill="#8a7a4a" fill-opacity="0.07"/>
      <path d="M455,90 L500,95 L505,180 L495,255 L465,260 L450,180 Z" fill="#6a7a5a" fill-opacity="0.12"/>
      <path d="M240,300 L430,295 L440,330 L380,345 L290,340 L240,325 Z" fill="#6a7a5a" fill-opacity="0.12"/>
      <path d="M555,55 L680,50 L690,85 L600,95 L560,85 Z" fill="#6a7a5a" fill-opacity="0.10"/>
      <path d="M610,222 L668,218 L676,248 L622,252 Z" fill="#6a7a5a" fill-opacity="0.12"/>
      <path d="M310,395 L370,390 L385,440 L330,450 Z" fill="#6a7a5a" fill-opacity="0.10"/>
      <path d="M430,255 L660,240 L700,290 L640,330 L520,330 L440,300 Z" fill="#9a8a5a" fill-opacity="0.06"/>
      <path d="M380,430 L620,420 L680,470 L600,540 L450,540 L380,480 Z" fill="#3a6a3a" fill-opacity="0.08"/>
      <path d="M120,380 L260,370 L280,440 L200,470 L130,450 Z" fill="#3a6a3a" fill-opacity="0.07"/>
    </g>`;
  return `
    ${terrainTint}${under}${ranges}${forests}
    <path d="${coast}" fill="${sea}" fill-opacity="0.6"/>
    <path d="${coast}" fill="none" stroke="#4a7a9a" stroke-opacity="0.55" stroke-width="1.5"/>
    <g fill="none" stroke="${river}" stroke-opacity="0.55" stroke-width="3" stroke-linecap="round">
      <path d="M280,60 C330,66 350,90 356,130 C360,170 356,180 357,196 C360,230 368,252 396,260 C430,268 460,260 492,254 C530,247 552,240 588,234 C628,227 656,214 686,202 C706,193 714,172 720,152"/>
      <path d="M240,290 C272,286 300,290 320,290 C345,288 356,280 360,268" stroke-width="2.5"/>
      <path d="M460,177 C450,200 435,220 423,232 C415,240 410,246 405,252" stroke-width="2.5"/>
      <path d="M440,270 C450,276 456,278 462,276 C475,272 485,266 492,258" stroke-width="2"/>
      <path d="M520,262 C560,258 600,252 640,246 C670,240 690,230 706,222" stroke-width="2"/>
      <path d="M470,340 C510,342 548,340 588,338 C628,336 668,336 700,336 C720,336 730,340 740,344" stroke-width="2.5"/>
      <path d="M140,440 C200,436 260,430 320,428 C380,426 420,424 449,423 C490,420 520,412 560,404 C600,398 640,394 680,392 C720,390 740,390 758,390 C775,389 785,384 795,378" stroke-width="4"/>
      <path d="M258,330 C300,340 340,352 380,368 C410,380 430,398 449,410 C455,416 452,420 449,423" stroke-width="2.5"/>
      <path d="M470,540 C474,512 476,500 478,493 C476,470 474,455 470,445" stroke-width="2.5"/>
      <path d="M610,520 C605,495 600,480 600,470 C600,455 600,445 600,436" stroke-width="2.5"/>
      <path d="M190,372 C220,396 260,415 300,428" stroke-width="2"/>
      <path d="M430,250 C445,262 455,270 462,276" stroke-width="1.8"/>
      <path d="M604,102 C620,122 640,140 655,155" stroke-width="1.8"/>
      <path d="M520,320 C540,330 560,336 588,338" stroke-width="1.8"/>
    </g>
    <g fill="${lake}" fill-opacity="0.5" stroke="#4a8a9a" stroke-opacity="0.4">
      <ellipse cx="455" cy="440" rx="34" ry="16"/>
      <ellipse cx="470" cy="470" rx="22" ry="14"/>
      <ellipse cx="600" cy="430" rx="20" ry="26"/>
      <ellipse cx="740" cy="398" rx="16" ry="12"/>
      <ellipse cx="540" cy="196" rx="14" ry="8"/>
      <ellipse cx="600" cy="262" rx="14" ry="8"/>
    </g>
    ${peaks(362, 282, 2)}
    <g font-family="serif" fill="${lbl}" fill-opacity="0.75" font-size="12">
      <text x="418" y="250">河水</text><text x="560" y="414">江水</text><text x="600" y="332">淮水</text>
      <text x="292" y="282">渭水</text><text x="436" y="205">汾水</text><text x="344" y="352">漢水</text><text x="636" y="240">濟水</text>
      <text x="735" y="140" font-size="14">渤海</text><text x="800" y="270" font-size="14">黃海</text><text x="830" y="430" font-size="14">東海</text>
    </g>
    <g font-family="serif" fill="${mlbl}" fill-opacity="0.8" font-size="11">
      <text x="452" y="460">雲夢澤</text><text x="462" y="488">洞庭</text><text x="592" y="460">彭蠡澤</text><text x="732" y="414">具區</text>
      <text x="492" y="176">太行</text><text x="300" y="332">秦嶺</text><text x="640" y="232">泰山</text><text x="372" y="296">華山</text><text x="330" y="436">巫山</text><text x="606" y="72">燕山</text>
      <text x="548" y="386">大別山</text><text x="492" y="562">南嶺</text><text x="168" y="352">隴山</text><text x="716" y="486">江南丘陵</text>
    </g>`;
}

function cityMarkerRadius(city) {
  return city.terrain === "pass" ? 9.5 : city.tier === "capital" ? 11 : city.tier === "major" ? 9.5 : 8;
}

const ICON_STROKE = "#201d17";
// Original tiered city icons (drawn in a ±8 box, scaled per tier): palace for
// capitals, towered walled city for major cities, a small fort tower for minor
// ones, a gatehouse for passes. A state-coloured plate shows ownership; small
// terrain hints (waves / trees / peak) sit under the icon.
function cityGlyphMarkup(city, color, opts = {}) {
  const k = city.terrain === "pass" ? (city.tier === "major" ? 1.2 : 1.1) : city.tier === "capital" ? 1.4 : city.tier === "major" ? 1.2 : 1.0;
  const plate = `<circle r="8.3" fill="${color}" fill-opacity=".34" stroke="${color}" stroke-width="1.5"/>${city.tier === "capital" ? `<circle r="10" fill="none" stroke="#e6c65a" stroke-width=".9" stroke-dasharray="2.2 1.6"/>` : ""}`;
  const hint = city.terrain === "river" ? `<path d="M-7 7.6q1.75-1.5 3.5 0t3.5 0t3.5 0t3.5 0" fill="none" stroke="#8fd0e2" stroke-width="1.1" stroke-linecap="round"/>`
    : city.terrain === "forest" ? `<path d="M-10 6.2l1.8-3.8 1.8 3.8zM-7.4 6.6l1.6-3.2 1.6 3.2z" fill="#4d7a45" stroke="${ICON_STROKE}" stroke-width=".5"/>`
      : city.terrain === "mountain" ? `<path d="M3.6 3.2l3-5.4 3 5.4zM6.3 3.2l2-3.6 2 3.6z" fill="#8c9680" stroke="${ICON_STROKE}" stroke-width=".6" stroke-linejoin="round"/>` : "";
  const flag = (x, y) => `<path d="M${x} ${y}v-3.4l3 1.1-3 1.1" fill="${color}" stroke="${ICON_STROKE}" stroke-width=".55" stroke-linejoin="round"/>`;
  let body;
  if (city.terrain === "pass") {
    body = `<path d="M-7 5.5V0.6h-1.3v-2.3h3v1.6h1.8v-3.4h7v3.4h1.8v-1.6h3v2.3H7v4.9z" fill="#b9ad88" stroke="${ICON_STROKE}" stroke-width=".9" stroke-linejoin="round"/>
      <path d="M-4.2 -2.4v-2.2L0 -7.2l4.2 2.6v2.2z" fill="#684b32" stroke="${ICON_STROKE}" stroke-width=".8" stroke-linejoin="round"/>
      <path d="M-2.2 5.5V2.9a2.2 2.2 0 0 1 4.4 0v2.6z" fill="#111814" stroke="${ICON_STROKE}" stroke-width=".5"/>${flag(0, -7.2)}`;
  } else if (city.tier === "capital") {
    body = `<path d="M-7 5.8H7L6 4H-6z" fill="#8f8468" stroke="${ICON_STROKE}" stroke-width=".7" stroke-linejoin="round"/>
      <rect x="-4.6" y="0.7" width="9.2" height="3.4" fill="#cdbd92" stroke="${ICON_STROKE}" stroke-width=".7"/>
      <rect x="-1" y="1.9" width="2" height="2.2" fill="#111814"/>
      <path d="M-7.2 0.7 -4.6 -2.1H4.6L7.2 0.7z" fill="#8a3b2a" stroke="${ICON_STROKE}" stroke-width=".7" stroke-linejoin="round"/>
      <rect x="-2.6" y="-4.6" width="5.2" height="2.5" fill="#d6c89f" stroke="${ICON_STROKE}" stroke-width=".6"/>
      <path d="M-4.6 -4.6 -2.6 -7H2.6L4.6 -4.6z" fill="#a8432f" stroke="${ICON_STROKE}" stroke-width=".7" stroke-linejoin="round"/>
      <circle cx="0" cy="-7.9" r=".95" fill="#e6c65a" stroke="${ICON_STROKE}" stroke-width=".4"/>${flag(5.8, 0.2)}${flag(-6.6, 0.2).replace("l3 1.1-3 1.1", "l-3 1.1 3 1.1")}`;
  } else if (city.tier === "major") {
    body = `<path d="M-7 5.6V0.2H7v5.4z" fill="#bfb28a" stroke="${ICON_STROKE}" stroke-width=".8"/>
      <path d="M-7 -.5H7" stroke="${ICON_STROKE}" stroke-width="1.5" stroke-dasharray="1.5 1.4" fill="none"/>
      <rect x="-7.4" y="-3.2" width="3.4" height="8.8" fill="#cfc29b" stroke="${ICON_STROKE}" stroke-width=".7"/>
      <rect x="4" y="-3.2" width="3.4" height="8.8" fill="#cfc29b" stroke="${ICON_STROKE}" stroke-width=".7"/>
      <path d="M-8.1 -3.2-5.7 -5.7-3.3 -3.2zM3.3 -3.2 5.7 -5.7 8.1 -3.2z" fill="#7a4c32" stroke="${ICON_STROKE}" stroke-width=".6" stroke-linejoin="round"/>
      <rect x="-2.4" y="-3" width="4.8" height="3.2" fill="#d6c89f" stroke="${ICON_STROKE}" stroke-width=".6"/>
      <path d="M-3.8 -3 0 -6.2 3.8 -3z" fill="#684b32" stroke="${ICON_STROKE}" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M-1.6 5.6V3.4a1.6 1.6 0 0 1 3.2 0v2.2z" fill="#111814"/>${flag(0, -6.2)}`;
  } else {
    body = `<rect x="-7" y="2.4" width="14" height="3.2" fill="#b4a77f" stroke="${ICON_STROKE}" stroke-width=".7"/>
      <rect x="-2.8" y="-3" width="5.6" height="8.6" fill="#c9bc93" stroke="${ICON_STROKE}" stroke-width=".8"/>
      <path d="M-4.2 -3 0 -6.4 4.2 -3z" fill="#7a4c32" stroke="${ICON_STROKE}" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M-1.2 5.6V3.6a1.2 1.2 0 0 1 2.4 0v2z" fill="#111814"/>${flag(0, -6.4)}`;
  }
  const cls = city.terrain === "pass" ? "gate-icon" : city.tier === "capital" ? "palace-icon" : "walled-city-icon";
  return `<g class="city-icon ${cls}" transform="translate(${city.x} ${city.y}) scale(${k})" aria-hidden="true">${plate}${hint}${body}</g>`;
}

// Defence ring (hidden at low zoom) + pulsing marker when an army is marching to attack the city.
function cityStatusMarkup(city, color, besieged) {
  const R = cityMarkerRadius(city) + 3.5;
  const pct = clamp((city.defense ?? 0) / 100, 0, 1) * 100;
  return `<circle class="city-def-ring" cx="${city.x}" cy="${city.y}" r="${R}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" pathLength="100" stroke-dasharray="${pct.toFixed(1)} ${(100 - pct).toFixed(1)}" transform="rotate(-90 ${city.x} ${city.y})"><title>城防 ${city.defense}</title></circle>`
    + (besieged ? `<g class="city-siege"><circle cx="${city.x}" cy="${city.y}" r="${R + 3}" fill="none" stroke="#e05252" stroke-width="1.6"/><text x="${city.x + R}" y="${city.y - R + 3}" font-size="10" text-anchor="middle" fill="#ffd0c8" stroke="#3a0f0c" stroke-width="2" paint-order="stroke">⚔</text></g>` : "");
}

function roadPath(c, n) {
  const dx = n.x - c.x, dy = n.y - c.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = (((c.id.length * 7 + n.id.length * 13) % 2) ? 1 : -1) * Math.min(14, len * 0.12);
  const cx = (c.x + n.x) / 2 - (dy / len) * bend, cy = (c.y + n.y) / 2 + (dx / len) * bend;
  return `M${c.x},${c.y} Q${cx.toFixed(1)},${cy.toFixed(1)} ${n.x},${n.y}`;
}

function cityLabelLayout(cities) {
  const placed = [];
  const labels = new Map();
  const priority = (city) => city.id === ui.selectedCity ? 0 : city.tier === "capital" ? 1 : city.tier === "major" ? 2 : 3;
  const ordered = [...cities].sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id));
  const overlap = (a, b, pad = 2) => a.left < b.right + pad && a.right + pad > b.left && a.top < b.bottom + pad && a.bottom + pad > b.top;
  for (const city of ordered) {
    const radius = cityMarkerRadius(city);
    const width = Math.max(24, Array.from(city.name).length * 15 + 6);
    const directions = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
    const candidates = [];
    for (let ring = 0; ring < 5; ring += 1) for (const [dx, dy] of directions) {
      const extra = ring * 17;
      const horizontal = radius + width / 2 + 5 + extra;
      const vertical = radius + 10 + extra;
      const x = city.x + (dx === 0 ? 0 : dx * horizontal);
      const y = city.y + (dy === 0 ? 4 : dy * vertical);
      const box = { left: x - width / 2, right: x + width / 2, top: y - 14, bottom: y + 7 };
      if (box.left < 112 || box.right > 908 || box.top < 32 || box.bottom > 548) continue;
      const labelHits = placed.filter((other) => overlap(box, other.box)).length;
      const nodeHits = cities.filter((other) => other.id !== city.id).filter((other) => {
        const otherRadius = cityMarkerRadius(other) + 2;
        const px = clamp(other.x, box.left, box.right);
        const py = clamp(other.y, box.top, box.bottom);
        const troopWidth = Math.max(12, String(fmt(other.troops)).length * 5.1);
        const troopBox = { left: other.x - troopWidth / 2, right: other.x + troopWidth / 2, top: other.y + otherRadius + 4, bottom: other.y + otherRadius + 16 };
        return Math.hypot(px - other.x, py - other.y) < otherRadius + 2 || overlap(box, troopBox, 2);
      }).length;
      candidates.push({ x, y, box, score: labelHits * 100 + nodeHits * 10 + Math.hypot(x - city.x, y - city.y) / 100 });
    }
    candidates.sort((a, b) => a.score - b.score);
    const position = candidates[0] ?? { x: city.x, y: city.y - radius - 5, box: { left: city.x - width / 2, right: city.x + width / 2, top: city.y - radius - 17, bottom: city.y - radius - 2 } };
    labels.set(city.id, position);
    placed.push({ id: city.id, box: position.box });
  }
  return labels;
}

const MAP_MIN_ZOOM = 1, MAP_MAX_ZOOM = 4;
// Level of detail by zoom: 0 overview, 1 regional (troops + defence rings), 2 close-up.
const mapLod = (z) => (z >= 2.4 ? 2 : z >= 1.45 ? 1 : 0);
// Label sizes are in map units, so they shrink as the view zooms in to keep text a steady size on screen.
const mapScaleVars = (z) => `--lab:${(12 / (1 + (z - 1) * 0.6)).toFixed(2)}px;--sub:${(8.5 / (1 + (z - 1) * 0.6)).toFixed(2)}px`;
const territoryCache = { sig: "", markup: "" };
function renderMap(s) {
  const active = Object.values(s.cities).filter((c) => c.active && c.state);
  const labelPositions = cityLabelLayout(active);
  const byState = {};
  for (const c of active) (byState[c.state] ??= []).push(c);
  // Contiguous bloc fills (RTK8 style): each city owns its Voronoi cell; cells
  // of one state merge visually into a single region. Thick dark strokes mark
  // state borders (bisectors between rival cities); hairlines mark internal
  // province lines. Everything is clipped to land so fills stop at the coast.
  const focusState = ui.selectedCity ? s.cities[ui.selectedCity]?.state : null;
  const sig = active.map((c) => `${c.id}:${c.state}`).join("|") + "#" + (focusState ?? "");
  let territories;
  if (territoryCache.sig === sig) territories = territoryCache.markup;
  else {
    // Voronoi + border clipping is O(n^2); cache it until ownership or focus changes.
    const cells = active.map((c) => ({ c, poly: voronoiCell(c, active) }));
    let fills = "", borders = "", glow = "";
    const borderSeen = new Set();
    for (const { c, poly } of cells) {
      if (poly.length < 3) continue;
      const color = stateColor(c.state);
      const focus = c.state === focusState;
      fills += `<path d="${polyPath(poly)}" fill="${color}" fill-opacity="${focus ? 0.5 : 0.34}" stroke="#0a0f0d" stroke-opacity="0.3" stroke-width="0.8"/>`;
      for (const { c: o, poly: opoly } of cells) {
        if (o.state === c.state || opoly.length < 3) continue;
        const key = [c.id, o.id].sort().join("-");
        if (borderSeen.has(key)) continue;
        borderSeen.add(key);
        const mx = (c.x + o.x) / 2, my = (c.y + o.y) / 2;
        const dx = o.x - c.x, dy = o.y - c.y;
        const len = Math.hypot(dx, dy) || 1;
        const px = -dy / len, py = dx / len;
        const seg = segmentInPoly(poly, { x: mx - px * 1200, y: my - py * 1200 }, { x: mx + px * 1200, y: my + py * 1200 });
        if (seg && Math.hypot(seg[1].x - seg[0].x, seg[1].y - seg[0].y) > 1) {
          const d = `M${seg[0].x.toFixed(1)},${seg[0].y.toFixed(1)} L${seg[1].x.toFixed(1)},${seg[1].y.toFixed(1)}`;
          borders += `<path d="${d}" stroke="#0a0f0d" stroke-opacity="0.9" stroke-width="2.4" stroke-linecap="round"/>`;
          // each side of a state border gets a thin line in its own colour, so ownership edges read at a glance
          const off = 1.7, nx = dx / len, ny = dy / len;
          glow += `<path d="${d}" transform="translate(${(-nx * off).toFixed(2)} ${(-ny * off).toFixed(2)})" stroke="${stateColor(c.state)}" stroke-opacity="0.8" stroke-width="1.2" stroke-linecap="round" fill="none"/>`;
          glow += `<path d="${d}" transform="translate(${(nx * off).toFixed(2)} ${(ny * off).toFixed(2)})" stroke="${stateColor(o.state)}" stroke-opacity="0.8" stroke-width="1.2" stroke-linecap="round" fill="none"/>`;
        }
      }
    }
    // State names laid over the territories (faded out when zoomed in).
    let names = "";
    for (const [k, list] of Object.entries(byState)) {
      if (list.length < 2) continue;
      const cx = list.reduce((a, c) => a + c.x, 0) / list.length, cy = list.reduce((a, c) => a + c.y, 0) / list.length;
      const size = clamp(16 + list.length * 2.4, 18, 34);
      names += `<text class="state-name" x="${cx.toFixed(0)}" y="${cy.toFixed(0)}" text-anchor="middle" font-size="${size.toFixed(0)}" fill="${stateColor(k)}" letter-spacing="${(size * 0.35).toFixed(0)}">${esc(stateName(k))}</text>`;
    }
    territories = `<g clip-path="url(#ws-land)">${fills}${borders}${glow}</g><g class="state-names" pointer-events="none">${names}</g>`;
    territoryCache.sig = sig; territoryCache.markup = territories;
  }
  // Roads: ivory curved causeways between adjacent cities (RTK-style road
  // language, original geometry). Mountain/pass legs render as dashed trails.
  let edges = "";
  const drawn = new Set();
  for (const c of active) for (const adj of c.adjacent) {
    const n = s.cities[adj]; if (!n?.active) continue;
    const key = [c.id, adj].sort().join("-"); if (drawn.has(key)) continue; drawn.add(key);
    const d = roadPath(c, n);
    const rough = ["mountain", "pass"].includes(c.terrain) || ["mountain", "pass"].includes(n.terrain);
    edges += `<path d="${d}" fill="none" stroke="#0c1210" stroke-opacity="0.55" stroke-width="4.5" stroke-linecap="round"/>`;
    edges += `<path d="${d}" fill="none" stroke="#e8dcc0" stroke-opacity="${rough ? 0.5 : 0.75}" stroke-width="2.2" stroke-linecap="round"${rough ? ' stroke-dasharray="5,4"' : ""}/>`;
  }
  const besiegedIds = new Set(s.armies.filter((x) => x.kind === "attack").map((x) => x.target));
  let nodes = "", rings = "";
  for (const c of active) {
    const color = stateColor(c.state);
    const sel = c.id === ui.selectedCity;
    const r = cityMarkerRadius(c);
    const label = labelPositions.get(c.id) ?? { x: c.x, y: c.y - r - 5 };
    const labelOffset = Math.hypot(label.x - c.x, label.y - c.y) > r + 18;
    rings += cityStatusMarkup(c, color, besiegedIds.has(c.id));
    nodes += `<g class="city-node tier-${c.tier}${c.terrain === "pass" ? " is-pass" : ""}${sel ? " is-selected" : ""}" data-city="${c.id}">
      ${sel ? `<circle class="city-selection" cx="${c.x}" cy="${c.y}" r="${r + 7}" fill="none" stroke="#e6c65a" stroke-width="2"/>` : ""}
      ${cityGlyphMarkup(c, color)}
      ${labelOffset ? `<path class="city-label-leader" d="M${c.x},${c.y} L${label.x},${label.y - 4}"/>` : ""}
      <text class="city-label" x="${label.x}" y="${label.y}" text-anchor="middle">${esc(c.name)}</text>
      <text class="city-troops" x="${c.x}" y="${c.y + r + 11}" text-anchor="middle">${fmt(c.troops)}</text>
    </g>`;
  }
  // Marching armies: dashed route in the owner's colour plus a banner that
  // travels along the road (SMIL; frozen mid-route when reduced motion is on).
  const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let armies = "";
  for (const a of s.armies) {
    const from = s.cities[a.from], to = s.cities[a.target];
    if (!from || !to) continue;
    const color = stateColor(a.state);
    const d = roadPath(from, to);
    const attack = a.kind === "attack";
    const banner = `<g><path d="M0 8V-8" stroke="#201d17" stroke-width="1.6"/><path d="M0 -8h13l-3 4 3 4H0z" fill="${color}" stroke="#201d17" stroke-width="1"/><text x="5" y="-1.4" font-size="6.5" font-weight="800" fill="#fff" stroke="#201d17" stroke-width="1.4" paint-order="stroke">${attack ? "攻" : "行"}</text></g>`;
    const tag = `<g transform="translate(0 15)"><rect x="-13" y="-6" width="26" height="11" rx="3" fill="#0c1210e0" stroke="${color}" stroke-width="1"/><text y="2.6" text-anchor="middle" font-size="7.5" font-weight="700" fill="${color}">${kfmt(a.troops)}</text></g>`;
    const motion = (extra = "") => reduceMotion ? "" : `<animateMotion dur="${attack ? 4 : 5}s" repeatCount="indefinite" path="${d}"${extra}/>`;
    const mid = reduceMotion ? `transform="translate(${((from.x + to.x) / 2).toFixed(1)} ${((from.y + to.y) / 2).toFixed(1)})"` : "";
    armies += `<g class="army-marker" data-army="${a.id}">
      <path class="army-route" d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-dasharray="7 5" stroke-linecap="round" opacity=".9"/>
      <g ${mid}>${banner}${tag}${motion()}</g>
      <title>${esc(stateName(a.state))}${attack ? "攻" : "行"}軍 ${fmt(a.troops)}：${esc(from.name)}→${esc(to.name)}</title>
    </g>`;
  }
  const legend = Object.keys(byState).map((k) => `<span class="legend-chip" data-legend="${k}" style="color:${stateColor(k)};border-color:${stateColor(k)}66">${stateName(k)}</span>`).join("")
    + `<span class="legend-chip" style="color:#93a383;border-color:#93a38366;cursor:default">山地</span><span class="legend-chip" style="color:#5a8aaa;border-color:#5a8aaa66;cursor:default">河流</span><span class="legend-chip" style="color:#e8dcc0;border-color:#e8dcc066;cursor:default">道路</span><span class="legend-chip" style="color:#4a7a4a;border-color:#4a7a4a66;cursor:default">林地</span><span class="legend-chip" style="color:#e8dcc0;border-color:#e8dcc066;cursor:default">關隘</span>`;
  const viewWidth = 800 / ui.mapZoom, viewHeight = 520 / ui.mapZoom;
  const viewX = ui.mapCenter.x - viewWidth / 2, viewY = ui.mapCenter.y - viewHeight / 2;
  return `<svg class="${ui.mapZoom > 1 ? "is-zoomed" : ""}" data-lod="${mapLod(ui.mapZoom)}" style="${mapScaleVars(ui.mapZoom)}" viewBox="${viewX.toFixed(2)} ${viewY.toFixed(2)} ${viewWidth.toFixed(2)} ${viewHeight.toFixed(2)}" preserveAspectRatio="xMidYMid meet" aria-label="戰國地圖" role="application" tabindex="0">
    <defs><clipPath id="ws-land"><path d="${LAND}"/></clipPath></defs>
    <rect x="110" y="30" width="800" height="520" fill="transparent" pointer-events="all"/>
    ${renderBaseMap(territories)}${edges}${rings}${nodes}${armies}
  </svg><div class="map-zoom" role="group" aria-label="地圖縮放">
    <button class="btn btn-sm" data-map-zoom="in" aria-label="放大地圖" title="放大">＋</button>
    <button class="btn btn-sm" data-map-zoom="out" aria-label="縮小地圖" title="縮小">−</button>
    <button class="btn btn-sm" data-map-zoom="reset" aria-label="重設地圖視野" title="重設視野">重設</button>
    <span class="map-zoom-hint">滾輪縮放・拖曳平移</span>
  </div><div class="map-legend">${legend}</div>`;
}

// Apply ui.mapZoom / ui.mapCenter to the live SVG without re-rendering the app.
function applyMapView(map) {
  const width = 800 / ui.mapZoom, height = 520 / ui.mapZoom;
  ui.mapCenter = {
    x: clamp(ui.mapCenter.x, 110 + width / 2, 910 - width / 2),
    y: clamp(ui.mapCenter.y, 30 + height / 2, 550 - height / 2),
  };
  map.setAttribute("viewBox", `${(ui.mapCenter.x - width / 2).toFixed(2)} ${(ui.mapCenter.y - height / 2).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}`);
  map.dataset.lod = String(mapLod(ui.mapZoom));
  map.style.cssText = mapScaleVars(ui.mapZoom);
  map.classList.toggle("is-zoomed", ui.mapZoom > 1);
}

// Zoom to `zoom`, keeping the map point (px, py) under the same screen position.
function zoomMapTo(map, zoom, px, py) {
  const next = clamp(zoom, MAP_MIN_ZOOM, MAP_MAX_ZOOM);
  const k = ui.mapZoom / next;
  const oldW = 800 / ui.mapZoom, oldH = 520 / ui.mapZoom;
  const vx = ui.mapCenter.x - oldW / 2, vy = ui.mapCenter.y - oldH / 2;
  const nx = px - (px - vx) * k, ny = py - (py - vy) * k;
  ui.mapZoom = next;
  ui.mapCenter = { x: nx + 400 / next, y: ny + 260 / next };
  applyMapView(map);
}

// Smooth glide for button zoom/reset (wheel + drag update immediately).
let mapTween = 0;
function tweenMapTo(map, zoom, center) {
  cancelAnimationFrame(mapTween);
  const z0 = ui.mapZoom, c0 = { ...ui.mapCenter }, t0 = performance.now(), dur = 220;
  const step = (now) => {
    const t = clamp((now - t0) / dur, 0, 1), e = t * (2 - t);
    ui.mapZoom = z0 + (zoom - z0) * e;
    ui.mapCenter = { x: c0.x + (center.x - c0.x) * e, y: c0.y + (center.y - c0.y) * e };
    applyMapView(map);
    if (t < 1) mapTween = requestAnimationFrame(step);
  };
  mapTween = requestAnimationFrame(step);
}

function wireMap() {
  const map = app.querySelector(".map-wrap svg");
  app.querySelectorAll("[data-map-zoom]").forEach((button) => button.addEventListener("click", () => {
    if (!map) return;
    if (button.dataset.mapZoom === "reset") { tweenMapTo(map, 1, { x: 510, y: 290 }); return; }
    const z = clamp(ui.mapZoom * (button.dataset.mapZoom === "in" ? 1.4 : 1 / 1.4), MAP_MIN_ZOOM, MAP_MAX_ZOOM);
    // zoom about the current view centre
    const w = 800 / z, h = 520 / z;
    tweenMapTo(map, z, { x: clamp(ui.mapCenter.x, 110 + w / 2, 910 - w / 2), y: clamp(ui.mapCenter.y, 30 + h / 2, 550 - h / 2) });
  }));
  if (map) {
    const toMap = (event) => {
      const m = map.getScreenCTM();
      if (!m) return { x: ui.mapCenter.x, y: ui.mapCenter.y };
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    };
    map.addEventListener("wheel", (event) => {
      event.preventDefault();
      cancelAnimationFrame(mapTween);
      const p = toMap(event);
      zoomMapTo(map, ui.mapZoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0017)), p.x, p.y);
    }, { passive: false });
    map.addEventListener("dblclick", (event) => {
      if (event.target.closest?.(".city-node")) return;
      const p = toMap(event);
      const z = ui.mapZoom >= MAP_MAX_ZOOM - 0.01 ? 1 : Math.min(MAP_MAX_ZOOM, ui.mapZoom * 1.8);
      cancelAnimationFrame(mapTween);
      zoomMapTo(map, z, p.x, p.y);
    });
    // Pointer gestures: one pointer pans, two pointers pinch-zoom.
    const pointers = new Map();
    let pinch = null, drag = null;
    map.addEventListener("pointerdown", (event) => {
      if (event.target.closest?.(".city-node")) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      map.setPointerCapture(event.pointerId);
      cancelAnimationFrame(mapTween);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: ui.mapZoom };
        drag = null;
      } else if (ui.mapZoom > 1) {
        const rect = map.getBoundingClientRect();
        const { width, height } = map.viewBox.baseVal;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, center: { ...ui.mapCenter }, scale: Math.min(rect.width / width, rect.height / height) };
        map.classList.add("is-panning");
      }
    });
    map.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const mid = toMap({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
        zoomMapTo(map, pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / (pinch.dist || 1), mid.x, mid.y);
        return;
      }
      if (!drag || drag.id !== event.pointerId) return;
      ui.mapCenter = { x: drag.center.x - (event.clientX - drag.x) / drag.scale, y: drag.center.y - (event.clientY - drag.y) / drag.scale };
      applyMapView(map);
    });
    const stopPan = (event) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      if (drag && drag.id === event.pointerId) { drag = null; map.classList.remove("is-panning"); }
    };
    map.addEventListener("pointerup", stopPan);
    map.addEventListener("pointercancel", stopPan);
    map.addEventListener("keydown", (event) => {
      if (event.key === "+" || event.key === "=") app.querySelector('[data-map-zoom="in"]')?.click();
      else if (event.key === "-") app.querySelector('[data-map-zoom="out"]')?.click();
      else if (event.key.startsWith("Arrow") && ui.mapZoom > 1) {
        event.preventDefault();
        const step = 60 / ui.mapZoom;
        ui.mapCenter = { x: ui.mapCenter.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0), y: ui.mapCenter.y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0) };
        applyMapView(map);
      }
    });
  }
  app.querySelectorAll(".city-node").forEach((g) => {
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-pressed", String(g.dataset.city === ui.selectedCity));
    const city = ui.state.cities[g.dataset.city];
    g.setAttribute("aria-label", `${city.name}，${stateName(city.state)}，${TERRAIN_LABELS[city.terrain]}`);
    const select = (keyboard = false) => {
      const cityId = g.dataset.city;
      ui.selectedCity = cityId; ui.tab = "city"; render();
      if (keyboard) requestAnimationFrame(() => app.querySelector(`.city-node[data-city="${cityId}"]`)?.focus());
    };
    g.addEventListener("click", () => select());
    g.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(true); }
    });
  });
  app.querySelectorAll("[data-legend]").forEach((chip) => chip.addEventListener("click", () => {
    const k = chip.dataset.legend;
    const cap = citiesOf(ui.state, k).find((c) => c.tier === "capital") ?? citiesOf(ui.state, k)[0];
    if (cap) { ui.selectedCity = cap.id; ui.tab = "city"; render(); }
  }));
}

// ---- Side panel ----
function renderPanel(s) {
  switch (ui.tab) {
    case "career": return renderCareerPanel(s);
    case "city": return renderCityPanel(s);
    case "officers": return renderOfficersPanel(s);
    case "military": return renderMilitaryPanel(s);
    case "diplomacy": return renderDiplomacyPanel(s);
    case "intel": return renderIntelPanel(s);
    case "log": return renderLogPanel(s);
    default: return "";
  }
}

function statBar(label, value, max, color) {
  const pct = clamp(value / max * 100, 0, 100);
  return `<div class="stat" title="${label}：${fmt(value)} / ${fmt(max)}"><small>${label}</small><b>${fmt(value)}</b><div class="bar"><i style="width:${pct}%;background:${color}"></i></div></div>`;
}

function transferShortcut(s, po, cityId) {
  const from = s.cities[po.location];
  const to = s.cities[cityId];
  if (po.wounded > 0) return "傷病未癒，未能移駐";
  if (po.acted) return "本回合已行動，未能移駐";
  if (po.status !== "active" || !from || !from.officers.includes(po.id)) return "不在城中，未能移駐";
  if (!to || to.state !== po.state) return "目標非己方城市";
  if (!from.adjacent.includes(cityId)) return "須先移動至目標城市";
  return `<button class="btn btn-sm" data-transfer="${esc(cityId)}">移駐${esc(to.name)}</button>`;
}

function renderCareerTask(s, po, t) {
  const progress = taskProgress(s, t);
  const turnsLeft = Math.max(0, t.deadline - s.turn + 1);
  const deadlineLabel = s.turn > t.deadline ? "已逾期" : `剩餘 ${turnsLeft} 回合・第 ${t.deadline} 回合到期`;
  let action = "";
  if (t.personal != null) {
    const target = t.type === "develop" ? 8 : t.amount;
    let label = "";
    if (progress >= 1) label = "已達標，回合結束時結算";
    else if (s.turn > t.deadline) label = "已逾期";
    else if (s.cities[t.city]?.state !== po.state) label = "目標城市已失守";
    else if (po.location !== t.city) label = transferShortcut(s, po, t.city);
    else if (po.acted) label = "本回合已行動";
    else if (po.wounded > 0) label = "傷病未癒";
    else if (canDeclineTask(s, t)) label = `<button class="btn btn-sm btn-primary" data-work="${esc(t.id)}">辦理任務</button>`;
    action = `<div class="hint career-task-status">可用行動：${label}</div><div class="hint">個人進度 ${fmt(t.personal)} / ${fmt(target)}</div>`;
  }
  return `<div class="kv career-task-head"><span class="career-task-name">${esc(taskDesc(s, t))}</span><span class="career-task-meta">功績 +${fmt(t.merit)}・${deadlineLabel}</span></div>
    ${action}
    ${canDeclineTask(s, t) ? `<button class="btn btn-sm" data-decline="${esc(t.id)}">拒令（信任 −${Math.min(po.trust, DECLINE_COST)}）</button>` : ""}
    <div class="bar career-task-progress" role="progressbar" aria-label="任務進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}" aria-valuetext="${Math.round(progress * 100)}%" style="height:6px;margin:4px 0 8px"><i aria-hidden="true" style="width:${Math.round(progress * 100)}%;background:#2dd4bf"></i></div>`;
}

function renderCareerPanel(s) {
  const po = s.officers[s.playerOfficerId];
  if (!po) return `<div class="hint">無玩家武將。</div>`;
  const isLord = s.states[po.state]?.ruler === po.id;
  const isCaptured = po.status === "captured";
  const captivityLeft = Math.max(0, 3 - Math.max(0, s.turn - (po.capturedAtTurn ?? s.turn)));
  const canResign = po.status === "active" && !!po.state && !isLord && s.cities[po.location]?.officers.includes(po.id);
  const home = s.cities[po.location];
  const defectionTargets = po.status === "active" && !!po.state && !isLord && !po.acted && po.wounded <= 0 && home?.state === po.state && home.officers.includes(po.id)
    ? home.adjacent.map((id) => s.cities[id]).filter((city) => city?.active && city.state && city.state !== po.state && s.states[city.state]?.alive)
    : [];
  const grade = MERIT_GRADES.findIndex(([k]) => k === po.office);
  const next = MERIT_GRADES[grade + 1];
  const prospect = careerProspect(s, po.id);
  const trustBand = po.trust >= 70 ? "良好" : po.trust >= 40 ? "尚可" : po.trust >= 20 ? "偏低" : "危急";
  const goalName = prospect.office ? officeName(prospect.office, po.state) : "—";
  const incumbents = prospect.incumbents.map((candidate) => esc(candidate.name)).join("、") || "無";
  const slotCount = prospect.office ? OFFICE_BY_KEY[prospect.office].slots : null;
  const slotLabel = slotCount == null ? `${prospect.incumbents.length}席・不限額` : `${prospect.incumbents.length}/${slotCount}席`;
  const goalText = prospect.status === "ready"
    ? `已達功績門檻（${prospect.required}），名額${slotLabel}；可由主公晉升。${prospect.incumbents.length ? `在任：${incumbents}。` : ""}`
    : prospect.status === "blocked"
      ? `已達功績門檻（${prospect.required}），但名額已滿；競爭者：${incumbents}。`
      : prospect.status === "earning"
        ? `尚需功績 ${prospect.remaining}（${po.merit}/${prospect.required}）；名額${slotLabel}${prospect.incumbents.length ? `，在任：${incumbents}` : ""}。`
        : prospect.status === "max" ? "已達最高官階。" : isCaptured ? "在押期間暫停仕途晉升。" : "—";
  return `<div class="card"><div class="career-profile">${portraitMarkup(po.id, po.name)}<div class="career-identity"><h4 class="career-card-title" style="color:${stateColor(po.state)}">仕官・${esc(po.name)} ${po.office ? `<span class="pill">${officeName(po.office, po.state)}</span>` : ""} ${isLord ? '<span class="pill" style="color:#fde68a">君主</span>' : isCaptured ? '<span class="pill" style="color:#f0a0a0">被俘</span>' : ""}</h4><div class="hint">${esc(stateName(po.state))}・信任 ${po.trust}・忠誠 ${po.loyalty}</div></div></div>
    <div class="stat-grid">
      ${statBar("功績", po.merit, next ? next[1] : 3200, "#e6c65a")}
      ${statBar("信任", po.trust, 100, "#2dd4bf")}
      ${statBar("忠誠", po.loyalty, 100, "#a0d080")}
    </div>
    <div class="kv"><span>信任狀態</span><span>${trustBand}</span></div>
    <div class="hint">任務完成信任+6；逾期−8；拒令最多−4。</div>
    <div class="kv"><span>個人目標</span><span>${esc(goalName)}</span></div>
    <div class="hint">${goalText}</div>
    <div class="hint" style="margin-top:8px">${isCaptured ? `你被俘於${esc(s.cities[po.capturedCityId ?? po.location]?.name ?? "敵營")}。${captivityLeft ? `尚需推進${captivityLeft}回合，或待此城收復，即可獲釋；請按「結束回合」。` : "即將獲釋。"}` : isLord ? "你即主公：無須受令，逕行國政。" : `主公：${esc(s.officers[s.states[po.state]?.ruler]?.name ?? "")}。完成任務立功；功績至${next ? next[1] : "—"}可拜${next ? OFFICE_BY_KEY[next[0]].name : "極品"}。信任過低恐遭罷誅（C4）。`}</div>
    ${canResign ? '<button class="btn btn-sm" data-resign style="margin-top:10px">辭官退隱</button>' : ""}
    ${defectionTargets.length ? '<button class="btn btn-sm" data-defect style="margin:10px 0 0 6px">投效鄰國</button>' : ""}
  </div>
  <div class="card"><h4>主公任務 Tasks（${(s.tasks ?? []).length}）</h4>
    ${isCaptured ? '<div class="hint">被俘期間不接新令；未完任務已作廢，不扣信任或功績。</div>' : s.tasks?.length ? s.tasks.map(t => renderCareerTask(s, po, t)).join("") : `<div class="hint">${isLord ? "君主無任務。" : "本回合無新令。"}</div>`}
    <div class="hint">標示「個人進度」的任務只計本人貢獻；逾限信任-8。每回合你可行動一次。</div>
  </div>`;
}

function renderCityPanel(s) {
  const c = s.cities[ui.selectedCity];
  if (!c || !c.active) return `<div class="hint">請於地圖點選城市。</div>`;
  const mine = c.state === s.playerState;
  const color = stateColor(c.state);
  const gov = c.governor ? s.officers[c.governor] : null;
  const officers = officersInCity(s, c.id);
  const cap = troopCap(c);
  return `
    <div class="card">
      <h4 style="color:${color}">${esc(c.name)} <span class="pill" style="color:${color};border-color:${color}66">${stateName(c.state)}</span> <span class="pill">${TERRAIN_LABELS[c.terrain]}</span></h4>
      <div class="hint" style="margin-bottom:10px">${esc(c.note)}</div>
      <div class="stat-grid">
        ${statBar("人口", c.population, 5000000, "#9aa79c")}
        ${statBar("兵力", c.troops, Math.max(cap, c.troops), "#e05252")}
        ${statBar("農業", c.agriculture, 100, "#a0d080")}
        ${statBar("商業", c.commerce, 100, "#e6c65a")}
        ${statBar("城防", c.defense, 100, "#8ab4f0")}
        ${statBar("治安", c.order, 100, "#2dd4bf")}
        ${statBar("訓練", c.training, 100, "#f0a060")}
        ${statBar("士氣", c.morale, 100, "#c090f0")}
        ${statBar("金", c.gold, 100000, "#e6c65a")}
        ${statBar("糧", c.food, 800000, "#a0d080")}
      </div>
      <div class="hint" style="margin-top:8px">徵兵上限＝人口×20%＝<b style="color:#f0a0a0">${fmt(cap)}</b>（現駐兵${fmt(c.troops)}；駐兵可高於徵兵上限，如歷史常備軍／增援）。太守：${gov ? esc(gov.name) : "未任命"}。</div>
      <div class="hint" style="margin-top:6px">兵種：${compSummary(c.comp)} ・ 全軍攻×${compAttack(c.comp).toFixed(2)} 防×${compDefense(c.comp).toFixed(2)}</div>
      ${mine ? `<div class="cmd-row">
        <button class="btn btn-sm" data-cmd="domestic">內政</button>
        <button class="btn btn-sm" data-cmd="recruit">徵兵</button>
        <button class="btn btn-sm" data-cmd="military">軍事</button>
        <button class="btn btn-sm" data-cmd="personnel">人事</button>
        <button class="btn btn-sm" data-cmd="intel">計略</button>
        <button class="btn btn-sm" data-cmd="transport">運輸</button>
        ${s.states[s.playerState]?.ruler === s.playerOfficerId ? `<button class="btn btn-sm" data-cmd="tax">稅率</button>` : ""}
      </div>` : `<div class="hint" style="margin-top:8px;color:#f0a0a0">非己方城市。可於軍事頁出陣攻打（須相鄰）。</div>`}
    </div>
    <div class="card">
      <h4>城中人物（${officers.length}）</h4>
      ${officers.length ? `<table class="tbl"><thead><tr><th>姓名</th><th>統</th><th>武</th><th>智</th><th>政</th><th>魅</th><th>忠</th><th>職</th><th>官</th></tr></thead><tbody>
        ${officers.map((o) => `<tr class="click" data-officer="${o.id}"><td>${esc(o.name)}${o.status === "free" ? ' <span class="pill">在野</span>' : o.status === "captured" ? ' <span class="pill" style="color:#f0a0a0">俘</span>' : ""}</td><td>${o.stats.lead}</td><td>${o.stats.war}</td><td>${o.stats.int}</td><td>${o.stats.pol}</td><td>${o.stats.cha}</td><td class="${o.loyalty > 70 ? "loyal-hi" : o.loyalty > 45 ? "loyal-mid" : "loyal-lo"}">${o.loyalty}</td><td>${o.position ? POSITIONS[o.position].name : "—"}</td><td>${o.office ? officeName(o.office, o.state) : "—"}</td></tr>`).join("")}
      </tbody></table>` : `<div class="hint">無人物。</div>`}
    </div>`;
}

function renderOfficersPanel(s) {
  const list = officersOf(s, s.playerState);
  const { key, dir } = ui.officerSort;
  const sorted = [...list].sort((a, b) => {
    const av = key === "name" ? a.name : key === "loyalty" ? a.loyalty : key === "location" ? (s.cities[a.location]?.name ?? "") : a.stats[key];
    const bv = key === "name" ? b.name : key === "loyalty" ? b.loyalty : key === "location" ? (s.cities[b.location]?.name ?? "") : b.stats[key];
    return (av > bv ? 1 : av < bv ? -1 : 0) * dir;
  });
  const th = (k, label) => `<th data-sort="${k}">${label}${key === k ? (dir < 0 ? " ▼" : " ▲") : ""}</th>`;
  return `<div class="card"><h4>己方武將（${list.length}）</h4>
    <table class="tbl"><thead><tr>${th("name", "姓名")}${th("lead", "統")}${th("war", "武")}${th("int", "智")}${th("pol", "政")}${th("cha", "魅")}${th("loyalty", "忠")}${th("location", "駐地")}<th>職</th><th>官</th></tr></thead>
    <tbody>${sorted.map((o) => `<tr class="click" data-officer="${o.id}"><td>${esc(o.name)}${o.acted ? ' <span class="pill" style="color:#6b7a6e">已動</span>' : ""}${o.wounded > 0 ? ' <span class="pill" style="color:#f0a0a0">傷</span>' : ""}</td><td>${o.stats.lead}</td><td>${o.stats.war}</td><td>${o.stats.int}</td><td>${o.stats.pol}</td><td>${o.stats.cha}</td><td class="${o.loyalty > 70 ? "loyal-hi" : o.loyalty > 45 ? "loyal-mid" : "loyal-lo"}">${o.loyalty}</td><td>${esc(s.cities[o.location]?.name ?? "—")}</td><td>${o.position ? POSITIONS[o.position].name : "—"}</td><td>${o.office ? officeName(o.office, o.state) : "—"}</td></tr>`).join("")}</tbody></table>
    <div class="hint" style="margin-top:8px">點姓名查看詳情。君主可褒賞、任命、移動；仕官只可移駐自己至相鄰己城。每將每回合可行動一次。</div>
  </div>`;
}

function renderMilitaryPanel(s) {
  const armies = s.armies.filter((a) => a.state === s.playerState);
  const myCities = citiesOf(s, s.playerState);
  return `
    <div class="card"><h4>行軍中（${armies.length}）</h4>
      ${armies.length ? armies.map((a) => `<div class="kv"><span>${esc(s.officers[a.commander]?.name ?? "軍")}・${a.kind === "attack" ? "攻" : "移"}${esc(s.cities[a.target]?.name)}</span><span>${fmt(a.troops)}兵・${fmt(a.food)}糧・${a.turnsLeft <= 0 ? "抵達" : a.turnsLeft + "回合"}</span></div>`).join("") : `<div class="hint">無行軍。</div>`}
    </div>
    <div class="card"><h4>調度</h4>
      <div class="hint">於城市頁按「軍事」出陣／移動；或選下方城市快速出陣。</div>
      <div class="cmd-row">${myCities.filter((c) => c.adjacent.some((id) => s.cities[id]?.active && s.cities[id]?.state && s.cities[id].state !== s.playerState)).map((c) => `<button class="btn btn-sm" data-attackfrom="${c.id}">${esc(c.name)}出陣</button>`).join("") || '<span class="hint">無相鄰敵城。</span>'}</div>
    </div>`;
}

function renderDiplomacyPanel(s) {
  const st = s.states[s.playerState];
  const others = Object.values(s.states).filter((x) => x.alive && x.key !== s.playerState);
  const myRank = RANKS[st.rank ?? "hou"];
  const holder = isSonHolder(s, s.playerState);
  const zhouCard = holder && st.alive ? `
    <div class="card"><h4 style="color:#fde68a">${s.playerState === "zhou" ? "天子令" : "帝令"} Son of Heaven</h4>
      <div class="field"><label>對象（公敵／封爵用）</label><select id="zhou-target">${others.map((o) => `<option value="${o.key}">${stateName(o.key)}（${o.emperor ? "帝" : RANKS[o.rank ?? "hou"].name}・好感${affinityOf(o.relations[s.playerState])}）</option>`).join("")}</select></div>
      <div class="cmd-row">${Object.entries(ZHOU_COMMANDS).map(([k, d]) => {
        const cd = s.zhouCooldowns?.[`${s.playerState}:${k}`] ?? 0;
        const ready = cd <= s.turn;
        return `<button class="btn btn-sm ${ready ? "" : "btn-ghost"}" data-zhou="${k}" ${ready ? "" : "disabled"} title="${d.desc}">${d.name}${ready ? "" : `（第${cd}回合）`}</button>`;
      }).join("")}</div>
      <div class="hint" style="margin-top:8px">公敵：天下共討之（冷卻12回合）。封爵：爵升一級、其對本朝好感+20（冷卻6）。收稅：好感>30者納國都金10%，拒者好感-5（冷卻12）。</div>
    </div>` : "";
  const proclaimCard = !holder && st.rank === "wang" && s.playerState !== "zhou" && st.alive ? `
    <div class="card"><h4 style="color:#e05252">稱帝 Proclaim Emperor</h4>
      <div class="hint">爵已至王，可稱帝建元：獲天子令（公敵／封爵／收稅）。然天下諸侯將擇臣服或奉周室討伐——討伐者與本國好感歸零、開戰（可再送禮、賜爵修好）。周室必討。</div>
      <div class="cmd-row"><button class="btn btn-sm btn-danger" data-proclaim="1">稱帝 ▶</button></div>
    </div>` : "";
  const allegCard = s.pendingAllegiance ? `
    <div class="card" style="border-color:#e05252"><h4 style="color:#e05252">天下有變：${stateName(s.pendingAllegiance.emperor)}稱帝！</h4>
      <div class="hint">臣服：納歲貢、得庇護（好感+20）。討伐：奉周室之詔，與之好感歸零、開戰。</div>
      <div class="cmd-row"><button class="btn btn-sm" data-alleg="submit">臣服</button><button class="btn btn-sm btn-danger" data-alleg="punish">討伐</button></div>
    </div>` : "";
  return `<div class="card"><h4>外交 Relations <span class="pill" style="color:#fde68a;border-color:#fde68a66">本國爵位：${myRank.name}（君主全能力+${myRank.bonus}）</span></h4>
    ${others.map((o) => {
      const r = st.relations[o.key];
      const aff = affinityOf(r);
      const tier = tierOf(aff);
      const tags = [r.alliance ? "盟約" : "", r.nap ? "互不侵犯" : "", r.trade ? "通商" : "", r.war ? "戰爭" : "", o.vassalOf === s.playerState ? "臣服" : ""].filter(Boolean).join("・");
      return `<div class="kv"><span style="color:${stateColor(o.key)}">${stateName(o.key)} <span class="pill" style="color:${tier.color};border-color:${tier.color}66">${tier.name}</span> <span class="hint">${tags} ${o.emperor ? "帝" : RANKS[o.rank ?? "hou"].name}</span></span><span style="color:${tier.color}">好感 ${aff}</span></div>`;
    }).join("")}
    <div class="cmd-row" style="margin-top:12px"><button class="btn btn-sm" data-dip="open">遣使外交</button></div>
    <div class="hint" style="margin-top:8px">好感度分級：同盟>80・普通>50・險惡>30・敵對>10・≤10戰爭。締盟須好感>80；合縱可聯合諸侯共抗強敵。結果受國力、軍力、好感、武將能力、性格影響。</div>
  </div>${allegCard}${proclaimCard}${zhouCard}`;
}

function renderIntelPanel(s) {
  const myCities = citiesOf(s, s.playerState);
  return `<div class="card"><h4>計略 Intelligence</h4>
    <div class="hint">流言（敵治安・忠誠↓）、破壞（相鄰敵城防↓）、離間（敵將忠誠↓）。成功率受智力、敵方謀士、特技影響。選城市施計：</div>
    <div class="cmd-row">${myCities.map((c) => `<button class="btn btn-sm" data-intelfrom="${c.id}">${esc(c.name)}</button>`).join("")}</div>
  </div>`;
}

function renderLogPanel(s) {
  const items = [...s.log].reverse().slice(0, 120);
  return `<div class="card"><h4>事件簿 Chronicle</h4><div class="log-feed">
    ${items.map((l) => `<div class="log-item ${l.kind}"><span class="when">${yearLabel(l.year)}${MONTH_LABELS[l.month - 1]}</span> ${esc(l.text)}</div>`).join("") || '<div class="hint">暫無記錄。</div>'}
  </div></div>`;
}

function wirePanel() {
  wirePortraits(app);
  app.querySelectorAll("[data-defect]").forEach((b) => b.addEventListener("click", () => {
    const s = ui.state;
    const officer = s.officers[s.playerOfficerId];
    const home = s.cities[officer?.location];
    if (!officer || officer.status !== "active" || !home || officer.acted || officer.wounded > 0) return;
    const targets = home.adjacent.map((id) => s.cities[id]).filter((city) => city?.active && city.state && city.state !== officer.state && s.states[city.state]?.alive);
    if (!targets.length) return;
    const options = targets.map((city) => `<option value="${esc(city.id)}">${esc(city.name)}・${esc(s.states[city.state].name)}</option>`).join("");
    const taskCount = (s.tasks ?? []).filter((task) => task.status === "active").length;
    openModal("改投他國？", `<div class="field"><label>移駐並投效</label><select id="defect-city">${options}</select></div><p>此舉消耗本回合行動並把玩家控制轉至新國。官職、太守職位及${taskCount}項未完任務將解除；任務不扣信任或功績。忠誠改為 55，城池歸屬與國際關係不變。</p>`,
      '<button class="btn" id="modal-cancel">返回</button><button class="btn btn-primary" id="confirm-defect">確認投效</button>');
    document.querySelector("#confirm-defect").addEventListener("click", () => {
      const cityId = document.querySelector("#defect-city").value;
      const result = defectOfficer(s, cityId);
      if (!result.ok) { toast(result.reason); return; }
      ui.playerState = s.playerState;
      ui.selectedCity = cityId;
      saves.autosave(s);
      closeModal();
      render();
      toast(`已改投${s.states[s.playerState].name}。`);
    });
  }));
  app.querySelectorAll("[data-resign]").forEach((b) => b.addEventListener("click", () => {
    const s = ui.state;
    const officer = s.officers[s.playerOfficerId];
    if (!officer || officer.status !== "active" || s.states[officer.state]?.ruler === officer.id) return;
    const cityName = s.cities[officer.location]?.name ?? "當前城市";
    const activeTasks = (s.tasks ?? []).filter((task) => task.status === "active").length;
    openModal("辭官退隱？", `<p>${esc(officer.name)}將離開朝廷並退隱於${esc(cityName)}。</p><p>官職與太守職位將解除，${activeTasks}項未完任務作廢且不扣信任。城池歸屬不變，本局將以自願退隱結束。</p>`,
      '<button class="btn" id="modal-cancel">返回</button><button class="btn btn-primary" id="confirm-resign">確認辭官</button>');
    document.querySelector("#confirm-resign").addEventListener("click", () => {
      closeModal();
      const result = resignOfficer(s);
      if (result.ok) { saves.autosave(s); ui.screen = "outcome"; render(); }
      else toast(result.reason);
    });
  }));
  app.querySelectorAll("[data-work]").forEach(b => b.addEventListener("click", () => {
    const task = ui.state.tasks.find(t => t.id === b.dataset.work);
    if (canDeclineTask(ui.state, task)) openDomestic(task.city, task.stat ?? "recruit");
  }));
  app.querySelectorAll("[data-transfer]").forEach((b) => b.addEventListener("click", () => {
    const res = transferOfficer(ui.state, ui.state.playerOfficerId, b.dataset.transfer);
    if (res.ok) { saves.autosave(ui.state); render(); toast("已移駐。"); }
    else toast(res.reason);
  }));
  app.querySelectorAll("[data-officer]").forEach((tr) => tr.addEventListener("click", () => openOfficer(tr.dataset.officer)));
  app.querySelectorAll("[data-sort]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    if (ui.officerSort.key === k) ui.officerSort.dir *= -1; else { ui.officerSort.key = k; ui.officerSort.dir = -1; }
    render();
  }));
  app.querySelectorAll("[data-cmd]").forEach((b) => b.addEventListener("click", () => {
    const cmd = b.dataset.cmd;
    if (cmd === "domestic") openDomestic(ui.selectedCity);
    else if (cmd === "recruit") openDomestic(ui.selectedCity, "recruit");
    else if (cmd === "military") openMilitary(ui.selectedCity);
    else if (cmd === "personnel") openPersonnel(ui.selectedCity);
    else if (cmd === "intel") openIntel(ui.selectedCity);
    else if (cmd === "transport") openTransport(ui.selectedCity);
    else if (cmd === "tax") openTax();
  }));
  app.querySelectorAll("[data-attackfrom]").forEach((b) => b.addEventListener("click", () => openMilitary(b.dataset.attackfrom, "attack")));
  app.querySelectorAll("[data-intelfrom]").forEach((b) => b.addEventListener("click", () => openIntel(b.dataset.intelfrom)));
  app.querySelector("[data-dip='open']")?.addEventListener("click", () => openDiplomacy());
  app.querySelector("[data-proclaim]")?.addEventListener("click", () => {
    openModal("稱帝 Proclaim Emperor", `<div class="hint" style="line-height:2">稱帝後獲天子令（公敵／封爵／收稅）。<br>諸侯將選擇：<b>臣服</b>（納歲貢、好感+20）或<b>奉周室討伐</b>（與本國好感歸零、開戰）。周室必討。<br>開戰後仍可送禮、賜爵修好。此舉不可逆。</div>`,
      `<button class="btn" id="modal-cancel">取消</button><button class="btn btn-danger" id="proclaim-go">稱帝 ▶</button>`);
    ui.modal.wire = (el) => {
      el.querySelector("#modal-cancel").addEventListener("click", closeModal);
      el.querySelector("#proclaim-go").addEventListener("click", () => {
        const res = proclaimEmperor(ui.state, ui.state.playerState);
        closeModal();
        if (res.ok) { toast("已稱帝！詔行天下。"); saves.autosave(ui.state); render(); } else toast(res.reason);
      });
    };
    renderModal();
  });
  app.querySelectorAll("[data-alleg]").forEach((b) => b.addEventListener("click", () => {
    const res = resolveAllegiance(ui.state, b.dataset.alleg);
    if (res.ok) { toast(b.dataset.alleg === "submit" ? "已臣服納貢。" : "奉詔討伐！"); saves.autosave(ui.state); render(); } else toast(res.reason);
  }));
  app.querySelectorAll("[data-zhou]").forEach((b) => b.addEventListener("click", () => {
    const cmd = b.dataset.zhou;
    const target = app.querySelector("#zhou-target")?.value ?? null;
    const res = zhouCommand(ui.state, cmd, cmd === "tax" ? null : target);
    if (res.ok) { toast(res.text ?? "天子令已頒。"); saves.autosave(ui.state); render(); }
    else toast(res.reason);
  }));
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
function openModal(title, body, foot, wide = false) {
  ui.modal = { title, body, foot, wide };
  renderModal();
}
function closeModal() { ui.modal = null; renderModal(); }

function renderModal() {
  document.querySelector(".modal-backdrop")?.remove();
  if (ui.debate) { renderDebateModal(); return; }
  if (ui.battle) { renderBattleModal(); return; }
  if (!ui.modal) return;
  const { title, body, foot, wide } = ui.modal;
  const el = document.createElement("div");
  el.className = "modal-backdrop";
  el.innerHTML = `<div class="modal ${wide ? "wide" : ""}"><div class="modal-head"><h3>${title}</h3><button class="btn btn-sm btn-ghost" id="modal-x">✕</button></div><div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ""}</div>`;
  document.body.appendChild(el);
  el.querySelector("#modal-x").addEventListener("click", closeModal);
  el.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
  el.addEventListener("click", (e) => { if (e.target === el) closeModal(); });
  if (ui.modal.wire) ui.modal.wire(el);
}

function officerOptions(cityId, filter = () => true) {
  const lord = ui.state.states[ui.state.playerState]?.ruler === ui.state.playerOfficerId;
  return activeOfficersInCity(ui.state, cityId).filter((o) => !o.acted && o.wounded <= 0 && (lord || o.id === ui.state.playerOfficerId) && filter(o));
}

function openDomestic(cityId, preset) {
  const c = ui.state.cities[cityId];
  const officers = officerOptions(cityId);
  if (!officers.length) { toast("城中無可行動之武將。"); return; }
  let action = preset ?? "agriculture";
  let officerId = officers[0].id;
  let troopType = "infantry";
  let lastResult = "";
  const body = () => `
    <div class="field"><label>指令 Command（${esc(c.name)}・金${fmt(c.gold)}・糧${fmt(c.food)}）</label>
      <div class="opt-grid">${Object.entries(DOMESTIC).map(([k, d]) => `<button class="opt ${k === action ? "sel" : ""}" data-act="${k}"><div class="t">${d.name}</div><div class="d">${d.desc}${d.gold ? " ・" + d.gold + "金" : ""}${d.food ? " ・" + d.food + "糧" : ""}</div></button>`).join("")}</div>
    </div>
    <div class="field"><label>執行武將 Officer</label><select id="dom-officer">${officers.map((o) => `<option value="${o.id}" ${o.id === officerId ? "selected" : ""}>${esc(o.name)}（政${o.stats.pol} 魅${o.stats.cha} 統${o.stats.lead}）</option>`).join("")}</select></div>
    ${action === "recruit" ? `<div class="field"><label>兵種 Troop Type（徵兵上限＝人口20%＝${fmt(troopCap(c))}，現駐兵${fmt(c.troops)}；特殊兵種只限本國）</label><div class="opt-grid">${Object.values(TROOP_TYPES).filter((t) => !t.states || t.states.includes(ui.state.playerState)).map((t) => { const blocked = t.riverOnly && c.terrain !== "river"; return `<button class="opt ${t.id === troopType ? "sel" : ""}" data-tt="${t.id}" ${blocked ? "disabled" : ""}><div class="t">${t.name}${t.rating ? ` <span class="pill">評${t.rating}</span>` : ""}${blocked ? ` <span class="pill" style="color:#f0a0a0">限水鄉</span>` : ""}</div><div class="d">攻×${t.attack} 防×${t.defense}・${t.gold}金/${t.food}糧（每千）</div></button>`; }).join("")}</div></div>` : ""}
    <div id="dom-result">${lastResult}</div>`;
  const wire = (el) => {
    el.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => { action = b.dataset.act; refresh(); }));
    el.querySelectorAll("[data-tt]").forEach((b) => b.addEventListener("click", () => { troopType = b.dataset.tt; refresh(); }));
    el.querySelector("#dom-officer").addEventListener("change", (e) => { officerId = e.target.value; });
    el.querySelector("#dom-go").addEventListener("click", () => {
      const res = develop(ui.state, cityId, action, officerId, troopType);
      if (res.ok) { lastResult = `<div class="result-msg ok">${esc(res.label ?? "成功")}。</div>`; beep(520); saves.autosave(ui.state); renderGame(); refresh(); }
      else { lastResult = `<div class="result-msg no">${esc(res.reason)}</div>`; refresh(); }
    });
  };
  const refresh = () => { ui.modal.body = body(); ui.modal.wire = wire; renderModal(); };
  openModal(`內政・${esc(c.name)}`, body(), `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="dom-go">執行</button>`);
  ui.modal.wire = (el) => { wire(el); el.querySelector("#modal-cancel").addEventListener("click", closeModal); };
  renderModal();
}

function openMilitary(cityId, mode = "attack") {
  const c = ui.state.cities[cityId];
  const s = ui.state;
  const officers = officerOptions(cityId);
  if (!officers.length) { toast("城中無可行動之武將為帥。"); return; }
  const targets = c.adjacent.map((id) => s.cities[id]).filter((n) => n?.active && n.state);
  const enemyTargets = targets.filter((n) => n.state !== s.playerState);
  const ownTargets = targets.filter((n) => n.state === s.playerState);
  let kind = mode === "attack" && enemyTargets.length ? "attack" : "move";
  let commander = officers.sort((a, b) => b.stats.lead - a.stats.lead)[0].id;
  let target = (kind === "attack" ? enemyTargets : ownTargets)[0]?.id ?? "";
  let vices = [];
  let troops = Math.min(c.troops - 500, 20000, commandCap(s, commander));
  let food = Math.round(troops * 0.12);
  const capNow = () => armyCap(s, [commander, ...vices]);
  const body = () => `
    <div class="field"><label>行動</label><div class="diff-row">
      <button class="btn btn-sm ${kind === "attack" ? "sel" : ""}" data-kind="attack" ${enemyTargets.length ? "" : "disabled"}>出陣攻擊</button>
      <button class="btn btn-sm ${kind === "move" ? "sel" : ""}" data-kind="move" ${ownTargets.length ? "" : "disabled"}>移駐己城</button>
    </div></div>
    <div class="field"><label>主帥 Commander</label><select id="mil-cmd">${officers.map((o) => `<option value="${o.id}" ${o.id === commander ? "selected" : ""}>${esc(o.name)}（統${o.stats.lead} 武${o.stats.war} 智${o.stats.int}）</option>`).join("")}</select></div>
    <div class="field"><label>目標 Target</label><select id="mil-target">${(kind === "attack" ? enemyTargets : ownTargets).map((n) => `<option value="${n.id}" ${n.id === target ? "selected" : ""}>${esc(n.name)}（${stateName(n.state)}・${fmt(n.troops)}兵・防${n.defense}）</option>`).join("") || '<option value="">無相鄰目標</option>'}</select></div>
    <div class="field"><label>副將 Vice-generals（加領兵上限、戰棋副將加成；最多2員上場）</label>
      <div class="cmd-row" style="margin:0">${officers.filter((o) => o.id !== commander).map((o) => `<label class="pill" style="cursor:pointer;color:${vices.includes(o.id) ? "#e6c65a" : "var(--muted)"};border-color:${vices.includes(o.id) ? "#e6c65a" : "var(--line2)"}"><input type="checkbox" data-vice="${o.id}" ${vices.includes(o.id) ? "checked" : ""} style="margin-right:4px">${esc(o.name)}（+${fmt(commandCap(s, o.id))}）</label>`).join("") || '<span class="hint">城中無其他武將。</span>'}</div>
    </div>
    <div class="field"><label>兵力 Troops（城內${fmt(c.troops)}，須留500守城；領兵上限${fmt(capNow())}）：<b id="mil-troops-val">${fmt(troops)}</b></label><input type="range" id="mil-troops" min="1000" max="${Math.max(1000, Math.min(c.troops - 500, capNow()))}" step="500" value="${Math.min(troops, capNow())}"></div>
    <div class="hint">領兵上限：爵位 王20,000／公16,000／伯14,000／侯12,000；官位 相國10,000→郎中2,000；無爵無官1,000。全軍上限＝各將之和（可於出陣時加副將）。</div>
    <div class="field"><label>攜糧 Food（城內${fmt(c.food)}）：<b id="mil-food-val">${fmt(food)}</b></label><input type="range" id="mil-food" min="0" max="${c.food}" step="500" value="${Math.min(food, c.food)}"></div>
    <div class="hint">行軍一回合抵達。攻軍抵達後進入戰鬥；糧盡則士氣潰散減員。</div>
    <div id="mil-result"></div>`;
  const wire = (el) => {
    el.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => { kind = b.dataset.kind; target = (kind === "attack" ? enemyTargets : ownTargets)[0]?.id ?? ""; refresh(); }));
    el.querySelector("#mil-cmd").addEventListener("change", (e) => { commander = e.target.value; vices = vices.filter((id) => id !== commander); troops = Math.min(troops, capNow()); refresh(); });
    el.querySelectorAll("[data-vice]").forEach((cb) => cb.addEventListener("change", () => {
      const id = cb.dataset.vice;
      vices = cb.checked ? [...vices, id] : vices.filter((x) => x !== id);
      troops = Math.min(troops, capNow());
      refresh();
    }));
    el.querySelector("#mil-target").addEventListener("change", (e) => { target = e.target.value; });
    el.querySelector("#mil-troops").addEventListener("input", (e) => { troops = +e.target.value; el.querySelector("#mil-troops-val").textContent = fmt(troops); });
    el.querySelector("#mil-food").addEventListener("input", (e) => { food = +e.target.value; el.querySelector("#mil-food-val").textContent = fmt(food); });
    el.querySelector("#mil-go").addEventListener("click", () => {
      if (!target) { el.querySelector("#mil-result").innerHTML = `<div class="result-msg no">請選目標。</div>`; return; }
      const fn = kind === "attack" ? attack : moveArmy;
      const res = fn(ui.state, cityId, target, troops, commander, vices, food);
      if (res.ok) { closeModal(); beep(300, 0.12, "square"); saves.autosave(ui.state); render(); toast(kind === "attack" ? "出陣！" : "移駐！"); }
      else el.querySelector("#mil-result").innerHTML = `<div class="result-msg no">${esc(res.reason)}</div>`;
    });
  };
  const refresh = () => { ui.modal.body = body(); ui.modal.wire = wire; renderModal(); };
  openModal(`軍事・${esc(c.name)}`, body(), `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="mil-go">出發</button>`);
  ui.modal.wire = (el) => { wire(el); el.querySelector("#modal-cancel").addEventListener("click", closeModal); };
  renderModal();
}

function openTransport(cityId) {
  const c = ui.state.cities[cityId];
  const own = c.adjacent.map((id) => ui.state.cities[id]).filter((n) => n?.active && n.state === ui.state.playerState);
  if (!own.length) { toast("無相鄰己方城市可運輸。"); return; }
  let target = own[0].id, gold = 0, food = 0;
  const body = () => `
    <div class="field"><label>目標</label><select id="tr-target">${own.map((n) => `<option value="${n.id}" ${n.id === target ? "selected" : ""}>${esc(n.name)}</option>`).join("")}</select></div>
    <div class="field"><label>金（${fmt(c.gold)}）：<b id="tr-gold-val">${fmt(gold)}</b></label><input type="range" id="tr-gold" min="0" max="${c.gold}" step="100" value="${gold}"></div>
    <div class="field"><label>糧（${fmt(c.food)}）：<b id="tr-food-val">${fmt(food)}</b></label><input type="range" id="tr-food" min="0" max="${c.food}" step="500" value="${food}"></div>
    <div id="tr-result"></div>`;
  const wire = (el) => {
    el.querySelector("#tr-target").addEventListener("change", (e) => { target = e.target.value; });
    el.querySelector("#tr-gold").addEventListener("input", (e) => { gold = +e.target.value; el.querySelector("#tr-gold-val").textContent = fmt(gold); });
    el.querySelector("#tr-food").addEventListener("input", (e) => { food = +e.target.value; el.querySelector("#tr-food-val").textContent = fmt(food); });
    el.querySelector("#tr-go").addEventListener("click", () => {
      const res = transport(ui.state, cityId, target, gold, food);
      if (res.ok) { closeModal(); render(); toast("運輸完成。"); } else el.querySelector("#tr-result").innerHTML = `<div class="result-msg no">${esc(res.reason)}</div>`;
    });
  };
  openModal(`運輸・${esc(c.name)}`, body(), `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="tr-go">運輸</button>`);
  ui.modal.wire = (el) => { wire(el); el.querySelector("#modal-cancel").addEventListener("click", closeModal); };
  renderModal();
}

function openTax() {
  const st = ui.state.states[ui.state.playerState];
  const body = `<div class="field"><label>稅率（影響金收入與治安）</label><div class="diff-row">
    ${Object.entries(TAX_RATES).map(([k, v]) => `<button class="btn ${st.taxRate === k ? "sel" : ""}" data-tax="${k}">${{ low: "低稅", normal: "中稅", high: "高稅" }[k]}（×${v}）</button>`).join("")}
  </div></div><div class="hint">高稅：金×1.5，但每回合治安−2。低稅：金×0.6，治安較穩。</div>`;
  openModal("稅率 Taxation", body, `<button class="btn" id="modal-cancel">關閉</button>`);
  ui.modal.wire = (el) => {
    el.querySelector("#modal-cancel").addEventListener("click", closeModal);
    el.querySelectorAll("[data-tax]").forEach((b) => b.addEventListener("click", () => {
      const { setTaxRate } = engineRef; setTaxRate(ui.state, ui.state.playerState, b.dataset.tax); closeModal(); render();
    }));
  };
  renderModal();
}

function openPersonnel(cityId) {
  const c = ui.state.cities[cityId];
  const officers = officerOptions(cityId);
  const free = freeOfficersInCity(ui.state, cityId);
  const captured = Object.values(ui.state.officers).filter((o) => o.location === cityId && o.status === "captured");
  const body = `
    <div class="card"><h4>探索・登用</h4>
      <div class="hint">在野：${free.map((o) => esc(o.name)).join("、") || "無"}。被俘：${captured.map((o) => esc(o.name)).join("、") || "無"}。</div>
      <div class="cmd-row">
        <button class="btn btn-sm" id="per-search">探索（100金）</button>
        ${[...free, ...captured].map((o) => `<button class="btn btn-sm" data-recruit="${o.id}">登用${esc(o.name)}</button>`).join("")}
      </div><div id="per-result"></div>
    </div>
    ${ui.state.states[ui.state.playerState]?.ruler === ui.state.playerOfficerId ? `<div class="card"><h4>任命太守</h4>
      <div class="cmd-row">${activeOfficersInCity(ui.state, cityId).map((o) => `<button class="btn btn-sm" data-gov="${o.id}">${esc(o.name)}（政${o.stats.pol}）</button>`).join("") || '<span class="hint">無武將。</span>'}</div>
    </div>` : `<div class="hint">任命太守僅限君主。</div>`}`;
  openModal(`人事・${esc(c.name)}`, body, `<button class="btn" id="modal-cancel">關閉</button>`);
  ui.modal.wire = (el) => {
    el.querySelector("#modal-cancel").addEventListener("click", closeModal);
    const show = (res) => { el.querySelector("#per-result").innerHTML = res.ok ? `<div class="result-msg ok">${res.found ? "發現" + esc(ui.state.officers[res.found].name) + "！" : res.recruited ? "登用成功！" : res.recruited === false ? "登用失敗。" : "完成。"}</div>` : `<div class="result-msg no">${esc(res.reason)}</div>`; renderGame(); };
    el.querySelector("#per-search").addEventListener("click", () => {
      if (!officers.length) { toast("無可行動武將。"); return; }
      show(search(ui.state, cityId, officers[0].id));
    });
    el.querySelectorAll("[data-recruit]").forEach((b) => b.addEventListener("click", () => {
      if (!officers.length) { toast("無可行動武將。"); return; }
      show(recruitOfficer(ui.state, cityId, b.dataset.recruit, officers[0].id, 2000));
    }));
    el.querySelectorAll("[data-gov]").forEach((b) => b.addEventListener("click", () => {
      const res = appointGovernor(ui.state, cityId, b.dataset.gov);
      if (res.ok) { closeModal(); render(); toast("已任命太守。"); } else toast(res.reason);
    }));
  };
  renderModal();
}

function openIntel(cityId) {
  const c = ui.state.cities[cityId];
  const officers = officerOptions(cityId, (o) => o.stats.int > 50);
  if (!officers.length) { toast("城中無智力>50且未行動之武將。"); return; }
  const enemies = Object.values(ui.state.cities).filter((n) => n.active && n.state && n.state !== ui.state.playerState);
  const adjacentEnemies = enemies.filter((n) => c.adjacent.includes(n.id));
  let type = "rumor", officerId = officers.sort((a, b) => b.stats.int - a.stats.int)[0].id, targetCity = (type === "sabotage" ? adjacentEnemies : enemies)[0]?.id ?? "";
  let targetOfficer = "";
  const body = () => {
    const tc = ui.state.cities[targetCity];
    const enemyOfficers = tc ? activeOfficersInCity(ui.state, targetCity).filter((o) => o.state !== ui.state.playerState) : [];
    return `
    <div class="field"><label>計略</label><div class="opt-grid">${Object.entries(STRATAGEMS).map(([k, d]) => `<button class="opt ${k === type ? "sel" : ""}" data-st="${k}"><div class="t">${d.name}</div><div class="d">${d.desc}・${d.gold}金</div></button>`).join("")}</div></div>
    <div class="field"><label>執行武將</label><select id="int-officer">${officers.map((o) => `<option value="${o.id}" ${o.id === officerId ? "selected" : ""}>${esc(o.name)}（智${o.stats.int}）</option>`).join("")}</select></div>
    <div class="field"><label>目標敵城${type === "sabotage" ? "（須相鄰）" : ""}</label><select id="int-city">${(type === "sabotage" ? adjacentEnemies : enemies).map((n) => `<option value="${n.id}" ${n.id === targetCity ? "selected" : ""}>${esc(n.name)}（${stateName(n.state)}）</option>`).join("") || '<option value="">無</option>'}</select></div>
    ${type === "discord" ? `<div class="field"><label>目標敵將</label><select id="int-officer-target">${enemyOfficers.map((o) => `<option value="${o.id}" ${o.id === targetOfficer ? "selected" : ""}>${esc(o.name)}（忠${o.loyalty}）</option>`).join("") || '<option value="">無</option>'}</select></div>` : ""}
    <div id="int-result"></div>`;
  };
  const wire = (el) => {
    el.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => { type = b.dataset.st; targetCity = (type === "sabotage" ? adjacentEnemies : enemies)[0]?.id ?? ""; refresh(); }));
    el.querySelector("#int-officer").addEventListener("change", (e) => { officerId = e.target.value; });
    el.querySelector("#int-city").addEventListener("change", (e) => { targetCity = e.target.value; refresh(); });
    el.querySelector("#int-officer-target")?.addEventListener("change", (e) => { targetOfficer = e.target.value; });
    el.querySelector("#int-go").addEventListener("click", () => {
      if (!targetCity) { el.querySelector("#int-result").innerHTML = `<div class="result-msg no">請選目標。</div>`; return; }
      const res = stratagem(ui.state, cityId, officerId, type, targetCity, targetOfficer || null);
      el.querySelector("#int-result").innerHTML = res.ok ? `<div class="result-msg ${res.success ? "ok" : "no"}">${res.success ? "計略成功！" : "計略失敗，為敵所識。"}</div>` : `<div class="result-msg no">${esc(res.reason)}</div>`;
      renderGame();
    });
  };
  const refresh = () => { ui.modal.body = body(); ui.modal.wire = wire; renderModal(); };
  openModal(`計略・${esc(c.name)}`, body(), `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="int-go">施計</button>`);
  ui.modal.wire = (el) => { wire(el); el.querySelector("#modal-cancel").addEventListener("click", closeModal); };
  renderModal();
}

function openDiplomacy() {
  const s = ui.state;
  const lord = s.states[s.playerState]?.ruler === s.playerOfficerId;
  const officers = officersOf(s, s.playerState).filter((o) => !o.acted && o.wounded <= 0 && (lord || o.id === s.playerOfficerId));
  if (!officers.length) { toast("無可行動之武將為使。"); return; }
  const others = Object.values(s.states).filter((x) => x.alive && x.key !== s.playerState);
  let action = "gift", toKey = others[0]?.key, officerId = officers.sort((a, b) => b.stats.cha - a.stats.cha)[0].id, amount = 3000, against = others[0]?.key;
  const body = () => `
    <div class="field"><label>外交行動</label><div class="opt-grid">${Object.entries(DIPLOMACY_ACTIONS).map(([k, d]) => `<button class="opt ${k === action ? "sel" : ""}" data-da="${k}"><div class="t">${d.name}</div><div class="d">${d.desc}</div></button>`).join("")}</div></div>
    <div class="field"><label>對象</label><select id="dip-to">${others.map((o) => { const aff = affinityOf(s.states[s.playerState].relations[o.key]); return `<option value="${o.key}" ${o.key === toKey ? "selected" : ""}>${stateName(o.key)}（好感${aff}・${tierOf(aff).name}）</option>`; }).join("")}</select></div>
    <div class="field"><label>使者</label><select id="dip-officer">${officers.map((o) => `<option value="${o.id}" ${o.id === officerId ? "selected" : ""}>${esc(o.name)}（魅${o.stats.cha} 智${o.stats.int}）</option>`).join("")}</select></div>
    ${action === "gift" ? `<div class="field"><label>贈金：<b id="dip-amt-val">${amount}</b></label><input type="range" id="dip-amt" min="1000" max="20000" step="1000" value="${amount}"></div>` : ""}
    ${action === "coalition" ? `<div class="field"><label>合縱對象（共抗）</label><select id="dip-against">${others.map((o) => `<option value="${o.key}" ${o.key === against ? "selected" : ""}>${stateName(o.key)}</option>`).join("")}</select></div>` : ""}
    <div id="dip-result"></div>`;
  const wire = (el) => {
    el.querySelectorAll("[data-da]").forEach((b) => b.addEventListener("click", () => { action = b.dataset.da; refresh(); }));
    el.querySelector("#dip-to").addEventListener("change", (e) => { toKey = e.target.value; });
    el.querySelector("#dip-officer").addEventListener("change", (e) => { officerId = e.target.value; });
    el.querySelector("#dip-amt")?.addEventListener("input", (e) => { amount = +e.target.value; el.querySelector("#dip-amt-val").textContent = amount; });
    el.querySelector("#dip-against")?.addEventListener("change", (e) => { against = e.target.value; });
    el.querySelector("#dip-go").addEventListener("click", () => {
      const res = diplomacy(ui.state, action, s.playerState, toKey, officerId, { amount, against, debate: true });
      if (res.ok && res.debate) { closeModal(); ui.debate = res.debate; renderModal(); return; }
      el.querySelector("#dip-result").innerHTML = res.ok ? `<div class="result-msg ${res.success ? "ok" : "no"}">${res.success ? "成功。" : "不成。"}（詳見事件簿）</div>` : `<div class="result-msg no">${esc(res.reason)}</div>`;
      renderGame();
    });
  };
  const refresh = () => { ui.modal.body = body(); ui.modal.wire = wire; renderModal(); };
  openModal("外交 Diplomacy", body(), `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="dip-go">遣使</button>`, true);
  ui.modal.wire = (el) => { wire(el); el.querySelector("#modal-cancel").addEventListener("click", closeModal); };
  renderModal();
}

function openOfficer(officerId) {
  const o = ui.state.officers[officerId];
  if (!o) return;
  const mine = o.state === ui.state.playerState;
  const city = ui.state.cities[o.location];
  const rels = Object.values(ui.state.officers).filter((x) => x.id !== o.id && x.state === o.state && x.location === o.location).slice(0, 6);
  const body = `
    <div class="officer-modal-profile">${portraitMarkup(o.id, o.name, "portrait-large")}<div><strong>${esc(o.name)}</strong><div class="hint">${o.state ? esc(stateName(o.state)) : "在野"}${o.office ? `・${esc(officeName(o.office, o.state))}` : ""}</div></div></div>
    <div class="kv"><span>所屬</span><span style="color:${stateColor(o.state)}">${o.state ? stateName(o.state) : "在野"}</span></div>
    <div class="kv"><span>駐地</span><span>${esc(city?.name ?? "—")}</span></div>
    <div class="kv"><span>年齡</span><span>${o.birth != null ? o.age + "（生於" + yearLabel(o.birth) + "）" : o.age + "（估算・待考）"}</span></div>
    <div class="kv"><span>忠誠</span><span class="${o.loyalty > 70 ? "loyal-hi" : o.loyalty > 45 ? "loyal-mid" : "loyal-lo"}">${o.loyalty}</span></div>
    <div class="kv"><span>野心</span><span>${o.ambition}</span></div>
    <div class="kv"><span>性格</span><span>${o.personality}</span></div>
    <div class="kv"><span>職位</span><span>${o.position ? POSITIONS[o.position].name : "—"}</span></div>
    <div class="kv"><span>官階</span><span>${o.office ? officeName(o.office, o.state) + `（全能力+${OFFICE_BY_KEY[o.office].bonus}）` : "—"}</span></div>
    ${o.state && ui.state.states[o.state]?.ruler === o.id ? `<div class="kv"><span>爵位</span><span style="color:#fde68a">${RANKS[ui.state.states[o.state].rank ?? "hou"].name}（君主全能力+${RANKS[ui.state.states[o.state].rank ?? "hou"].bonus}）</span></div>` : ""}
    <div class="stat-grid" style="margin-top:12px">
      ${statBar("統率", o.stats.lead, 100, "#e05252")}${statBar("武力", o.stats.war, 100, "#f0a060")}${statBar("智力", o.stats.int, 100, "#8ab4f0")}${statBar("政治", o.stats.pol, 100, "#a0d080")}${statBar("魅力", o.stats.cha, 100, "#c090f0")}
    </div>
    <div style="margin-top:10px">${o.traits.map((t) => `<span class="trait-tag" title="${esc(TRAITS[t]?.desc ?? "")}">${t}</span>`).join("") || '<span class="hint">無特技</span>'}</div>
    <div class="hint" style="margin-top:10px;line-height:1.8">${esc(o.bio)}</div>
    ${mine && o.status === "active" && ui.state.states[ui.state.playerState]?.ruler === ui.state.playerOfficerId ? `<div class="cmd-row" style="margin-top:12px">
      <button class="btn btn-sm" id="off-reward">褒賞（3000金・忠+10）</button>
      <button class="btn btn-sm" id="off-transfer">移動</button>
      <button class="btn btn-sm" id="off-general">任將軍</button>
      <button class="btn btn-sm" id="off-advisor">任謀士</button>
    </div>` : mine && o.status === "active" && o.id === ui.state.playerOfficerId ? `<div class="cmd-row" style="margin-top:12px">
      <button class="btn btn-sm" id="off-transfer">移駐相鄰己城</button>
    </div>` : ""}
    ${mine && o.status === "active" && ui.state.states[o.state]?.ruler === ui.state.playerOfficerId && ui.state.states[o.state]?.ruler !== o.id ? `
    <div class="field" style="margin-top:10px"><label>朝廷官階（任官付金，全能力加成；君主不任官）</label>
      <div class="cmd-row">
        <select id="off-office">${OFFICES.map((f) => `<option value="${f.key}">${officeName(f.key, o.state)} +${f.bonus}（${f.fee}金・${f.slots == null ? "不限" : f.slots + "席"}）</option>`).join("")}</select>
        <button class="btn btn-sm btn-primary" id="off-appoint">任官</button>
        ${o.office ? `<button class="btn btn-sm" id="off-dismiss">罷官</button>` : ""}
      </div>
    </div>` : ""}
    <div id="off-result"></div>`;
  openModal(`${esc(o.name)}${o.status === "captured" ? "（被俘）" : o.status === "free" ? "（在野）" : ""}`, body, `<button class="btn" id="modal-cancel">關閉</button>`);
  ui.modal.wire = (el) => {
    wirePortraits(el);
    el.querySelector("#modal-cancel").addEventListener("click", closeModal);
    el.querySelector("#off-reward")?.addEventListener("click", () => {
      const res = reward(ui.state, officerId, 3000);
      el.querySelector("#off-result").innerHTML = res.ok ? `<div class="result-msg ok">忠誠+${res.gain}。</div>` : `<div class="result-msg no">${esc(res.reason)}</div>`;
      renderGame();
    });
    el.querySelector("#off-transfer")?.addEventListener("click", () => { closeModal(); openTransfer(officerId); });
    el.querySelector("#off-general")?.addEventListener("click", () => { assignPosition(ui.state, officerId, "general"); closeModal(); render(); });
    el.querySelector("#off-advisor")?.addEventListener("click", () => { assignPosition(ui.state, officerId, "advisor"); closeModal(); render(); });
    el.querySelector("#off-appoint")?.addEventListener("click", () => {
      const res = appointOffice(ui.state, officerId, el.querySelector("#off-office").value);
      if (res.ok) { closeModal(); render(); toast("已任官。"); }
      else el.querySelector("#off-result").innerHTML = `<div class="result-msg no">${esc(res.reason)}</div>`;
    });
    el.querySelector("#off-dismiss")?.addEventListener("click", () => {
      const target = ui.state.officers[officerId];
      const names = { lead: "統率", war: "武力", int: "智力", pol: "政治", cha: "魅力" };
      const changes = Object.keys(names).map((key) => {
        const before = target.stats[key];
        const after = target.baseStats?.[key] ?? before;
        return before === after ? "" : `<li>${names[key]} ${before} → ${after}</li>`;
      }).filter(Boolean).join("") || "<li>能力值不變（目前已達上限）。</li>";
      const title = officeName(target.office, target.state);
      openModal("確認罷免官職？", `<p>${esc(target.name)}將卸任${esc(title)}，名額隨即釋出。</p><p>能力變化：</p><ul>${changes}</ul><p>忠誠、信任、功績及職位不變。</p>`,
        '<button class="btn" id="modal-cancel">保留官職</button><button class="btn btn-primary" id="confirm-dismiss">確認罷免</button>');
      document.querySelector("#confirm-dismiss").addEventListener("click", () => {
        const res = dismissOffice(ui.state, officerId);
        closeModal();
        if (res.ok) { render(); toast("已罷官。"); }
        else toast(res.reason);
      });
    });
  };
  renderModal();
}

function openTransfer(officerId) {
  const o = ui.state.officers[officerId];
  if (!o || o.status !== "active") { toast("武將不在職。"); return; }
  if (o.acted) { toast("本回合已行動。"); return; }
  if (o.wounded > 0) { toast(`${o.name}傷病未癒。`); return; }
  const from = ui.state.cities[o.location];
  if (!from || !from.officers.includes(officerId)) { toast("武將不在城中。"); return; }
  const targets = from.adjacent.map((id) => ui.state.cities[id]).filter((n) => n?.active && n.state === o.state);
  if (!targets.length) { toast("無相鄰己方城市可移動。"); return; }
  const body = `<div class="field"><label>移駐至</label><select id="tf-target">${targets.map((n) => `<option value="${n.id}">${esc(n.name)}</option>`).join("")}</select></div>`;
  openModal(`移動・${esc(o.name)}`, body, `<button class="btn" id="modal-cancel">關閉</button><button class="btn btn-primary" id="tf-go">移動</button>`);
  ui.modal.wire = (el) => {
    el.querySelector("#modal-cancel").addEventListener("click", closeModal);
    el.querySelector("#tf-go").addEventListener("click", () => {
      const res = transferOfficer(ui.state, officerId, el.querySelector("#tf-target").value);
      if (res.ok) { closeModal(); render(); toast("已移動。"); } else toast(res.reason);
    });
  };
  renderModal();
}

// ---- Save / Load ----
function openSaveLoad(mode) {
  const list = saves.list();
  const body = `<div class="hint" style="margin-bottom:12px">${mode === "save" ? "選擇存檔位（保存完整 Game State 於本瀏覽器 localStorage）。" : "選擇存檔讀取。"}</div>
    ${list.map((s) => `<div class="card save-slot-row">
      <div class="save-slot-meta"><b>${s.slot === "auto" ? "自動存檔" : `手動存檔 ${Number(s.slot.slice(4))}`}</b><div class="hint">${s.meta ? esc(s.meta.name) + "・第" + s.meta.turn + "回合・" + yearLabel(s.meta.year) + MONTH_LABELS[s.meta.month - 1] : "空"}</div></div>
      <div class="cmd-row" style="margin:0">
        ${mode === "save" && s.slot !== "auto" ? `<button class="btn btn-sm btn-primary" data-save="${s.slot}">保存</button>` : ""}
        ${s.exists ? `<button class="btn btn-sm" data-load="${s.slot}">讀取</button><button class="btn btn-sm btn-danger" data-del="${s.slot}">刪</button>` : ""}
      </div>
    </div>`).join("")}
    <div class="cmd-row"><button class="btn btn-sm" id="sl-export">匯出 JSON</button><button class="btn btn-sm" id="sl-import">匯入 JSON</button><input type="file" id="sl-file" accept="application/json" style="display:none"></div>`;
  openModal(mode === "save" ? "保存 Save" : "讀取 Load", body, `<button class="btn" id="modal-cancel">關閉</button>`);
  ui.modal.wire = (el) => {
    el.querySelector("#modal-cancel").addEventListener("click", closeModal);
    el.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", () => { saves.save(b.dataset.save, ui.state); closeModal(); render(); toast("已保存。"); }));
    el.querySelectorAll("[data-load]").forEach((b) => b.addEventListener("click", () => {
      try { ui.state = saves.load(b.dataset.load); ui.playerState = ui.state.playerState; ui.screen = ui.state.outcome ? "outcome" : "game"; ui.selectedCity = citiesOf(ui.state, ui.playerState)[0]?.id; closeModal(); render(); toast("已讀取。"); }
      catch (e) { toast(e.message); }
    }));
    el.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => { saves.delete(b.dataset.del); openSaveLoad(mode); }));
    el.querySelector("#sl-export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(ui.state, null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `warring-states-${ui.state.scenarioId}-t${ui.state.turn}.json`; a.click(); URL.revokeObjectURL(a.href);
    });
    el.querySelector("#sl-import").addEventListener("click", () => el.querySelector("#sl-file").click());
    el.querySelector("#sl-file").addEventListener("change", (e) => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { try { const { deserialize } = saveRef; ui.state = deserialize(reader.result); ui.playerState = ui.state.playerState; ui.screen = ui.state.outcome ? "outcome" : "game"; closeModal(); render(); toast("已匯入。"); } catch (err) { toast(err.message); } };
      reader.readAsText(file);
    });
  };
  renderModal();
}

function openHelp() {
  const body = `
    <div class="hint" style="line-height:2">
      <b style="color:var(--bronze2)">遊戲目標</b>：統一天下（佔領所有城市）。失去所有城市則敗亡。<br>
      <b style="color:var(--bronze2)">仕官視角 C1</b>：開局可擇任一武將（預設君主）。非君主=仕官循環：主公之國由AI運行、每回合下任務（限期6回合），完成立功+信任、逾限-信任；功績自動拜官；你每回合行動一次（內政/徵兵/出陣/外交皆以你名義）；可移駐相鄰己城、辭官退隱或投效鄰國。被俘可待原城收復或三回合後返國，身死則仕途終結。褒賞與任官只限君主。君主視角則照舊統國。<br>
      <b style="color:var(--bronze2)">回合</b>：每回合＝一月。你行動後按「結束回合」，AI 諸侯行動、事件觸發、收支結算，然後行軍抵達／戰鬥。<br>
      <b style="color:var(--bronze2)">內政</b>：每將每回合行動一次。開墾／商業／城防／治安／訓練／徵兵／賑濟，真正影響 Game State。<b>徵兵上限＝人口×20%</b>（只限新增徵兵；駐兵可高於此，如歷史常備軍、增援、俘虜併入）。<br>
      <b style="color:var(--bronze2)">兵種</b>：步兵／騎兵／弩兵／車兵／水軍／銳士，各有攻擊力、防備力、成本與地形加成。徵兵時選兵種；戰鬥傷害按全軍兵種組成加權計算（騎兵平原強、弩兵守關強、車兵春秋平原強、水軍水鄉強）。<b>特殊兵種（只限該國徵募）</b>：周「近」評9（近衛）、秦「胡」評6（胡騎）／「射」評7（射士）、趙「胡」評6、韓魏齊「戈」評5（戈戟）、楚「卒」評6（楚卒）。<br>
      <b style="color:var(--bronze2)">野戰</b>：敵對兩軍同一路徑反向行軍（X→Y 對 Y→X，戰爭或好感≤30）於途中遭遇野戰：無城壘方格戰棋（玩家參戰），AI 對 AI 則在同一戰棋上自動打完；勝方續行軍、敗方潰散被俘。<br>
      <b style="color:var(--bronze2)">軍事／戰鬥</b>：出陣攻相鄰敵城，行軍一回合抵達後進入<b>方格戰棋戰場</b>（三國志式戰棋、原創介面）：兵種各有立體風格棋子，點己子→點綠格移動／點紅框攻擊；弩兵射程2；ZOC 貼敵只能移1格；地形格（平原／山地／關隘／水／林）影響移動與攻防；城防歸零後，攻軍移入城門格即可佔城。士氣、補給、單挑、天氣入計算——計算結果＋可控隨機，非純隨機。亦可「快速結算」由 AI 接手雙方、按同一戰棋規則打完；AI 對 AI 之戰亦在同一戰棋上自動打完。長平、伊闕、鄢郢、邯鄲、即墨、桂陵、馬陵附近之戰使用手繪「名戰場」地圖。<br>
      <b style="color:var(--bronze2)">外交</b>：贈禮／同盟／互不侵犯／通商／威脅／說服／合縱／破盟／求援／勸降。受國力、軍力、好感、武將能力、性格影響。<br>
      <b style="color:var(--bronze2)">好感度</b>：0–100。同盟>80・普通>50・險惡>30・敵對>10・≤10開戰。締結同盟須好感>80。<br>
      <b style="color:var(--bronze2)">爵位</b>：周朝官爵 王+10／公+7／伯+5／侯+3，加成<b>只限君主</b>全能力。初始按史實（楚吳越自稱王、宋公、秦鄭伯、餘侯）。<br>
      <b style="color:var(--bronze2)">官階</b>：相國(令尹)／上將軍／上卿／亞卿／卿／五大夫／上大夫／中大夫／下大夫／郎中，全能力+10至+1。於武將頁任官（付金、有名額），君主不任官。AI 亦自動任官。<br>
      <b style="color:var(--bronze2)">天子令</b>：扮演周時可用——公敵（天下共討）、封爵（爵升一級+好感20）、收稅（徵貢諸侯）。各有冷卻。<br>
      <b style="color:var(--bronze2)">稱帝</b>：非周君主爵至王可稱帝，獲同三天子令；諸侯擇臣服（歲貢+好感20）或奉周室討伐（好感歸零開戰，周室必討）；玩家勢力有臣服/討伐選擇卡；戰後可送禮賜爵修好。AI 強王亦可能稱帝。<br>
      <b style="color:var(--bronze2)">領軍</b>：任何武將皆可為主帥（無統率門檻）。<b>領兵上限</b>：爵位 王20,000／公16,000／伯14,000／侯12,000；官位 相國10,000→郎中2,000；無爵無官1,000；全軍上限＝各將之和。<br>
      <b style="color:var(--bronze2)">戰棋升級</b>：部隊以<b>武將為單位</b>（多餘武將任副將，副將能力¼计入、特技共享）；開戰前<b>軍議</b>佈陣＋方針（突擊/穩守/計略）；<b>單挑</b>為互動小遊戲（猛攻剋佯攻、佯攻剋固守、固守剋猛攻；HP歸零部隊潰滅）；林／山地可<b>埋伏</b>（首擊×1.3）；相鄰友軍夾擊觸發<b>連攜</b>（每鄰+15%，上限2）。<br>
      <b style="color:var(--bronze2)">經濟</b>：人口／金／糧規模×10（兵力不變），徵兵上限＝人口×20%。<br>
      <b style="color:var(--bronze2)">水戰</b>：水軍只限水鄉城市造船徵募；攻水鄉城而水軍&lt;30%則渡河士氣-10；遭遇戰任一方有水軍→水偏棋盤（水戰）；水軍在水格可用衝撞（×1.4自損1%）與火船（對水軍×1.8、天氣節制）。<br>
      <b style="color:var(--bronze2)">舌戰</b>：玩家遣使說服／同盟／互不侵犯／通商／合縱／勸降時開舌戰小遊戲：義剋利、利剋情、情剋威、威剋義；折敵詞鋒至零或五回合佔上風則行動必成，敗則不成；可罷論。AI 外交仍用公式。<br>
      <b style="color:var(--bronze2)">計略</b>：流言／破壞／離間，智力較量。<br>
      <b style="color:var(--bronze2)">存檔</b>：3 手動存檔位＋自動存檔，可匯出／匯入 JSON。<br><br>
      <b style="color:var(--bronze2)">史料分級 Provenance</b>：<br>
      ・<b>史實</b>：據《左傳》《史記》《戰國策》及楊寬《戰國史》、童書業《春秋史》框架。<br>
      ・<b>演義</b>：取材《東周列國志》（馮夢龍／蔡元放）——小說演義，非史實，已標記。<br>
      ・<b>待考</b>：Historical verification required——不確定之年代／歸屬／名諱，標記而非虛構。<br>
      武將能力值為<b>遊戲設計估值</b>，非歷史數據。地圖為<b>原創古風地理底圖</b>：海岸、渤海／黃海／東海、河水／江水／淮水／濟水／渭水／汾水／漢水及其支流、雲夢澤／洞庭／彭蠡澤／具區、太行／秦嶺／泰山／華山／巫山／燕山／大別山／南嶺／隴山山脈帶、林地、關隘城門；象牙色曲線為道路（虛線為山道），連接相鄰城市；城市坐標對照真實地理位置（經緯投影）；勢力範圍為整塊填色（Voronoi  cells 合併），黑線為國界、細線為內部郡界，近似疆界。生年不詳者年齡為估算。<br><br>
      <b style="color:var(--bronze2)">劇本</b>：前506柏舉之戰（春秋）、前350商鞅變法、前318合縱連橫、前284樂毅破齊／田單復齊、前260長平之戰、前238秦王親政。涵蓋孫臏、龐涓、商鞅、蘇秦、張儀、樂毅、田單、白起、廉頗、李牧、王翦、秦始皇等。
    </div>`;
  openModal("說明 Help", body, `<button class="btn btn-primary" id="modal-cancel">明白</button>`, true);
  ui.modal.wire = (el) => el.querySelector("#modal-cancel").addEventListener("click", closeModal);
  renderModal();
}

// ---- Hex war-chess battle modal (戰棋) ----
const TYPE_GLYPH = { infantry: "步", cavalry: "騎", crossbow: "弩", chariot: "車", navy: "水", elite: "銳", guard: "近", hu: "胡", archer: "射", ge: "戈", chu: "卒" };
const HEX_FILL = { plain: "#1c2620", mountain: "#2a2a22", pass: "#33291d", river: "#173039", forest: "#1b2a1b" };

function troopFigure(type, color) {
  const soldier = `<path d="M-4 -2v-4l4-3 4 3v4l-2 2v6h-4v-6z" fill="#d7c69d" stroke="#342719" stroke-width="1.3" stroke-linejoin="round"/><path d="M-5 -5 0 -10 5 -5z" fill="#80603b" stroke="#342719" stroke-width="1.2"/><path d="M-4 2h8M-2 6v4m4-4v4" stroke="#342719" stroke-width="1.5" stroke-linecap="round"/>`;
  if (type === "navy") return `<path d="M-12 5h24l-4 5H-8z" fill="#6b4931" stroke="#211910" stroke-width="1.4"/><path d="M0 -12v16M-1 -10l-8 8h8z" fill="#d8d0b8" stroke="#54462f" stroke-width="1.2"/><path d="M1 -8 9 0H1z" fill="${color}" stroke="#362817" stroke-width="1"/>`;
  if (type === "chariot") return `<circle cx="-8" cy="3" r="4" fill="#6b4931" stroke="#211910" stroke-width="1.6"/><circle cx="8" cy="3" r="4" fill="#6b4931" stroke="#211910" stroke-width="1.6"/><path d="M-12 -3h24v5h-24zM-9 -5l4-3h8l5 3M-8 3v4m16-4v4" fill="#b88c4e" stroke="#382719" stroke-width="1.3" stroke-linejoin="round"/><path d="M0 -7v-7m0 0-3 4m3-4 3 4" stroke="#d8c08a" stroke-width="1.4" stroke-linecap="round"/>`;
  if (type === "cavalry") return `<path d="M-12 2l4-5h8l4-4 5 2 4 5-3 2-2-3-4 1-2 5h-9l-2 4h-2l1-5-4 2z" fill="#9a7650" stroke="#342719" stroke-width="1.4" stroke-linejoin="round"/><path d="M-2 -6l1-5 4-2 4 2-1 4-4 2M0 -8l-3-3M-7 4l-2 5m10-5 2 5" fill="none" stroke="#342719" stroke-width="1.4" stroke-linecap="round"/><circle cx="4" cy="-11" r="1" fill="#201810"/><path d="M-1 -11v-5m0 0 5 2h-5" stroke="${color}" stroke-width="1.5"/>`;
  if (type === "crossbow") return `${soldier}<path d="M-12 -5h24M-9 -9l18 8M0 -13v16" fill="none" stroke="#d3bd86" stroke-width="1.6" stroke-linecap="round"/><path d="M8 -7l4 2-4 2" fill="none" stroke="#342719" stroke-width="1.4"/>`;
  if (type === "archer") return `${soldier}<path d="M8 -11q10 8 0 17M8 -11v17m0-9h7m-2-2 2 2-2 2" fill="none" stroke="#d3bd86" stroke-width="1.7" stroke-linecap="round"/>`;
  if (type === "ge") return `${soldier}<path d="M-10 -15v23m-4-18h8l-2 4h-6" fill="none" stroke="#d8c08a" stroke-width="1.8" stroke-linejoin="round"/>`;
  if (type === "hu") return `<path d="M-12 2l4-5h8l4-4 5 2 4 5-3 2-2-3-4 1-2 5h-9l-2 4h-2l1-5-4 2z" fill="#8d6746" stroke="#342719" stroke-width="1.4" stroke-linejoin="round"/><path d="M-2 -6l1-5 4-2 4 2-1 4-4 2M-7 4l-2 5m10-5 2 5M-1 -11v-7l7 2-7 2" fill="none" stroke="#342719" stroke-width="1.4" stroke-linecap="round"/><path d="M-1 -17l7 2-7 2" fill="${color}" stroke="#342719" stroke-width="1"/>`;
  if (type === "guard") return `${soldier}<path d="M-12 -3q-6 8 0 14 6-6 0-14z" fill="${color}" stroke="#f0d995" stroke-width="1.5"/><path d="M-12 -1v9m-3-4h6" stroke="#f0d995" stroke-width="1.1"/>`;
  if (type === "elite") return `${soldier}<path d="M-7 -10l-3-5 6 2 4-5 4 5 6-2-3 5M-6 0h-4v5h5m11-5h4v5H5" fill="#c49b4d" stroke="#342719" stroke-width="1.3" stroke-linejoin="round"/>`;
  if (type === "chu") return `${soldier}<path d="M-10 -15v22m0-22-4 5h8zM5 0q6 2 2 7l-4 2-3-3" fill="none" stroke="#d8c08a" stroke-width="1.8" stroke-linejoin="round"/>`;
  return `<path d="M-11 -2h5l2-5 4-2 4 2 2 5h5v8h-22z" fill="#9a7650" stroke="#342719" stroke-width="1.4" stroke-linejoin="round"/><path d="M-5 -5v-6l5-3 5 3v6M-3 0h6v6h-6z" fill="#d7c69d" stroke="#342719" stroke-width="1.3"/><path d="M0 -14v-4m0 0 7 2-7 2" stroke="${color}" stroke-width="1.7" stroke-linejoin="round"/>`;
}

function renderTroopPiece(u, x, y, color, selected, target, tip = "") {
  const glyph = TYPE_GLYPH[u.type] ?? "兵";
  const figure = troopFigure(u.type, color);
  const opacity = u.routed ? 0.45 : u.acted ? 0.58 : 1;
  const badges = Object.entries(u.status ?? {}).filter(([, n]) => n > 0).map(([k]) => STATUS_LABELS[k]?.icon).filter(Boolean);
  if (u.routed) badges.unshift("潰");
  if (u.hidden) badges.unshift("伏");
  const badgeSvg = badges.map((t, i) => `<g><circle cx="${x + 17}" cy="${y - 8 + i * 10}" r="5" fill="${t === "潰" ? "#7f1d1d" : t === "伏" ? "#1e3a5f" : "#6b2d12"}" stroke="#f0d995" stroke-width=".8"/><text x="${x + 17}" y="${y - 5 + i * 10}" text-anchor="middle" font-size="7" font-weight="800" fill="#fff1c5">${t}</text></g>`).join("");
  return `<g class="hex-unit ${selected ? "selected" : ""}" data-unit="${u.id}" role="button" tabindex="0" aria-label="${esc(u.officerId ? ui.state.officers[u.officerId]?.name : "部隊")} ${esc(TROOP_TYPES[u.type]?.name ?? u.type)} ${fmt(u.troops)}" style="cursor:pointer;opacity:${opacity}">
    <title>${esc(u.officerId ? ui.state.officers[u.officerId]?.name ?? "" : "部隊")} · ${esc(TROOP_TYPES[u.type]?.name ?? u.type)} · ${fmt(u.troops)}${u.routed ? " · 潰走" : ""}${tip ? " · " + esc(tip) : ""}</title>
    ${selected ? `<ellipse cx="${x}" cy="${y + 8}" rx="21" ry="18" fill="none" stroke="#f5d76e" stroke-width="2.5"/>` : ""}
    ${target ? `<ellipse cx="${x}" cy="${y + 8}" rx="21" ry="18" fill="none" stroke="#f07867" stroke-width="2.5" stroke-dasharray="4,3"/>` : ""}
    <ellipse cx="${x}" cy="${y + 17}" rx="15" ry="4" fill="#050806" opacity=".75"/>
    <path d="M${x - 15} ${y + 5}l15-7 15 7v7l-15 7-15-7z" fill="#30291e" stroke="#d6bd7c" stroke-width="1"/>
    <path d="M${x - 15} ${y + 5}l15 7v7l-15-7z" fill="#5a412a" stroke="#2a2116" stroke-width=".8"/>
    <path d="M${x + 15} ${y + 5}l-15 7v7l15-7z" fill="#211b15" stroke="#2a2116" stroke-width=".8"/>
    <path d="M${x - 15} ${y + 5}l15-7 15 7-15 7z" fill="${color}" stroke="#f0d995" stroke-width="1.2"/>
    <path d="M${x - 10} ${y + 4}l10-4 10 4-10 5z" fill="#fff0bd" opacity=".22"/>
    <g transform="translate(${x} ${y - 2})">${figure}</g>
    <text x="${x}" y="${y + 14}" text-anchor="middle" font-size="8" font-weight="800" fill="#fff1c5" stroke="#352719" stroke-width="1.8" paint-order="stroke">${glyph}</text>
    <text x="${x}" y="${y - 17}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#f6f0dc" stroke="#0c1210" stroke-width="2.2" paint-order="stroke">${u.isCmd ? "★" : ""}${kfmt(u.troops)}</text>
    <rect x="${x - 9}" y="${y + 21}" width="18" height="2.5" rx="1" fill="#101612"/><rect x="${x - 9}" y="${y + 21}" width="${18 * clamp(u.morale, 0, 100) / 100}" height="2.5" rx="1" fill="${u.morale > 60 ? "#68d391" : u.morale > 30 ? "#e5be5b" : "#e36a61"}"/>
    ${badgeSvg}
  </g>`;
}

function renderHexModal() {
  document.querySelector(".modal-backdrop")?.remove();
  const hb = ui.hex, b = hb.battle, s = ui.state;
  const city = b.cityId ? s.cities[b.cityId] : null;
  const label = city?.name ?? `野戰・${s.cities[b.army.from]?.name ?? ""}→${s.cities[b.army.target]?.name ?? ""}`;
  const playerSide = hb.playerSide;
  const el = document.createElement("div");
  el.className = "modal-backdrop";
  // ---- Duel overlay (單挑) ----
  if (hb.duel) {
    const D = hb.duel;
    const playerIsA = D.aSide === playerSide;
    const myHP = playerIsA ? D.aHP : D.dHP, foeHP = playerIsA ? D.dHP : D.aHP;
    const myName = playerIsA ? D.aName : D.dName, foeName = playerIsA ? D.dName : D.aName;
    el.innerHTML = `<div class="modal">
      <div class="modal-head"><h3>單挑・${esc(myName ?? "")} 對 ${esc(foeName ?? "")} <span class="weather-tag">第${D.round}回合</span></h3></div>
      <div class="modal-body">
        <div class="kv"><span>${esc(myName ?? "")}（你）</span><span class="${myHP > 40 ? "loyal-hi" : "loyal-lo"}">HP ${Math.max(0, myHP)}</span></div>
        <div class="kv"><span>${esc(foeName ?? "")}</span><span class="${foeHP > 40 ? "loyal-hi" : "loyal-lo"}">HP ${Math.max(0, foeHP)}</span></div>
        <div class="hint" style="margin:10px 0">猛攻剋佯攻・佯攻剋固守・固守剋猛攻。勝勢重創、敗勢輕傷；HP歸零則部隊潰滅、主將負傷。三回合未分勝負以HP論。</div>
        ${D.done ? `<div class="result-msg ${D.winner === (playerIsA ? "a" : "d") ? "ok" : D.winner === "draw" ? "" : "no"}">${D.winner === "draw" ? "不分勝負。" : D.winner === (playerIsA ? "a" : "d") ? "單挑獲勝！" : "單挑落敗…"}${D.ko ? "（對方部隊潰滅）" : ""}</div>
          <div class="cmd-row"><button class="btn btn-primary" id="duel-done">繼續 ▶</button></div>`
        : `<div class="cmd-row">${Object.entries(DUEL_STANCES).map(([k, v]) => `<button class="btn" data-stance="${k}" title="${v.desc}">${v.name}</button>`).join("")}</div>`}
        <div class="battle-log">${D.log.slice(-12).map((l) => `<div>${esc(l)}</div>`).join("")}</div>
      </div>
    </div>`;
    document.body.appendChild(el);
    el.querySelectorAll("[data-stance]").forEach((btn) => btn.addEventListener("click", () => { duelRound(s, hb, btn.dataset.stance); beep(240, 0.12, "square"); renderHexModal(); }));
    el.querySelector("#duel-done")?.addEventListener("click", () => { finishDuel(s, hb); renderHexModal(); });
    return;
  }
  const W = GRID_MARGIN * 2 + GRID_CELL_SIZE * GRID_COLS, H = GRID_MARGIN * 2 + GRID_CELL_SIZE * GRID_ROWS;
  const zone = COUNCIL_ZONES[playerSide];
  const wallTargetAt = (c, r) => hb.targets.find((t) => t.wall && t.c === c && t.r === r);
  const fortTarget = hb.targets.some((t) => t.fort);
  const castTargets = hb.casting && hb.selected ? stratagemTargets(s, hb, hb.selected, hb.casting) : [];
  let hexes = "";
  for (let r = 0; r < GRID_ROWS; r++) for (let c = 0; c < GRID_COLS; c++) {
    const { x, y } = gridPixel(c, r);
    const t = hb.grid[r][c];
    const reach = hb.reachable.some(([rc, rr]) => rc === c && rr === r);
    const inZone = hb.phase === "council" && c >= zone.c0 && c <= zone.c1;
    const isFort = hb.fort && c === hb.fort.c && r === hb.fort.r;
    const w = hb.walls?.find((q) => q.c === c && q.r === r);
    const wTarget = w ? wallTargetAt(c, r) : null;
    const terrainArt = t === "mountain" ? `<path d="M${x - 15} ${y + 13}l9-17 9 17zM${x + 1} ${y + 13}l7-12 8 12z" fill="#bac0a1" opacity=".26"/>`
      : t === "forest" ? `<path d="M${x - 13} ${y + 12}l7-15 7 15zM${x + 1} ${y + 12}l7-15 7 15z" fill="#9bbb76" opacity=".3"/>`
      : t === "river" ? `<path d="M${x - 17} ${y - 8}q8-5 16 0t16 0M${x - 17} ${y}q8-5 16 0t16 0M${x - 17} ${y + 8}q8-5 16 0t16 0" fill="none" stroke="#80c3d4" stroke-width="1.5" opacity=".32"/>`
      : t === "pass" ? `<path d="M${x - 16} ${y + 13}V${y - 3}h8v6h6v-10h12v10h6v-6h4v16z" fill="#d0a86c" opacity=".24"/>` : "";
    const stroke = wTarget ? "#e05252" : reach ? "#2dd4bf" : isFort && fortTarget ? "#e05252" : inZone ? "#c9a227" : "#2c3a33";
    const sw = wTarget || reach || inZone || isFort && fortTarget ? 2 : 1;
    hexes += `<rect x="${GRID_MARGIN + c * GRID_CELL_SIZE + 1}" y="${GRID_MARGIN + r * GRID_CELL_SIZE + 1}" width="${GRID_CELL_SIZE - 2}" height="${GRID_CELL_SIZE - 2}" rx="4" fill="${w ? "#2b2822" : HEX_FILL[t]}" stroke="${stroke}" stroke-width="${sw}" ${reach || inZone ? 'stroke-dasharray="4,3"' : ""} data-hex="${c},${r}" class="hex-cell"/>`;
    hexes += `<g pointer-events="none">${terrainArt}</g>`;
    if (w) hexes += renderWallSegment(w, x, y, !!wTarget);
    if (isFort) hexes += `<text x="${x}" y="${y + 4}" text-anchor="middle" font-size="15" fill="#e6c65a" pointer-events="none">⛫</text><text x="${x}" y="${y + 16}" text-anchor="middle" font-size="8" fill="#e6c65a" pointer-events="none">${hb.fort.defense <= 0 ? "已破" : `防${hb.fort.defense}`}</text>`;
    if (hb.depot && c === hb.depot.c && r === hb.depot.r) hexes += `<g pointer-events="none"><rect x="${x - 13}" y="${y - 9}" width="26" height="20" rx="3" fill="#6d5a2e" stroke="#e6c65a" stroke-width="1.2"/><path d="M${x - 13} ${y - 9}l13-8 13 8z" fill="#8c7138" stroke="#e6c65a" stroke-width="1.2"/><text x="${x}" y="${y + 6}" text-anchor="middle" font-size="12" font-weight="800" fill="#fff1c5">糧</text></g>`;
    if (castTargets.some((q) => q.c === c && q.r === r)) hexes += `<rect x="${GRID_MARGIN + c * GRID_CELL_SIZE + 2}" y="${GRID_MARGIN + r * GRID_CELL_SIZE + 2}" width="${GRID_CELL_SIZE - 4}" height="${GRID_CELL_SIZE - 4}" rx="4" fill="#a78bfa" opacity=".22" stroke="#a78bfa" stroke-width="2" pointer-events="none"/>`;
  }
  let tokens = "";
  for (const u of hb.units) {
    if (u.troops <= 0) continue;
    if (u.hidden && u.side !== playerSide) continue; // enemy ambush invisible
    const { x, y } = gridPixel(u.c, u.r);
    const color = u.side === "att" ? stateColor(b.attackerState) : stateColor(b.defenderState);
    const sel = hb.selected === u;
    const isTarget = hb.targets.some((t) => !t.fort && !t.wall && t.id === u.id) || castTargets.some((t) => t.id === u.id && t !== hb.selected);
    tokens += renderTroopPiece(u, x, y, color, sel, isTarget, hb.selected && isTarget && !hb.casting ? targetTip(s, hb, hb.selected, u) : "");
  }
  const wx = weatherOverlay(hb.battle.weather?.id, W, H);
  const famous = hb.battlefield ? BATTLEFIELD_BY_ID[hb.battlefield] : null;
  const placeNames = (famous?.labels ?? []).filter((l) => !(hb.walls && l.c >= GRID_COLS - 4)).map((l) => {
    const { x, y } = gridPixel(l.c, l.r);
    return `<text x="${x}" y="${y - 14}" text-anchor="middle" font-size="11" font-weight="700" fill="#f3e3b0" stroke="#0c1210" stroke-width="3" paint-order="stroke" pointer-events="none" opacity=".92">${esc(l.text)}</text>`;
  }).join("");
  const att = hb.units.filter((u) => u.side === "att").reduce((a, u) => a + u.troops, 0);
  const def = hb.units.filter((u) => u.side === "def").reduce((a, u) => a + u.troops, 0);
  const wt = hb.walls ? wallTotals(hb) : null;
  const sel = hb.selected && hb.selected.side === playerSide && hb.phase === "player" ? hb.selected : null;
  const wallTargets = hb.targets.filter((t) => t.wall);
  const tacticList = sel ? [...new Set([...hexTacticOptions(s, hb, sel), ...(wallTargets.length ? ["breach"] : [])])] : [];
  const stratList = sel && sel.officerId ? hexStratagemList(s, hb, sel) : [];
  const incoming = hb.reinforce.filter((r) => !r.arrived && r.side === playerSide).map((r) => r.arrive - hb.round);
  const foeIncoming = hb.reinforce.filter((r) => !r.arrived && r.side !== playerSide).length;
  const fWeather = hb.forecast && hb.forecast !== hb.battle.weather?.id ? WEATHER_RULES[hb.forecast] : null;
  const rep = hb.battle.report;
  const caps = hb.captured ?? [];
  el.innerHTML = `<div class="modal wide">
    <div class="modal-head"><h3>戰棋・${esc(label)} <span class="weather-tag">${esc(b.weather.name)}${b.naval ? "・水戰" : ""}・第${Math.min(hb.round, hb.maxRounds)}/${hb.maxRounds}日・${hb.concluded ? "戰畢" : hb.phase === "council" ? "軍議佈陣" : "你的回合"}</span></h3></div>
    <div class="modal-body">
      <div class="cmd-row" style="margin:0 0 8px">
        <span class="pill" style="color:${stateColor(b.attackerState)}">攻 ${fmt(att)}</span>
        <span class="pill" style="color:${stateColor(b.defenderState)}">守 ${fmt(def)}</span>
        ${wt ? `<span class="pill" style="color:#e6c65a" title="城牆總耐久；城門破則可長驅直入">城牆 ${fmt(wt.hp)}/${fmt(wt.max)}${wt.gateOpen ? "・城門已破" : wt.breached ? "・已有缺口" : ""}</span>` : hb.fort ? `<span class="pill" style="color:#e6c65a">城防 ${hb.fort.defense}</span>` : `<span class="pill" style="color:#e05252">野戰・無城壘</span>`}
        <span class="pill" title="攻方每日耗糧1%（守方0.7%）；守軍靠近糧倉會燒糧">糧 ${fmt(b.army.food)}</span>
        <span class="pill" style="color:#a78bfa" title="計策點：施計消耗，第4、7日各補1點">計策點 攻${hb.sp.att}・守${hb.sp.def}</span>
        ${fWeather ? `<span class="pill" title="明日天氣預報">明日：${esc(fWeather.name)}</span>` : ""}
        ${incoming.length ? `<span class="pill" style="color:#68d391">援軍${incoming.map((n) => (n > 0 ? `${n}日後` : "將至")).join("、")}</span>` : ""}${foeIncoming ? `<span class="pill" style="color:#e36a61">敵援在途</span>` : ""}
        <span class="hint">${esc(b.weather.desc ?? WEATHER_RULES[b.weather.id]?.desc ?? "")}</span>
      </div>
      ${famous ? `<div class="famous-field" style="margin:0 0 8px;padding:6px 10px;border:1px solid #6d5a2e;border-radius:8px;background:#1a1712">
        <b style="color:var(--bronze2)">名戰場・${esc(famous.battle)}</b> <span class="hint">${esc(famous.year)}・${esc(famous.battleEn)}</span>
        <span class="pill" style="color:${famous.tag === "史實" ? "#68d391" : "#e6c65a"}" title="${famous.tag === "史實" ? "地望明確，有史可據" : "地望有爭議，依記載描繪"}">${esc(famous.tag)}</span>
        <div class="hint" style="margin-top:3px">${esc(famous.note)}</div>
        <div class="hint" style="margin-top:2px;opacity:.8">${esc(famous.noteEn)}</div>
      </div>` : ""}
      <svg class="war-grid" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" style="width:100%;background:#0c1210;border:1px solid var(--line);border-radius:10px">${hexes}${placeNames}${tokens}${wx}</svg>
      <div class="tactic-row">
        ${hb.concluded ? `<button class="btn btn-primary" id="hex-done">繼續 ▶</button>`
        : hb.phase === "council" ? `${Object.entries(POLICIES).map(([k, v]) => `<button class="btn btn-sm ${hb.policy === k ? "sel" : ""}" data-policy="${k}" title="${v.desc}">${v.name}</button>`).join("")}<button class="btn btn-primary" id="hex-start">開戰 ▶</button><span class="hint">軍議：點己方棋子→點綠區格佈陣；選方針後開戰。</span>`
        : `<button class="btn btn-primary" id="hex-end">結束回合 ▶</button><button class="btn btn-danger" id="hex-retreat">全軍撤退</button><button class="btn" id="hex-auto" title="由AI接手雙方，以同一戰棋規則打完此戰">快速結算</button>
          ${sel && hb.targets.length ? `<span class="hint">戰法:</span>${tacticList.map((k) => `<button class="btn btn-sm ${(hb.tactic ?? "assault") === k ? "sel" : ""}" data-htactic="${k}" title="${HEX_TACTICS[k].desc}">${HEX_TACTICS[k].name}</button>`).join("")}` : ""}
          ${sel && stratList.length ? `<span class="hint">計策:</span>${stratList.map((st) => `<button class="btn btn-sm ${hb.casting === st.id ? "sel" : ""}" data-cast="${st.id}" ${st.usable ? "" : "disabled"} title="${esc(st.desc + (st.usable ? "" : "（" + st.reason + "）"))}">${st.name}<small>·${st.cost}</small></button>`).join("")}` : ""}
          ${sel ? `<button class="btn btn-sm" id="hex-duel">單挑</button><button class="btn btn-sm" id="hex-hide">埋伏</button>${retreatZoneOk(hb, sel) ? `<button class="btn btn-sm" id="hex-unit-retreat" title="退出戰場，部隊保全歸隊">撤出本隊</button>` : ""}<span class="pill">領兵上限${fmt(commandCap(s, sel.officerId))}</span>` : ""}`}
      </div>
      ${sel && hb.targets.length && !hb.casting ? `<div class="hint" style="margin-top:6px">${hb.targets.filter((t) => !t.fort).map((t) => t.wall ? `${t.gate ? "城門" : "城牆"}(${t.c},${t.r})：預估 -${estimateDamage(s, hb, sel, t, hb.tactic === "breach" ? "breach" : "assault")}` : `${esc(unitLabel(s, t))}：預估 -${estimateDamage(s, hb, sel, t, hb.tactic ?? "assault")}${counterNote(sel.type, t.type) ? `（${counterNote(sel.type, t.type)}）` : ""}`).join("　")}</div>` : ""}
      ${hb.casting && sel ? `<div class="hint" style="margin-top:6px;color:#a78bfa">${esc(BATTLE_STRATAGEMS[hb.casting]?.name ?? "")}：點選紫色高亮目標（成功率 ${castOdds(s, hb, sel, hb.casting)}）。</div>` : ""}
      ${hb.concluded ? `<div class="result-msg ${hb.result === "attacker" ? (playerSide === "att" ? "ok" : "no") : (playerSide === "att" ? "no" : "ok")}">戰畢：${hb.result === "attacker" ? label + (city ? "陷落" : "勝") : hb.result === "defender" ? "攻軍潰敗" : "攻軍撤退"}。${rep ? `歷時${rep.days}日・計策${rep.casts}次・單挑${rep.duels}次・潰走${rep.routs}隊・糧倉遇襲${rep.raids}日${caps.length ? `・俘虜${caps.map((x) => esc(s.officers[x.id]?.name ?? x.id) + (x.by === playerSide ? "（我俘）" : "（被俘）")).join("、")}` : ""}` : ""}</div>` : ""}
      <div class="battle-log" id="hex-log">${hb.log.slice(-40).map((l) => `<div>${esc(l)}</div>`).join("")}</div>
    </div>
  </div>`;
  document.body.appendChild(el);
  const logEl = el.querySelector("#hex-log"); logEl.scrollTop = logEl.scrollHeight;
  const clearSel = () => { hb.selected = null; hb.reachable = []; hb.targets = []; hb.tactic = null; hb.casting = null; };
  const after = () => {
    if (hb.concluded && !b.finalized) { finalizeBattle(s, b); checkBattleEvents(s, b); beep(180, 0.25, "triangle"); }
    renderHexModal();
  };
  el.querySelectorAll(".hex-unit").forEach((g) => g.addEventListener("click", () => {
    const u = hb.units.find((x) => x.id === g.dataset.unit);
    if (!u || hb.concluded) return;
    if (hb.phase === "council") {
      if (u.side === playerSide) { hb.selected = u; hb.reachable = []; hb.targets = []; renderHexModal(); }
      return;
    }
    if (hb.casting && hb.selected) {
      const res = hexStratagem(s, hb, hb.selected, hb.casting, u);
      if (!res.ok) { toast(res.reason); return; }
      toast(res.success ? `${BATTLE_STRATAGEMS[hb.casting].name}成功！` : `${BATTLE_STRATAGEMS[hb.casting].name}被識破。`);
      beep(res.success ? 520 : 150, 0.12, "triangle");
      clearSel(); after(); return;
    }
    if (u.side === playerSide && !u.acted) {
      hb.selected = u; hb.tactic = null; hb.casting = null; hb.reachable = hexReachable(s, hb, u); hb.targets = hexAttackTargets(s, hb, u);
      renderHexModal(); return;
    }
    if (hb.selected && hb.targets.some((t) => !t.fort && !t.wall && t.id === u.id)) {
      hexAttack(s, hb, hb.selected, u, hb.tactic && hb.tactic !== "breach" ? hb.tactic : "assault"); beep(200, 0.1, "sawtooth"); clearSel(); after();
    }
  }));
  el.querySelectorAll(".hex-unit[tabindex]").forEach((g) => g.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); g.click(); }
  }));
  el.querySelectorAll(".hex-cell").forEach((p) => p.addEventListener("click", () => {
    if (hb.concluded || !hb.selected) return;
    const [c, r] = p.dataset.hex.split(",").map(Number);
    if (hb.phase === "council") {
      const res = councilDeploy(s, hb, hb.selected, c, r);
      if (!res.ok) toast(res.reason);
      renderHexModal(); return;
    }
    const wt2 = wallTargetAt(c, r);
    if (wt2 && !hb.casting) {
      const tac = hb.tactic === "fire" || hb.tactic === "assault" ? hb.tactic : "breach";
      hexAttack(s, hb, hb.selected, { wall: true, c, r }, tac); beep(150, 0.14, "sawtooth"); clearSel(); after(); return;
    }
    if (hb.targets.some((t) => t.fort && t.c === c && t.r === r)) { hexAttack(s, hb, hb.selected, { fort: true, c, r }, "assault"); beep(160, 0.12, "sawtooth"); clearSel(); after(); return; }
    if (hb.reachable.some(([rc, rr]) => rc === c && rr === r)) { hexMove(s, hb, hb.selected, c, r); clearSel(); after(); }
  }));
  el.querySelectorAll("[data-policy]").forEach((btn) => btn.addEventListener("click", () => { hb.policy = btn.dataset.policy; renderHexModal(); }));
  el.querySelectorAll("[data-htactic]").forEach((btn) => btn.addEventListener("click", () => { hb.tactic = btn.dataset.htactic; hb.casting = null; renderHexModal(); }));
  el.querySelectorAll("[data-cast]").forEach((btn) => btn.addEventListener("click", () => {
    const kind = btn.dataset.cast;
    if (BATTLE_STRATAGEMS[kind].target === "ally") {
      const res = hexStratagem(s, hb, hb.selected, kind, hb.selected);
      if (!res.ok) { toast(res.reason); return; }
      toast("鼓舞三軍，士氣大振！"); beep(560, 0.12, "triangle"); clearSel(); after(); return;
    }
    hb.casting = hb.casting === kind ? null : kind; hb.tactic = null; renderHexModal();
  }));
  el.querySelector("#hex-start")?.addEventListener("click", () => { councilStart(s, hb, hb.policy ?? "assault"); renderHexModal(); });
  el.querySelector("#hex-duel")?.addEventListener("click", () => {
    const u = hb.selected;
    const foe = hb.targets.find((t) => !t.fort && !t.wall && t.officerId && gridDist(u.c, u.r, t.c, t.r) <= 1);
    if (!foe) { toast("須選相鄰敵方主將部隊。"); return; }
    const res = startDuel(s, hb, u, foe, { contest: true });
    if (!res.ok) { toast(res.reason); return; }
    if (res.refused) toast("敵將拒絕單挑，其軍士氣受挫。");
    clearSel(); renderHexModal();
  });
  el.querySelector("#hex-hide")?.addEventListener("click", () => {
    const res = hexHide(s, hb, hb.selected);
    if (res.ok) { clearSel(); renderHexModal(); } else toast(res.reason);
  });
  el.querySelector("#hex-unit-retreat")?.addEventListener("click", () => {
    const res = hexRetreatUnit(s, hb, hb.selected);
    if (res.ok) { clearSel(); after(); } else toast(res.reason);
  });
  el.querySelector("#hex-end")?.addEventListener("click", () => { clearSel(); hexEndPlayerPhase(s, hb); after(); });
  el.querySelector("#hex-retreat")?.addEventListener("click", () => { hb.retreat = true; checkConclusion(s, hb); after(); });
  // 快速結算: the AI plays out the rest of this same board (same rules, same state).
  el.querySelector("#hex-auto")?.addEventListener("click", () => { clearSel(); autoPlayHexBattle(s, hb); after(); });
  el.querySelector("#hex-done")?.addEventListener("click", () => { ui.hex = null; ui.battle = null; advancePendingBattles(); });
}

// Helpers for the tactical board -------------------------------------------
function unitLabel(s, u) {
  return `${u.officerId ? s.officers[u.officerId]?.name ?? "" : ""}${TROOP_TYPES[u.type]?.name ?? u.type}`;
}
function targetTip(s, hb, from, to) {
  const note = counterNote(from.type, to.type);
  return `預估傷害 ${estimateDamage(s, hb, from, to)}${note ? "・" + note : ""}`;
}
function castOdds(s, hb, caster, kind) {
  const def = BATTLE_STRATAGEMS[kind];
  if (!def || def.target === "ally") return "100%";
  const list = stratagemTargets(s, hb, caster, kind);
  if (!list.length) return "—";
  const off = s.officers[caster.officerId];
  const ps = list.map((t) => {
    const st = unitStats(s, t);
    return stratagemChance(kind, { casterInt: off.stats.int, targetInt: st.int, targetWar: st.war, targetTerrain: hb.grid[t.r][t.c], weather: hb.battle.weather, traitMult: 1 });
  });
  const lo = Math.round(Math.min(...ps) * 100), hi = Math.round(Math.max(...ps) * 100);
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`;
}
// Wall segment: stone courses, crenellations, a gate door; cracks and rubble as it breaks.
function renderWallSegment(w, x, y, targeted) {
  const pct = clamp(w.hp / w.max, 0, 1);
  const x0 = x - GRID_CELL_SIZE / 2 + 1, y0 = y - GRID_CELL_SIZE / 2 + 1, cw = GRID_CELL_SIZE - 2;
  const col = pct > 0.6 ? "#8d8573" : pct > 0.3 ? "#7a6a58" : "#5d4a3d";
  let g = `<g pointer-events="none">`;
  if (w.hp <= 0) {
    g += `<path d="M${x0 + 4} ${y0 + cw - 4}l8-9 7 5 8-8 8 7 6-4v9z" fill="#4b4036" stroke="#2a2218" stroke-width="1"/><text x="${x}" y="${y - 6}" text-anchor="middle" font-size="9" fill="#e36a61">${w.gate ? "門破" : "缺口"}</text>`;
  } else {
    g += `<rect x="${x0 + 6}" y="${y0 + 3}" width="${cw - 12}" height="${cw - 6}" fill="${col}" stroke="#2a2218" stroke-width="1.2"/>`;
    g += `<path d="M${x0 + 6} ${y0 + 13}h${cw - 12}M${x0 + 6} ${y0 + 25}h${cw - 12}M${x0 + 6} ${y0 + 37}h${cw - 12}" stroke="#2a2218" stroke-width=".8" opacity=".6"/>`;
    g += `<path d="M${x0 + 6} ${y0 + 3}v-3h5v3m4 0v-3h5v3m4 0v-3h5v3m4 0v-3h5v3" fill="none" stroke="#2a2218" stroke-width="1"/>`;
    if (w.gate) g += `<path d="M${x - 9} ${y0 + cw - 3}v-16q9-12 18 0v16z" fill="#4a3320" stroke="#e6c65a" stroke-width="1.4"/><path d="M${x} ${y0 + cw - 18}v15M${x - 9} ${y0 + cw - 10}h18" stroke="#e6c65a" stroke-width=".8" opacity=".7"/>`;
    if (pct < 0.6) g += `<path d="M${x - 6} ${y0 + 6}l4 8-3 6 5 7" fill="none" stroke="#1a140e" stroke-width="1.4"/>`;
    g += `<rect x="${x0 + 7}" y="${y0 + cw - 2}" width="${cw - 14}" height="3" rx="1" fill="#101612"/><rect x="${x0 + 7}" y="${y0 + cw - 2}" width="${(cw - 14) * pct}" height="3" rx="1" fill="${pct > 0.6 ? "#68d391" : pct > 0.3 ? "#e5be5b" : "#e36a61"}"/>`;
  }
  if (targeted) g += `<rect x="${x0}" y="${y0}" width="${cw}" height="${cw}" rx="4" fill="#e05252" opacity=".16"/>`;
  return g + `</g>`;
}
function weatherOverlay(id, W, H) {
  if (id === "rain") return `<g pointer-events="none" opacity=".35" stroke="#9cc7ff" stroke-width="1">${Array.from({ length: 46 }, (_, i) => { const x = (i * 53) % W, y = (i * 37) % H; return `<path d="M${x} ${y}l-5 12"/>`; }).join("")}</g>`;
  if (id === "snow") return `<g pointer-events="none" opacity=".55" fill="#f3f7ff">${Array.from({ length: 50 }, (_, i) => `<circle cx="${(i * 61) % W}" cy="${(i * 43) % H}" r="${1 + (i % 3) * 0.6}"/>`).join("")}</g>`;
  if (id === "fog") return `<rect pointer-events="none" x="0" y="0" width="${W}" height="${H}" fill="#cfd8dc" opacity=".16"/><ellipse pointer-events="none" cx="${W * 0.3}" cy="${H * 0.35}" rx="140" ry="40" fill="#e6eef0" opacity=".14"/><ellipse pointer-events="none" cx="${W * 0.7}" cy="${H * 0.7}" rx="170" ry="46" fill="#e6eef0" opacity=".14"/>`;
  if (id === "wind") return `<g pointer-events="none" opacity=".3" stroke="#d9e8c6" stroke-width="1.2" fill="none">${Array.from({ length: 12 }, (_, i) => { const x = (i * 97) % W, y = 30 + (i * 53) % (H - 40); return `<path d="M${x} ${y}q18-8 36 0t30 0"/>`; }).join("")}</g>`;
  return "";
}

// ---- Debate modal (舌戰) ----
function renderDebateModal() {
  document.querySelector(".modal-backdrop")?.remove();
  const db = ui.debate, s = ui.state;
  const envoy = s.officers[db.officerId], foe = s.officers[db.foeId];
  const el = document.createElement("div");
  el.className = "modal-backdrop";
  const bar = (v, color) => `<div class="bar" style="height:8px"><i style="width:${clamp(v, 0, 100)}%;background:${color}"></i></div>`;
  el.innerHTML = `<div class="modal">
    <div class="modal-head"><h3>舌戰・${esc(envoy?.name ?? "")} 對 ${esc(foe?.name ?? "")} <span class="weather-tag">${stateName(db.toKey)}・第${db.round}回合</span></h3></div>
    <div class="modal-body">
      <div class="kv"><span>${esc(envoy?.name ?? "")}（你・詞鋒）</span><span>${Math.max(0, db.aResolve)}</span></div>${bar(db.aResolve, "#2dd4bf")}
      <div class="kv" style="margin-top:8px"><span>${esc(foe?.name ?? "")}（詞鋒）</span><span>${Math.max(0, db.dResolve)}</span></div>${bar(db.dResolve, "#e05252")}
      <div class="hint" style="margin:10px 0">義剋利・利剋情・情剋威・威剋義。克者全傷、被克四成、平手六成；辯士/名士加成。詞鋒歸零或五回合後高者勝；勝則外交必成。</div>
      ${db.done ? `<div class="result-msg ${db.winner === "envoy" ? "ok" : "no"}">${db.winner === "envoy" ? "舌戰獲勝！外交行動必成。" : "舌戰落敗…行動不成。"}</div>
        <div class="cmd-row"><button class="btn btn-primary" id="deb-done">接受結果 ▶</button></div>`
      : `<div class="cmd-row">${Object.entries(DEBATE_CARDS).map(([k, v]) => `<button class="btn" data-card="${k}" title="${v.desc}">${v.name}</button>`).join("")}<button class="btn btn-ghost" id="deb-abort">罷論</button></div>`}
      <div class="battle-log">${db.log.slice(-12).map((l) => `<div>${esc(l)}</div>`).join("")}</div>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.querySelectorAll("[data-card]").forEach((b) => b.addEventListener("click", () => { debateRound(s, db, b.dataset.card); beep(300, 0.1, "square"); renderDebateModal(); }));
  el.querySelector("#deb-abort")?.addEventListener("click", () => { ui.debate = null; render(); });
  el.querySelector("#deb-done")?.addEventListener("click", () => {
    const win = db.winner === "envoy";
    const res = diplomacy(s, db.action, db.fromKey, db.toKey, db.officerId, { ...db.options, force: win ? "success" : "fail" });
    ui.debate = null;
    saves.autosave(s);
    render();
    toast(res.ok ? (win ? "舌戰勝，外交成！" : "舌戰敗，外交不成。") : res.reason);
  });
}

// ---- Battle modal ----
function renderBattleModal() {
  document.querySelector(".modal-backdrop")?.remove();
  if (ui.hex) { renderHexModal(); return; }
  const b = ui.battle;
  const s = ui.state;
  const city = b.cityId ? s.cities[b.cityId] : { name: "野戰", terrain: b.terrain ?? "plain", troops: b.defArmy?.troops ?? 0, morale: b.defArmy?.morale ?? 0, defense: 0 };
  const army = b.army;
  const aCmd = b.attackerCommander, dCmd = b.defenderCommander;
  const playerAttacker = b.playerAttacker;
  const el = document.createElement("div");
  el.className = "modal-backdrop";
  const tacticButtons = b.concluded ? "" : (playerAttacker
    ? Object.entries(ATTACK_TACTICS).map(([k, t]) => `<button class="btn btn-sm" data-tactic="${k}" title="${t.desc}">${t.name}</button>`).join("")
    : Object.entries(DEFEND_TACTICS).map(([k, t]) => `<button class="btn btn-sm" data-tactic="${k}" title="${t.desc}">${t.name}</button>`).join(""));
  el.innerHTML = `<div class="modal wide">
    <div class="modal-head"><h3>戰・${esc(city.name)} <span class="weather-tag">${b.weather.name}・${TERRAIN_LABELS[city.terrain]}・第${b.round}回合</span></h3></div>
    <div class="modal-body">
      <div class="battle-field">
        <div class="army-card" style="border-color:${stateColor(b.attackerState)}66">
          <h4 style="color:${stateColor(b.attackerState)}">攻・${stateName(b.attackerState)}</h4>
          <div class="hint">主帥 ${esc(aCmd?.name ?? "—")}（統${aCmd?.stats.lead ?? "?"}）</div>
          <div class="hint" style="color:${stateColor(b.attackerState)}">兵種 ${compSummary(army.comp)}・攻×${compAttack(army.comp).toFixed(2)}</div>
          ${statBar("兵力", army.troops, Math.max(army.troops, 1), "#e05252")}
          ${statBar("士氣", army.morale, 100, "#c090f0")}
          ${statBar("糧草", army.food, Math.max(army.food, 1), "#a0d080")}
        </div>
        <div class="vs">⚔</div>
        <div class="army-card" style="border-color:${stateColor(b.defenderState)}66">
          <h4 style="color:${stateColor(b.defenderState)}">守・${stateName(b.defenderState)}</h4>
          <div class="hint">守將 ${esc(dCmd?.name ?? "—")}（統${dCmd?.stats.lead ?? "?"}）${b.wallBreached ? "・城牆已破" : ""}</div>
          <div class="hint" style="color:${stateColor(b.defenderState)}">兵種 ${compSummary(city.comp)}・防×${compDefense(city.comp).toFixed(2)}</div>
          ${statBar("兵力", city.troops, Math.max(city.troops, 1), "#8ab4f0")}
          ${statBar("士氣", city.morale, 100, "#c090f0")}
          ${statBar("城防", city.defense, 100, "#e6c65a")}
        </div>
      </div>
      <div class="tactic-row">${tacticButtons}</div>
      ${b.concluded ? `<div class="result-msg ${b.result === "attacker" ? (playerAttacker ? "ok" : "no") : (playerAttacker ? "no" : "ok")}">戰畢：${b.result === "attacker" ? city.name + "陷落" : b.result === "defender" ? "攻軍潰敗" : "攻軍撤退"}。</div><div class="cmd-row"><button class="btn btn-primary" id="battle-done">繼續 ▶</button></div>` : `<div class="hint">選擇戰術。${playerAttacker ? "你是攻方。" : "你是守方，選擇守城戰術。"}</div>`}
      <div class="battle-log" id="battle-log">${b.log.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
    </div>
  </div>`;
  document.body.appendChild(el);
  const logEl = el.querySelector("#battle-log"); logEl.scrollTop = logEl.scrollHeight;
  el.querySelectorAll("[data-tactic]").forEach((btn) => btn.addEventListener("click", () => {
    const tactic = btn.dataset.tactic;
    if (playerAttacker) {
      battleRound(s, b, tactic);
    } else {
      b.defenderTactic = tactic;
      battleRound(s, b, autoTactic(s, b, "attacker"));
      b.defenderTactic = null;
    }
    if (b.concluded) { finalizeBattle(s, b); checkBattleEvents(s, b); }
    renderBattleModal();
  }));
  el.querySelector("#battle-done")?.addEventListener("click", () => {
    ui.battle = null; ui.hex = null;
    advancePendingBattles();
  });
}

function advancePendingBattles() {
  const s = ui.state;
  if (s.pendingBattles.length) {
    ui.battle = s.pendingBattles.shift();
    ui.hex = createHexBattle(s, ui.battle);
    renderBattleModal();
    return;
  }
  startPlayerPhase(s);
  saves.autosave(s);
  if (s.outcome) { ui.screen = "outcome"; render(); return; }
  render();
  showTurnReport();
}

async function doEndTurn() {
  if (ui.aiTurnBusy) return;
  ui.aiTurnBusy = true;
  app.inert = true;
  app.setAttribute("aria-busy", "true");
  const s = ui.state;
  beep(440, 0.1);
  const before = { gold: stateTotals(s, s.playerState).gold, food: stateTotals(s, s.playerState).food };
  try {
    if (Object.entries(s.factionControllers ?? {}).some(([key, model]) => key !== s.playerState && typeof model === "string" && model.startsWith("deepseek-")))
      toast("正在等候 DeepSeek 為各勢力選定本回合策略…");
    const aiObjectives = await requestModelObjectives(s);
    const report = endTurn(s, { aiObjectives });
    report.aiActions.push(...Object.entries(aiObjectives).map(([key, objective]) => `DeepSeek・${stateName(key)}：本回合採取${({ develop: "發展", defend: "防守", expand: "擴張", diplomacy: "外交" })[objective]}方略`));
    ui.lastReport = { ...report, before };
    app.inert = false;
    app.removeAttribute("aria-busy");
    if (s.pendingBattles.length) {
      ui.battle = s.pendingBattles.shift();
      ui.hex = createHexBattle(s, ui.battle);
      renderBattleModal();
    } else {
      startPlayerPhase(s);
      saves.autosave(s);
      if (s.outcome) { ui.screen = "outcome"; render(); return; }
      render();
      showTurnReport();
    }
  } catch (error) {
    app.inert = false;
    app.removeAttribute("aria-busy");
    toast(error.message || "勢力 AI 連線失敗；今次回合未執行。");
  } finally {
    ui.aiTurnBusy = false;
  }
}

function showTurnReport() {
  const r = ui.lastReport;
  if (!r) return;
  const s = ui.state;
  const after = stateTotals(s, s.playerState);
  const events = r.events ?? [];
  const ai = r.aiActions ?? [];
  const body = `
    <div class="stat-grid">
      ${statBar("金", after.gold, Math.max(after.gold, 1), "#e6c65a")}
      ${statBar("糧", after.food, Math.max(after.food, 1), "#a0d080")}
      ${statBar("兵", after.troops, Math.max(after.troops, 1), "#e05252")}
      ${statBar("城", after.cities, 40, "#8ab4f0")}
    </div>
    ${events.length ? `<div class="card" style="margin-top:12px"><h4>事件 Events</h4><div class="log-feed">${events.map((e) => `<div class="log-item event"><span class="prov">[${e.provenance}]</span><b>${esc(e.title)}</b>：${esc(e.text)}</div>`).join("")}</div></div>` : ""}
    ${ai.length ? `<div class="card"><h4>諸侯動向 AI（${ai.length}）</h4><div class="hint" style="line-height:1.9">${ai.slice(0, 24).map((a) => "・" + esc(a)).join("<br>")}${ai.length > 24 ? "<br>…" : ""}</div></div>` : ""}
    <div class="hint">第${s.turn}回合・${yearLabel(s.year)}${MONTH_LABELS[s.month - 1]}。武將行動已重置。</div>`;
  openModal("回合報告 Turn Report", body, `<button class="btn btn-primary" id="modal-cancel">繼續 ▶</button>`, true);
  ui.modal.wire = (el) => el.querySelector("#modal-cancel").addEventListener("click", closeModal);
  renderModal();
}

function renderOutcome() {
  const s = ui.state;
  const win = s.outcome?.result === "victory";
  const resigned = s.outcome?.result === "resigned";
  const totals = stateTotals(s, s.playerState);
  app.innerHTML = `<div class="outcome-screen ${win ? "victory" : resigned ? "voluntary" : "defeat"}">
    <div>
      <h1>${win ? "一統天下" : resigned ? "辭官歸隱" : "社稷傾覆"}</h1>
      <p>${esc(s.outcome?.text ?? "")}</p>
      <p>${stateName(s.playerState)}・${esc(SCENARIO_BY_ID[s.scenarioId].name)}・第${s.turn}回合・${yearLabel(s.year)}。存城${totals.cities}，兵${fmt(totals.troops)}。</p>
      <div class="cmd-row" style="justify-content:center"><button class="btn btn-primary" id="oc-new">再玩一局</button><button class="btn" id="oc-title">主選單</button></div>
    </div>
  </div>`;
  app.querySelector("#oc-new").addEventListener("click", () => { ui.screen = "title"; render(); });
  app.querySelector("#oc-title").addEventListener("click", () => { ui.screen = "title"; render(); });
}

// Late-bound refs to avoid circular static imports for rarely used functions.
import * as engineRef from "./ws-engine.mjs";
import * as saveRef from "./ws-save.mjs";

render();
