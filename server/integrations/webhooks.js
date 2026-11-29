// Webhooks: Keel POSTs a small JSON message to your own apps whenever something happens.
// Each message can be signed with HMAC-SHA256 (header X-Keel-Signature: sha256=<hex>).
import crypto from "node:crypto";
import * as store from "../store.js";
import { VERSION } from "../util.js";

export const id = "webhooks";
export const label = "Webhooks";

export const EVENTS = [
  "task.created", "task.updated", "task.completed", "task.reopened", "task.deleted",
  "day.planned", "day.updated", "day.reflected",
  "pull.created", "pull.updated",
  "focus.created", "focus.updated",
  "goal.created", "goal.updated", "goal.deleted",
  "page.created", "page.updated", "page.deleted",
];

const cfg = () => store.settings().integrations.webhooks;
let logFn = () => {};
export const setLogger = (fn) => (logFn = fn);

export const configured = () => cfg().hooks.some((h) => h.url && h.enabled !== false);

function matches(patterns = ["*"], type) {
  return patterns.some((p) => p === "*" || p === type || (p.endsWith(".*") && type.startsWith(p.slice(0, -1))));
}

function payload(evt) {
  const { ext, previous, ...data } = evt.data || {};
  return JSON.stringify({ event: evt.type, at: evt.at, origin: evt.origin, data, ...(previous ? { previous } : {}) });
}

async function deliver(hook, evt) {
  const body = payload(evt);
  const headers = { "Content-Type": "application/json", "User-Agent": `Keel/${VERSION}`, "X-Keel-Event": evt.type };
  if (hook.secret) headers["X-Keel-Signature"] = `sha256=${crypto.createHmac("sha256", hook.secret).update(body).digest("hex")}`;
  try {
    const res = await fetch(hook.url, { method: "POST", headers, body, signal: AbortSignal.timeout(8000) });
    if (!res.ok) logFn("warn", `${hook.name || hook.url} answered ${res.status} for ${evt.type}.`);
    return res.status;
  } catch (err) {
    logFn("error", `Couldn't deliver ${evt.type} to ${hook.name || hook.url}: ${err.cause?.code || err.message}`);
    return 0;
  }
}

export function onEvent(evt) {
  const c = cfg();
  if (!c.enabled) return;
  if (!EVENTS.includes(evt.type)) return;
  for (const hook of c.hooks || []) {
    if (!hook.url || hook.enabled === false) continue;
    if (!matches(hook.events, evt.type)) continue;
    if (evt.origin === `webhook:${hook.id}`) continue;
    deliver(hook, evt);
  }
}

export async function test(hookId) {
  const hook = (cfg().hooks || []).find((h) => h.id === hookId) || cfg().hooks?.[0];
  if (!hook?.url) throw new Error("Add a webhook address first.");
  const status = await deliver(hook, { type: "ping", at: new Date().toISOString(), origin: "keel", data: { message: "Hello from Keel" } });
  if (!status) throw new Error(`Couldn't reach ${hook.url}.`);
  if (status >= 400) throw new Error(`${hook.url} answered ${status}.`);
  return `${hook.name || hook.url} answered ${status}.`;
}

export async function sync() {
  return { note: "Webhooks send as things happen." };
}

export function status() {
  const n = (cfg().hooks || []).filter((h) => h.url && h.enabled !== false).length;
  return { configured: configured(), summary: n ? `${n} webhook${n === 1 ? "" : "s"} active` : "No webhooks yet" };
}
