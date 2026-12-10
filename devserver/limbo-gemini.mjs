// Serve Limbo locally with its chat answered by Gemini, paid for by a key that never
// reaches the browser or any file in the site.
//
// Usage:
//   node devserver/limbo-gemini.mjs [--port 8090] [--env /path/to/.env] [--model gemini-3.6-flash]
//
// The key is read once at start-up from GEMINI_API_KEY (or the first of GEMINI_API_KEYS)
// in the --env file, default ../arka/.env, and kept only in this process. The server:
//   - serves the limbo/ folder like the skill's serve_site.mjs (CORS on public JSON files,
//     the worker CSP, no caching);
//   - answers /agent-manifest.json with llm_router pointed at this server's /v1 and marked
//     publisher_funded, so the chat needs no key (the file on disk is not changed, so the
//     deployable site keeps its normal BYOK router);
//   - proxies POST /v1/chat/completions to Gemini's OpenAI-compatible endpoint, swapping in
//     the Gemini model, capping max_tokens and the request size, and never forwarding a
//     browser Authorization header.
// It listens on 127.0.0.1 only and stops proxying after MAX_CALLS calls.

import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../limbo");
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MAX_BODY = 512 * 1024;
const MAX_TOKENS = 2048;
const MAX_CALLS = 400;
const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
};

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function readEnv(file) {
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

const port = Number(arg("port", "8090"));
const envFile = path.resolve(arg("env", path.resolve(HERE, "../../arka/.env")));
const env = readEnv(envFile);
const candidates = [...new Set([env.GEMINI_API_KEY, ...(env.GEMINI_API_KEYS || "").split(",")]
  .map((k) => (k || "").trim()).filter(Boolean))];
const wanted = arg("model", "") ? [arg("model", "")]
  : (env.GEMINI_MODELS || "gemini-3-flash-preview").split(",").map((m) => m.trim()).filter(Boolean);

// Use the first key Gemini accepts, and the first wanted model that key can call.
let key = "";
let model = "";
const spareKeys = [];
let backupModel = "";
for (const [index, candidate] of candidates.entries()) {
  const reply = await fetch("https://generativelanguage.googleapis.com/v1beta/openai/models", {
    headers: { Authorization: `Bearer ${candidate}` },
  }).catch(() => null);
  if (!reply || !reply.ok) {
    console.log(`key #${index + 1} of ${candidates.length} refused (HTTP ${reply ? reply.status : "none"})`);
    continue;
  }
  const available = ((await reply.json()).data || []).map((m) => String(m.id).replace(/^models\//, ""));
  const usable = wanted.find((m) => available.includes(m)) || available.find((m) => /^gemini-3.*flash/.test(m)) || "";
  if (usable && !key) {
    key = candidate;
    model = usable;
    // The next wanted model this key can call, for when the main one is overloaded.
    backupModel = wanted.find((m) => m !== usable && available.includes(m)) || "";
    console.log(`key #${index + 1} of ${candidates.length} accepted`);
  } else if (usable === model && key) {
    spareKeys.push(candidate);
    console.log(`key #${index + 1} of ${candidates.length} kept as a spare`);
  }
}
if (!key) {
  console.error(`No working Gemini key and model in ${envFile} (GEMINI_API_KEY, GEMINI_API_KEYS, GEMINI_MODELS).`);
  process.exit(1);
}
let calls = 0;

function cors(headers = {}) {
  return { ...headers, "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
}

function plain(res, status, text) {
  res.writeHead(status, cors({ "Content-Type": "text/plain; charset=utf-8" }));
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function proxyChat(req, res) {
  if (calls >= MAX_CALLS) return plain(res, 429, "This local session's model allowance is used up. Restart the dev server to reset it.");
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (error) {
    return plain(res, error.message === "too_large" ? 413 : 400, "The chat request was too large or not JSON.");
  }
  calls += 1;
  body.model = model;
  body.max_tokens = Math.min(Number(body.max_tokens) || MAX_TOKENS, MAX_TOKENS);
  // A model call changes nothing, so when Gemini is overloaded or silent, try once more
  // with a spare key. 40 seconds is the wait for the first byte, not for the whole reply.
  let upstream = null;
  const tries = [[key, model], ...spareKeys.slice(0, 1).map((k) => [k, model]), ...(backupModel ? [[key, backupModel]] : [])];
  for (const [attempt, [useKey, useModel]] of tries.entries()) {
    body.model = useModel;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 40000);
    try {
      upstream = await fetch(GEMINI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${useKey}` },
        body: JSON.stringify(body),
        signal: abort.signal,
      });
    } catch (error) {
      upstream = null;
    } finally {
      clearTimeout(timer);
    }
    const status = upstream ? upstream.status : "timeout";
    console.log(`chat #${calls} try ${attempt + 1} -> ${useModel}: ${status}`);
    if (upstream && ![429, 500, 502, 503, 504].includes(upstream.status)) break;
  }
  if (!upstream) return plain(res, 504, "Gemini did not answer in time. Try again in a moment.");
  res.writeHead(upstream.status, cors({ "Content-Type": upstream.headers.get("content-type") || "text/event-stream" }));
  if (!upstream.body) return res.end();
  for await (const chunk of upstream.body) res.write(chunk);
  res.end();
}

async function serveManifest(req, res) {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "agent-manifest.json"), "utf8"));
  const byok = (manifest.llm_router || {}).byok_router || "https://api.otari.ai/api/v1";
  manifest.llm_router = { base_url: `http://${req.headers.host}/v1`, publisher_funded: true, mock: false, byok_router: byok };
  res.writeHead(200, cors({ "Content-Type": TYPES[".json"] }));
  res.end(JSON.stringify(manifest, null, 2));
}

async function serveFile(urlPath, res) {
  let rel = decodeURIComponent(urlPath).replace(/^\/+/, "");
  if (rel === "" || rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return plain(res, 403, "Forbidden");
  let data;
  try {
    data = await readFile(file);
  } catch {
    return plain(res, 404, "Not found");
  }
  const headers = { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" };
  if (file.endsWith(".json") || file.endsWith(".hocon")) headers["Access-Control-Allow-Origin"] = "*";
  if (urlPath === "/runtime/sandbox-worker.js") headers["Content-Security-Policy"] = WORKER_CSP;
  res.writeHead(200, headers);
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  const urlPath = new URL(req.url, "http://x").pathname;
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors({ "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600" }));
      return res.end();
    }
    if (urlPath === "/v1/chat/completions" && req.method === "POST") return await proxyChat(req, res);
    if (urlPath === "/v1/models") {
      res.writeHead(200, cors({ "Content-Type": TYPES[".json"] }));
      // List the site's declared models too: every call is answered by the Gemini model.
      const network = await readFile(path.join(ROOT, "limbo.network.json"), "utf8").catch(() => "");
      const declared = [...network.matchAll(/"model_name"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
      const ids = [...new Set([model, ...declared])];
      return res.end(JSON.stringify({ object: "list", data: ids.map((id) => ({ id, object: "model" })) }));
    }
    if (urlPath === "/agent-manifest.json") return await serveManifest(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return plain(res, 405, "Method not allowed");
    return await serveFile(urlPath, res);
  } catch (error) {
    if (!res.headersSent) plain(res, 500, "Dev server error.");
    else res.end();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Limbo on http://127.0.0.1:${port}/  chat: ${model}${backupModel ? ` (backup ${backupModel})` : ""} via Gemini (key from ${envFile}, not shown)`);
});
