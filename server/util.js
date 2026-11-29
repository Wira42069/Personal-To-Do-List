// Small shared helpers: ids, local-date math, formatting, safe file writes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VERSION = "1.0.0";
export const DEFAULT_PORT = 5335; // K-E-E-L on a phone keypad

export function uid(prefix = "id") {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString("base64url");
}

export const nowIso = () => new Date().toISOString();

// ---------- local dates (YYYY-MM-DD keys, never UTC) ----------

export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseKey(key) {
  const [y, m, d] = String(key).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(key, n) {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export const isDateKey = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The "current day" rolls over at `dayStartsAt` (default 4am) so late nights still count as today. */
export function currentDayKey(dayStartsAt = 4, now = new Date()) {
  return dateKey(new Date(now.getTime() - (Number(dayStartsAt) || 0) * 3600_000));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function ordinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}

/** Formats a date key with the moment.js tokens Obsidian users put in daily-note formats. */
export function formatDate(key, fmt = "YYYY-MM-DD") {
  const d = parseKey(key);
  return String(fmt).replace(
    /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|dd|d|WW|W/g,
    (tok, literal) => {
      if (literal !== undefined) return literal;
      switch (tok) {
        case "YYYY": return String(d.getFullYear());
        case "YY": return String(d.getFullYear()).slice(-2);
        case "MMMM": return MONTHS[d.getMonth()];
        case "MMM": return MONTHS[d.getMonth()].slice(0, 3);
        case "MM": return String(d.getMonth() + 1).padStart(2, "0");
        case "M": return String(d.getMonth() + 1);
        case "Do": return ordinal(d.getDate());
        case "DD": return String(d.getDate()).padStart(2, "0");
        case "D": return String(d.getDate());
        case "dddd": return WEEKDAYS[d.getDay()];
        case "ddd": return WEEKDAYS[d.getDay()].slice(0, 3);
        case "dd": return WEEKDAYS[d.getDay()].slice(0, 2);
        case "d": return String(d.getDay());
        case "WW": return String(isoWeek(d)).padStart(2, "0");
        case "W": return String(isoWeek(d));
        default: return tok;
      }
    },
  );
}

export function longDate(key) {
  return formatDate(key, "dddd, D MMMM YYYY");
}

export function fmtMinutes(min) {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

// ---------- strings ----------

export function sanitizeFileName(name, fallback = "Untitled") {
  const clean = String(name || "")
    .replace(/[\\/:*?"<>|#^[\]]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120)
    .trim();
  return clean || fallback;
}

export function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function str(v, max = 2000) {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, max);
}

/** Parses JSON that may be wrapped in prose or a ```json fence. */
export function looseJson(text) {
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function debounce(fn, ms) {
  let t = null;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- files ----------

/** Write via temp file + rename, retrying briefly when Windows has the file locked. */
export function atomicWriteSync(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  let lastErr;
  for (let i = 0; i < 8; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      lastErr = err;
      if (!["EPERM", "EBUSY", "EACCES"].includes(err.code)) break;
      const until = Date.now() + 40 * (i + 1);
      while (Date.now() < until) { /* brief spin; sync path is used at shutdown too */ }
    }
  }
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  throw lastErr;
}

export function readTextIfExists(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

export function mtimeMs(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/** Extracts a 32-hex Notion/Google-style id from a URL or returns the input trimmed. */
export function extractNotionId(input) {
  const s = String(input || "").trim();
  const m = s.replace(/-/g, "").match(/([0-9a-f]{32})(?:[?#].*)?$/i) || s.replace(/-/g, "").match(/([0-9a-f]{32})/i);
  if (!m) return "";
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
