// Calendar: events (classes, deadlines, exams), weekly repeats, upcoming deadlines, and .ics in and out.
import * as store from "./store.js";
import { addDays, isDateKey, nowIso, parseKey } from "./util.js";

const DAY_MS = 86400000;

export function daysBetween(a, b) {
  return Math.round((parseKey(b) - parseKey(a)) / DAY_MS);
}

/** Every occurrence of every event between two dates (inclusive), with weekly repeats expanded. */
export function occurrences(from, to, events = store.list("events")) {
  const out = [];
  for (const e of events) {
    if (e.repeat !== "weekly") {
      if (e.date >= from && e.date <= to) out.push({ ...e, occurrence: e.date });
      continue;
    }
    const last = e.until && e.until < to ? e.until : to;
    if (e.date > last) continue;
    // First weekly occurrence on or after `from`.
    let d = e.date;
    if (d < from) {
      const gap = daysBetween(d, from);
      d = addDays(d, Math.ceil(gap / 7) * 7);
    }
    const skip = new Set(Array.isArray(e.ext?.skip) ? e.ext.skip : []);
    for (; d <= last; d = addDays(d, 7)) if (!skip.has(d)) out.push({ ...e, occurrence: d });
  }
  return out.sort((a, b) => (a.occurrence === b.occurrence ? (a.start || "") < (b.start || "") ? -1 : 1 : a.occurrence < b.occurrence ? -1 : 1));
}

export const agenda = (date) => occurrences(date, date);

/** Deadlines, exams and goal target dates coming up, nearest first. */
export function upcoming(days = 45, from = store.today()) {
  const to = addDays(from, days);
  const items = occurrences(from, to)
    .filter((e) => (e.kind === "deadline" || e.kind === "exam") && !e.done)
    .map((e) => ({ type: "event", id: e.id, title: e.title, date: e.occurrence, kind: e.kind, course: e.course, goalId: e.goalId, daysLeft: daysBetween(from, e.occurrence) }));
  for (const g of store.list("goals")) {
    if (g.archived || !g.targetDate || g.targetDate < from || g.targetDate > to) continue;
    if (items.some((i) => i.goalId === g.id && i.date === g.targetDate)) continue;
    items.push({ type: "goal", id: g.id, title: g.title, date: g.targetDate, kind: "goal", goalId: g.id, daysLeft: daysBetween(from, g.targetDate) });
  }
  return items.sort((a, b) => a.daysLeft - b.daysLeft);
}

// ------------------------------------------------------------------ iCalendar

function icsEscape(s) {
  return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function fold(line) {
  // Lines longer than 75 octets are folded (RFC 5545 3.1). Characters, not bytes, is close enough here.
  const parts = [];
  for (let i = 0; i < line.length; i += 73) parts.push((i ? " " : "") + line.slice(i, i + 73));
  return parts.join("\r\n");
}

const compact = (d) => d.replace(/-/g, "");
const stamp = () => nowIso().replace(/[-:]/g, "").replace(/\.\d+/, "");

/** Events and dated tasks as an .ics file any calendar app can import or subscribe to. */
export function toIcs({ includeTasks = true } = {}) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Keel//Keel//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Keel"];
  const push = (fields) => {
    lines.push("BEGIN:VEVENT");
    for (const f of fields) if (f) lines.push(fold(f));
    lines.push("END:VEVENT");
  };
  for (const e of store.list("events")) {
    const when = e.start
      ? [`DTSTART:${compact(e.date)}T${e.start.replace(":", "")}00`, `DTEND:${compact(e.date)}T${(e.end || e.start).replace(":", "")}00`]
      : [`DTSTART;VALUE=DATE:${compact(e.date)}`, `DTEND;VALUE=DATE:${compact(addDays(e.date, 1))}`];
    push([
      `UID:${e.id}@keel`,
      `DTSTAMP:${stamp()}`,
      ...when,
      `SUMMARY:${icsEscape(e.kind === "deadline" ? `Due: ${e.title}` : e.title)}`,
      e.location && `LOCATION:${icsEscape(e.location)}`,
      (e.notes || e.course) && `DESCRIPTION:${icsEscape([e.course, e.notes].filter(Boolean).join("\n"))}`,
      e.repeat === "weekly" && `RRULE:FREQ=WEEKLY${e.until ? `;UNTIL=${compact(e.until)}T235959` : ""}`,
      `CATEGORIES:${e.kind.toUpperCase()}`,
    ]);
  }
  if (includeTasks) {
    for (const t of store.list("tasks")) {
      if (!t.date || t.status === "done") continue;
      const when = t.time
        ? [`DTSTART:${compact(t.date)}T${t.time.replace(":", "")}00`, `DURATION:PT${Math.max(15, t.estimateMin || 30)}M`]
        : [`DTSTART;VALUE=DATE:${compact(t.date)}`, `DTEND;VALUE=DATE:${compact(addDays(t.date, 1))}`];
      push([`UID:${t.id}@keel`, `DTSTAMP:${stamp()}`, ...when, `SUMMARY:${icsEscape(`☐ ${t.title}`)}`, "CATEGORIES:TASK"]);
    }
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

function unescapeIcs(s) {
  return String(s || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

/** Parses VEVENTs from an .ics file into Keel event drafts. Times are taken as local wall-clock time. */
export function parseIcs(text) {
  const raw = String(text || "").replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const drafts = [];
  let cur = null;
  for (const line of raw.split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") {
      if (cur) drafts.push(cur);
      cur = null;
    } else if (cur) {
      const idx = line.indexOf(":");
      if (idx === -1) continue;
      const [name, ...params] = line.slice(0, idx).split(";");
      cur[name.toUpperCase()] = { value: line.slice(idx + 1), params: params.join(";") };
    }
  }
  const toLocal = (prop) => {
    if (!prop) return null;
    const v = prop.value.trim();
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
    if (!m) return null;
    if (m[7]) {
      // UTC: convert to this computer's local time.
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
      return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, time: d.toTimeString().slice(0, 5) };
    }
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : null };
  };
  return drafts
    .map((d) => {
      const s = toLocal(d.DTSTART);
      if (!s || !isDateKey(s.date)) return null;
      const e = toLocal(d.DTEND);
      const summary = unescapeIcs(d.SUMMARY?.value || "");
      const rrule = d.RRULE?.value || "";
      const until = /UNTIL=(\d{8})/.exec(rrule)?.[1];
      const cats = (d.CATEGORIES?.value || "").toLowerCase();
      const kind = /exam|ujian|uts|uas/i.test(summary) || cats.includes("exam") ? "exam" : /due|deadline|assignment|tugas|submit/i.test(summary) || cats.includes("deadline") ? "deadline" : cats.includes("class") ? "class" : "event";
      return {
        title: summary.replace(/^Due:\s*/i, ""),
        date: s.date,
        start: s.time,
        end: e && e.date === s.date ? e.time : null,
        location: unescapeIcs(d.LOCATION?.value || ""),
        notes: unescapeIcs(d.DESCRIPTION?.value || "").slice(0, 4000),
        kind,
        repeat: /FREQ=WEEKLY/.test(rrule) ? "weekly" : "none",
        until: until ? `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` : null,
        uid: d.UID?.value || null,
      };
    })
    .filter(Boolean);
}

/**
 * Adds or updates events from another source without duplicating them. Each draft carries a
 * stable `key` (an .ics UID, a BinusMaya id); matching events are updated in place.
 */
export function upsertEvents(drafts, { source, origin }) {
  let added = 0;
  let updated = 0;
  const byKey = new Map(store.list("events").filter((e) => e.source === source && e.ext?.key).map((e) => [e.ext.key, e]));
  for (const d of drafts) {
    const key = d.key || d.uid || `${d.title}|${d.date}|${d.start || ""}`;
    const { key: _k, uid: _u, ...fields } = d;
    const prev = byKey.get(key);
    if (prev) {
      const changed = ["title", "date", "start", "end", "kind", "location", "notes", "course", "url", "repeat", "until"].some((f) => (fields[f] ?? prev[f] ?? null) !== (prev[f] ?? null) && fields[f] !== undefined);
      if (changed) {
        store.update("events", prev.id, { ...fields, ext: { ...prev.ext, key } }, origin);
        updated++;
      }
    } else {
      const e = store.create("events", { ...fields, source, ext: { key } }, origin);
      byKey.set(key, e);
      added++;
    }
  }
  return { added, updated };
}
