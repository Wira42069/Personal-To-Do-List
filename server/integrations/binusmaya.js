// BinusMaya: classes, exams and assignment deadlines from the user's campus account, into the calendar.
// Runs scripts/binusmaya.py (Playwright) with a browser profile kept in Keel's data folder.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as store from "../store.js";
import { upsertEvents } from "../calendar.js";
import { ROOT, nowIso, atomicWriteSync } from "../util.js";

const DIR = () => path.join(store.DATA_DIR, "binusmaya");
const PROFILE = () => path.join(DIR(), "profile");
const STATUS_FILE = () => path.join(DIR(), "status.json");
const BIMAY_SYNC_PY = "D:\\My own programs\\Bimay-sync\\.venv\\Scripts\\python.exe";
// Bumped when the reader changes what it produces; items from an older reader are cleared once.
const READER_VERSION = 2;

let running = null; // "login" | "fetch" | null
let child = null; // the running script, so a stuck sign-in can be cancelled
let message = "";
let timer = null;

const cfg = () => store.settings().integrations.binusmaya || {};

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE(), "utf8"));
  } catch {
    return {};
  }
}

function writeStatus(patch) {
  fs.mkdirSync(DIR(), { recursive: true });
  atomicWriteSync(STATUS_FILE(), JSON.stringify({ ...readStatus(), ...patch }, null, 2));
  store.bus.emit("integrations", { kind: "status" });
}

/** The Python to use: the one set in Connections, else the Bimay-sync venv (it has Playwright), else "python". */
export function python() {
  if (cfg().python) return cfg().python;
  return fs.existsSync(BIMAY_SYNC_PY) ? BIMAY_SYNC_PY : "python";
}

export function status() {
  const s = readStatus();
  const signedIn = fs.existsSync(PROFILE()) && s.signedIn !== false && Boolean(s.signedInAt);
  return {
    configured: signedIn,
    enabled: Boolean(cfg().enabled),
    python: python(),
    running,
    message,
    signedInAt: s.signedInAt || null,
    needsLogin: s.needsLogin || !signedIn,
    lastFetch: s.lastFetch || null,
    lastResult: s.lastResult || "",
    lastError: s.lastError || null,
    events: store.list("events").filter((e) => e.source === "binusmaya").length,
  };
}

function runScript(args, onLine) {
  return new Promise((resolve) => {
    const proc = spawn(python(), ["-I", path.join(ROOT, "scripts", "binusmaya.py"), ...args], {
      windowsHide: args[0] !== "login",
      env: { ...process.env, PYTHONIOENCODING: "utf8" },
    });
    child = proc;
    let buf = "";
    let err = "";
    const results = [];
    proc.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const msg = JSON.parse(line);
          results.push(msg);
          onLine?.(msg);
        } catch { /* ignore */ }
      }
    });
    proc.stderr.on("data", (d) => {
      err = (err + d.toString("utf8")).slice(-3000);
    });
    const done = (r) => {
      if (child === proc) child = null;
      resolve(r);
    };
    proc.on("error", (e) => done({ code: -1, results, err: e.code === "ENOENT" ? `Couldn't run ${python()}.` : e.message }));
    proc.on("close", (code) => done({ code, results, err, cancelled: proc.cancelled }));
  });
}

/** Opens a visible Edge window for the user to sign in. Resolves when they're in (or give up). */
export async function login() {
  if (running) throw new Error(`BinusMaya is busy (${running}).`);
  running = "login";
  message = "Waiting for you to sign in in the Edge window…";
  store.bus.emit("integrations", { kind: "status" });
  fs.mkdirSync(PROFILE(), { recursive: true });
  try {
    const r = await runScript(["login", "--profile", PROFILE()], (msg) => {
      if (msg.message) message = msg.message;
      store.bus.emit("integrations", { kind: "status" });
    });
    if (r.cancelled) throw new Error("Sign-in cancelled.");
    const res = r.results.find((m) => m.type === "login" || m.type === "error");
    if (res?.ok) {
      writeStatus({ signedIn: true, signedInAt: nowIso(), needsLogin: false, lastError: null });
      running = null;
      return fetchNow();
    }
    const msg = res?.message || r.err.trim().split("\n").pop() || "Sign-in didn't finish.";
    writeStatus({ lastError: msg });
    throw new Error(msg);
  } finally {
    running = running === "login" ? null : running;
    message = "";
    store.bus.emit("integrations", { kind: "status" });
  }
}

/** Reads the schedule and deadlines headlessly and merges them into the calendar. */
export async function fetchNow() {
  if (running) throw new Error(`BinusMaya is busy (${running}).`);
  if (!fs.existsSync(PROFILE())) throw new Error("Sign in to BinusMaya first.");
  running = "fetch";
  message = "Reading your schedule…";
  store.bus.emit("integrations", { kind: "status" });
  try {
    const r = await runScript(["fetch", "--profile", PROFILE(), "--raw", path.join(DIR(), "last-capture.json")]);
    const res = r.results.find((m) => m.type === "result" || m.type === "error");
    if (!res) throw new Error(r.err.trim().split("\n").pop() || "The BinusMaya reader stopped without an answer.");
    if (res.type === "error") throw new Error(res.message);
    if (res.needsLogin) {
      writeStatus({ needsLogin: true, signedIn: false, lastFetch: nowIso(), lastError: "BinusMaya asked to sign in again." });
      throw new Error("BinusMaya asked to sign in again. Press Sign in.");
    }
    let cleared = 0;
    if ((readStatus().readerVersion || 1) < READER_VERSION) {
      // The first reader guessed from every notification; drop what it added that the new one doesn't confirm.
      const keep = new Set((res.events || []).map((e) => e.key));
      for (const e of store.list("events").filter((x) => x.source === "binusmaya" && !keep.has(x.ext?.key))) {
        store.remove("events", e.id, "binusmaya");
        cleared++;
      }
    }
    const { added, updated } = upsertEvents(res.events || [], { source: "binusmaya", origin: "binusmaya" });
    const summary = res.events?.length
      ? `Found ${res.events.length} classes and deadlines (${added} new, ${updated} changed${cleared ? `, ${cleared} old items cleared` : ""}).`
      : `Signed in, but found no schedule data in ${res.captured} responses. Keel saved the dashboard data it read to data/binusmaya/last-capture.json so the reader can be tuned.`;
    writeStatus({ lastFetch: nowIso(), lastResult: summary, lastError: null, needsLogin: false, readerVersion: READER_VERSION });
    return { added, updated, cleared, found: res.events?.length || 0, message: summary };
  } catch (err) {
    writeStatus({ lastFetch: nowIso(), lastError: err.message });
    throw err;
  } finally {
    running = null;
    message = "";
    store.bus.emit("integrations", { kind: "status" });
  }
}

/** Stops a sign-in or read that's still going (for example, the Edge window was closed or hung). */
export function cancel() {
  if (child) {
    child.cancelled = true;
    try {
      child.kill();
    } catch { /* already gone */ }
  }
  running = null;
  message = "";
  store.bus.emit("integrations", { kind: "status" });
  return status();
}

export function signOut() {
  cancel();
  fs.rmSync(PROFILE(), { recursive: true, force: true });
  writeStatus({ signedIn: false, signedInAt: null, needsLogin: true });
}

/** Refreshes in the background every few hours while enabled and signed in. */
export function start() {
  clearInterval(timer);
  timer = setInterval(() => {
    const s = status();
    const hours = Number(cfg().autoFetchHours) || 6;
    if (!cfg().enabled || !s.configured || s.needsLogin || running) return;
    if (s.lastFetch && Date.now() - new Date(s.lastFetch).getTime() < hours * 3600_000) return;
    fetchNow().catch(() => {});
  }, 10 * 60_000);
  timer.unref?.();
}
