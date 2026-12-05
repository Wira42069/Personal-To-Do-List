// The single source of truth: one JSON file (data/keel.json) plus a separate secrets file.
// Every mutation goes through here so integrations, webhooks and the live UI hear about it.
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import {
  ROOT, uid, nowIso, dateKey, currentDayKey, addDays, isDateKey, str, slugify,
  atomicWriteSync, randomToken,
} from "./util.js";
import { countCheckboxes, normalizeProcess } from "./contextNotes.js";

export const DATA_DIR = process.env.KEEL_DATA_DIR ? path.resolve(process.env.KEEL_DATA_DIR) : path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "keel.json");
const SECRETS_FILE = path.join(DATA_DIR, "secrets.json");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const BACKUPS_TO_KEEP = 14;

/** Every change is announced here as { type, data, origin }. */
export const bus = new EventEmitter();
bus.setMaxListeners(100);

export const VISION_COLORS = ["#0E6E7A", "#7A4FA3", "#2F7D4F", "#B4622A", "#3D5FA8", "#A63D5B", "#6B7A1F", "#5A6470"];

export const DEFAULT_SETTINGS = {
  name: "",
  theme: "dark",
  palette: "obsidian",
  dayStartsAt: 4,
  onboarded: false,
  reminders: {
    enabled: true,
    intervalMin: 90,
    activeFrom: "08:00",
    activeTo: "22:00",
    notifications: false,
    returnNudge: true,
    returnAfterMin: 20,
  },
  reflection: { time: "20:00" },
  focus: { defaultMinutes: 25, chime: true },
  morning: { enabled: true, until: "13:00", deepWorkMinutes: 50, startMinutes: 2, spark: true },
  widget: {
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
  },
  // Life areas sort the inbox and steer which books Keel draws from. Keys are stable; labels are yours.
  areas: [
    { key: "study", label: "Coursework", color: "#8b6cef", themes: ["work", "discipline", "learning"] },
    { key: "career", label: "CS & career", color: "#3D5FA8", themes: ["work", "craft", "courage"] },
    { key: "mind", label: "Reading & psychology", color: "#0E6E7A", themes: ["self", "meaning", "truth"] },
    { key: "social", label: "Social & courage", color: "#B4622A", themes: ["courage", "others", "love"] },
    { key: "body", label: "Body & style", color: "#2F7D4F", themes: ["discipline", "courage", "self"] },
    { key: "systems", label: "Learning & systems", color: "#6B7A1F", themes: ["learning", "discipline", "craft"] },
    { key: "life", label: "Everything else", color: "#5A6470", themes: ["meaning", "time"] },
  ],
  library: {
    folder: "D:\\IMPORTANT\\READING LIST",
    python: "python",
    figures: ["jung", "dostoevsky", "nietzsche", "piaget", "peterson", "kierkegaard", "frankl", "neumann", "stoics", "tolstoy", "campbell", "craft"],
    maxPagesPerBook: 900,
  },
  ai: {
    provider: "none",
    autoPlan: false,
    claudecode: { model: "haiku", effort: "high", path: "" },
    claude: { model: "claude-opus-5-5", effort: "medium" },
    openai: { model: "gpt-5-mini" },
    gemini: { model: "gemini-flash-latest" },
    antigravity: { model: "gemini-4-hydrogen-high", path: "", keepHistory: false },
    openrouter: { model: "openrouter/auto" },
    cloudflare: { model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", accountId: "" },
    mistral: { model: "mistral-small-latest" },
    deepseek: { model: "deepseek-chat" },
    ollama: { model: "llama3.2", host: "http://127.0.0.1:11434" },
  },
  integrations: {
    obsidian: {
      enabled: false, vaultPath: "", dailyFolder: "", dailyFormat: "YYYY-MM-DD", template: "",
      heading: "Keel", twoWay: true, writeNorthStar: true, northStarFolder: "Keel/North Star",
      writePages: false, pagesFolder: "Keel/Pages", inbox: true, inboxFile: "Keel/Inbox.md",
    },
    notion: { enabled: false, databaseId: "", databaseUrl: "", pull: true },
    google: {
      enabled: false, clientId: "", email: "", mirrorToday: true, appendJournal: true, backupToDrive: false,
      todayDocId: "", journalDocId: "", folderId: "",
    },
    folder: { enabled: false, path: "", daily: true, northStar: true, backup: true },
    webhooks: { enabled: false, hooks: [] },
    binusmaya: { enabled: false, python: "", autoFetchHours: 6 },
  },
  api: { allowedOrigins: [] },
};

const SECRET_KEYS = [
  "anthropicKey", "openaiKey", "geminiKey", "openrouterKey", "cloudflareToken", "mistralKey", "deepseekKey",
  "notionToken", "googleClientSecret", "googleTokens", "apiToken",
];
export const PALETTES = ["obsidian", "gemini", "claude", "chatgpt", "sea"];

function emptyDb() {
  return {
    version: 1,
    createdAt: nowIso(),
    tasks: [],
    goals: [],
    days: {},
    pulls: [],
    focus: [],
    pages: [],
    temptations: [],
    thoughts: [],
    ideas: [],
    events: [],
    sparks: [],
    contextNotes: [],
    settings: structuredClone(DEFAULT_SETTINGS),
  };
}

function isPlainObject(v) {
  return v && typeof v === "object" && !Array.isArray(v);
}

/** Deep-merge `patch` into `base` (arrays and scalars replace). Returns a new object. */
export function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

let db = emptyDb();
let secrets = {};
let dirty = false;
let saveTimer = null;
let lastBackupDay = null;

// ---------------------------------------------------------------- load / save

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function newestBackup() {
  try {
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".json")).sort();
    return files.length ? path.join(BACKUP_DIR, files[files.length - 1]) : null;
  } catch {
    return null;
  }
}

export function load() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let loaded = null;
  if (fs.existsSync(DATA_FILE)) {
    try {
      loaded = readJson(DATA_FILE);
    } catch (err) {
      const corrupt = `${DATA_FILE}.corrupt-${Date.now()}`;
      fs.copyFileSync(DATA_FILE, corrupt);
      console.error(`[keel] Could not read ${DATA_FILE} (${err.message}). Kept a copy at ${corrupt}.`);
      const backup = newestBackup();
      if (backup) {
        try {
          loaded = readJson(backup);
          console.error(`[keel] Restored from backup ${backup}.`);
        } catch { /* fall through to empty */ }
      }
    }
  }
  db = emptyDb();
  if (loaded) {
    for (const key of ["tasks", "goals", "pulls", "focus", "pages", "temptations", "thoughts", "ideas", "events", "sparks", "contextNotes"]) {
      if (Array.isArray(loaded[key])) db[key] = loaded[key];
    }
    if (isPlainObject(loaded.days)) db.days = loaded.days;
    if (loaded.createdAt) db.createdAt = loaded.createdAt;
    db.settings = deepMerge(structuredClone(DEFAULT_SETTINGS), loaded.settings || {});
    if (!Array.isArray(db.settings.areas) || !db.settings.areas.length) db.settings.areas = structuredClone(DEFAULT_SETTINGS.areas);
    // Before palettes existed the default was the system light/dark theme; move to the new black-and-purple default.
    if (!loaded.settings?.palette && db.settings.theme === "system") db.settings.theme = "dark";
  }
  try {
    secrets = fs.existsSync(SECRETS_FILE) ? readJson(SECRETS_FILE) : {};
  } catch {
    secrets = {};
  }
  if (!secrets.apiToken) {
    secrets.apiToken = randomToken();
    writeSecrets();
  }
  if (!loaded) {
    seedFirstRun();
    saveNow();
  }
  return db;
}

function writeSecrets() {
  atomicWriteSync(SECRETS_FILE, JSON.stringify(secrets, null, 2));
}

function backupIfNeeded() {
  const today = dateKey();
  if (lastBackupDay === today || !fs.existsSync(DATA_FILE)) return;
  lastBackupDay = today;
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const target = path.join(BACKUP_DIR, `keel-${today}.json`);
    if (!fs.existsSync(target)) fs.copyFileSync(DATA_FILE, target);
    const files = fs.readdirSync(BACKUP_DIR).filter((f) => /^keel-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - BACKUPS_TO_KEEP))) fs.unlinkSync(path.join(BACKUP_DIR, f));
  } catch (err) {
    console.error("[keel] Backup failed:", err.message);
  }
}

export function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  backupIfNeeded();
  atomicWriteSync(DATA_FILE, JSON.stringify(db, null, 1));
  dirty = false;
}

function scheduleSave() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    try {
      saveNow();
    } catch (err) {
      console.error("[keel] Save failed:", err.message);
      saveTimer = null;
      setTimeout(scheduleSave, 2000);
    }
  }, 200);
}

export function flush() {
  if (dirty) saveNow();
}

export const dataFile = () => DATA_FILE;

// ---------------------------------------------------------------- events

function emit(type, data, origin = "keel") {
  bus.emit("change", { type, data, origin, at: nowIso() });
}

// ---------------------------------------------------------------- settings & secrets

export const settings = () => db.settings;

export function updateSettings(patch, origin) {
  db.settings = deepMerge(db.settings, patch || {});
  scheduleSave();
  emit("settings.updated", db.settings, origin);
  return db.settings;
}

export const getSecret = (key) => secrets[key];

export function setSecret(key, value, origin) {
  if (!SECRET_KEYS.includes(key)) throw new Error(`Unknown secret "${key}"`);
  if (value === null || value === undefined || value === "") delete secrets[key];
  else secrets[key] = typeof value === "string" ? value.trim() : value;
  writeSecrets();
  emit("secrets.updated", { key, set: key in secrets }, origin);
}

function mask(v) {
  if (!v || typeof v !== "string") return v ? "set" : "";
  return v.length <= 10 ? "••••" : `${v.slice(0, 5)}…${v.slice(-4)}`;
}

/** What the UI may see about secrets: whether each is set, plus a masked hint. */
export function secretHints() {
  const out = {};
  for (const k of SECRET_KEYS) {
    if (k === "apiToken") continue;
    out[k] = k === "googleTokens" ? Boolean(secrets.googleTokens?.refresh_token) : mask(secrets[k]);
  }
  return out;
}

export const today = () => currentDayKey(db.settings.dayStartsAt);
/** Which Keel day a timestamp belongs to (respects the late-night rollover hour). */
export const dayOf = (iso) => currentDayKey(db.settings.dayStartsAt, new Date(iso));

// ---------------------------------------------------------------- normalizers

function num(v, { min = -Infinity, max = Infinity, int = false } = {}) {
  if (v === null || v === undefined || v === "") return null;
  let n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (int) n = Math.round(n);
  return Math.min(max, Math.max(min, n));
}

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const STATUSES = ["todo", "doing", "done"];

function normalizeTask(t, prev, patch = t) {
  const now = nowIso();
  const status = STATUSES.includes(t.status) ? t.status : "todo";
  const date = t.date === null ? null : isDateKey(t.date) ? t.date : prev ? prev.date : today();
  const movedDay = prev && date !== prev.date && patch.order === undefined;
  const out = {
    id: prev?.id || t.id || uid("t"),
    title: str(t.title, 500).replace(/\s+/g, " ").trim() || "Untitled task",
    notes: str(t.notes, 20000),
    firstStep: str(t.firstStep, 300).trim(),
    breadcrumb: str(t.breadcrumb, 500).trim(),
    date,
    time: TIME_RE.test(t.time || "") ? t.time.padStart(5, "0") : null,
    status,
    goalId: t.goalId && db.goals.some((g) => g.id === t.goalId) ? t.goalId : null,
    estimateMin: num(t.estimateMin, { min: 0, max: 24 * 60, int: true }),
    priority: num(t.priority, { min: 0, max: 3, int: true }) || 0,
    order: movedDay ? nextOrder(date) : num(t.order) ?? nextOrder(date),
    suggested: Boolean(t.suggested),
    source: str(t.source || prev?.source || "keel", 40),
    createdAt: prev?.createdAt || t.createdAt || now,
    updatedAt: now,
    completedAt: status === "done" ? (prev?.status === "done" ? prev.completedAt : t.completedAt || now) : null,
    ext: isPlainObject(t.ext) ? t.ext : prev?.ext || {},
  };
  return out;
}

function nextOrder(date) {
  let max = 0;
  for (const t of db.tasks) if (t.date === date && t.order > max) max = t.order;
  return max + 1;
}

const TAG_STOPWORDS = new Set(
  "a an the be become becoming get getting have having to of for and or with who that my me i more less really truly finally someone person people".split(" "),
);

/** A short, typeable tag from a title: "Become a writer who finishes things" -> "writer". */
function defaultTag(title) {
  const words = slugify(title).split("-").filter(Boolean);
  return words.find((w) => !TAG_STOPWORDS.has(w) && w.length > 2) || words[0] || "goal";
}

function normalizeGoal(g, prev) {
  const now = nowIso();
  const kind = g.kind === "goal" ? "goal" : "vision";
  const title = str(g.title, 200).trim() || (kind === "vision" ? "A long-term desire" : "A goal");
  const usedColors = db.goals.filter((x) => x.kind === "vision").map((x) => x.color);
  return {
    id: prev?.id || g.id || uid("g"),
    kind,
    parentId: kind === "goal" && g.parentId && db.goals.some((x) => x.id === g.parentId && x.kind === "vision") ? g.parentId : null,
    title,
    why: str(g.why, 4000),
    feeling: str(g.feeling, 2000),
    processFeeling: str(g.processFeeling, 2000),
    horizon: str(g.horizon, 40),
    icon: str(g.icon, 8),
    color: /^#[0-9a-f]{6}$/i.test(g.color || "")
      ? g.color
      : prev?.color || VISION_COLORS.find((c) => !usedColors.includes(c)) || VISION_COLORS[db.goals.length % VISION_COLORS.length],
    keywords: (Array.isArray(g.keywords) ? g.keywords : String(g.keywords || "").split(","))
      .map((k) => String(k).trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 30),
    tag: slugify(g.tag || defaultTag(title)).replace(/-/g, "").slice(0, 24) || "goal",
    targetDate: isDateKey(g.targetDate) ? g.targetDate : null,
    target: num(g.target, { min: 0, int: true }),
    archived: Boolean(g.archived),
    order: num(g.order) ?? db.goals.length + 1,
    createdAt: prev?.createdAt || g.createdAt || now,
    updatedAt: now,
    ext: isPlainObject(g.ext) ? g.ext : prev?.ext || {},
  };
}

const OUTCOMES = ["rode", "break", "allowed", "redirected"];

function normalizePull(p, prev) {
  return {
    id: prev?.id || p.id || uid("p"),
    at: p.at || prev?.at || nowIso(),
    text: str(p.text, 300).trim() || "A pull",
    intensity: num(p.intensity, { min: 0, max: 5, int: true }) || 0,
    outcome: OUTCOMES.includes(p.outcome) ? p.outcome : null,
    visionId: p.visionId && db.goals.some((g) => g.id === p.visionId) ? p.visionId : null,
    taskId: p.taskId || null,
    note: str(p.note, 2000),
    source: str(p.source || prev?.source || "keel", 40),
    updatedAt: nowIso(),
  };
}

function normalizeFocus(f, prev, patch = f) {
  const startedAt = f.startedAt || prev?.startedAt || nowIso();
  const endedAt = f.endedAt || null;
  const elapsed = endedAt
    ? Math.max(0, Math.round((new Date(endedAt) - new Date(startedAt)) / 60000 - (Number(f.pausedMin) || 0)))
    : 0;
  const explicit = patch.minutes !== undefined && patch.minutes !== null ? num(patch.minutes, { min: 0, max: 24 * 60, int: true }) : null;
  return {
    id: prev?.id || f.id || uid("f"),
    taskId: f.taskId || null,
    goalId: f.goalId || null,
    startedAt,
    endedAt,
    minutes: explicit ?? (!prev || patch.endedAt !== undefined ? elapsed : prev.minutes),
    completedTask: Boolean(f.completedTask),
    breadcrumb: str(f.breadcrumb, 500).trim(),
    updatedAt: nowIso(),
  };
}

const BLOCK_TYPES = ["p", "h1", "h2", "h3", "todo", "bullet", "number", "quote", "callout", "divider", "toggle"];

function normalizePage(p, prev) {
  const now = nowIso();
  const blocks = (Array.isArray(p.blocks) ? p.blocks : prev?.blocks || [])
    .slice(0, 2000)
    .map((b) => ({
      id: str(b.id, 40) || uid("b"),
      type: BLOCK_TYPES.includes(b.type) ? b.type : "p",
      text: str(b.text, 20000),
      ...(b.type === "todo" ? { checked: Boolean(b.checked) } : {}),
      ...(b.indent ? { indent: num(b.indent, { min: 0, max: 6, int: true }) } : {}),
    }));
  return {
    id: prev?.id || p.id || uid("pg"),
    title: str(p.title, 300),
    icon: str(p.icon, 8),
    parentId: p.parentId && p.parentId !== (prev?.id || p.id) && db.pages.some((x) => x.id === p.parentId) ? p.parentId : null,
    goalId: p.goalId && db.goals.some((g) => g.id === p.goalId) ? p.goalId : null,
    blocks: blocks.length ? blocks : [{ id: uid("b"), type: "p", text: "" }],
    order: num(p.order) ?? db.pages.length + 1,
    createdAt: prev?.createdAt || p.createdAt || now,
    updatedAt: now,
    ext: isPlainObject(p.ext) ? p.ext : prev?.ext || {},
  };
}

function normalizeTemptation(t, prev) {
  return {
    id: prev?.id || t.id || uid("tm"),
    pull: str(t.pull, 200).trim() || "A pull",
    visionId: t.visionId && db.goals.some((g) => g.id === t.visionId) ? t.visionId : null,
    instead: str(t.instead, 300),
    createdAt: prev?.createdAt || t.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

/** A Thinking Corner session: a short conversation that ends in small concrete steps. */
function normalizeThought(t, prev) {
  const now = nowIso();
  const messages = (Array.isArray(t.messages) ? t.messages : prev?.messages || []).slice(-300).map((m) => ({
    id: str(m.id, 40) || uid("m"),
    role: m.role === "partner" ? "partner" : "me",
    by: ["ai", "guide"].includes(m.by) ? m.by : undefined,
    text: str(m.text, 8000),
    at: m.at || now,
  }));
  const steps = (Array.isArray(t.steps) ? t.steps : prev?.steps || []).slice(0, 20).map((s) => ({
    title: str(s.title, 300).trim(),
    estimateMin: num(s.estimateMin, { min: 0, max: 600, int: true }),
  }));
  return {
    id: prev?.id || t.id || uid("th"),
    title: str(t.title, 200).trim() || "Untitled thought",
    taskId: t.taskId && db.tasks.some((x) => x.id === t.taskId) ? t.taskId : null,
    mode: ["ai", "guided", "solo"].includes(t.mode) ? t.mode : "guided",
    problem: str(t.problem, 1000),
    steps,
    messages,
    // Passages from the Library this conversation started from (so the partner can keep citing them).
    sources: (Array.isArray(t.sources) ? t.sources : prev?.sources || []).slice(0, 8).map((p) => ({
      id: str(p.id, 80),
      figure: str(p.figure, 40),
      figureName: str(p.figureName, 120),
      figureShort: str(p.figureShort, 60),
      author: str(p.author, 120),
      authorShort: str(p.authorShort, 120),
      book: str(p.book, 300),
      page: num(p.page, { min: 0, max: 100000, int: true }),
      unit: p.unit === "section" ? "section" : "page",
      character: str(p.character, 80),
      text: str(p.text, 2500),
    })),
    status: t.status === "planned" ? "planned" : "open",
    createdAt: prev?.createdAt || t.createdAt || now,
    updatedAt: now,
  };
}

export const IDEA_HORIZONS = ["inbox", "today", "week", "month", "someday"];
export const IDEA_KINDS = ["idea", "interest", "pursuit", "errand", "question", "resource"];
const IDEA_STATUSES = ["open", "doing", "done", "dropped"];
export const areaKeys = () => (db.settings.areas || []).map((a) => a.key);

/** Something captured on the fly: an idea, interest or errand that hasn't earned a day yet. */
function normalizeIdea(i, prev) {
  const now = nowIso();
  const horizon = IDEA_HORIZONS.includes(i.horizon) ? i.horizon : "inbox";
  const status = IDEA_STATUSES.includes(i.status) ? i.status : "open";
  const horizonChanged = !prev || prev.horizon !== horizon;
  return {
    id: prev?.id || i.id || uid("i"),
    text: str(i.text, 500).replace(/\s+/g, " ").trim() || "An idea",
    notes: str(i.notes, 8000),
    kind: IDEA_KINDS.includes(i.kind) ? i.kind : "idea",
    area: areaKeys().includes(i.area) ? i.area : null,
    horizon,
    // When it was placed on its horizon, so a "this week" item from three weeks ago can be noticed.
    placedAt: horizonChanged ? now : prev.placedAt || now,
    status,
    taskId: i.taskId && db.tasks.some((t) => t.id === i.taskId) ? i.taskId : null,
    goalId: i.goalId && db.goals.some((g) => g.id === i.goalId) ? i.goalId : null,
    source: str(i.source || prev?.source || "keel", 40),
    order: num(i.order) ?? db.ideas.length + 1,
    createdAt: prev?.createdAt || i.createdAt || now,
    updatedAt: now,
    doneAt: status === "done" ? (prev?.status === "done" ? prev.doneAt : now) : null,
    ext: isPlainObject(i.ext) ? i.ext : prev?.ext || {},
  };
}

export const EVENT_KINDS = ["event", "class", "deadline", "exam", "reminder"];

/** A calendar entry: a class, a deadline, an exam, anything with a date that isn't a task. */
function normalizeEvent(e, prev) {
  const now = nowIso();
  const date = isDateKey(e.date) ? e.date : prev?.date || today();
  const start = TIME_RE.test(e.start || "") ? e.start.padStart(5, "0") : null;
  const end = start && TIME_RE.test(e.end || "") ? e.end.padStart(5, "0") : null;
  const repeat = e.repeat === "weekly" ? "weekly" : "none";
  return {
    id: prev?.id || e.id || uid("e"),
    title: str(e.title, 300).replace(/\s+/g, " ").trim() || "Untitled event",
    date,
    start,
    end: end && end > start ? end : null,
    kind: EVENT_KINDS.includes(e.kind) ? e.kind : "event",
    location: str(e.location, 300),
    notes: str(e.notes, 8000),
    course: str(e.course, 160),
    url: /^https?:\/\//i.test(e.url || "") ? str(e.url, 1000) : "",
    repeat,
    until: repeat === "weekly" && isDateKey(e.until) ? e.until : null,
    goalId: e.goalId && db.goals.some((g) => g.id === e.goalId) ? e.goalId : null,
    done: Boolean(e.done),
    source: str(e.source || prev?.source || "keel", 40),
    createdAt: prev?.createdAt || e.createdAt || now,
    updatedAt: now,
    ext: isPlainObject(e.ext) ? e.ext : prev?.ext || {},
  };
}

/** A passage from the user's own books that they chose to keep. */
function normalizeSpark(s, prev) {
  return {
    id: prev?.id || s.id || uid("s"),
    passageId: str(s.passageId, 80),
    text: str(s.text, 4000),
    figure: str(s.figure, 80),
    book: str(s.book, 300),
    page: num(s.page, { min: 0, int: true }),
    character: str(s.character, 80),
    note: str(s.note, 2000),
    taskId: s.taskId || null,
    createdAt: prev?.createdAt || s.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

/** A context-aware floating sticky note attached to an app, website, document or thread. */
function normalizeContextNote(n, prev) {
  const now = nowIso();
  const content = str(n.content, 40000);
  const { open, checked } = countCheckboxes(content);
  const m = isPlainObject(n.matcher) ? n.matcher : prev?.matcher || {};
  const status = n.status === "settled" ? "settled" : "active";
  const scope = ["exact", "site", "app"].includes(n.scope) ? n.scope : prev?.scope || "exact";
  const pos = isPlainObject(n.position) && Number.isFinite(Number(n.position.x)) && Number.isFinite(Number(n.position.y))
    ? {
        x: Math.round(Number(n.position.x)),
        y: Math.round(Number(n.position.y)),
        w: num(n.position.w, { min: 240, max: 720, int: true }) || prev?.position?.w || 340,
        h: num(n.position.h, { min: 180, max: 760, int: true }) || prev?.position?.h || 300,
      }
    : (n.position === null ? null : prev?.position || null);
  return {
    id: prev?.id || n.id || uid("cn"),
    title: str(n.title, 200).replace(/\s+/g, " ").trim() || "Untitled flow",
    content,
    scope,
    matcher: {
      process: normalizeProcess(m.process || ""),
      appLabel: str(m.appLabel, 80).trim(),
      host: str(m.host, 200).toLowerCase().trim(),
      docId: str(m.docId, 200).trim(),
      url: /^https?:\/\//i.test(m.url || "") ? str(m.url, 1500) : "",
      titleMatch: str(m.titleMatch, 300).trim(),
    },
    status,
    autoPop: n.autoPop !== false,
    minimized: Boolean(n.minimized),
    color: /^#[0-9a-f]{6}$/i.test(n.color || "") ? n.color : (n.color === null ? null : prev?.color || null),
    position: pos,
    openCount: open,
    checkedCount: checked,
    createdAt: prev?.createdAt || n.createdAt || now,
    updatedAt: now,
    settledAt: status === "settled" ? (prev?.status === "settled" ? prev.settledAt : n.settledAt || now) : null,
  };
}

const COLLECTIONS = {
  ideas: { singular: "idea", normalize: normalizeIdea },
  events: { singular: "event", normalize: normalizeEvent },
  sparks: { singular: "spark", normalize: normalizeSpark },
  contextNotes: { singular: "contextNote", normalize: normalizeContextNote },
  thoughts: { singular: "thought", normalize: normalizeThought },
  tasks: { singular: "task", normalize: normalizeTask },
  goals: { singular: "goal", normalize: normalizeGoal },
  pulls: { singular: "pull", normalize: normalizePull },
  focus: { singular: "focus", normalize: normalizeFocus },
  pages: { singular: "page", normalize: normalizePage },
  temptations: { singular: "temptation", normalize: normalizeTemptation },
};

function col(name) {
  const c = COLLECTIONS[name];
  if (!c) throw new Error(`Unknown collection ${name}`);
  return c;
}

// ---------------------------------------------------------------- generic CRUD

export const list = (name) => db[name];
export const get = (name, id) => db[name].find((x) => x.id === id) || null;

export function create(name, input = {}, origin) {
  const { singular, normalize } = col(name);
  const entity = normalize({ ...input }, null);
  if (db[name].some((x) => x.id === entity.id)) entity.id = uid(singular[0]);
  db[name].push(entity);
  scheduleSave();
  emit(`${singular}.created`, entity, origin);
  if (singular === "task" && entity.status === "done") emit("task.completed", entity, origin);
  return entity;
}

export function update(name, id, patch = {}, origin) {
  const { singular, normalize } = col(name);
  const cur = get(name, id);
  if (!cur) return null;
  const before = { ...cur };
  const next = normalize({ ...cur, ...patch, id: cur.id, createdAt: cur.createdAt }, cur, patch);
  Object.assign(cur, next);
  scheduleSave();
  emit(`${singular}.updated`, { ...cur, previous: { status: before.status, date: before.date, title: before.title } }, origin);
  if (singular === "task" && before.status !== "done" && cur.status === "done") emit("task.completed", cur, origin);
  if (singular === "task" && before.status === "done" && cur.status !== "done") emit("task.reopened", cur, origin);
  if (singular === "contextNote") {
    const checkedDelta = (cur.checkedCount || 0) - (before.checkedCount || 0);
    const settleDelta = before.status !== "settled" && cur.status === "settled" ? 1 : before.status === "settled" && cur.status !== "settled" ? -1 : 0;
    if (checkedDelta + settleDelta !== 0) bumpMomentum(checkedDelta + settleDelta, origin);
  }
  return cur;
}

export function remove(name, id, origin) {
  const { singular } = col(name);
  const idx = db[name].findIndex((x) => x.id === id);
  if (idx === -1) return false;
  const [gone] = db[name].splice(idx, 1);
  if (name === "goals") {
    for (const t of db.tasks) if (t.goalId === id) t.goalId = null;
    for (const g of db.goals) if (g.parentId === id) g.parentId = null;
    for (const p of db.pulls) if (p.visionId === id) p.visionId = null;
    for (const t of db.temptations) if (t.visionId === id) t.visionId = null;
  }
  if (name === "tasks") {
    for (const i of db.ideas) if (i.taskId === id) i.taskId = null;
  }
  if (name === "pages") {
    for (const p of db.pages) if (p.parentId === id) p.parentId = gone.parentId || null;
  }
  scheduleSave();
  emit(`${singular}.deleted`, gone, origin);
  return true;
}

/** Sets ext[integration] metadata without bumping updatedAt (so sync bookkeeping never looks like a user edit). */
export function setExt(name, id, key, value) {
  const cur = get(name, id);
  if (!cur) return;
  cur.ext = { ...(cur.ext || {}), [key]: value };
  scheduleSave();
}

export function reorderTasks(ids, origin) {
  ids.forEach((id, i) => {
    const t = get("tasks", id);
    if (t) t.order = i + 1;
  });
  scheduleSave();
  emit("tasks.reordered", { ids }, origin);
}

// ---------------------------------------------------------------- days

export function defaultDay() {
  return {
    intention: "",
    brainDump: "",
    anchor: "",
    firstStep: "",
    plannedAt: null,
    launchedAt: null,
    oneThingId: null,
    momentumWins: 0,
    reflection: { wins: "", pulls: "", tomorrow: "", feeling: 0, text: "" },
    reflectedAt: null,
    summary: "",
    updatedAt: null,
  };
}

export function getDay(key) {
  return deepMerge(defaultDay(), db.days[key] || {});
}

export function updateDay(key, patch, origin) {
  if (!isDateKey(key)) throw new Error("Day must be YYYY-MM-DD");
  const next = deepMerge(getDay(key), {
    ...(patch.intention !== undefined ? { intention: str(patch.intention, 300) } : {}),
    ...(patch.brainDump !== undefined ? { brainDump: str(patch.brainDump, 20000) } : {}),
    ...(patch.anchor !== undefined ? { anchor: str(patch.anchor, 2000) } : {}),
    ...(patch.firstStep !== undefined ? { firstStep: str(patch.firstStep, 500) } : {}),
    ...(patch.summary !== undefined ? { summary: str(patch.summary, 4000) } : {}),
    ...(patch.plannedAt !== undefined ? { plannedAt: patch.plannedAt } : {}),
    ...(patch.launchedAt !== undefined ? { launchedAt: patch.launchedAt || null } : {}),
    ...(patch.oneThingId !== undefined
      ? { oneThingId: patch.oneThingId && db.tasks.some((t) => t.id === patch.oneThingId) ? patch.oneThingId : null }
      : {}),
    ...(patch.momentumWins !== undefined ? { momentumWins: num(patch.momentumWins, { min: 0, max: 9999, int: true }) || 0 } : {}),
    ...(patch.reflection
      ? {
          reflection: {
            wins: str(patch.reflection.wins ?? getDay(key).reflection.wins, 4000),
            pulls: str(patch.reflection.pulls ?? getDay(key).reflection.pulls, 4000),
            tomorrow: str(patch.reflection.tomorrow ?? getDay(key).reflection.tomorrow, 2000),
            text: str(patch.reflection.text ?? getDay(key).reflection.text, 8000),
            feeling: num(patch.reflection.feeling ?? getDay(key).reflection.feeling, { min: 0, max: 5, int: true }) || 0,
          },
          reflectedAt: nowIso(),
        }
      : {}),
  });
  next.updatedAt = nowIso();
  db.days[key] = next;
  scheduleSave();
  const type = patch.reflection ? "day.reflected" : patch.plannedAt ? "day.planned" : patch.launchedAt ? "day.launched" : "day.updated";
  emit(type, { date: key, ...next }, origin);
  return next;
}

export function bumpMomentum(delta = 1, origin = "keel") {
  const key = today();
  const cur = getDay(key);
  const wins = Math.max(0, (Number(cur.momentumWins) || 0) + Number(delta || 0));
  return updateDay(key, { momentumWins: wins }, origin);
}

// ---------------------------------------------------------------- queries

export const visions = () => db.goals.filter((g) => g.kind === "vision" && !g.archived).sort((a, b) => a.order - b.order);

/** The long-term desire a task ultimately serves (its goal's parent vision, or the goal itself). */
export function visionFor(goalId) {
  const g = goalId && get("goals", goalId);
  if (!g) return null;
  if (g.kind === "vision") return g;
  return (g.parentId && get("goals", g.parentId)) || g;
}

export function tasksForDay(key) {
  return db.tasks.filter((t) => t.date === key).sort((a, b) => a.order - b.order);
}

export function carryover(key, days = 14) {
  const from = addDays(key, -days);
  return db.tasks
    .filter((t) => t.status !== "done" && t.date && t.date < key && t.date >= from)
    .sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? 1 : -1));
}

export function weekSummary(endKey = today(), days = 7) {
  const start = addDays(endKey, -(days - 1));
  const inRange = (iso) => {
    if (!iso) return false;
    const k = dayOf(iso);
    return k >= start && k <= endKey;
  };
  const byVision = new Map();
  const bump = (vid, field, amount) => {
    const key = vid || "none";
    const row = byVision.get(key) || { visionId: vid || null, tasksDone: 0, focusMin: 0 };
    row[field] += amount;
    byVision.set(key, row);
  };
  for (const t of db.tasks) if (t.status === "done" && inRange(t.completedAt)) bump(visionFor(t.goalId)?.id, "tasksDone", 1);
  for (const f of db.focus) if (inRange(f.startedAt)) bump(visionFor(f.goalId)?.id, "focusMin", f.minutes || 0);
  const pulls = db.pulls.filter((p) => inRange(p.at));
  return {
    from: start,
    to: endKey,
    byVision: [...byVision.values()].map((r) => ({ ...r, title: r.visionId ? get("goals", r.visionId)?.title : "Not linked to a long-term desire" })),
    pulls: {
      total: pulls.length,
      rode: pulls.filter((p) => ["rode", "redirected", "break"].includes(p.outcome)).length,
      allowed: pulls.filter((p) => p.outcome === "allowed").length,
      common: Object.entries(pulls.reduce((acc, p) => ((acc[p.text.toLowerCase()] = (acc[p.text.toLowerCase()] || 0) + 1), acc), {}))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([text, count]) => ({ text, count })),
    },
  };
}

/** Everything the UI needs, minus secrets. */
export function publicState() {
  return {
    today: today(),
    tasks: db.tasks,
    goals: db.goals,
    days: db.days,
    pulls: db.pulls.slice(-500),
    focus: db.focus.slice(-2000),
    pages: db.pages,
    temptations: db.temptations,
    thoughts: db.thoughts,
    ideas: db.ideas,
    events: db.events,
    sparks: db.sparks,
    contextNotes: db.contextNotes,
    settings: db.settings,
    secrets: secretHints(),
    dataFile: DATA_FILE,
  };
}

/** Full export (for backups / moving machines). Secrets are never included. */
export function exportAll() {
  return JSON.parse(JSON.stringify(db));
}

export function importAll(data, origin) {
  if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.goals)) throw new Error("That file doesn't look like a Keel export.");
  saveNow();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `keel-before-import-${Date.now()}.json`));
  const fresh = emptyDb();
  for (const key of ["tasks", "goals", "pulls", "focus", "pages", "temptations", "thoughts", "ideas", "events", "sparks", "contextNotes"]) if (Array.isArray(data[key])) fresh[key] = data[key];
  if (isPlainObject(data.days)) fresh.days = data.days;
  fresh.settings = deepMerge(structuredClone(DEFAULT_SETTINGS), data.settings || {});
  db = fresh;
  saveNow();
  emit("data.imported", {}, origin);
}

// ---------------------------------------------------------------- first run

function seedFirstRun() {
  const b = (type, text, extra = {}) => ({ id: uid("b"), type, text, ...extra });
  db.pages.push(
    normalizePage({
      title: "Start here",
      icon: "⚓",
      blocks: [
        b("p", "Keel keeps each day pointed at what you want from your life, not just what's loud right now."),
        b("h2", "The daily loop"),
        b("number", "Each morning, open Today and write your day the way it comes to mind, one thing per line."),
        b("number", "Press Plan my day. Tasks are linked to your long-term desires and sent to Obsidian, Notion, Google Docs and your other apps."),
        b("number", "Work from the list. Press the play button on a task to focus on it."),
        b("number", "When something small and shiny pulls at you, press Feeling a pull. It takes about a minute."),
        b("number", "In the evening, write a short reflection. It lands in your journal and your daily note."),
        b("h2", "Writing tips"),
        b("bullet", "Add a length: draft chapter 3 2h, reply to Sam 15m"),
        b("bullet", "Link a long-term desire with its tag: run 5k #health"),
        b("bullet", "Schedule ahead: call the bank tomorrow, book flights friday"),
        b("bullet", "Add a time: gym at 6pm"),
        b("callout", "Every page is plain text you can export, and your data lives in one JSON file on this computer."),
      ],
    }, null),
  );
}

// ---------------------------------------------------------------- shutdown

let hooked = false;
export function hookShutdown() {
  if (hooked) return;
  hooked = true;
  const bye = () => {
    try { flush(); } catch (err) { console.error("[keel] Final save failed:", err.message); }
  };
  process.on("exit", bye);
  for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
    try {
      process.on(sig, () => { bye(); process.exit(0); });
    } catch { /* signal unsupported on this platform */ }
  }
}
