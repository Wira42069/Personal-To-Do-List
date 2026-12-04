// Claude through your Claude Pro/Max plan: runs the Claude Code CLI you're signed in to (`claude -p`),
// so Keel needs no API key and uses your subscription's limits instead of paid API credit.
//
// Safety: it runs in an empty folder of Keel's own with every tool and MCP server turned off,
// skips your Claude Code settings and hooks, and saves no session to your history.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiError } from "./errors.js";
import * as store from "../store.js";

export const id = "claudecode";
export const label = "Claude Pro";
export const defaultModel = "haiku";
export const needsKey = false;

const TIMEOUT_MS = 5 * 60_000;
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

export function exe(cfg = {}) {
  if (cfg.path && fs.existsSync(cfg.path)) return cfg.path;
  const guess = path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
  return fs.existsSync(guess) ? guess : "claude";
}

export function ready(cfg = {}) {
  return exe(cfg) !== "claude" || Boolean(cfg.path);
}

function workDir() {
  const dir = path.join(store.DATA_DIR, "claude-work");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function env() {
  const e = { ...process.env, NO_COLOR: "1" };
  // An API key in the environment would make the CLI bill the API instead of your plan.
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete e[k];
  return e;
}

function explain(message = "") {
  const m = String(message).trim();
  if (/not logged in|log ?in|\/login|unauthori[sz]ed|invalid.*(key|token)|oauth|401/i.test(m)) return new AiError("Claude Code isn't signed in to your Claude account. Open a terminal, run claude and type /login.", "auth");
  if (/usage limit|limit reached|rate.?limit|429|overloaded|quota/i.test(m)) return new AiError(`Your Claude plan's limit is reached for now${/reset/i.test(m) ? ` (${m})` : ""}. Try a lighter model (sonnet or haiku) or wait for it to reset.`, "rate");
  if (/model/i.test(m) && /not (found|available)|invalid|unknown|access/i.test(m)) return new AiError(`Your Claude plan can't use that model: ${m}`, "model");
  return new AiError(`Claude Code returned an error: ${m || "unknown"}`, "api");
}

export async function generate({ model, system, user, schema, effort, cfg = {} }) {
  const args = [
    "-p",
    "--output-format", "json",
    "--model", model || defaultModel,
    "--system-prompt", system || "You are a helpful assistant.",
    "--tools", "",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--setting-sources", "",
  ];
  const level = effort || cfg.effort;
  if (EFFORTS.has(level)) args.push("--effort", level);
  if (schema) args.push("--json-schema", JSON.stringify(schema));

  const out = await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe(cfg), args, { cwd: workDir(), windowsHide: true, env: env() });
    } catch (err) {
      reject(new AiError(`Couldn't start Claude Code: ${err.message}`, "setup"));
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new AiError("Claude took too long to answer. Try again, or pick a lighter model.", "network"));
    }, TIMEOUT_MS);
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr = (stderr + d.toString("utf8")).slice(-2000)));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err.code === "ENOENT"
        ? new AiError("Claude Code (claude) wasn't found. Install it from claude.com/claude-code, or set its path in Connections.", "setup")
        : new AiError(`Couldn't run Claude Code: ${err.message}`, "setup"));
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(user);
  });

  let data;
  try {
    data = JSON.parse(out.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || "");
  } catch {
    throw explain(out.stderr || out.stdout || "it stopped without an answer");
  }
  if (data.is_error || data.subtype !== "success") throw explain(data.result || data.subtype || out.stderr);
  if (schema && data.structured_output) return JSON.stringify(data.structured_output);
  const text = String(data.result || "");
  if (!text.trim()) throw new AiError("Claude returned an empty reply.", "empty");
  return text;
}

export async function listModels() {
  // The CLI accepts these aliases (always the newest of each) and full model names.
  return ["opus", "sonnet", "haiku", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
}
