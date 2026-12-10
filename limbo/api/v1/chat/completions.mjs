// Publisher-funded chat for Ask Limbo on Vercel (spec §4, llm_router.publisher_funded).
// The page's runtime posts OpenAI-style chat requests here; this forwards them to Gemini's
// OpenAI-compatible endpoint with the publisher's key, which stays in Vercel's environment
// (GEMINI_API_KEYS, comma-separated) and never reaches the browser.
//
// Guards, so the key powers Ask Limbo and nothing else:
// - Only Limbo's own pages may call it (Origin and Sec-Fetch-Site checked).
// - The request must carry Limbo's own system prompt and tool list, byte for byte: their
//   SHA-256 must match LIMBO_PROMPT_SHA256 / LIMBO_TOOLS_SHA256 (or the defaults below).
//   A different prompt, extra tools or extra fields cannot ride on the key. If the network
//   or runtime changes, the new hashes are logged; set them in Vercel's environment.
// - Size caps: 30 messages, 4,000 characters per visitor message, 120 KB per request,
//   replies capped at 2,048 tokens. There is no rate limit.
import { createHash } from "node:crypto";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MAX_TOKENS = 2048;
const MAX_BODY = 120 * 1024;
const MAX_MESSAGES = 30;
const MAX_USER_CHARS = 4000;
const PROMPT_SHA256 = "3f04ebb77410d951b3755fa05656548d56e1ada07de88784b4db95e08565915f";
const TOOLS_SHA256 = "c42695bd4e29ee0932e6e1b80264d2004d5270aeb2480ccf2e0a9d825d088b4b";
const FIELDS = new Set(["model", "messages", "stream", "stream_options", "tools", "tool_choice", "max_tokens", "temperature"]);
const ROLES = new Set(["system", "user", "assistant", "tool"]);

const RETRY = new Set([429, 500, 502, 503, 504]);

const list = (value, fallback = "") => (value || fallback).split(",").map((s) => s.trim()).filter(Boolean);
const keys = () => list(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY);
const models = () => list(process.env.GEMINI_MODELS, "gemini-3-flash-preview");

function allowedOrigin(origin, host) {
  if (!origin) return "";
  try {
    const h = new URL(origin).host;
    const ok = h === host || h === process.env.VERCEL_PROJECT_PRODUCTION_URL || /^limbo(-[a-z0-9-]+)?\.vercel\.app$/.test(h);
    return ok ? origin : "";
  } catch {
    return "";
  }
}

function headers(origin, extra = {}) {
  return { "Access-Control-Allow-Origin": origin || "null", Vary: "Origin", "Cache-Control": "no-store", ...extra };
}

function text(status, message, origin) {
  return new Response(message, { status, headers: headers(origin, { "Content-Type": "text/plain; charset=utf-8" }) });
}

const sha = (value) => createHash("sha256").update(value).digest("hex");
const pins = (name, fallback) => list(process.env[name], fallback);

// Returns a reason to refuse, or "" when the request is Ask Limbo's own.
function notLimbo(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "not an object";
  for (const field of Object.keys(body)) if (!FIELDS.has(field)) return `unexpected field ${field}`;
  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length < 2 || messages.length > MAX_MESSAGES) return "message count";
  if (messages[0]?.role !== "system" || typeof messages[0].content !== "string") return "no system prompt";
  for (const [i, m] of messages.entries()) {
    if (!m || !ROLES.has(m.role) || (m.role === "system" && i > 0)) return "message roles";
    if (m.role === "user" && (typeof m.content !== "string" || m.content.length > MAX_USER_CHARS)) return "visitor message too long";
  }
  const promptHash = sha(messages[0].content);
  const toolsHash = sha(JSON.stringify(body.tools ?? null));
  const okPrompt = pins("LIMBO_PROMPT_SHA256", PROMPT_SHA256).includes(promptHash);
  const okTools = pins("LIMBO_TOOLS_SHA256", TOOLS_SHA256).includes(toolsHash);
  if (!okPrompt || !okTools) {
    console.log(`refused: prompt ${okPrompt ? "ok" : promptHash} tools ${okTools ? "ok" : toolsHash}`);
    return "not Ask Limbo's prompt and tools";
  }
  return "";
}

export function OPTIONS(request) {
  const origin = allowedOrigin(request.headers.get("origin"), request.headers.get("host"));
  return new Response(null, { status: 204, headers: headers(origin, {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
  }) });
}

export async function POST(request) {
  const origin = allowedOrigin(request.headers.get("origin"), request.headers.get("host"));
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin" && site !== "same-site")) return text(403, "Ask Limbo answers only on Limbo's own pages.", "");
  const keyList = keys();
  if (!keyList.length) return text(503, "Ask Limbo has no model key configured.", origin);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return text(413, "The chat request was too large.", origin);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return text(400, "The chat request was not JSON.", origin);
  }
  const refused = notLimbo(body);
  if (refused) return text(403, `This endpoint only answers Ask Limbo on Limbo's pages (${refused}).`, origin);
  body.max_tokens = Math.min(Number(body.max_tokens) || MAX_TOKENS, MAX_TOKENS);

  // A model call changes nothing, so on overload or silence try the next key, then the next model.
  const [first, ...rest] = models();
  const tries = [...keyList.map((k) => [k, first]), ...rest.map((m) => [keyList[0], m])].slice(0, 4);
  let upstream = null;
  for (const [key, model] of tries) {
    body.model = model;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 25000);
    try {
      upstream = await fetch(GEMINI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
    } catch {
      upstream = null;
    } finally {
      clearTimeout(timer);
    }
    if (upstream && !RETRY.has(upstream.status)) break;
  }
  if (!upstream) return text(504, "The model did not answer in time. Try again in a moment.", origin);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: headers(origin, { "Content-Type": upstream.headers.get("content-type") || "text/event-stream" }),
  });
}
