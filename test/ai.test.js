// OpenAI-compatible providers (ChatGPT, OpenRouter, Cloudflare, Mistral, DeepSeek, Ollama) against a local stand-in.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ollama, cloudflare } from "../server/ai/compat.js";

const seen = [];
const server = http.createServer((req, res) => {
  let b = "";
  req.on("data", (d) => (b += d));
  req.on("end", () => {
    const body = b ? JSON.parse(b) : {};
    seen.push({ url: req.url, format: body.response_format?.type || "none" });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen3" }, { name: "llama3.2" }] }));
    // Behave like a model without strict JSON-schema support.
    if (body.response_format?.type === "json_schema") {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: { message: "response_format json_schema not supported" } }));
    }
    res.end(JSON.stringify({ choices: [{ message: { content: '<think>hmm</think>{"steps":[{"title":"Open the doc","estimateMin":5}]}' } }] }));
  });
});

let host;
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  host = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("falls back from JSON schema to JSON mode and strips <think> blocks", async () => {
  const text = await ollama.generate({ model: "qwen3", system: "s", user: "u", schema: { type: "object" }, cfg: { host } });
  assert.deepEqual(JSON.parse(text), { steps: [{ title: "Open the doc", estimateMin: 5 }] });
  assert.deepEqual(seen.filter((s) => s.url === "/v1/chat/completions").map((s) => s.format), ["json_schema", "json_object"]);
});

test("lists local Ollama models", async () => {
  assert.deepEqual(await ollama.listModels({ cfg: { host } }), ["llama3.2", "qwen3"]);
});

test("Cloudflare asks for an account ID before calling out", async () => {
  await assert.rejects(() => cloudflare.generate({ apiKey: "x", system: "s", user: "u", cfg: {} }), /account ID/);
});
