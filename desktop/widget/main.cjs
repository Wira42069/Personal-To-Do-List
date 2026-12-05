// Keel Desktop Clock / Stopwatch Widget — independent Electron instance with opt-in Context Sticky Notes.
// Runs completely separate from the main Keel app window & server: works standalone offline using
// cached settings, syncs live via SSE when Keel is running, and launches Keel on demand.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { app, BrowserWindow, ipcMain, screen, globalShortcut, Menu, shell } = require("electron");

const ROOT = path.resolve(__dirname, "..", "..");
const DIST = path.join(ROOT, "web", "dist");
const DATA_DIR = process.env.KEEL_DATA_DIR ? path.resolve(process.env.KEEL_DATA_DIR) : path.join(ROOT, "data");
const CACHE_FILE = path.join(DATA_DIR, "widget-cache.json");
const KEEL_PORT = Number(process.env.KEEL_PORT) || 5335;
const SERVER_URL = `http://127.0.0.1:${KEEL_PORT}`;

const DEFAULT_WIDGET = {
  style: "pill",
  syncPalette: true,
  bgColor: "#1a1a22",
  textColor: "#f2f2f6",
  accentColor: "#8b6cef",
  bgOpacity: 0.78,
  opacity: 0.96,
  idleOpacity: 0.82,
  border: true,
  radius: 20,
  blur: true,
  scale: 1.0,
  font: "sans",
  format24h: true,
  showSeconds: true,
  showDate: false,
  showFocusTimer: true,
  defaultMode: "clock",
  alwaysOnTop: true,
  hoverControls: true,
  position: null,
  stickyEnabled: false,
  repopOnRevisit: false,
  silenceInFocus: true,
  hotkeyAttach: "Alt+Shift+K",
  hotkeyStopwatch: "Alt+Shift+S",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
};

// Keep a single floating widget instance at a time
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let staticServer = null;
let staticOrigin = SERVER_URL;
let clockWin = null;
let stickyWin = null;
let watcherProc = null;
let sseReq = null;
let sseReconnectTimer = null;
let heartbeatTimer = null;
let isQuitting = false;

let cachedBundle = readCache();
let currentMode = cachedBundle.widget.defaultMode === "stopwatch" ? "stopwatch" : "clock";
let activeFocus = null;
let lastContext = null; // last foreground non-Keel window from watcher
let lastMatch = { parsed: null, primary: null, matches: [] };
let shownStickyNoteId = null;
let dismissedForVisit = new Set(); // used when repopOnRevisit=true
let clockDrag = null;
let stickyDrag = null;

// ------------------------------------------------------------------ cache & HTTP helpers

function readCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
      return {
        theme: parsed.theme || "dark",
        palette: parsed.palette || "obsidian",
        widget: { ...DEFAULT_WIDGET, ...(parsed.widget || {}) },
      };
    }
  } catch { /* ignore corrupt cache */ }
  return { theme: "dark", palette: "obsidian", widget: { ...DEFAULT_WIDGET } };
}

function writeCache() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${CACHE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...cachedBundle, updatedAt: new Date().toISOString() }, null, 2));
    fs.renameSync(tmp, CACHE_FILE);
  } catch { /* non-fatal */ }
}

function apiRequest(method, urlPath, body, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: KEEL_PORT,
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: {
          "X-Keel-Client": "widget",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { raw += chunk; });
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
          } else {
            reject(new Error(`HTTP ${res.statusCode}`));
          }
        });
      },
    );
    req.on("timeout", () => { req.destroy(new Error("timeout")); });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function isServerAlive() {
  try {
    const h = await apiRequest("GET", "/api/health", undefined, 450);
    return Boolean(h && h.ok);
  } catch {
    return false;
  }
}

async function ensureServerRunning() {
  if (await isServerAlive()) return true;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const logFd = fs.openSync(path.join(DATA_DIR, "server.log"), "a");
    const child = spawn("node", [path.join(ROOT, "server", "index.js")], {
      cwd: ROOT,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    fs.closeSync(logFd);
  } catch (err) {
    console.error("[keel-widget] Failed to start Keel server:", err.message);
    return false;
  }
  for (let i = 0; i < 36; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isServerAlive()) return true;
  }
  return false;
}

// ------------------------------------------------------------------ embedded static server (for offline independence)

function startStaticServer() {
  return new Promise((resolve) => {
    if (!fs.existsSync(path.join(DIST, "index.html"))) {
      staticOrigin = SERVER_URL;
      resolve(staticOrigin);
      return;
    }
    staticServer = http.createServer((req, res) => {
      const pathname = (req.url || "/").split("?")[0];
      let rel = pathname === "/" ? "/index.html" : pathname;
      try { rel = decodeURIComponent(rel); } catch { rel = "/index.html"; }
      let file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        file = path.join(DIST, "index.html");
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      fs.createReadStream(file).pipe(res);
    });
    staticServer.listen(0, "127.0.0.1", () => {
      const addr = staticServer.address();
      staticOrigin = `http://127.0.0.1:${addr.port}`;
      resolve(staticOrigin);
    });
  });
}

// ------------------------------------------------------------------ display & positioning helpers

function clampToWorkArea(x, y, width, height) {
  const displays = screen.getAllDisplays();
  const target =
    displays.find((d) => {
      const b = d.workArea;
      return x >= b.x - width / 2 && x <= b.x + b.width && y >= b.y - height / 2 && y <= b.y + b.height;
    }) || screen.getPrimaryDisplay();
  const wa = target.workArea;
  const cx = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - width - 6));
  const cy = Math.max(wa.y + 6, Math.min(y, wa.y + wa.height - height - 6));
  return { x: Math.round(cx), y: Math.round(cy) };
}

function defaultClockPos(width, height) {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(wa.x + wa.width - width - 24), y: Math.round(wa.y + 24) };
}

function defaultStickyPos(width, height) {
  if (clockWin && !clockWin.isDestroyed()) {
    const cb = clockWin.getBounds();
    const wa = screen.getDisplayMatching(cb).workArea;
    // Place just below the clock widget if space allows, otherwise above it
    const belowY = cb.y + cb.height + 6;
    const x = Math.min(cb.x, wa.x + wa.width - width - 14);
    const y = belowY + height <= wa.y + wa.height - 8 ? belowY : Math.max(wa.y + 12, cb.y - height - 8);
    return clampToWorkArea(x, y, width, height);
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: Math.round(wa.x + wa.width - width - 28), y: Math.round(wa.y + 140) };
}

function sendHost(payload) {
  if (clockWin && !clockWin.isDestroyed()) clockWin.webContents.send("keel:host-event", payload);
}

function sendSticky(payload) {
  if (stickyWin && !stickyWin.isDestroyed()) stickyWin.webContents.send("keel:sticky-event", payload);
}

// ------------------------------------------------------------------ windows

function createClockWindow() {
  const initW = 248;
  const initH = 112;
  const pos = cachedBundle.widget.position
    ? clampToWorkArea(cachedBundle.widget.position.x, cachedBundle.widget.position.y, initW, initH)
    : defaultClockPos(initW, initH);

  clockWin = new BrowserWindow({
    title: "Keel Clock Widget",
    icon: path.join(ROOT, "desktop", "keel-widget.ico"),
    x: pos.x,
    y: pos.y,
    width: initW,
    height: initH,
    transparent: true,
    backgroundColor: "#00000000",
    frame: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    alwaysOnTop: cachedBundle.widget.alwaysOnTop !== false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (cachedBundle.widget.alwaysOnTop !== false) {
    clockWin.setAlwaysOnTop(true, "screen-saver");
  }

  clockWin.loadURL(`${staticOrigin}/#/widget`);
  clockWin.once("ready-to-show", () => {
    if (!clockWin || clockWin.isDestroyed()) return;
    clockWin.showInactive();
    sendHost({ type: "config", data: cachedBundle });
    if (activeFocus) sendHost({ type: "focus", activeFocus });
  });

  clockWin.on("closed", () => {
    clockWin = null;
    shutdownApp();
  });
}

function ensureStickyWindow() {
  if (stickyWin && !stickyWin.isDestroyed()) return stickyWin;
  const w = 356;
  const h = 320;
  const pos = defaultStickyPos(w, h);
  stickyWin = new BrowserWindow({
    title: "Keel Sticky Note",
    x: pos.x,
    y: pos.y,
    width: w,
    height: h,
    minWidth: 260,
    minHeight: 200,
    transparent: true,
    backgroundColor: "#00000000",
    frame: false,
    hasShadow: false,
    resizable: true,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  stickyWin.setAlwaysOnTop(true, "floating");
  stickyWin.loadURL(`${staticOrigin}/#/sticky`);
  stickyWin.on("closed", () => { stickyWin = null; });
  stickyWin.on("resized", () => {
    if (!stickyWin || stickyWin.isDestroyed() || !shownStickyNoteId) return;
    const b = stickyWin.getBounds();
    apiRequest("PATCH", `/api/context-notes/${shownStickyNoteId}`, {
      position: { x: b.x, y: b.y, w: b.width, h: b.height },
    }).catch(() => {});
  });
  return stickyWin;
}

function showStickyNote(note, matches = [], { focus = false } = {}) {
  if (!note) return;
  const win = ensureStickyWindow();
  shownStickyNoteId = note.id;

  const w = note.position?.w || 356;
  const h = note.position?.h || 320;
  const pos = note.position
    ? clampToWorkArea(note.position.x, note.position.y, w, h)
    : defaultStickyPos(w, h);
  win.setBounds({ x: pos.x, y: pos.y, width: w, height: h });

  const deliver = () => {
    if (!win || win.isDestroyed()) return;
    sendSticky({ type: "theme", theme: cachedBundle.theme, palette: cachedBundle.palette });
    sendSticky({ type: "show-note", note, matches: matches.length ? matches : [note] });
    if (focus) {
      win.show();
      win.focus();
    } else if (!win.isVisible()) {
      win.showInactive();
    }
  };

  if (win.webContents.isLoading()) {
    win.webContents.once("did-finish-load", deliver);
  } else {
    deliver();
  }
}

function hideStickyWindow() {
  shownStickyNoteId = null;
  if (stickyWin && !stickyWin.isDestroyed() && stickyWin.isVisible()) {
    stickyWin.hide();
  }
}

// ------------------------------------------------------------------ native Windows context watcher

function startWatcher() {
  if (watcherProc || !cachedBundle.widget.stickyEnabled || process.platform !== "win32") return;
  const script = path.join(ROOT, "desktop", "watcher", "context-watcher.ps1");
  if (!fs.existsSync(script)) return;

  try {
    watcherProc = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-InputFormat", "None", "-STA", "-File", script, "-IgnorePid", String(process.pid)],
      {
        cwd: ROOT,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
  } catch (err) {
    console.error("[keel-widget] Watcher spawn failed:", err.message);
    watcherProc = null;
    return;
  }

  let buf = "";
  watcherProc.stdout.setEncoding("utf8");
  watcherProc.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const ctx = JSON.parse(line);
        if (ctx.ready) continue;
        handleForegroundContext(ctx);
      } catch { /* ignore malformed line */ }
    }
  });

  watcherProc.on("exit", () => {
    watcherProc = null;
    if (!isQuitting && cachedBundle.widget.stickyEnabled) {
      setTimeout(startWatcher, 3000);
    }
  });
}

function stopWatcher() {
  if (!watcherProc) return;
  const p = watcherProc;
  watcherProc = null;
  try { p.kill(); } catch { /* ignore */ }
}

async function handleForegroundContext(ctx) {
  lastContext = ctx;
  if (!cachedBundle.widget.stickyEnabled) {
    hideStickyWindow();
    return;
  }

  let match;
  try {
    match = await apiRequest("POST", "/api/widget/context", ctx, 1500);
  } catch {
    return;
  }

  const prevPrimaryId = lastMatch.primary?.id || null;
  lastMatch = match || { parsed: null, primary: null, matches: [] };
  const primary = lastMatch.primary;

  // If user switched to a different context and repopOnRevisit is enabled, allow previous note to pop again next time
  if (cachedBundle.widget.repopOnRevisit && prevPrimaryId && prevPrimaryId !== primary?.id) {
    dismissedForVisit.delete(prevPrimaryId);
  }

  const contextLabel = lastMatch.parsed?.suggestedTitle || lastMatch.parsed?.appLabel || "";
  const silencedByFocus = Boolean(activeFocus && cachedBundle.widget.silenceInFocus !== false);
  const isDismissed =
    !primary ||
    primary.autoPop === false ||
    (cachedBundle.widget.repopOnRevisit ? dismissedForVisit.has(primary.id) : Boolean(primary.minimized));

  sendHost({
    type: "context-match",
    primary,
    minimized: Boolean(primary && (isDismissed || silencedByFocus)),
    contextLabel,
  });

  if (!primary || silencedByFocus || isDismissed) {
    hideStickyWindow();
    return;
  }

  showStickyNote(primary, lastMatch.matches || [primary], { focus: false });
}

async function attachOrToggleNoteForCurrentContext() {
  const up = await ensureServerRunning();
  if (!up) return;

  if (!cachedBundle.widget.stickyEnabled) {
    cachedBundle.widget.stickyEnabled = true;
    writeCache();
    sendHost({ type: "config", data: cachedBundle });
    apiRequest("PATCH", "/api/settings", { widget: { stickyEnabled: true } }).catch(() => {});
    startWatcher();
  }

  // If we already have a match for the active window, toggle it cleanly
  if (lastMatch.primary) {
    if (stickyWin && !stickyWin.isDestroyed() && stickyWin.isVisible() && shownStickyNoteId === lastMatch.primary.id) {
      dismissedForVisit.add(lastMatch.primary.id);
      if (!cachedBundle.widget.repopOnRevisit) {
        apiRequest("PATCH", `/api/context-notes/${lastMatch.primary.id}`, { minimized: true }).catch(() => {});
      }
      hideStickyWindow();
      sendHost({ type: "context-match", primary: lastMatch.primary, minimized: true, contextLabel: lastMatch.parsed?.suggestedTitle || "" });
      return;
    }
    dismissedForVisit.delete(lastMatch.primary.id);
    if (lastMatch.primary.minimized) {
      apiRequest("PATCH", `/api/context-notes/${lastMatch.primary.id}`, { minimized: false }).catch(() => {});
      lastMatch.primary.minimized = false;
    }
    showStickyNote(lastMatch.primary, lastMatch.matches || [lastMatch.primary], { focus: true });
    sendHost({ type: "context-match", primary: lastMatch.primary, minimized: false, contextLabel: lastMatch.parsed?.suggestedTitle || "" });
    return;
  }

  // Otherwise create a brand-new sticky note bound to whatever app / doc / tab / thread the user is in!
  const parsed = lastMatch.parsed || (lastContext ? (await apiRequest("POST", "/api/context-notes/match", lastContext).catch(() => null))?.parsed : null);
  const matcher = parsed
    ? {
        process: parsed.process || "",
        appLabel: parsed.appLabel || "",
        host: parsed.host || "",
        docId: parsed.docId || "",
        url: parsed.url || "",
        titleMatch: parsed.titleMatch || parsed.title || "",
      }
    : { process: "", appLabel: "Quick Note", host: "", docId: "", url: "", titleMatch: "" };

  try {
    const created = await apiRequest("POST", "/api/context-notes", {
      title: parsed?.suggestedTitle || "Quick Note",
      scope: parsed?.suggestedScope || "exact",
      matcher,
      content: "",
      autoPop: true,
      minimized: false,
    });
    lastMatch = { parsed, primary: created, matches: [created] };
    showStickyNote(created, [created], { focus: true });
    sendHost({ type: "context-match", primary: created, minimized: false, contextLabel: parsed?.suggestedTitle || created.title });
  } catch (err) {
    console.error("[keel-widget] Failed to create sticky note:", err.message);
  }
}

// ------------------------------------------------------------------ Keel server sync (SSE + heartbeat)

async function syncFromServer() {
  try {
    const st = await apiRequest("GET", "/api/state", undefined, 1500);
    if (!st?.settings) return;
    const prevSticky = cachedBundle.widget.stickyEnabled;
    const prevOnTop = cachedBundle.widget.alwaysOnTop;
    cachedBundle = {
      theme: st.settings.theme || "dark",
      palette: st.settings.palette || "obsidian",
      widget: { ...DEFAULT_WIDGET, ...(st.settings.widget || {}) },
    };
    writeCache();
    sendHost({ type: "config", data: cachedBundle });
    sendSticky({ type: "theme", theme: cachedBundle.theme, palette: cachedBundle.palette });

    if (clockWin && !clockWin.isDestroyed() && prevOnTop !== cachedBundle.widget.alwaysOnTop) {
      clockWin.setAlwaysOnTop(cachedBundle.widget.alwaysOnTop !== false, "screen-saver");
    }
    if (cachedBundle.widget.stickyEnabled && !prevSticky) {
      startWatcher();
    } else if (!cachedBundle.widget.stickyEnabled && prevSticky) {
      stopWatcher();
      hideStickyWindow();
      sendHost({ type: "context-match", primary: null, minimized: false, contextLabel: "" });
    }
    if (st.widget?.activeFocus !== undefined) {
      handleFocusUpdate(st.widget.activeFocus);
    }
  } catch {
    /* server offline — stay standalone */
  }
}

function handleFocusUpdate(focus) {
  activeFocus = focus || null;
  sendHost({ type: "focus", activeFocus });
  if (activeFocus && cachedBundle.widget.silenceInFocus !== false) {
    hideStickyWindow();
  }
}

function connectSse() {
  if (isQuitting) return;
  clearTimeout(sseReconnectTimer);
  if (sseReq) {
    try { sseReq.destroy(); } catch { /* ignore */ }
    sseReq = null;
  }

  const req = http.request(
    {
      hostname: "127.0.0.1",
      port: KEEL_PORT,
      path: "/api/events",
      method: "GET",
      headers: { Accept: "text/event-stream", "X-Keel-Client": "widget" },
    },
    (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        scheduleSseReconnect();
        return;
      }
      syncFromServer();
      sendHeartbeat();

      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buf += chunk;
        let splitIdx;
        while ((splitIdx = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, splitIdx);
          buf = buf.slice(splitIdx + 2);
          let evtName = "message";
          let dataStr = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) evtName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          try {
            const payload = JSON.parse(dataStr);
            if (evtName === "change") {
              if (payload.type === "settings.updated" || payload.type === "data.imported") syncFromServer();
              else if (payload.type?.startsWith("contextNote.") && lastContext && cachedBundle.widget.stickyEnabled) {
                handleForegroundContext(lastContext);
              }
            } else if (evtName === "widget") {
              if (payload.kind === "focus") handleFocusUpdate(payload.activeFocus);
              else if (payload.kind === "command") handleServerCommand(payload.action);
            }
          } catch { /* ignore */ }
        }
      });
      res.on("end", scheduleSseReconnect);
      res.on("error", scheduleSseReconnect);
    },
  );
  req.on("error", scheduleSseReconnect);
  req.end();
  sseReq = req;
}

function scheduleSseReconnect() {
  if (isQuitting) return;
  clearTimeout(sseReconnectTimer);
  sseReconnectTimer = setTimeout(connectSse, 5000);
}

function handleServerCommand(action) {
  if (action === "close") {
    shutdownApp();
  } else if (action === "focus" && clockWin && !clockWin.isDestroyed()) {
    clockWin.show();
    clockWin.focus();
  } else if (action === "reset-position" && clockWin && !clockWin.isDestroyed()) {
    const b = clockWin.getBounds();
    const pos = defaultClockPos(b.width, b.height);
    clockWin.setPosition(pos.x, pos.y);
    cachedBundle.widget.position = null;
    writeCache();
  }
}

function sendHeartbeat() {
  apiRequest(
    "POST",
    "/api/widget/heartbeat",
    { pid: process.pid, mode: currentMode, stickyEnabled: Boolean(cachedBundle.widget.stickyEnabled) },
    800,
  ).catch(() => {});
}

// ------------------------------------------------------------------ Open Keel app

async function openKeelApp(route = "/today") {
  const cleanRoute = route && route.startsWith("/") ? route : "/today";
  const vbs = path.join(ROOT, "desktop", "Keel.vbs");
  if (process.platform === "win32" && fs.existsSync(vbs)) {
    spawn("wscript.exe", [vbs, cleanRoute], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
    return;
  }
  await ensureServerRunning();
  shell.openExternal(`http://localhost:${KEEL_PORT}/#${cleanRoute}`);
}

// ------------------------------------------------------------------ IPC handlers

ipcMain.on("keel:get-bootstrap", (evt) => {
  evt.returnValue = { serverUrl: SERVER_URL };
});

ipcMain.on("keel:get-cached-config", (evt) => {
  evt.returnValue = cachedBundle;
});

ipcMain.on("keel:fit-bounds", (_evt, { w, h }) => {
  if (!clockWin || clockWin.isDestroyed()) return;
  const width = Math.max(170, Math.min(680, Math.round(Number(w) || 240)));
  const height = Math.max(76, Math.min(420, Math.round(Number(h) || 110)));
  const cur = clockWin.getBounds();
  if (Math.abs(cur.width - width) <= 1 && Math.abs(cur.height - height) <= 1) return;
  // Keep right-edge anchored when widget sits on the right half of the display
  const wa = screen.getDisplayMatching(cur).workArea;
  const nearRight = cur.x + cur.width / 2 > wa.x + wa.width / 2;
  const nextX = nearRight ? cur.x + (cur.width - width) : cur.x;
  const clamped = clampToWorkArea(nextX, cur.y, width, height);
  clockWin.setBounds({ x: clamped.x, y: clamped.y, width, height });
});

ipcMain.on("keel:drag-start", () => {
  if (!clockWin || clockWin.isDestroyed()) return;
  const cur = screen.getCursorScreenPoint();
  const b = clockWin.getBounds();
  clockDrag = { cursorX: cur.x, cursorY: cur.y, winX: b.x, winY: b.y };
});

ipcMain.on("keel:drag-move", () => {
  if (!clockDrag || !clockWin || clockWin.isDestroyed()) return;
  const cur = screen.getCursorScreenPoint();
  clockWin.setPosition(
    Math.round(clockDrag.winX + (cur.x - clockDrag.cursorX)),
    Math.round(clockDrag.winY + (cur.y - clockDrag.cursorY)),
  );
});

ipcMain.on("keel:drag-end", () => {
  if (!clockDrag || !clockWin || clockWin.isDestroyed()) return;
  clockDrag = null;
  const b = clockWin.getBounds();
  const clamped = clampToWorkArea(b.x, b.y, b.width, b.height);
  if (clamped.x !== b.x || clamped.y !== b.y) clockWin.setPosition(clamped.x, clamped.y);
  cachedBundle.widget.position = { x: clamped.x, y: clamped.y };
  writeCache();
  apiRequest("PATCH", "/api/settings", { widget: { position: cachedBundle.widget.position } }).catch(() => {});
});

ipcMain.on("keel:sticky-drag-start", () => {
  if (!stickyWin || stickyWin.isDestroyed()) return;
  const cur = screen.getCursorScreenPoint();
  const b = stickyWin.getBounds();
  stickyDrag = { cursorX: cur.x, cursorY: cur.y, winX: b.x, winY: b.y };
});

ipcMain.on("keel:sticky-drag-move", () => {
  if (!stickyDrag || !stickyWin || stickyWin.isDestroyed()) return;
  const cur = screen.getCursorScreenPoint();
  stickyWin.setPosition(
    Math.round(stickyDrag.winX + (cur.x - stickyDrag.cursorX)),
    Math.round(stickyDrag.winY + (cur.y - stickyDrag.cursorY)),
  );
});

ipcMain.on("keel:sticky-drag-end", (_evt, noteId) => {
  if (!stickyDrag || !stickyWin || stickyWin.isDestroyed()) return;
  stickyDrag = null;
  const b = stickyWin.getBounds();
  const clamped = clampToWorkArea(b.x, b.y, b.width, b.height);
  if (clamped.x !== b.x || clamped.y !== b.y) stickyWin.setPosition(clamped.x, clamped.y);
  const id = noteId || shownStickyNoteId;
  if (id) {
    apiRequest("PATCH", `/api/context-notes/${id}`, {
      position: { x: clamped.x, y: clamped.y, w: b.width, h: b.height },
    }).catch(() => {});
  }
});

ipcMain.on("keel:report-mode", (_evt, mode) => {
  currentMode = mode === "stopwatch" ? "stopwatch" : "clock";
  sendHeartbeat();
});

ipcMain.on("keel:update-widget-settings", (_evt, patch) => {
  cachedBundle.widget = { ...cachedBundle.widget, ...(patch || {}) };
  writeCache();
  apiRequest("PATCH", "/api/settings", { widget: patch }).catch(() => {});
});

ipcMain.on("keel:set-sticky-enabled", async (_evt, enabled) => {
  cachedBundle.widget.stickyEnabled = Boolean(enabled);
  writeCache();
  if (enabled) {
    await ensureServerRunning();
    connectSse();
    apiRequest("PATCH", "/api/settings", { widget: { stickyEnabled: true } }).catch(() => {});
    startWatcher();
  } else {
    stopWatcher();
    hideStickyWindow();
    apiRequest("PATCH", "/api/settings", { widget: { stickyEnabled: false } }).catch(() => {});
    sendHost({ type: "context-match", primary: null, minimized: false, contextLabel: "" });
  }
});

ipcMain.on("keel:attach-note", () => {
  attachOrToggleNoteForCurrentContext();
});

ipcMain.on("keel:toggle-sticky-note", async (_evt, noteId) => {
  const id = noteId || lastMatch.primary?.id;
  if (!id) {
    attachOrToggleNoteForCurrentContext();
    return;
  }
  if (stickyWin && !stickyWin.isDestroyed() && stickyWin.isVisible() && shownStickyNoteId === id) {
    dismissedForVisit.add(id);
    if (!cachedBundle.widget.repopOnRevisit) {
      apiRequest("PATCH", `/api/context-notes/${id}`, { minimized: true }).catch(() => {});
    }
    hideStickyWindow();
    sendHost({ type: "context-match", primary: lastMatch.primary, minimized: true, contextLabel: lastMatch.parsed?.suggestedTitle || "" });
    return;
  }
  dismissedForVisit.delete(id);
  try {
    const note = await apiRequest("PATCH", `/api/context-notes/${id}`, { minimized: false });
    if (lastMatch.primary?.id === note.id) lastMatch.primary = note;
    showStickyNote(note, lastMatch.matches || [note], { focus: true });
    sendHost({ type: "context-match", primary: note, minimized: false, contextLabel: lastMatch.parsed?.suggestedTitle || note.title });
  } catch {
    if (lastMatch.primary) showStickyNote(lastMatch.primary, lastMatch.matches || [lastMatch.primary], { focus: true });
  }
});

ipcMain.on("keel:sticky-hide", (_evt, { noteId, minimized, settled, deleted } = {}) => {
  if (minimized && noteId) dismissedForVisit.add(noteId);
  hideStickyWindow();
  if (settled || deleted) {
    if (lastMatch.primary?.id === noteId) lastMatch.primary = null;
    lastMatch.matches = (lastMatch.matches || []).filter((m) => m.id !== noteId);
    sendHost({ type: "context-match", primary: lastMatch.matches[0] || null, minimized: false, contextLabel: lastMatch.parsed?.suggestedTitle || "" });
  } else if (lastMatch.primary?.id === noteId) {
    sendHost({ type: "context-match", primary: lastMatch.primary, minimized: true, contextLabel: lastMatch.parsed?.suggestedTitle || "" });
  }
});

ipcMain.on("keel:sticky-note-changed", (_evt, note) => {
  if (!note) return;
  if (lastMatch.primary?.id === note.id) lastMatch.primary = note;
  lastMatch.matches = (lastMatch.matches || []).map((m) => (m.id === note.id ? note : m));
});

ipcMain.on("keel:open-keel", (_evt, route) => openKeelApp(route));
ipcMain.on("keel:open-external", (_evt, url) => {
  if (/^https?:\/\//i.test(String(url || ""))) shell.openExternal(url);
});
ipcMain.on("keel:close-widget", () => shutdownApp());

ipcMain.on("keel:context-menu", (_evt, { mode, stickyEnabled } = {}) => {
  if (!clockWin || clockWin.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    {
      label: mode === "stopwatch" ? "Switch to Clock" : "Switch to Stopwatch",
      click: () => sendHost({ type: "local-action", action: "switch-mode" }),
    },
    { type: "separator" },
    {
      label: "Context Sticky Notes",
      type: "checkbox",
      checked: Boolean(stickyEnabled),
      click: (item) => {
        cachedBundle.widget.stickyEnabled = item.checked;
        writeCache();
        sendHost({ type: "config", data: cachedBundle });
        ipcMain.emit("keel:set-sticky-enabled", {}, item.checked);
      },
    },
    {
      label: "Attach / Toggle Sticky Note here  (Alt+Shift+K)",
      click: () => attachOrToggleNoteForCurrentContext(),
    },
    { type: "separator" },
    { label: "Open Keel", click: () => openKeelApp("/today") },
    { label: "Widget Settings…", click: () => openKeelApp("/settings") },
    {
      label: "Reset Position",
      click: () => handleServerCommand("reset-position"),
    },
    { type: "separator" },
    { label: "Close Widget", click: () => shutdownApp() },
  ]);
  menu.popup({ window: clockWin });
});

// ------------------------------------------------------------------ lifecycle

function registerShortcuts() {
  try {
    globalShortcut.register(cachedBundle.widget.hotkeyAttach || "Alt+Shift+K", () => {
      attachOrToggleNoteForCurrentContext();
    });
  } catch { /* hotkey taken */ }
  try {
    globalShortcut.register(cachedBundle.widget.hotkeyStopwatch || "Alt+Shift+S", () => {
      sendHost({ type: "local-action", action: "toggle-stopwatch" });
    });
  } catch { /* hotkey taken */ }
}

function shutdownApp() {
  if (isQuitting) return;
  isQuitting = true;
  clearInterval(heartbeatTimer);
  clearTimeout(sseReconnectTimer);
  stopWatcher();
  globalShortcut.unregisterAll();
  if (sseReq) { try { sseReq.destroy(); } catch { /* ignore */ } }
  if (staticServer) { try { staticServer.close(); } catch { /* ignore */ } }
  if (stickyWin && !stickyWin.isDestroyed()) stickyWin.destroy();
  if (clockWin && !clockWin.isDestroyed()) clockWin.destroy();
  apiRequest("POST", "/api/widget/closed", {}, 300)
    .catch(() => {})
    .finally(() => app.exit(0));
}

app.on("second-instance", () => {
  if (clockWin && !clockWin.isDestroyed()) {
    clockWin.show();
    clockWin.focus();
  }
});

app.whenReady().then(async () => {
  await startStaticServer();
  createClockWindow();
  registerShortcuts();
  connectSse();
  heartbeatTimer = setInterval(sendHeartbeat, 8000);
  if (cachedBundle.widget.stickyEnabled) {
    ensureServerRunning().then(() => startWatcher());
  }
});

app.on("before-quit", () => {
  shutdownApp();
});
