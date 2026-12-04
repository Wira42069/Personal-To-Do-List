// Antigravity provider: runs your signed-in Antigravity CLI (`agy`) in print mode, so Keel can use the
// models in your Google AI Pro plan (Gemini 4 Hydrogen, Neon, Carbon, and the Claude models it offers)
// without an API key. Keel never touches your Google sign-in; the CLI does all of that.
//
// Safety: agy runs in an empty folder of Keel's own, tools are never auto-approved, and each
// conversation is deleted from your Antigravity history afterwards (unless keepHistory is on).
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiError } from "./errors.js";
import * as store from "../store.js";

export const id = "antigravity";
export const label = "Antigravity";
export const defaultModel = "gemini-4-hydrogen-high";
export const needsKey = false;

const TIMEOUT_MS = 5 * 60_000;

export function exe(cfg = {}) {
  if (cfg.path && fs.existsSync(cfg.path)) return cfg.path;
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const guess = path.join(local, "agy", "bin", process.platform === "win32" ? "agy.exe" : "agy");
  return fs.existsSync(guess) ? guess : "agy";
}

export function ready(cfg = {}) {
  const e = exe(cfg);
  return e !== "agy" || Boolean(cfg.path);
}

function workDir() {
  const dir = path.join(store.DATA_DIR, "antigravity-work");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function explain(message = "") {
  const m = String(message);
  if (/sign.?in|log.?in|auth|credential|unauthori[sz]ed|401/i.test(m)) return new AiError("Antigravity isn't signed in. Open a terminal, run agy once and sign in with your Google account.", "auth");
  if (/quota|exhaust|rate.?limit|429|too many/i.test(m)) return new AiError("Your Google AI Pro limit for this model is used up for now. Try another model (Neon, Carbon or Hydrogen) or wait for it to reset.", "rate");
  if (/model/i.test(m) && /not (found|available|supported)|unknown|invalid/i.test(m)) return new AiError(`Antigravity doesn't offer that model: ${m}. Press "Load models" to see yours.`, "model");
  return new AiError(`Antigravity returned an error: ${m || "unknown"}`, "api");
}

function forget(cfg, conversationId) {
  if (!conversationId || cfg.keepHistory) return;
  execFile(exe(cfg), ["conversations", "clean", "--yes", conversationId], { cwd: workDir(), windowsHide: true, timeout: 30_000 }, () => {});
}

export async function generate({ model, system, user, schema, cfg = {} }) {
  const content = [
    system,
    "Answer in your reply only. Don't use tools, browse, run commands or create files.",
    "---",
    user,
  ].join("\n\n");
  const args = [
    "--model", model || defaultModel,
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--disable-slash-commands",
    "--print-timeout", `${Math.round(TIMEOUT_MS / 1000) - 10}s`,
  ];
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  args.push("-p=");

  const result = await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(exe(cfg), args, { cwd: workDir(), windowsHide: true, env: { ...process.env, NO_COLOR: "1" } });
    } catch (err) {
      reject(new AiError(`Couldn't start Antigravity: ${err.message}`, "setup"));
      return;
    }
    let buf = "";
    let errText = "";
    let final = null;
    let text = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new AiError("Antigravity took too long to answer. Try again, or pick a lighter model.", "network"));
    }, TIMEOUT_MS);
    const onLine = (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.event === "result") final = msg.result || {};
      else if (msg.event === "step_update" && msg.step_update?.step_type === "agent_response" && msg.step_update.text_delta) text += msg.step_update.text_delta;
    };
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) !== -1) {
        onLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.stderr.on("data", (d) => {
      errText = (errText + d.toString("utf8")).slice(-2000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err.code === "ENOENT"
        ? new AiError("Antigravity CLI (agy) wasn't found. Install it from antigravity.google, or set its path in Connections.", "setup")
        : new AiError(`Couldn't run Antigravity: ${err.message}`, "setup"));
    });
    child.on("close", () => {
      clearTimeout(timer);
      onLine(buf);
      if (!final) {
        reject(explain(errText.trim().split("\n").pop() || "it stopped without an answer"));
        return;
      }
      resolve({ ...final, streamed: text });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(`${JSON.stringify({ event: "user", message: { role: "user", content } })}\n`);
  });

  forget(cfg, result.conversation_id);
  if (result.status !== "SUCCESS") throw explain(result.error || result.finished_reason);
  if (schema && result.structured_output) return JSON.stringify(result.structured_output);
  const out = result.response || result.streamed || "";
  if (!out.trim()) throw new AiError("Antigravity returned an empty reply.", "empty");
  return out;
}

export async function listModels({ cfg = {} } = {}) {
  const stdout = await new Promise((resolve, reject) => {
    execFile(exe(cfg), ["models"], { cwd: workDir(), windowsHide: true, timeout: 60_000 }, (err, out, errOut) => {
      if (err) reject(err.code === "ENOENT" ? new AiError("Antigravity CLI (agy) wasn't found.", "setup") : explain(errOut || err.message));
      else resolve(out);
    });
  });
  return stdout
    .split(/\r?\n/)
    .map((l) => l.split("\t")[0].trim())
    .filter((m) => /^[a-z0-9][\w.-]+$/i.test(m) && !/^fetching/i.test(m));
}
