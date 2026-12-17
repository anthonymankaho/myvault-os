// Owner-only credential email (Anthony, 2026-12-17): sends each Teamplayer their
// login, systems, access level and (optionally) the current portal access codes,
// from anthonym@meyer-msc.com via the same Gmail send path as password recovery.
// Codes are read server-side from the KV vault; they never pass through the caller.

import { TEAM_PLAYERS, SYSTEM_LABELS, FROM_ADDRESS, base64url, gmailAccessToken, mimeSubject } from "./team-recovery.js";

const SYSTEM_ORDER = ["mpl", "gpl", "eic", "ideal", "mcl"];
const PORTAL_URL = "https://anthonymankaho.github.io/auditor-portal/";

function accessLine(player) {
  return player.username === "Steven"
    ? "Anthony level — full access incl. Access Control 管理員級——全權包括存取控制"
    : "All modules, no Access Control 全部模組、無存取控制";
}

function systemsLine(player) {
  const names = SYSTEM_ORDER.filter((k) => player.systems.includes(k)).map((k) => SYSTEM_LABELS[k]);
  return player.systems.length === 5
    ? `All five 全部五間 (${names.join(" · ")})`
    : `${names.join(" · ")} (${names.length} systems 個系統)`;
}

// Returns { status, body }; the router wraps it with the CORS JSON helpers.
export async function handleSendTeamCredentials(payload, env, { readCode }) {
  const username = typeof payload?.username === "string" ? payload.username.trim().toLowerCase() : "";
  const player = TEAM_PLAYERS[username];
  if (!player) {
    return { status: 400, body: { error: "Unknown teamplayer username." } };
  }
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN) {
    return { status: 503, body: { error: "Email service is not activated yet - contact the administrator. 電郵服務尚未啟用——請聯絡管理員。" } };
  }

  const includeCodes = payload?.includeCodes !== false;
  const codeLines = [];
  if (includeCodes) {
    for (const key of SYSTEM_ORDER.filter((k) => player.systems.includes(k))) {
      const code = await readCode(env, key);
      codeLines.push(`   ${SYSTEM_LABELS[key]}: ${code || "(not set - contact administrator 未設定——聯絡管理員)"}`);
    }
  }

  const body = [
    `Hi ${player.username},`,
    "",
    "Your Meyer Group accounting system access 你嘅美亞集團會計系統存取資料:",
    "",
    `Teamplayer 團隊成員: ${player.username}`,
    `Systems 可用系統: ${systemsLine(player)}`,
    `Login/Password 登入／密碼: ${player.username} / ${player.password}`,
    `Email 電郵: ${player.email}`,
    `Access 權限: ${accessLine(player)}`,
    "",
    "How to open 點樣開啟:",
    `1. Portal 入口: ${PORTAL_URL}`,
    includeCodes
      ? "2. Gate 1 第一閘: enter the company access code 輸入公司存取碼:"
      : "2. Gate 1 第一閘: enter the company access code issued by the administrator 輸入管理員發出嘅公司存取碼:",
    ...(includeCodes ? codeLines : []),
    "3. Gate 2 第二閘: sign in with your own login/password above 用上面你嘅登入／密碼登入.",
    "",
    'Forgot password 忘記密碼: at the system login page click "Forgot password?" then "Email my password"; your password is emailed to this address from anthonym@meyer-msc.com. 喺系統登入頁按「Forgot password?」再按「Email my password」；密碼會由 anthonym@meyer-msc.com 電郵至呢個地址。',
    "",
    "Keep this email confidential 請保密呢封電郵.",
    "",
    "— Anthony · MyVault OS"
  ].join("\r\n");

  const message = [
    `From: MyVault OS <${FROM_ADDRESS}>`,
    `To: ${player.email}`,
    `Subject: ${mimeSubject(`Meyer Group accounting systems - your login 你嘅登入資料 (${player.username})`)}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    body
  ].join("\r\n");

  let accessToken;
  try {
    accessToken = await gmailAccessToken(env);
  } catch {
    return { status: 502, body: { error: "Could not authorize the email service - contact the administrator. 未能授權電郵服務——請聯絡管理員。" } };
  }
  try {
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: base64url(message) }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      return { status: 502, body: { error: `The email could not be sent (${response.status}). 電郵未能發送。` } };
    }
    const sent = await response.json().catch(() => ({}));
    return {
      status: 200,
      body: { ok: true, to: player.email, messageId: sent.id || "", systems: player.systems, codesIncluded: includeCodes }
    };
  } catch {
    return { status: 502, body: { error: "The email could not be sent - contact the administrator. 電郵未能發送——請聯絡管理員。" } };
  }
}
