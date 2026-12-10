// Lists the models the publisher-funded router answers for. Every call is answered by the
// first Gemini model in GEMINI_MODELS; the site's declared model is listed too.
export function GET() {
  const gemini = (process.env.GEMINI_MODELS || "gemini-3-flash-preview").split(",").map((s) => s.trim()).filter(Boolean);
  const ids = [...new Set([gemini[0], "alibaba/qwen3.8-flash"])];
  return Response.json({ object: "list", data: ids.map((id) => ({ id, object: "model" })) }, {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}
