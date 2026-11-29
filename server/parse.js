// Turns free-form writing ("draft chapter 3 2h #novel, gym at 6pm tomorrow") into tasks.
// Works offline; the AI planner is optional and builds on top of this.
import { addDays, parseKey, slugify } from "./util.js";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT_DAYS = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };

const BULLET_RE = /^\s*(?:[-*•+▪◦‣]\s+|\d{1,3}[.)]\s+)?(?:\[( |x|X)\]\s+)?/;
const LIST_ITEM_RE = /^\s*(?:[-*•+▪◦‣]\s+|\d{1,3}[.)]\s+|\[[ xX]\]\s+)/;

function stripMarkdown(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(^|\s)\*(\S.*?\S|\S)\*(?=\s|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/)[^)]+\)/g, "$1");
}

function cleanTitle(s) {
  let t = s
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, "")
    .trim();
  if (t && /^[a-z]/.test(t)) t = t[0].toUpperCase() + t.slice(1);
  return t;
}

function nextWeekday(todayKey, dow, forceNext) {
  const d = parseKey(todayKey);
  let diff = (dow - d.getDay() + 7) % 7;
  if (diff === 0 && forceNext) diff = 7;
  return addDays(todayKey, diff);
}

function to24h(h, m, ampm) {
  let hour = Number(h);
  const min = Number(m || 0);
  if (hour > 23 || min > 59) return null;
  const ap = ampm ? ampm.toLowerCase() : "";
  if (ap === "pm" && hour < 12) hour += 12;
  if (ap === "am" && hour === 12) hour = 0;
  if (!ap && hour >= 1 && hour <= 6) hour += 12; // "gym at 6" almost always means 6pm
  return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** Finds the goal a line belongs to: explicit #tag first, then keyword matches. */
export function matchGoal(text, goals) {
  const active = goals.filter((g) => !g.archived);
  const tags = [...text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{2,40})/gu)].map((m) => m[1]);
  for (const raw of tags) {
    const tag = slugify(raw).replace(/-/g, "");
    const hit =
      active.find((g) => g.tag === tag) ||
      active.find((g) => slugify(g.title).replace(/-/g, "").startsWith(tag)) ||
      active.find((g) => g.keywords?.includes(raw.toLowerCase())) ||
      (tag.length >= 3 ? active.find((g) => slugify(g.title).split("-").some((w) => w.startsWith(tag))) : null);
    if (hit) return { goal: hit, tag: raw };
  }
  const lower = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, " ")} `;
  let best = null;
  let bestScore = 0;
  for (const g of active) {
    let score = 0;
    for (const kw of g.keywords || []) {
      if (kw.length < 2) continue;
      if (lower.includes(` ${kw} `) || lower.includes(` ${kw}s `)) score += kw.includes(" ") ? 2 : 1;
    }
    if (g.kind === "goal") score += score ? 0.25 : 0; // prefer the more specific goal on ties
    if (score > bestScore) {
      best = g;
      bestScore = score;
    }
  }
  return best ? { goal: best, tag: null } : null;
}

/** Parses one line into a task draft. Returns null for blank lines and headings. */
export function parseLine(line, { goals = [], today, defaultDate } = {}) {
  let raw = String(line || "").trim();
  if (!raw) return null;
  if (/^#{1,6}\s/.test(raw)) return null; // markdown heading
  if (/^[^\s].{0,30}:$/.test(raw) && !/\d/.test(raw)) return null; // "Morning:" style label

  const bullet = raw.match(BULLET_RE);
  const done = bullet?.[1] ? bullet[1].toLowerCase() === "x" : false;
  raw = stripMarkdown(raw.replace(BULLET_RE, ""));

  let notes = "";
  const noteSplit = raw.split(/\s(?:--|\/\/)\s/);
  if (noteSplit.length > 1) {
    raw = noteSplit[0];
    notes = noteSplit.slice(1).join(" ").trim();
  }

  let text = ` ${raw} `;
  let estimateMin = null;
  let date = defaultDate === undefined ? today : defaultDate;
  let time = null;
  let priority = 0;

  // Length: "2h", "1.5 hours", "1h30", "1h 30m", "45m", "for 30 min", "(2h)", "~20m"
  text = text.replace(
    /[(\[]?\s*(?:~|≈|about\s+|for\s+)?\b(\d+(?:[.,]\d+)?)\s*(?:h|hrs?|hours?)(?:(\d{2})\b|\s*(\d{1,2})\s*(?:m|mins?|minutes?)\b)?\b\s*[)\]]?/i,
    (m, h, minsTight, minsSpaced) => {
      if (estimateMin !== null) return m;
      estimateMin = Math.round(Number(h.replace(",", ".")) * 60 + Number(minsTight || minsSpaced || 0));
      return " ";
    },
  );
  text = text.replace(/[(\[]?\s*(?:~|≈|about\s+|for\s+)?\b(\d{1,3})\s*(?:m|mins?|minutes?)\b\s*[)\]]?/i, (m, mins) => {
    if (estimateMin !== null) return m;
    estimateMin = Number(mins);
    return " ";
  });

  // Time: "at 6pm", "@ 14:30", "9:30am", "3pm"
  text = text.replace(/\s(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i, (m, h, mm, ap) => {
    const t = to24h(h, mm, ap);
    if (!t) return m;
    time = t;
    return " ";
  });
  if (!time) {
    text = text.replace(/\s(\d{1,2}):(\d{2})\s*(am|pm)?\b/i, (m, h, mm, ap) => {
      const t = to24h(h, mm, ap);
      if (!t) return m;
      time = t;
      return " ";
    });
  }
  if (!time) {
    text = text.replace(/\s(\d{1,2})\s*(am|pm)\b/i, (m, h, ap) => {
      const t = to24h(h, 0, ap);
      if (!t) return m;
      time = t;
      return " ";
    });
  }

  // Date: today / tomorrow / weekdays / next week / in N days / someday
  if (today) {
    text = text.replace(/\s(?:today|tonight|this evening|this morning)\b/i, () => {
      date = today;
      return " ";
    });
    text = text.replace(/\s(?:tomorrow|tmrw?|tomorow)\b/i, () => {
      date = addDays(today, 1);
      return " ";
    });
    text = text.replace(/\s(?:on\s+)?(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i, (m, next, day) => {
      date = nextWeekday(today, WEEKDAYS.indexOf(day.toLowerCase()), Boolean(next));
      return " ";
    });
    text = text.replace(/\s(?:on|next)\s+(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/i, (m, day) => {
      date = nextWeekday(today, SHORT_DAYS[day.toLowerCase()], /next/i.test(m));
      return " ";
    });
    text = text.replace(/\snext week\b/i, () => {
      date = addDays(today, 7);
      return " ";
    });
    text = text.replace(/\sin (\d{1,3}) days?\b/i, (m, n) => {
      date = addDays(today, Number(n));
      return " ";
    });
    text = text.replace(/\s(?:someday|some day|eventually)\b/i, () => {
      date = null;
      return " ";
    });
  }

  // Priority: "!!", "(urgent)", "asap"
  text = text.replace(/\s(!{1,3})(?=\s)/g, (m, bangs) => {
    priority = Math.max(priority, bangs.length);
    return " ";
  });
  text = text.replace(/([^\s!])(!{2,3})(?=\s)/g, (m, ch, bangs) => {
    priority = Math.max(priority, bangs.length);
    return ch;
  });
  text = text.replace(/\s\(?(urgent|asap|important)\)?(?=\s)/gi, () => {
    priority = Math.max(priority, 2);
    return " ";
  });

  const match = matchGoal(text, goals);
  if (match?.tag) text = text.replace(new RegExp(`(^|\\s)#${match.tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "i"), " ");

  const title = cleanTitle(text);
  if (!title) return null;
  return {
    title,
    notes,
    estimateMin,
    date,
    time,
    priority,
    goalId: match?.goal.id || null,
    status: done ? "done" : "todo",
  };
}

/**
 * Parses a block of writing into task drafts.
 * listItemsOnly: when importing an AI reply, only take bullet/numbered/checkbox lines if any exist.
 */
export function parseText(text, opts = {}) {
  let lines = String(text || "")
    .split(/\r?\n/)
    .flatMap((l) => (LIST_ITEM_RE.test(l) ? [l] : l.split(/;\s+/)))
    .map((l) => l.replace(/\t/g, " "))
    .filter((l) => l.trim());
  if (opts.listItemsOnly) {
    const items = lines.filter((l) => LIST_ITEM_RE.test(l));
    if (items.length) lines = items;
  }
  const out = [];
  for (const line of lines) {
    const t = parseLine(line, opts);
    if (t) out.push(t);
  }
  return out;
}
