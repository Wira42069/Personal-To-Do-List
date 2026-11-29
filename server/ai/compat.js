// Providers that speak the OpenAI Chat Completions format: ChatGPT (OpenAI), OpenRouter,
// Cloudflare Workers AI, Mistral, DeepSeek and a local Ollama. Each differs only in address,
// key, default model and how it lists models.
import { AiError } from "./errors.js";

function makeProvider(p) {
  const base = (cfg) => (typeof p.baseUrl === "function" ? p.baseUrl(cfg || {}) : p.baseUrl);

  function key(apiKey) {
    if (!p.needsKey) return "";
    const k = apiKey || (p.keyEnv && process.env[p.keyEnv]);
    if (!k) throw new AiError(`Add your ${p.label} ${p.keyName || "API key"} in Connections${p.keyEnv ? `, or set ${p.keyEnv}` : ""}.`, "auth");
    return k;
  }

  async function call(url, apiKey, init = {}) {
    const k = key(apiKey);
    let res;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(k ? { Authorization: `Bearer ${k}` } : {}),
          ...(p.headers || {}),
          ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(p.timeoutMs || 120_000),
      });
    } catch (err) {
      if (err instanceof AiError) throw err;
      throw new AiError(p.offlineHint || `Couldn't reach ${p.label}. Check your internet connection.`, "network");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error?.message || body?.errors?.[0]?.message || body?.message || (typeof body?.error === "string" ? body.error : "") || res.statusText;
      if (res.status === 401 || res.status === 403) throw new AiError(`${p.label} rejected the ${p.keyName || "API key"}: ${msg}`, "auth");
      if (res.status === 404) throw new AiError(`${p.label} couldn't find that model or address: ${msg}`, "model");
      if (res.status === 429) throw new AiError(`${p.label} is rate limiting requests or is out of credit: ${msg}`, "rate");
      if (res.status === 402) throw new AiError(`${p.label} needs more credit: ${msg}`, "rate");
      throw new AiError(`${p.label} returned an error (${res.status}): ${msg}`, res.status === 400 || res.status === 422 ? "request" : "api");
    }
    return body;
  }

  async function generate({ apiKey, model, system, user, schema, cfg }) {
    const b = base(cfg);
    const body = {
      model: model || p.defaultModel,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
    // Prefer strict JSON schema; fall back to JSON mode, then plain instructions, for models that lack them.
    const attempts = schema
      ? [
          { ...body, response_format: { type: "json_schema", json_schema: { name: "keel_output", strict: true, schema } } },
          { ...body, response_format: { type: "json_object" } },
          body,
        ]
      : [body];
    let lastErr;
    for (const attempt of attempts) {
      try {
        const data = await call(`${b}/chat/completions`, apiKey, { method: "POST", body: JSON.stringify(attempt) });
        const msg = data?.choices?.[0]?.message;
        if (msg?.refusal) throw new AiError(`${p.label} declined this request: ${msg.refusal}`, "refusal");
        const text = typeof msg?.content === "string" ? msg.content : Array.isArray(msg?.content) ? msg.content.map((c) => c.text || "").join("") : "";
        if (!text.trim()) throw new AiError(`${p.label} returned an empty reply.`, "empty");
        return text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, ""); // some local models prefix their reasoning
      } catch (err) {
        lastErr = err;
        if (!(err instanceof AiError) || err.kind !== "request") throw err;
      }
    }
    throw lastErr;
  }

  async function listModels({ apiKey, cfg }) {
    if (p.listModels) return p.listModels({ apiKey, cfg, call, base: base(cfg) });
    const data = await call(`${base(cfg)}/models`, apiKey);
    const ids = (data?.data || []).map((m) => m.id).filter(Boolean);
    return (p.filterModels ? ids.filter(p.filterModels) : ids).sort();
  }

  return { id: p.id, label: p.label, defaultModel: p.defaultModel, needsKey: p.needsKey !== false, secret: p.secret, keyEnv: p.keyEnv, ready: p.ready, generate, listModels };
}

export const openai = makeProvider({
  id: "openai",
  label: "ChatGPT",
  defaultModel: "gpt-5-mini",
  baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
  secret: "openaiKey",
  keyEnv: "OPENAI_API_KEY",
  needsKey: true,
  filterModels: (id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|search|embedding|moderation)/.test(id),
});

export const openrouter = makeProvider({
  id: "openrouter",
  label: "OpenRouter",
  defaultModel: "openrouter/auto",
  baseUrl: "https://openrouter.ai/api/v1",
  secret: "openrouterKey",
  keyEnv: "OPENROUTER_API_KEY",
  needsKey: true,
  headers: { "X-Title": "Keel" },
});

export const cloudflare = makeProvider({
  id: "cloudflare",
  label: "Cloudflare Workers AI",
  defaultModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  baseUrl: (cfg) => {
    if (!cfg.accountId) throw new AiError("Add your Cloudflare account ID in Connections.", "setup");
    return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/ai/v1`;
  },
  secret: "cloudflareToken",
  keyEnv: "CLOUDFLARE_API_TOKEN",
  keyName: "API token",
  needsKey: true,
  ready: (cfg) => Boolean(cfg.accountId),
  async listModels({ apiKey, cfg, call }) {
    if (!cfg.accountId) throw new AiError("Add your Cloudflare account ID in Connections.", "setup");
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}/ai/models/search?task=${encodeURIComponent("Text Generation")}&per_page=100`;
    const data = await call(url, apiKey);
    return (data?.result || []).map((m) => m.name).filter(Boolean).sort();
  },
});

export const mistral = makeProvider({
  id: "mistral",
  label: "Mistral",
  defaultModel: "mistral-small-latest",
  baseUrl: "https://api.mistral.ai/v1",
  secret: "mistralKey",
  keyEnv: "MISTRAL_API_KEY",
  needsKey: true,
  filterModels: (id) => !/(embed|moderation|ocr)/.test(id),
});

export const deepseek = makeProvider({
  id: "deepseek",
  label: "DeepSeek",
  defaultModel: "deepseek-chat",
  baseUrl: "https://api.deepseek.com",
  secret: "deepseekKey",
  keyEnv: "DEEPSEEK_API_KEY",
  needsKey: true,
});

export const ollama = makeProvider({
  id: "ollama",
  label: "Ollama (local)",
  defaultModel: "llama3.2",
  baseUrl: (cfg) => `${String(cfg.host || "http://127.0.0.1:11434").replace(/\/+$/, "")}/v1`,
  needsKey: false,
  timeoutMs: 300_000,
  offlineHint: "Couldn't reach Ollama. Is it running? Start the Ollama app, or run `ollama serve`.",
  async listModels({ cfg, call }) {
    const host = String(cfg.host || "http://127.0.0.1:11434").replace(/\/+$/, "");
    const data = await call(`${host}/api/tags`, "");
    return (data?.models || []).map((m) => m.name).filter(Boolean).sort();
  },
});
