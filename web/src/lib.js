// Client helpers: local dates, formatting, small hooks.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

export function dateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
/** Which Keel day a moment belongs to (days roll over at `dayStartsAt`, 4am by default). */
export function dayOf(when, dayStartsAt = 4) {
  const t = when instanceof Date ? when.getTime() : new Date(when).getTime();
  return dateKey(new Date(t - (Number(dayStartsAt) || 0) * 3600_000));
}
export function longDate(key) {
  return parseKey(key).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
export function shortDate(key) {
  return parseKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
export function relDay(key, today) {
  if (!key) return "Someday";
  if (key === today) return "Today";
  if (key === addDays(today, 1)) return "Tomorrow";
  if (key === addDays(today, -1)) return "Yesterday";
  const diff = Math.round((parseKey(key) - parseKey(today)) / 86400000);
  if (diff > 1 && diff < 7) return parseKey(key).toLocaleDateString(undefined, { weekday: "long" });
  return parseKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
export function fmtMin(min) {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
}
export function timeAgo(iso) {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}
export function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export function isPlainObject(v) {
  return v && typeof v === "object" && !Array.isArray(v);
}
export function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

/** The long-term desire a goal ultimately serves. */
export function visionOf(goals, goalId) {
  const g = goalId && goals.find((x) => x.id === goalId);
  if (!g) return null;
  if (g.kind === "vision") return g;
  return goals.find((x) => x.id === g.parentId) || g;
}

export function storageGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
export function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}

// ---------- hash routing ----------
function subscribeHash(cb) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
export function useRoute() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash);
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  return { name: parts[0] || "today", id: parts[1] || null, query: new URLSearchParams(query) };
}
export function navigate(to) {
  window.location.hash = to.startsWith("#") ? to : `#${to}`;
}

/** Re-renders every `ms` so time-based UI stays current. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useDebounced(fn, ms) {
  const timer = useRef(null);
  const latest = useRef(fn);
  latest.current = fn;
  const run = (...args) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current(...args);
    }, ms);
  };
  /** Runs now if a call is still waiting (used to save on unmount). */
  run.flush = (...args) => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    latest.current(...args);
  };
  return run;
}

/** Grows a textarea with its content. */
export function autosize(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

export const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

/** A soft two-note chime for focus sessions (no audio files needed). */
export function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.22;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 1.5);
    });
    setTimeout(() => ctx.close(), 2200);
  } catch {
    /* audio unavailable */
  }
}

export function notify(title, body) {
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, icon: "/favicon.svg", tag: "keel" });
      n.onclick = () => {
        window.focus();
        n.close();
      };
      return true;
    }
  } catch {
    /* notifications unavailable */
  }
  return false;
}

// ---------- calendar ----------
export function daysBetween(a, b) {
  return Math.round((parseKey(b) - parseKey(a)) / 86400000);
}

/** Event occurrences between two dates (inclusive), with weekly repeats expanded. Mirrors server/calendar.js. */
export function occurrences(events = [], from, to) {
  const out = [];
  for (const e of events) {
    if (e.repeat !== "weekly") {
      if (e.date >= from && e.date <= to) out.push({ ...e, occurrence: e.date });
      continue;
    }
    const last = e.until && e.until < to ? e.until : to;
    let d = e.date;
    if (d < from) d = addDays(d, Math.ceil(daysBetween(d, from) / 7) * 7);
    const skip = new Set(e.ext?.skip || []);
    for (; d <= last; d = addDays(d, 7)) if (!skip.has(d)) out.push({ ...e, occurrence: d });
  }
  return out.sort((a, b) => (a.occurrence === b.occurrence ? ((a.start || "") < (b.start || "") ? -1 : 1) : a.occurrence < b.occurrence ? -1 : 1));
}

/** Deadlines, exams and goal target dates in the next `days` days, nearest first. */
export function upcomingDue(events = [], goals = [], from, days = 30) {
  const to = addDays(from, days);
  const items = occurrences(events, from, to)
    .filter((e) => (e.kind === "deadline" || e.kind === "exam") && !e.done)
    .map((e) => ({ type: "event", id: e.id, title: e.title, date: e.occurrence, kind: e.kind, goalId: e.goalId, daysLeft: daysBetween(from, e.occurrence) }));
  for (const g of goals) {
    if (g.archived || !g.targetDate || g.targetDate < from || g.targetDate > to) continue;
    if (items.some((i) => i.goalId === g.id && i.date === g.targetDate)) continue;
    items.push({ type: "goal", id: g.id, title: g.title, date: g.targetDate, kind: "goal", goalId: g.id, daysLeft: daysBetween(from, g.targetDate) });
  }
  return items.sort((a, b) => a.daysLeft - b.daysLeft);
}

export const EVENT_KINDS = [
  { id: "class", label: "Class" },
  { id: "deadline", label: "Deadline" },
  { id: "exam", label: "Exam" },
  { id: "event", label: "Event" },
  { id: "reminder", label: "Reminder" },
];
