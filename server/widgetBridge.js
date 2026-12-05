// Coordinates the independent Desktop Clock/Stopwatch Widget process with the Keel server.
// Keeps widget settings cached on disk (data/widget-cache.json) so the widget still works
// standalone even when Keel's server is closed.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as store from "./store.js";
import { ROOT, atomicWriteSync, nowIso } from "./util.js";

const CACHE_FILE = path.join(store.DATA_DIR, "widget-cache.json");
const HEARTBEAT_TTL_MS = 16_000;

let widgetState = {
  pid: null,
  lastSeenAt: null,
  mode: "clock",
  stickyEnabled: false,
  activeContext: null,
};

let activeFocus = null;

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function isWidgetRunning() {
  if (!widgetState.lastSeenAt) return false;
  const age = Date.now() - new Date(widgetState.lastSeenAt).getTime();
  if (age <= HEARTBEAT_TTL_MS) return true;
  if (widgetState.pid && age <= 60_000 && isPidAlive(widgetState.pid)) return true;
  return false;
}

export function status() {
  return {
    running: isWidgetRunning(),
    pid: isWidgetRunning() ? widgetState.pid : null,
    lastSeenAt: widgetState.lastSeenAt,
    mode: widgetState.mode,
    stickyEnabled: Boolean(store.settings().widget?.stickyEnabled),
    activeFocus,
    activeContext: widgetState.activeContext,
  };
}

export function recordHeartbeat(body = {}) {
  const wasRunning = isWidgetRunning();
  widgetState = {
    ...widgetState,
    pid: Number.isInteger(body.pid) ? body.pid : widgetState.pid,
    mode: body.mode === "stopwatch" ? "stopwatch" : body.mode === "clock" ? "clock" : widgetState.mode,
    stickyEnabled: body.stickyEnabled !== undefined ? Boolean(body.stickyEnabled) : widgetState.stickyEnabled,
    lastSeenAt: nowIso(),
  };
  if (!wasRunning) store.bus.emit("widget", { kind: "status", status: status() });
  return status();
}

export function recordClosed() {
  widgetState.pid = null;
  widgetState.lastSeenAt = null;
  store.bus.emit("widget", { kind: "status", status: status() });
  return status();
}

export function setActiveContext(ctx) {
  widgetState.activeContext = ctx ? { ...ctx, at: nowIso() } : null;
  store.bus.emit("widget", { kind: "context", context: widgetState.activeContext });
  return widgetState.activeContext;
}

export function setActiveFocus(focus) {
  activeFocus = focus
    ? {
        taskId: String(focus.taskId || ""),
        title: String(focus.title || "").slice(0, 200),
        visionTitle: String(focus.visionTitle || "").slice(0, 120),
        visionColor: String(focus.visionColor || ""),
        startedAt: focus.startedAt || nowIso(),
        targetSec: Number(focus.targetSec) || 1500,
        pausedAt: focus.pausedAt || null,
        pausedMs: Number(focus.pausedMs) || 0,
      }
    : null;
  store.bus.emit("widget", { kind: "focus", activeFocus });
  return activeFocus;
}

export function getActiveFocus() {
  return activeFocus;
}

export function sendCommand(action, payload = {}) {
  store.bus.emit("widget", { kind: "command", action: String(action || ""), payload, at: nowIso() });
  return { ok: true, running: isWidgetRunning() };
}

/** Write standalone cache so the Clock/Stopwatch widget starts instantly even without the server. */
export function writeCache() {
  try {
    const s = store.settings();
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    atomicWriteSync(
      CACHE_FILE,
      JSON.stringify(
        {
          theme: s.theme || "dark",
          palette: s.palette || "obsidian",
          widget: s.widget || {},
          updatedAt: nowIso(),
        },
        null,
        2,
      ),
    );
  } catch {
    /* non-fatal */
  }
}

export function launchWidget() {
  writeCache();
  if (isWidgetRunning()) {
    sendCommand("focus");
    return { launched: false, alreadyRunning: true, status: status() };
  }
  const exe = path.join(store.DATA_DIR, "KeelWidget.exe");
  const src = path.join(ROOT, "desktop", "widget", "KeelWidget.cs");
  if (process.platform === "win32" && fs.existsSync(exe) && (!fs.existsSync(src) || fs.statSync(exe).mtimeMs >= fs.statSync(src).mtimeMs)) {
    spawn(exe, ["--root", ROOT], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: false }).unref();
    return { launched: true, via: "native", status: status() };
  }
  const vbs = path.join(ROOT, "desktop", "Keel Widget.vbs");
  if (process.platform === "win32" && fs.existsSync(vbs)) {
    spawn("wscript.exe", [vbs], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
    return { launched: true, via: "vbs", status: status() };
  }
  const launcher = path.join(ROOT, "desktop", "widget", "launch.cjs");
  if (!fs.existsSync(launcher)) throw new Error("Desktop widget files aren't installed yet.");
  spawn(process.execPath, [launcher, "--detached"], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
  return { launched: true, via: "launcher", status: status() };
}

export function closeWidget() {
  sendCommand("close");
  if (widgetState.pid && isPidAlive(widgetState.pid)) {
    const pid = widgetState.pid;
    setTimeout(() => {
      if (widgetState.pid === pid && isPidAlive(pid)) {
        try { process.kill(pid); } catch { /* already exited */ }
      }
    }, 1500).unref();
  }
  return { ok: true };
}

export function openKeelApp(route = "/today") {
  const vbs = path.join(ROOT, "desktop", "Keel.vbs");
  if (process.platform === "win32" && fs.existsSync(vbs)) {
    spawn("wscript.exe", [vbs, route], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
    return { ok: true };
  }
  const port = Number(process.env.KEEL_PORT) || 5335;
  const url = `http://localhost:${port}/#${route.startsWith("/") ? route : `/${route}`}`;
  const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" }).unref();
  return { ok: true };
}

let subscribed = false;
export function start() {
  if (subscribed) return;
  subscribed = true;
  writeCache();
  store.bus.on("change", (evt) => {
    if (evt.type === "settings.updated" || evt.type === "data.imported") writeCache();
  });
}
