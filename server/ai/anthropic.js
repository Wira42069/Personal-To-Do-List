// Claude provider, via the official Anthropic SDK.
import Anthropic from "@anthropic-ai/sdk";
import { AiError } from "./errors.js";

export const id = "claude";
export const label = "Claude API";
export const defaultModel = "claude-opus-5-5";

// Models that accept output_config.effort.
const EFFORT_MODELS = /^claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5)/;
// Models that support the server-side refusal fallback (opt-in by default).
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5-5|opus-5$|sonnet-5-5)/;

function client(apiKey) {
  try {
    // With no key passed, the SDK resolves ANTHROPIC_API_KEY or an `ant auth login` profile.
    return new Anthropic(apiKey ? { apiKey } : {});
  } catch {
    throw new AiError("Add your Claude API key in Connections, or set ANTHROPIC_API_KEY.", "auth");
  }
}

function translate(err) {
  if (err instanceof AiError) return err;
  if (err instanceof Anthropic.AuthenticationError) return new AiError("Claude rejected the API key. Check it in Connections.", "auth");
  if (err instanceof Anthropic.PermissionDeniedError) return new AiError("This API key can't use that Claude model.", "auth");
  if (err instanceof Anthropic.NotFoundError) return new AiError("That Claude model wasn't found. Pick another in Connections.", "model");
  if (err instanceof Anthropic.RateLimitError) return new AiError("Claude is rate limiting requests. Try again in a minute.", "rate");
  if (err instanceof Anthropic.BadRequestError) return new AiError(`Claude couldn't process the request: ${err.message}`, "request");
  if (err instanceof Anthropic.APIConnectionError) return new AiError("Couldn't reach Claude. Check your internet connection.", "network");
  if (err instanceof Anthropic.APIError) return new AiError(`Claude returned an error (${err.status}): ${err.message}`, "api");
  return new AiError(err?.message || "Claude request failed.", "api");
}

/**
 * One request in, text out. When `schema` is given, the reply is constrained to that JSON schema.
 */
export async function generate({ apiKey, model, system, user, schema, effort = "medium", maxTokens = 16000 }) {
  const m = model || defaultModel;
  const params = {
    model: m,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
  };
  const outputConfig = {};
  if (effort && EFFORT_MODELS.test(m)) outputConfig.effort = effort;
  if (schema) outputConfig.format = { type: "json_schema", schema };
  if (Object.keys(outputConfig).length) params.output_config = outputConfig;

  const c = client(apiKey);
  let response;
  try {
    response = FALLBACK_MODELS.test(m)
      ? await c.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await c.messages.create(params);
  } catch (err) {
    throw translate(err);
  }
  if (response.stop_reason === "refusal") {
    const category = response.stop_details?.category;
    throw new AiError(`Claude declined this request${category ? ` (${category})` : ""}.`, "refusal");
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (!text.trim()) throw new AiError(response.stop_reason === "max_tokens" ? "Claude's reply was cut off." : "Claude returned an empty reply.", "empty");
  return text;
}

export async function listModels({ apiKey }) {
  const c = client(apiKey);
  try {
    const ids = [];
    for await (const model of c.models.list()) ids.push(model.id);
    return ids;
  } catch (err) {
    throw translate(err);
  }
}
