// The sync hub: listens to every change, debounces, and keeps each connected system up to date.
import * as store from "../store.js";
import * as obsidian from "./obsidian.js";
import * as notion from "./notion.js";
import * as google from "./google.js";
import * as folder from "./folder.js";
import * as webhooks from "./webhooks.js";
import { addDays, nowIso } from "../util.js";

export const MODULES = { obsidian, notion, google, folder, webhooks };
const SYNCED = ["obsidian", "notion", "google", "folder"];
const DEBOUNCE_MS = { obsidian: 700, notion: 2500, google: 6000, folder: 1500 };
const NOTION_POLL_MS = 2 * 60_000;

const state = Object.fromEntries(
  Object.keys(MODULES).map((id) => [id, { running: false, pending: null, timer: null, lastSync: null, lastError: null }]),
);
const queued = {};
const log = [];
let lastNotionPoll = 0;
let lastDay = null;
let started = false;

export function addLog(id, level, message) {
  const entry = { at: nowIso(), id, level, message };
  log.unshift(entry);
  if (log.length > 200) log.length = 200;
  store.bus.emit("integrations", { kind: "log", entry });
  if (level === "error") console.error(`[keel:${id}] ${message}`);
}

webhooks.setLogger((level, msg) => addLog("webhooks", level, msg));

export const getLog = () => log;
const isEnabled = (id) => Boolean(store.settings().integrations[id]?.enabled);

export function status() {
  return Object.values(MODULES).map((m) => {
    let s = {};
    try {
      s = m.status();
    } catch (err) {
      s = { configured: false, summary: err.message };
    }
    return {
      id: m.id,
      label: m.label,
      enabled: isEnabled(m.id),
      running: state[m.id].running,
      lastSync: state[m.id].lastSync,
      lastError: state[m.id].lastError,
      ...s,
    };
  });
}

function emitStatus() {
  store.bus.emit("integrations", { kind: "status" });
}

function mergeRequests(a, b) {
  if (!a) return b;
  return {
    dates: [...new Set([...(a.dates || []), ...(b.dates || [])])],
    reasons: new Set([...(a.reasons || []), ...(b.reasons || [])]),
    full: a.full || b.full,
  };
}

/** Runs one integration's sync. Concurrent requests are merged and run right after. */
export async function runSync(id, { dates, reasons = new Set(), full = false, manual = false } = {}) {
  const mod = MODULES[id];
  const st = state[id];
  if (!mod) throw new Error(`Unknown integration ${id}`);
  const req = { dates: dates?.length ? dates : [store.today()], reasons, full };
  if (st.running) {
    st.pending = mergeRequests(st.pending, req);
    return { queued: true };
  }
  st.running = true;
  emitStatus();
  try {
    const result = await mod.sync({ log: (level, msg) => addLog(id, level, msg), reasons: req.reasons }, req);
    st.lastSync = nowIso();
    st.lastError = null;
    if (manual) addLog(id, "info", "Synced.");
    return result;
  } catch (err) {
    st.lastError = err.message;
    addLog(id, "error", err.message);
    if (manual) throw err;
    return { error: err.message };
  } finally {
    st.running = false;
    emitStatus();
    if (st.pending) {
      const next = st.pending;
      st.pending = null;
      setTimeout(() => runSync(id, next), 50);
    }
  }
}

export async function syncAll({ manual = false } = {}) {
  const results = {};
  for (const id of SYNCED) {
    if (!isEnabled(id) || !MODULES[id].configured()) continue;
    try {
      results[id] = await runSync(id, { full: true, manual });
    } catch (err) {
      results[id] = { error: err.message };
    }
  }
  return results;
}

function schedule(id, date, reason) {
  const q = (queued[id] ||= { dates: new Set(), reasons: new Set() });
  if (date) q.dates.add(date);
  q.reasons.add(reason);
  clearTimeout(state[id].timer);
  state[id].timer = setTimeout(() => {
    const job = queued[id];
    delete queued[id];
    runSync(id, { dates: [...job.dates], reasons: job.reasons });
  }, DEBOUNCE_MS[id]);
}

/** Days a change touches (today, plus recent past days for edits like reflections). */
function datesFor(evt) {
  const today = store.today();
  const out = new Set([today]);
  const recent = (d) => d && d <= today && d >= addDays(today, -7);
  if (recent(evt.data?.date)) out.add(evt.data.date);
  if (recent(evt.data?.previous?.date)) out.add(evt.data.previous.date);
  return out;
}

function onChange(evt) {
  try {
    webhooks.onEvent(evt);
  } catch (err) {
    addLog("webhooks", "error", err.message);
  }
  const kind = evt.type.split(".")[0];
  for (const id of SYNCED) {
    const mod = MODULES[id];
    try {
      mod.onEvent?.(evt);
    } catch { /* bookkeeping only */ }
    if (!isEnabled(id) || evt.origin === id) continue;
    let configured = false;
    try {
      configured = mod.configured();
    } catch { /* treat as not configured */ }
    if (!configured) continue;
    if (kind === "idea") {
      if (id === "obsidian") schedule(id, null, "ideas");
    } else if (["task", "tasks", "day", "focus", "pull", "event"].includes(kind)) for (const d of datesFor(evt)) schedule(id, d, "tasks");
    else if (kind === "goal" || kind === "temptation") schedule(id, null, "goals");
    else if (kind === "page") schedule(id, null, "pages");
    else if (kind === "data") schedule(id, null, "goals");
  }
}

function tick() {
  const today = store.today();
  if (lastDay && lastDay !== today) {
    // New day: settle yesterday's notes (reflection, final ticks) and start today's.
    for (const id of SYNCED) if (isEnabled(id) && MODULES[id].configured()) runSync(id, { dates: [lastDay, today], full: true });
  }
  lastDay = today;
  if (isEnabled("obsidian") && obsidian.configured() && !state.obsidian.running && obsidian.hasExternalChange(today)) {
    runSync("obsidian", { dates: [today] });
  } else if (isEnabled("obsidian") && obsidian.configured() && !state.obsidian.running && obsidian.inboxChanged()) {
    runSync("obsidian", { dates: [today], reasons: new Set(["ideas"]) });
  }
  if (isEnabled("notion") && notion.configured() && Date.now() - lastNotionPoll > NOTION_POLL_MS) {
    lastNotionPoll = Date.now();
    runSync("notion", { dates: [today] });
  }
}

export function start() {
  if (started) return;
  started = true;
  store.bus.on("change", onChange);
  lastDay = store.today();
  setInterval(tick, 5000).unref();
  setTimeout(() => {
    lastNotionPoll = Date.now();
    syncAll().catch(() => {});
  }, 1500).unref();
}
