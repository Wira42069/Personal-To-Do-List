// HTTP API + static UI. Listens on loopback only and refuses requests from other websites.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import * as store from "./store.js";
import * as ai from "./ai/index.js";
import { AiError } from "./ai/errors.js";
import * as hub from "./integrations/index.js";
import * as obsidian from "./integrations/obsidian.js";
import * as notion from "./integrations/notion.js";
import * as google from "./integrations/google.js";
import * as webhooks from "./integrations/webhooks.js";
import * as binusmaya from "./integrations/binusmaya.js";
import * as calendar from "./calendar.js";
import * as library from "./library.js";
import * as morning from "./morning.js";
import * as agents from "./agents.js";
import * as contextNotes from "./contextNotes.js";
import * as widgetBridge from "./widgetBridge.js";
import { parseText } from "./parse.js";
import { contextPack, northStarOfDay } from "./markdown.js";
import { Router, HttpError, readJson, sendJson, sendText, redirect } from "./http.js";
import { ROOT, VERSION, isDateKey, nowIso, atomicWriteSync, readTextIfExists, uid, randomToken } from "./util.js";

const DIST = path.join(ROOT, "web", "dist");
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// ------------------------------------------------------------------ live updates (Server-Sent Events)

const sseClients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) res.write(msg);
}
store.bus.on("change", (evt) =>
  broadcast("change", { type: evt.type, origin: evt.origin, id: evt.data?.id || null, date: evt.data?.date || null }),
);
store.bus.on("integrations", (e) => broadcast("integrations", e.kind === "log" ? e : { kind: "status" }));
// An outside app (a game timer, a site blocker) noticed a pull and asked Keel to step in.
store.bus.on("prompt", (pull) => broadcast("prompt", pull));
store.bus.on("library", (e) => broadcast("library", e));
store.bus.on("widget", (e) => broadcast("widget", e));
setInterval(() => {
  for (const res of sseClients) res.write(": keep-alive\n\n");
}, 25_000).unref();

// ------------------------------------------------------------------ request guards

function hostnameOf(hostHeader) {
  const h = String(hostHeader || "").toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0];
}

function isLoopbackOrigin(origin) {
  try {
    const u = new URL(origin);
    return (u.protocol === "http:" || u.protocol === "https:") && LOOPBACK.has(u.hostname);
  } catch {
    return false;
  }
}

function tokenOk(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
  const given = (m ? m[1] : req.headers["x-keel-token"] || "").trim();
  const real = store.getSecret("apiToken") || "";
  if (!given || given.length !== real.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(real));
}

/**
 * Blocks DNS-rebinding (unknown Host) and drive-by requests from other websites (foreign Origin).
 * Local tools (curl, scripts, MCP) send no Origin; your own local web apps on other ports are allowed;
 * a hosted web app must be listed under allowed origins and send the API token.
 */
function guard(req) {
  if (!LOOPBACK.has(hostnameOf(req.headers.host))) throw new HttpError(403, "Keel only answers on localhost.");
  const origin = req.headers.origin;
  if (!origin) return { cors: null };
  if (isLoopbackOrigin(origin)) return { cors: origin };
  if ((store.settings().api.allowedOrigins || []).includes(origin) && (req.method === "OPTIONS" || tokenOk(req))) return { cors: origin };
  throw new HttpError(403, `Requests from ${origin} aren't allowed. Add it under Connections, then send your API token.`);
}

function corsHeaders(origin) {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Keel-Token, X-Keel-Client",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function originOf(req) {
  const c = String(req.headers["x-keel-client"] || "").slice(0, 60).replace(/[^\w:.-]/g, "");
  if (!c) return "api";
  if (c.startsWith("ui:") || c === "mcp" || c === "cli") return c;
  return `app:${c}`;
}

// ------------------------------------------------------------------ helpers

const dateOr = (d) => (isDateKey(d) ? d : store.today());
const need = (v, msg) => {
  if (!v) throw new HttpError(404, msg);
  return v;
};

function appendDump(existing, text) {
  const t = String(text || "").trim();
  if (!t) return existing || "";
  return existing ? `${existing.trim()}\n${t}` : t;
}

function createDrafts(drafts, date, origin, source) {
  return drafts.map((d) => store.create("tasks", { ...d, date: d.date === undefined ? date : d.date, source }, origin));
}

function todayView(date = store.today()) {
  const star = northStarOfDay(date);
  return {
    date,
    day: store.getDay(date),
    northStar: star ? { id: star.id, title: star.title, feeling: star.feeling, why: star.why } : null,
    tasks: store.tasksForDay(date).map((t) => ({ ...t, goal: t.goalId ? store.get("goals", t.goalId)?.title : null })),
    carryover: store.carryover(date, 7).map((t) => ({ id: t.id, title: t.title, date: t.date })),
    schedule: calendar.agenda(date).map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, kind: e.kind, location: e.location })),
    upcoming: calendar.upcoming(30, date).slice(0, 6),
  };
}

function search(q) {
  const needle = String(q || "").toLowerCase().trim();
  if (!needle) return { tasks: [], pages: [], goals: [] };
  const has = (s) => String(s || "").toLowerCase().includes(needle);
  return {
    tasks: store.list("tasks").filter((t) => has(t.title) || has(t.notes)).slice(-50).reverse(),
    pages: store
      .list("pages")
      .filter((p) => has(p.title) || p.blocks.some((b) => has(b.text)))
      .map((p) => ({ id: p.id, title: p.title, icon: p.icon })),
    goals: store.list("goals").filter((g) => has(g.title) || has(g.why) || has(g.feeling)),
  };
}

// ------------------------------------------------------------------ MCP client config helpers

function tomlString(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function claudeDesktopConfigPaths() {
  const home = os.homedir();
  if (process.platform === "darwin") return [path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")];
  if (process.platform !== "win32") return [path.join(home, ".config", "Claude", "claude_desktop_config.json")];
  const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const found = [];
  const classic = path.join(appData, "Claude", "claude_desktop_config.json");
  try {
    // The Microsoft Store build of Claude keeps its settings inside its package folder.
    for (const pkg of fs.readdirSync(path.join(local, "Packages"))) {
      if (!/^(Anthropic\.)?Claude_/i.test(pkg)) continue;
      const p = path.join(local, "Packages", pkg, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
      if (fs.existsSync(path.dirname(p))) found.push(p);
    }
  } catch { /* no Packages folder */ }
  if (fs.existsSync(path.dirname(classic)) || !found.length) found.unshift(classic);
  return found;
}

function mcpEntry() {
  return { command: process.execPath, args: [path.join(ROOT, "server", "mcp.js")] };
}

function jsonHasKeel(file) {
  try {
    return Boolean(JSON.parse(fs.readFileSync(file, "utf8"))?.mcpServers?.keel);
  } catch {
    return false;
  }
}

function mcpConfig() {
  const entry = mcpEntry();
  const json = JSON.stringify({ mcpServers: { keel: entry } }, null, 2);
  // Antigravity CLI reads user-level MCP servers from ~/.gemini/config/mcp_config.json.
  const antigravityPath = path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
  const codexPath = path.join(os.homedir(), ".codex", "config.toml");
  return {
    node: entry.command,
    script: entry.args[0],
    claudeDesktop: { paths: claudeDesktopConfigPaths().map((p) => ({ path: p, installed: jsonHasKeel(p) })), json },
    claudeCode: { command: `claude mcp add keel --scope user -- "${entry.command}" "${entry.args[0]}"` },
    antigravity: { path: antigravityPath, installed: jsonHasKeel(antigravityPath), json },
    codex: {
      path: codexPath,
      installed: /\[mcp_servers\.keel\]/.test(readTextIfExists(codexPath) || ""),
      toml: `[mcp_servers.keel]\ncommand = ${tomlString(entry.command)}\nargs = [${tomlString(entry.args[0])}]\n`,
    },
  };
}

function backupFile(file) {
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.keel-backup-${Date.now()}`);
}

function installJsonConfig(file) {
  let cfg = {};
  const existing = readTextIfExists(file);
  if (existing && existing.trim()) {
    try {
      cfg = JSON.parse(existing);
    } catch {
      throw new HttpError(409, `${file} isn't valid JSON, so Keel left it alone. Fix it or add the snippet by hand.`);
    }
  }
  backupFile(file);
  cfg.mcpServers = { ...(cfg.mcpServers || {}), keel: mcpEntry() };
  atomicWriteSync(file, JSON.stringify(cfg, null, 2));
}

function installMcp(target) {
  const cfg = mcpConfig();
  if (target === "claude-desktop") {
    for (const p of cfg.claudeDesktop.paths) installJsonConfig(p.path);
    return `Added Keel to Claude Desktop. Quit Claude completely (from the tray icon) and reopen it.`;
  }
  if (target === "antigravity") {
    installJsonConfig(cfg.antigravity.path);
    return "Added Keel to Antigravity. Start a new session (or open /mcp and reload) to see it.";
  }
  if (target === "codex") {
    const existing = readTextIfExists(cfg.codex.path) || "";
    if (/\[mcp_servers\.keel\]/.test(existing)) return "Keel is already in your Codex config.";
    backupFile(cfg.codex.path);
    atomicWriteSync(cfg.codex.path, `${existing.replace(/\s*$/, "")}${existing.trim() ? "\n\n" : ""}${cfg.codex.toml}`);
    return "Added Keel to Codex. Start a new codex session to use it.";
  }
  throw new HttpError(400, "Unknown app.");
}

// ------------------------------------------------------------------ routes

export function buildRouter({ port }) {
  const r = new Router();

  r.get("/api/health", () => ({ ok: true, app: "keel", version: VERSION, today: store.today() }));
  // Used by "Stop Keel" (desktop/Stop Keel.vbs): save everything, then exit.
  r.post("/api/quit", () => {
    setTimeout(() => {
      try { store.flush(); } finally { process.exit(0); }
    }, 150);
    return { ok: true };
  });
  r.get("/api/state", () => ({
    ...store.publicState(),
    integrations: hub.status(),
    binusmaya: binusmaya.status(),
    widget: widgetBridge.status(),
    ai: ai.providerInfo(),
    version: VERSION,
  }));
  r.get("/api/today", ({ query }) => todayView(dateOr(query.get("date"))));
  r.get("/api/week", ({ query }) => store.weekSummary(dateOr(query.get("end"))));
  r.get("/api/search", ({ query }) => search(query.get("q")));
  r.get("/api/context", ({ res, query }) => {
    sendText(res, 200, contextPack(dateOr(query.get("date"))), "text/markdown; charset=utf-8");
  });

  // ---- writing → tasks
  r.post("/api/parse", ({ body }) => ({
    drafts: parseText(body.text, { goals: store.list("goals"), today: dateOr(body.date), listItemsOnly: Boolean(body.listItemsOnly) }),
  }));

  r.post("/api/plan", async ({ body, origin }) => {
    const date = dateOr(body.date);
    const text = String(body.text || "");
    const before = store.getDay(date);
    let drafts;
    let anchor = "";
    let firstStep = "";
    let via = "keel";
    if (body.useAi) {
      const out = await ai.planDay({ text, date, intention: body.intention ?? before.intention });
      drafts = out.tasks;
      anchor = out.anchor;
      firstStep = out.firstStep;
      via = out.provider;
    } else {
      drafts = parseText(text, { goals: store.list("goals"), today: date });
    }
    const tasks = createDrafts(drafts, date, origin, body.useAi ? via : "keel");
    const day = store.updateDay(
      date,
      {
        brainDump: appendDump(before.brainDump, text),
        ...(anchor ? { anchor } : {}),
        ...(firstStep ? { firstStep } : {}),
        ...(body.intention !== undefined ? { intention: body.intention } : {}),
        plannedAt: nowIso(),
      },
      origin,
    );
    return { tasks, day, via };
  });

  r.post("/api/capture", async ({ body, origin }) => {
    const date = dateOr(body.date);
    const text = Array.isArray(body.tasks) ? body.tasks.join("\n") : String(body.text || body.title || "");
    if (!text.trim()) throw new HttpError(400, "Send some text to capture.");
    let drafts;
    let via = "keel";
    if (body.ai) {
      const out = await ai.planDay({ text, date });
      drafts = out.tasks;
      via = out.provider;
    } else {
      drafts = parseText(text, { goals: store.list("goals"), today: date });
    }
    return { tasks: createDrafts(drafts, date, origin, body.source ? String(body.source).slice(0, 40) : origin.replace(/^app:/, "")), via };
  });

  r.post("/api/import/ai", ({ body, origin }) => {
    const date = dateOr(body.date);
    const drafts = parseText(body.text, { goals: store.list("goals"), today: date, listItemsOnly: true });
    if (!drafts.length) throw new HttpError(400, "No tasks found. Paste a list with one task per line.");
    return { tasks: createDrafts(drafts, date, origin, String(body.source || "ai").slice(0, 40)) };
  });

  // ---- tasks
  r.get("/api/tasks", ({ query }) => {
    let list = store.list("tasks");
    if (query.get("date")) list = list.filter((t) => t.date === query.get("date"));
    if (query.get("status")) list = list.filter((t) => t.status === query.get("status"));
    if (query.get("goalId")) list = list.filter((t) => t.goalId === query.get("goalId"));
    return { tasks: list };
  });
  r.post("/api/tasks", ({ body, origin }) => store.create("tasks", body, origin));
  r.post("/api/tasks/reorder", ({ body, origin }) => {
    if (!Array.isArray(body.ids)) throw new HttpError(400, "Send ids: [...] in the new order.");
    store.reorderTasks(body.ids, origin);
    return { ok: true };
  });
  r.get("/api/tasks/:id", ({ params }) => need(store.get("tasks", params.id), "Task not found."));
  r.patch("/api/tasks/:id", ({ params, body, origin }) => need(store.update("tasks", params.id, body, origin), "Task not found."));
  r.post("/api/tasks/:id/complete", ({ params, body, origin }) =>
    need(store.update("tasks", params.id, { status: body.done === false ? "todo" : "done" }, origin), "Task not found."),
  );
  r.delete("/api/tasks/:id", ({ params, origin }) => ({ ok: store.remove("tasks", params.id, origin) }));
  r.post("/api/tasks/:id/breakdown", async ({ params }) => ai.breakDown({ taskId: params.id }));

  // ---- goals (long-term desires) and short-term pulls map
  r.get("/api/goals", () => ({ goals: store.list("goals") }));
  r.post("/api/goals", ({ body, origin }) => store.create("goals", body, origin));
  r.patch("/api/goals/:id", ({ params, body, origin }) => need(store.update("goals", params.id, body, origin), "Goal not found."));
  r.delete("/api/goals/:id", ({ params, origin }) => ({ ok: store.remove("goals", params.id, origin) }));
  r.post("/api/temptations", ({ body, origin }) => store.create("temptations", body, origin));
  r.patch("/api/temptations/:id", ({ params, body, origin }) => need(store.update("temptations", params.id, body, origin), "Not found."));
  r.delete("/api/temptations/:id", ({ params, origin }) => ({ ok: store.remove("temptations", params.id, origin) }));

  // ---- days
  r.get("/api/days/:date", ({ params }) => store.getDay(dateOr(params.date)));
  r.put("/api/days/:date", ({ params, body, origin }) => {
    if (!isDateKey(params.date)) throw new HttpError(400, "Use a YYYY-MM-DD date.");
    return store.updateDay(params.date, body, origin);
  });

  // ---- pulls (short-term urges) and focus sessions
  r.post("/api/pulls", ({ body, origin }) => {
    const pull = store.create("pulls", { ...body, source: body.source || origin }, origin);
    if (body.prompt) store.bus.emit("prompt", pull);
    return pull;
  });
  r.get("/api/pulls/:id", ({ params }) => need(store.get("pulls", params.id), "Pull not found."));
  r.patch("/api/pulls/:id", ({ params, body, origin }) => need(store.update("pulls", params.id, body, origin), "Pull not found."));
  r.post("/api/focus", ({ body, origin }) => store.create("focus", body, origin));
  r.patch("/api/focus/:id", ({ params, body, origin }) => need(store.update("focus", params.id, body, origin), "Session not found."));
  r.get("/api/focus/live", () => ({ activeFocus: widgetBridge.getActiveFocus() }));
  r.post("/api/focus/live", ({ body }) => ({ activeFocus: widgetBridge.setActiveFocus(body?.active ? body.active : body?.taskId ? body : null) }));

  // ---- context sticky notes & desktop clock/stopwatch widget
  r.get("/api/context-notes", ({ query }) => {
    let notes = store.list("contextNotes");
    const status = query.get("status");
    if (status) notes = notes.filter((n) => n.status === status);
    return { contextNotes: notes };
  });
  r.post("/api/context-notes", ({ body, origin }) => store.create("contextNotes", body, origin));
  r.get("/api/context-notes/:id", ({ params }) => need(store.get("contextNotes", params.id), "Context note not found."));
  r.patch("/api/context-notes/:id", ({ params, body, origin }) => need(store.update("contextNotes", params.id, body, origin), "Context note not found."));
  r.delete("/api/context-notes/:id", ({ params, origin }) => ({ ok: store.remove("contextNotes", params.id, origin) }));
  r.post("/api/context-notes/match", ({ body }) => contextNotes.matchContext(store.list("contextNotes"), body || {}));
  r.post("/api/context-notes/:id/settle", ({ params, origin }) =>
    need(store.update("contextNotes", params.id, { status: "settled", minimized: false }, origin), "Context note not found."),
  );
  r.post("/api/context-notes/:id/reopen", ({ params, origin }) =>
    need(store.update("contextNotes", params.id, { status: "active" }, origin), "Context note not found."),
  );

  r.get("/api/widget/status", () => widgetBridge.status());
  r.post("/api/widget/heartbeat", ({ body }) => widgetBridge.recordHeartbeat(body || {}));
  r.post("/api/widget/closed", () => widgetBridge.recordClosed());
  r.post("/api/widget/context", ({ body }) => {
    const match = contextNotes.matchContext(store.list("contextNotes"), body || {});
    widgetBridge.setActiveContext({ ...match.parsed, primaryNoteId: match.primary?.id || null, matchCount: match.matches.length });
    return match;
  });
  r.post("/api/widget/launch", () => widgetBridge.launchWidget());
  r.post("/api/widget/close", () => widgetBridge.closeWidget());
  r.post("/api/widget/command", ({ body }) => widgetBridge.sendCommand(body?.action, body?.payload));
  r.post("/api/widget/open-keel", ({ body }) => widgetBridge.openKeelApp(body?.route || "/today"));

  // ---- Thinking Corner
  r.get("/api/thoughts", () => ({ thoughts: store.list("thoughts") }));
  r.post("/api/thoughts", ({ body, origin }) => store.create("thoughts", body, origin));
  r.get("/api/thoughts/:id", ({ params }) => need(store.get("thoughts", params.id), "Thinking session not found."));
  r.patch("/api/thoughts/:id", ({ params, body, origin }) => need(store.update("thoughts", params.id, body, origin), "Thinking session not found."));
  r.delete("/api/thoughts/:id", ({ params, origin }) => ({ ok: store.remove("thoughts", params.id, origin) }));

  // ---- pages
  r.get("/api/pages", () => ({ pages: store.list("pages") }));
  r.post("/api/pages", ({ body, origin }) => store.create("pages", body, origin));
  r.get("/api/pages/:id", ({ params }) => need(store.get("pages", params.id), "Page not found."));
  r.patch("/api/pages/:id", ({ params, body, origin }) => need(store.update("pages", params.id, body, origin), "Page not found."));
  r.delete("/api/pages/:id", ({ params, origin }) => ({ ok: store.remove("pages", params.id, origin) }));

  // ---- settings & secrets
  r.patch("/api/settings", ({ body, origin }) => {
    const { integrations, ...rest } = body || {};
    if (integrations?.webhooks?.hooks) {
      integrations.webhooks.hooks = integrations.webhooks.hooks.map((h) => ({
        id: h.id || uid("wh"),
        name: String(h.name || "").slice(0, 80),
        url: /^https?:\/\//i.test(h.url || "") ? String(h.url).slice(0, 500) : "",
        events: Array.isArray(h.events) && h.events.length ? h.events.filter((e) => e === "*" || webhooks.EVENTS.includes(e) || /\.\*$/.test(e)) : ["*"],
        secret: String(h.secret || "").slice(0, 200),
        enabled: h.enabled !== false,
      }));
    }
    return store.updateSettings({ ...rest, ...(integrations ? { integrations } : {}) }, origin);
  });
  r.put("/api/secrets/:key", ({ params, body, origin }) => {
    store.setSecret(params.key, body.value ?? null, origin);
    return { ok: true, secrets: store.secretHints() };
  });
  r.get("/api/token", ({ req }) => {
    if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") throw new HttpError(403, "Not available here.");
    return { token: store.getSecret("apiToken") };
  });
  r.post("/api/token/rotate", ({ origin }) => {
    store.setSecret("apiToken", randomToken(), origin);
    return { token: store.getSecret("apiToken") };
  });

  // ---- AI
  r.get("/api/ai/providers", () => ({ providers: ai.providerInfo(), active: store.settings().ai.provider }));
  r.post("/api/ai/test", async ({ body }) => ai.testProvider(body.provider));
  r.get("/api/ai/models", async ({ query }) => ({ models: await ai.listModels(query.get("provider")) }));
  r.post("/api/ai/ground", async ({ body }) => ai.groundingLine(body));
  r.post("/api/ai/think", async ({ body }) => ai.thinkReply({ thoughtId: body.thoughtId }));
  r.post("/api/ai/think/plan", async ({ body }) => ai.thinkPlan({ thoughtId: body.thoughtId }));
  r.post("/api/ai/sharpen", async ({ body }) => ai.sharpenDay({ date: dateOr(body.date) }));
  r.post("/api/ai/reflect", async ({ body, origin }) => {
    const date = dateOr(body.date);
    const out = await ai.reflectDay({ date });
    store.updateDay(date, { summary: out.text }, origin);
    return out;
  });

  // ---- integrations
  r.get("/api/integrations", () => ({ integrations: hub.status(), binusmaya: binusmaya.status(), log: hub.getLog().slice(0, 60), events: webhooks.EVENTS }));
  r.post("/api/sync", async () => ({ results: await hub.syncAll({ manual: true }) }));
  r.post("/api/integrations/obsidian/detect", ({ body }) => obsidian.detect(body.vaultPath));
  r.post("/api/integrations/notion/setup", async ({ body }) => notion.setup(body.parent));
  r.post("/api/integrations/notion/database", async ({ body }) => notion.useDatabase(body.database));
  r.get("/api/integrations/google/connect", ({ res }) => redirect(res, google.authUrl(port)));
  r.get("/api/integrations/google/callback", async ({ res, query }) => {
    try {
      const out = await google.handleCallback({ code: query.get("code"), state: query.get("state"), error: query.get("error") });
      hub.runSync("google", { full: true }).catch(() => {});
      redirect(res, `http://localhost:${port}/#/connections?google=connected${out.email ? `&email=${encodeURIComponent(out.email)}` : ""}`);
    } catch (err) {
      redirect(res, `http://localhost:${port}/#/connections?google=error&message=${encodeURIComponent(err.message)}`);
    }
  });
  r.post("/api/integrations/google/disconnect", () => {
    google.disconnect();
    return { ok: true };
  });
  r.post("/api/integrations/:id/sync", async ({ params }) => {
    if (!hub.MODULES[params.id]) throw new HttpError(404, "Unknown integration.");
    return { result: await hub.runSync(params.id, { full: true, manual: true }) };
  });
  r.post("/api/integrations/:id/test", async ({ params, body }) => {
    const mod = hub.MODULES[params.id];
    if (!mod) throw new HttpError(404, "Unknown integration.");
    return { message: await mod.test(body.hookId) };
  });

  // ---- MCP (Claude Desktop, Claude Code, Antigravity CLI, Codex)
  r.get("/api/mcp/config", () => mcpConfig());
  r.post("/api/mcp/install", ({ body }) => ({ message: installMcp(body.target), config: mcpConfig() }));

  // ---- agents: Claude Code CLI, T3 Code, OpenMausBot (they share Claude's user-level MCP servers and skills)
  r.get("/api/agents", () => agents.status());
  r.post("/api/agents/install", async ({ body }) => {
    const out = [];
    if (body.target === "claude-code" || body.target === "all") out.push(await agents.installClaudeCode());
    if (body.target === "skill" || body.target === "all") out.push(agents.installSkill());
    if (!out.length) throw new HttpError(400, "Unknown target.");
    return { message: out.join(" "), status: agents.status() };
  });

  // ---- morning launch
  r.get("/api/morning", ({ query }) => morning.brief(dateOr(query.get("date"))));
  r.get("/api/morning/text", ({ res, query }) => sendText(res, 200, morning.briefText(dateOr(query.get("date"))), "text/plain; charset=utf-8"));
  r.post("/api/morning/launch", ({ body, origin }) => {
    const date = dateOr(body.date);
    const task = body.taskId ? need(store.get("tasks", body.taskId), "Task not found.") : null;
    if (task && body.firstStep !== undefined && body.firstStep !== task.firstStep) store.update("tasks", task.id, { firstStep: body.firstStep }, origin);
    if (task && task.date !== date && task.status !== "done") store.update("tasks", task.id, { date }, origin);
    const day = store.updateDay(date, { oneThingId: task?.id || null, launchedAt: nowIso(), ...(task?.firstStep || body.firstStep ? { firstStep: body.firstStep ?? task.firstStep } : {}) }, origin);
    return { day, task: task ? store.get("tasks", task.id) : null };
  });

  // ---- inbox: ideas, interests, someday pursuits
  r.get("/api/ideas", () => ({ ideas: store.list("ideas") }));
  r.post("/api/ideas", ({ body, origin }) => {
    const lines = Array.isArray(body.lines) ? body.lines : [body.text];
    const made = lines
      .map((l) => String(l || "").replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, "").trim())
      .filter(Boolean)
      .map((text) => {
        const guess = morning.classifyIdea(text);
        return store.create("ideas", { ...body, text, kind: body.kind || guess.kind, area: body.area === undefined ? guess.area : body.area }, origin);
      });
    if (!made.length) throw new HttpError(400, "Write the idea first.");
    return Array.isArray(body.lines) ? { ideas: made } : made[0];
  });
  r.patch("/api/ideas/:id", ({ params, body, origin }) => need(store.update("ideas", params.id, body, origin), "Idea not found."));
  r.delete("/api/ideas/:id", ({ params, origin }) => ({ ok: store.remove("ideas", params.id, origin) }));
  r.post("/api/ideas/:id/task", ({ params, body, origin }) => {
    const idea = need(store.get("ideas", params.id), "Idea not found.");
    const date = body.date === null ? null : dateOr(body.date);
    const [draft] = parseText(idea.text, { goals: store.list("goals"), today: date || store.today() });
    const task = store.create("tasks", { ...(draft || { title: idea.text }), date, notes: idea.notes, goalId: idea.goalId || draft?.goalId, source: "inbox" }, origin);
    const updated = store.update("ideas", idea.id, { taskId: task.id, status: "doing", horizon: date === store.today() ? "today" : idea.horizon === "inbox" ? "week" : idea.horizon }, origin);
    return { task, idea: updated };
  });

  // ---- calendar
  r.get("/api/calendar", ({ query }) => {
    const from = dateOr(query.get("from"));
    const to = isDateKey(query.get("to")) ? query.get("to") : from;
    return {
      from,
      to,
      occurrences: calendar.occurrences(from, to),
      tasks: store.list("tasks").filter((t) => t.date && t.date >= from && t.date <= to),
      upcoming: calendar.upcoming(45),
    };
  });
  r.get("/api/calendar.ics", ({ res, query }) => {
    sendText(res, 200, calendar.toIcs({ includeTasks: query.get("tasks") !== "0" }), "text/calendar; charset=utf-8");
  });
  r.post("/api/calendar/import", ({ body, origin }) => {
    const drafts = calendar.parseIcs(body.text);
    if (!drafts.length) throw new HttpError(400, "No events found in that file.");
    return { ...calendar.upsertEvents(drafts, { source: String(body.source || "ics").slice(0, 40), origin }), found: drafts.length };
  });
  r.get("/api/calendar/events", () => ({ events: store.list("events") }));
  r.post("/api/calendar/events", ({ body, origin }) => store.create("events", body, origin));
  r.patch("/api/calendar/events/:id", ({ params, body, origin }) => need(store.update("events", params.id, body, origin), "Event not found."));
  r.delete("/api/calendar/events/:id", ({ params, origin }) => ({ ok: store.remove("events", params.id, origin) }));

  // ---- library: passages from the user's own books
  r.get("/api/library", () => library.status());
  r.post("/api/library/index", () => library.startIndex());
  r.get("/api/library/spark", ({ query }) =>
    library.sparkFor({
      date: dateOr(query.get("date")),
      taskId: query.get("taskId") || undefined,
      figure: query.get("figure") || undefined,
      character: query.get("character") || undefined,
      again: Number(query.get("again")) || 0,
    }),
  );
  r.get("/api/library/search", ({ query }) => ({ passages: library.search(query.get("q"), { figure: query.get("figure") || undefined }) }));
  r.get("/api/library/related", ({ query }) => {
    const taskId = query.get("taskId") || undefined;
    const { themes } = library.themesFor({ taskId });
    return {
      passages: library.retrieve({ query: query.get("q") || "", figure: query.get("figure") || undefined, character: query.get("character") || undefined, themes, limit: 5 }),
    };
  });
  r.post("/api/library/ask", async ({ body }) => {
    if (!library.ready()) throw new HttpError(400, "Index your library first (Library page).");
    const question = String(body.question || "").trim();
    if (!question) throw new HttpError(400, "Write what you're facing first.");
    const task = body.taskId ? store.get("tasks", body.taskId) : null;
    const { themes } = library.themesFor({ taskId: body.taskId });
    const passages = library.retrieve({ query: `${question} ${task?.title || ""}`, figure: body.figure || undefined, character: body.character || undefined, themes, limit: 6 });
    if (!passages.length) throw new HttpError(400, "No passages matched. Try another figure or wording.");
    // Only name a figure when the user picked one; otherwise the passages speak for themselves.
    const fig = body.figure ? library.FIGURES[body.figure]?.name : undefined;
    const out = await ai.askLibrary({ question, figureName: fig, character: body.character, passages, task });
    return { ...out, passages };
  });
  r.get("/api/sparks", () => ({ sparks: store.list("sparks") }));
  r.post("/api/sparks", ({ body, origin }) => {
    const p = body.passageId ? library.passageById(body.passageId) : null;
    return store.create("sparks", p ? { passageId: p.id, text: p.text, figure: p.figure, book: p.book, page: p.page, character: p.character, ...body } : body, origin);
  });
  r.patch("/api/sparks/:id", ({ params, body, origin }) => need(store.update("sparks", params.id, body, origin), "Not found."));
  r.delete("/api/sparks/:id", ({ params, origin }) => ({ ok: store.remove("sparks", params.id, origin) }));

  // ---- BinusMaya (campus account → calendar)
  r.get("/api/binusmaya", () => binusmaya.status());
  r.post("/api/binusmaya/login", () => {
    // Sign-in can take minutes (Microsoft + MFA), so it runs in the background; status arrives over /api/events.
    binusmaya.login().catch(() => {});
    return binusmaya.status();
  });
  r.post("/api/binusmaya/fetch", async () => binusmaya.fetchNow());
  r.post("/api/binusmaya/cancel", () => binusmaya.cancel());
  r.post("/api/binusmaya/signout", () => {
    binusmaya.signOut();
    return binusmaya.status();
  });

  // ---- data
  r.get("/api/export", ({ res }) => {
    sendJson(res, 200, store.exportAll(), { "Content-Disposition": `attachment; filename="keel-export-${store.today()}.json"` });
  });
  r.post("/api/import", ({ body, origin }) => {
    store.importAll(body.data || body, origin);
    return { ok: true };
  });

  return r;
}

// ------------------------------------------------------------------ static UI

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Keel</title>
<body style="font:16px/1.5 system-ui;max-width:560px;margin:15vh auto;padding:0 16px;color:#1c2830">
<h1 style="font-weight:600">Keel's interface isn't built yet</h1>
<p>In the Keel folder, run <code>npm run build</code>, then refresh this page. The API is already running.</p></body>`;

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    sendText(res, 503, NOT_BUILT, "text/html; charset=utf-8");
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    rel = "/";
  }
  if (rel === "/") rel = "/index.html";
  let file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST + path.sep)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(DIST, "index.html");
  const ext = path.extname(file).toLowerCase();
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    ...SECURITY_HEADERS,
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
}

// ------------------------------------------------------------------ request handler

export function createHandler({ port }) {
  const router = buildRouter({ port });
  return async function handle(req, res) {
    const url = new URL(req.url, `http://localhost:${port}`);
    let cors = null;
    try {
      ({ cors } = guard(req));
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders(cors));
        res.end();
        return;
      }
      if (url.pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
          ...corsHeaders(cors),
        });
        res.write(`event: hello\ndata: ${JSON.stringify({ version: VERSION })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (!url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed.");
        serveStatic(req, res, url.pathname);
        return;
      }
      const match = router.match(req.method, url.pathname);
      if (!match) throw new HttpError(404, "No such endpoint.");
      if (match.methodNotAllowed) throw new HttpError(405, "Method not allowed.");
      const body = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) ? await readJson(req) : {};
      const result = await match.handler({ req, res, params: match.params, query: url.searchParams, body, origin: originOf(req) });
      if (!res.headersSent) sendJson(res, 200, result ?? { ok: true }, corsHeaders(cors));
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      let status = err instanceof HttpError ? err.status : 500;
      if (err instanceof AiError) status = err.kind === "rate" ? 429 : ["setup", "auth", "model", "request"].includes(err.kind) ? 400 : 502;
      else if (!(err instanceof HttpError) && /first|Choose|Paste|Add |Connect|can't see|rejected|busy|sign in|No books|Couldn't run|pypdf/i.test(err.message)) status = 400;
      if (status >= 500) console.error(`[keel] ${req.method} ${url.pathname}:`, err);
      sendJson(res, status, { error: err.message || "Something went wrong.", kind: err.kind || undefined }, corsHeaders(cors));
    }
  };
}
