import { AIError } from "./qwen.js";

const COMPANIES = new Set(["MPL", "GPL", "EIC", "IDEAL", "MCL"]);
const FIELDS = new Set([
  "Description",
  "Description line 1",
  "Description line 2",
  "Description line 3",
  "Remark",
  "Note",
  "In payment of",
  "Ref",
]);
const MAX_TEXT = 500;

const SYSTEM = `You are Help me write for one accounting draft box, like an email compose helper.
The user message is JSON. text is a rough note or an instruction. field is the box name. company is a label.
Write one clear English accounting sentence for that box.
- Turn a fragment into a full sentence. "fee nov msc" becomes "Being management fee to MSC for November."
- Keep every name, date, amount, currency, account code, and document number that the user wrote.
- Do not invent an amount, a date, a name, or a document number the user did not write.
- Return only that sentence, with no quotes and no explanation.`;

function cleanReply(value) {
  if (typeof value !== "string") return "";
  let text = value.trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("「") && text.endsWith("」"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s+/g, " ").trim();
}

export async function handleGrokRewrite(payload, env) {
  const company = String(payload?.company || "").trim().toUpperCase();
  const field = String(payload?.field || "").trim();
  const text = typeof payload?.text === "string" ? payload.text.trim() : "";
  if (!COMPANIES.has(company)) throw new AIError("Unknown company.", 400, "AI_INVALID_REQUEST");
  if (!FIELDS.has(field)) throw new AIError("This box cannot be rewritten.", 400, "AI_INVALID_REQUEST");
  if (!text || text.length > MAX_TEXT) throw new AIError("Type a short draft sentence first.", 400, "AI_INVALID_REQUEST");

  let base;
  try {
    base = new URL(env.XAI_BASE_URL || "https://api.x.ai/v1");
  } catch {
    throw new AIError("Grok rewrite is unavailable.", 503, "AI_UNAVAILABLE");
  }
  if (
    base.protocol !== "https:" ||
    base.hostname !== "api.x.ai" ||
    !/^\/v1\/?$/.test(base.pathname) ||
    base.search ||
    base.hash ||
    base.username ||
    base.password ||
    base.port ||
    !env.XAI_API_KEY
  ) {
    throw new AIError("Grok rewrite is unavailable.", 503, "AI_UNAVAILABLE");
  }
  const model = env.XAI_MODEL || "grok-4.7";
  if (!/^[a-z0-9][a-z0-9._:-]{0,127}$/i.test(model)) throw new AIError("Grok rewrite is unavailable.", 503, "AI_UNAVAILABLE");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(base.href.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.XAI_API_KEY}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 180,
        stream: false,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: JSON.stringify({ company, field, text }) },
        ],
      }),
    });
  } catch {
    throw new AIError("Grok timed out. Please retry.", 504, "AI_TIMEOUT");
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    if (response.status === 401 || response.status === 429 || response.status === 402) {
      throw new AIError("Grok quota or rate limit reached. Retry later.", 429, "AI_QUOTA");
    }
    throw new AIError("Grok rewrite is temporarily unavailable.", 502, "AI_UNAVAILABLE");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new AIError("Grok rewrite is temporarily unavailable.", 502, "AI_UNAVAILABLE");
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) {
        await reader.cancel();
        throw new AIError("Grok rewrite is temporarily unavailable.", 502, "AI_UNAVAILABLE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AIError("Grok rewrite is temporarily unavailable.", 502, "AI_UNAVAILABLE");
  }
  const rewritten = cleanReply(data?.choices?.[0]?.message?.content);
  if (!rewritten || rewritten.length > MAX_TEXT) throw new AIError("Grok returned an unusable sentence.", 502, "AI_UNAVAILABLE");
  if (rewritten.includes(env.XAI_API_KEY)) throw new AIError("Grok rewrite is temporarily unavailable.", 502, "AI_UNAVAILABLE");
  return { ok: true, text: rewritten };
}
