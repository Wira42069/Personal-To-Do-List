// Gemini provider (Google AI Studio / Generative Language REST API).
import { AiError } from "./errors.js";

export const id = "gemini";
export const label = "Gemini";
export const defaultModel = "gemini-flash-latest";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

function key(apiKey) {
  const k = apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!k) throw new AiError("Add your Gemini API key in Connections, or set GEMINI_API_KEY.", "auth");
  return k;
}

async function call(path, apiKey, init = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      // The key goes in a header, never in the URL.
      headers: { "x-goog-api-key": key(apiKey), "Content-Type": "application/json", ...(init.headers || {}) },
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw new AiError("Couldn't reach Gemini. Check your internet connection.", "network");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || res.statusText;
    if (res.status === 400 && /api key/i.test(msg)) throw new AiError("Gemini rejected the API key. Check it in Connections.", "auth");
    if (res.status === 403) throw new AiError(`Gemini refused the request: ${msg}`, "auth");
    if (res.status === 404) throw new AiError(`That Gemini model wasn't found: ${msg}`, "model");
    if (res.status === 429) throw new AiError(`Gemini is rate limiting requests: ${msg}`, "rate");
    throw new AiError(`Gemini returned an error (${res.status}): ${msg}`, "api");
  }
  return body;
}

export async function generate({ apiKey, model, system, user, schema }) {
  const m = (model || defaultModel).replace(/^models\//, "");
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    ...(schema ? { generationConfig: { responseMimeType: "application/json" } } : {}),
  };
  const data = await call(`/models/${encodeURIComponent(m)}:generateContent`, apiKey, { method: "POST", body: JSON.stringify(body) });
  if (data?.promptFeedback?.blockReason) throw new AiError(`Gemini declined this request (${data.promptFeedback.blockReason}).`, "refusal");
  const cand = data?.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text.trim()) throw new AiError(cand?.finishReason ? `Gemini stopped early (${cand.finishReason}).` : "Gemini returned an empty reply.", "empty");
  return text;
}

export async function listModels({ apiKey }) {
  const out = [];
  let pageToken = "";
  for (let i = 0; i < 5; i++) {
    const data = await call(`/models?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`, apiKey);
    for (const m of data?.models || []) {
      if ((m.supportedGenerationMethods || []).includes("generateContent")) out.push(m.name.replace(/^models\//, ""));
    }
    pageToken = data?.nextPageToken;
    if (!pageToken) break;
  }
  return out.filter((n) => /gemini/.test(n)).sort();
}
