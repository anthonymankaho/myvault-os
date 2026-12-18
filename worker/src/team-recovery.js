// Teamplayer password recovery (Anthony, 2026-12-17).
// The five MEYER systems call this with { system, username }. The password is
// emailed FROM anthonym@meyer-msc.com TO the player's registered address via
// the Gmail API; it never appears in the HTTP response. Unknown usernames (or
// a system the player cannot use) get one generic error. One request per
// username+system per 60s, tracked with a short-lived KV key.
//
// Activation needs three Worker secrets: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET,
// GMAIL_REFRESH_TOKEN — the refresh token must carry the gmail.send scope
// (the older draft automation deliberately used gmail.compose only).

export const TEAM_PLAYERS = {
  alex: {
    username: "Alex",
    email: "alex@meyer-msc.com",
    password: "Alex",
    systems: ["mcl", "ideal", "mpl", "eic"]
  },
  steven: {
    username: "Steven",
    email: "stevenc@meyer-mhk.com",
    password: "Steven",
    systems: ["mcl", "ideal", "mpl", "eic", "gpl"]
  },
  ada: {
    username: "Ada",
    email: "adaw@meyer-mhk.com",
    password: "Ada",
    systems: ["mcl", "ideal", "mpl", "eic", "gpl"]
  },
  fiona: {
    username: "Fiona",
    email: "fiona@meyer-msc.com",
    password: "Fiona",
    systems: ["mcl", "ideal", "eic"]
  },
  joe: {
    username: "Joe",
    email: "joelam@meyer-mhk.com",
    password: "Joe",
    systems: ["mcl", "ideal", "mpl", "eic", "gpl"]
  },
  kevin: {
    username: "kevin",
    email: "kevinl@meyer-msc.com",
    password: "Kevin",
    systems: ["gpl", "eic"]
  },
  chloe: {
    username: "Chloe",
    email: "chloet@meyer-msc.com",
    password: "Chloe",
    systems: ["eic"]
  },
  katie: {
    username: "Katie",
    email: "katiel@meyer-msc.com",
    password: "Katie",
    systems: ["eic"]
  }
};

export const SYSTEM_LABELS = { gpl: "GPL", eic: "EIC", mpl: "MPL", ideal: "IDEAL", mcl: "MCL" };
export const FROM_ADDRESS = "anthonym@meyer-msc.com";

function maskEmail(email) {
  const [local, domain] = String(email).split("@");
  return (local ? local[0] : "?") + "***@" + (domain || "");
}

// RFC 2047 encoded-word for non-ASCII header text. Raw UTF-8 in a Subject header
// renders as mojibake in Gmail; the body is safe because it declares charset=UTF-8.
export function mimeSubject(text) {
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return "=?UTF-8?B?" + btoa(binary) + "?=";
}

export function base64url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function gmailAccessToken(env) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID,
      client_secret: env.GMAIL_CLIENT_SECRET,
      refresh_token: env.GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Gmail token refresh failed (${response.status}).`);
  const data = await response.json();
  if (!data.access_token) throw new Error("Gmail token refresh returned no access token.");
  return data.access_token;
}

// Returns { status, body }; the router wraps it with the CORS JSON helpers.
export async function handleTeamPasswordRecovery(payload, env) {
  const systemKey = typeof payload?.system === "string" ? payload.system.toLowerCase() : "";
  const username = typeof payload?.username === "string" ? payload.username.trim().toLowerCase() : "";
  if (!SYSTEM_LABELS[systemKey]) {
    return { status: 400, body: { error: "Unknown accounting system." } };
  }
  const player = TEAM_PLAYERS[username];
  if (!player || !player.systems.includes(systemKey)) {
    return {
      status: 400,
      body: { error: "Unknown username - contact the administrator. 未知用戶名——請聯絡管理員。" }
    };
  }
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN) {
    return {
      status: 503,
      body: { error: "Email service is not activated yet - contact the administrator. 電郵服務尚未啟用——請聯絡管理員。" }
    };
  }

  const cooldownKey = `team-recovery:${username}:${systemKey}`;
  if (env.QWEN_USAGE) {
    try {
      const recent = await env.QWEN_USAGE.get(cooldownKey);
      if (recent) {
        return {
          status: 429,
          body: { error: "A password email was just sent - wait a minute and try again. 密碼電郵剛已發出——請等一分鐘再試。" }
        };
      }
    } catch {
      // KV unavailable: continue without the cooldown rather than block recovery.
    }
  }

  let accessToken;
  try {
    accessToken = await gmailAccessToken(env);
  } catch {
    return {
      status: 502,
      body: { error: "Could not authorize the email service - contact the administrator. 未能授權電郵服務——請聯絡管理員。" }
    };
  }

  const label = SYSTEM_LABELS[systemKey];
  let effective = player.password;
  if (env.QWEN_USAGE) {
    try {
      const ov = await env.QWEN_USAGE.get(`pw:${systemKey}:${username}`);
      if (typeof ov === "string" && ov) effective = ov;
    } catch {
      // fall back to the registry password
    }
  }
  const message = [
    `From: MyVault OS <${FROM_ADDRESS}>`,
    `To: ${player.email}`,
    `Subject: Your ${label} System password`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    `Hi ${player.username},`,
    "",
    `Your ${label} System login password is: ${effective}`,
    "",
    `你嘅 ${label} 系統登入密碼係：${effective}`,
    "",
    "If you did not request this, ignore this email. 如你沒有提出此要求，請忽略此電郵。",
    `— MyVault OS (sent automatically on behalf of ${FROM_ADDRESS})`
  ].join("\r\n");

  try {
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: base64url(message) }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      return {
        status: 502,
        body: { error: `The email could not be sent (${response.status}) - contact the administrator. 電郵未能發送——請聯絡管理員。` }
      };
    }
  } catch {
    return {
      status: 502,
      body: { error: "The email could not be sent - contact the administrator. 電郵未能發送——請聯絡管理員。" }
    };
  }

  if (env.QWEN_USAGE) {
    try {
      await env.QWEN_USAGE.put(cooldownKey, String(Date.now()), { expirationTtl: 60 });
    } catch {
      // Best effort: a failed cooldown write must not fail the recovery.
    }
  }
  return { status: 200, body: { ok: true, maskedEmail: maskEmail(player.email) } };
}

// Personal password change (2026-12-18): self-service, proven by the old password.
// Stores a KV override so recovery emails match the changed password. Browser-local
// overrides remain the login source of truth on each device.
export async function handleSetPersonalPassword(payload, env) {
  const systemKey = typeof payload?.system === "string" ? payload.system.toLowerCase() : "";
  const username = typeof payload?.username === "string" ? payload.username.trim().toLowerCase() : "";
  const player = TEAM_PLAYERS[username];
  if (!SYSTEM_LABELS[systemKey] || !player || !player.systems.includes(systemKey)) {
    return { status: 400, body: { error: "Unknown username or system. 未知用戶名或系統。" } };
  }
  const oldPassword = typeof payload?.oldPassword === "string" ? payload.oldPassword : "";
  const newPassword = typeof payload?.newPassword === "string" ? payload.newPassword : "";
  if (!newPassword || newPassword.length > 128) {
    return { status: 400, body: { error: "New password must be 1-128 characters. 新密碼須為 1-128 字元。" } };
  }
  let current = player.password;
  if (env.QWEN_USAGE) {
    try {
      const ov = await env.QWEN_USAGE.get(`pw:${systemKey}:${username}`);
      if (typeof ov === "string" && ov) current = ov;
    } catch {
      // fall back to registry
    }
  }
  if (oldPassword !== current) {
    return { status: 403, body: { error: "Old password is incorrect. 舊密碼不正確。" } };
  }
  if (env.QWEN_USAGE) {
    try {
      await env.QWEN_USAGE.put(`pw:${systemKey}:${username}`, newPassword);
    } catch {
      return { status: 502, body: { error: "Could not store the new password. 未能儲存新密碼。" } };
    }
  }
  return { status: 200, body: { ok: true } };
}

// Owner-only roster for the MyVault accounting view: name, current password,
// systems and access level. Browser-local created accounts are not central and
// are noted as such in the view.
export async function handleTeamRoster(env) {
  const all = ["mpl", "gpl", "eic", "ideal", "mcl"];
  const rows = [
    { username: "Anthony", password: "Anthony", systems: all, access: "Full (master) 主帳戶全權", kind: "master" },
    { username: "AUDITOR", password: "AUDITOR", systems: all, access: "Read-only 唯讀", kind: "auditor" }
  ];
  for (const key of Object.keys(TEAM_PLAYERS)) {
    const p = TEAM_PLAYERS[key];
    let password = p.password;
    if (env.QWEN_USAGE) {
      for (const sys of p.systems) {
        try {
          const ov = await env.QWEN_USAGE.get(`pw:${sys}:${key}`);
          if (typeof ov === "string" && ov) { password = ov; break; }
        } catch {
          // keep registry password
        }
      }
    }
    rows.push({
      username: p.username,
      password,
      systems: p.systems,
      access: p.username === "Steven" ? "Anthony-level (Full) 管理員級" : "All modules except Access Control 除存取控制外全部模組",
      kind: "team"
    });
  }
  return { status: 200, body: { rows } };
}
