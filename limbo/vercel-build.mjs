// Vercel build step: copies the static site into public/ and, when the deployment has a Gemini
// key (GEMINI_API_KEYS), points the manifest's llm_router at this deployment's publisher-funded
// router (api/v1). Without a key the manifest is unchanged and visitors bring their own.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const OUT = "public";
const SKIP = new Set([OUT, "api", "node_modules", "tests", "bench", ".vercel", ".gitignore", ".vercelignore",
  "vercel.json", "vercel-build.mjs", "package.json", "README.md"]);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const name of readdirSync(".")) if (!SKIP.has(name)) cpSync(name, `${OUT}/${name}`, { recursive: true });

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
const manifest = JSON.parse(readFileSync("agent-manifest.json", "utf8"));
if (host && (process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY)) {
  const byok = manifest.llm_router?.byok_router || "https://api.otari.ai/api/v1";
  manifest.llm_router = { base_url: `https://${host}/api/v1`, publisher_funded: true, mock: false, byok_router: byok };
  console.log(`llm_router -> https://${host}/api/v1 (publisher-funded)`);
} else {
  console.log("No Gemini key: llm_router unchanged (visitors bring their own key).");
}
writeFileSync(`${OUT}/agent-manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
