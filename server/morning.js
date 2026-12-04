// The morning brief: everything needed to start the day without deciding from scratch.
import * as store from "./store.js";
import * as calendar from "./calendar.js";
import { guessArea } from "./library.js";
import { addDays } from "./util.js";

/** Ranks open work for "the one thing": critical first, then what feeds the nearest deadline. */
export function oneThingCandidates(date = store.today()) {
  const upcoming = calendar.upcoming(30, date);
  const deadlineGoal = new Map(upcoming.filter((u) => u.goalId).map((u) => [u.goalId, u.daysLeft]));
  const goals = store.list("goals");
  const daysLeftFor = (t) => {
    if (!t.goalId) return null;
    const g = goals.find((x) => x.id === t.goalId);
    const ids = [t.goalId, g?.parentId].filter(Boolean);
    const hits = ids.map((id) => deadlineGoal.get(id)).filter((n) => n !== undefined);
    return hits.length ? Math.min(...hits) : null;
  };
  const open = store.list("tasks").filter((t) => t.status !== "done" && t.date && t.date <= date && t.date >= addDays(date, -14));
  return open
    .map((t) => {
      const left = daysLeftFor(t);
      let score = (t.priority || 0) * 10;
      if (t.date === date) score += 6;
      if (t.status === "doing") score += 5;
      if (left !== null) score += Math.max(0, 30 - left) / 2;
      if ((t.estimateMin || 0) >= 45) score += 3; // deep work deserves the morning
      if (t.firstStep) score += 1;
      return { id: t.id, title: t.title, date: t.date, priority: t.priority, estimateMin: t.estimateMin, firstStep: t.firstStep, goalId: t.goalId, daysLeft: left, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}

export function brief(date = store.today()) {
  const day = store.getDay(date);
  const yesterday = store.getDay(addDays(date, -1));
  const tasks = store.tasksForDay(date);
  const ideas = store.list("ideas").filter((i) => i.status === "open" || i.status === "doing");
  const weekStart = addDays(date, -6);
  const deepWeek = store
    .list("focus")
    .filter((f) => store.dayOf(f.startedAt) >= weekStart)
    .reduce((a, f) => a + (f.minutes || 0), 0);
  const launchedDays = Object.entries(store.list("days") || {}).length;
  let streak = 0;
  for (let d = addDays(date, -1); streak < 60; d = addDays(d, -1)) {
    if (store.getDay(d).launchedAt) streak++;
    else break;
  }
  return {
    date,
    launchedAt: day.launchedAt,
    oneThingId: day.oneThingId,
    intention: day.intention,
    yesterdaysNote: yesterday.reflection?.tomorrow || "",
    schedule: calendar.agenda(date).map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, kind: e.kind, location: e.location, course: e.course })),
    upcoming: calendar.upcoming(30, date).slice(0, 6),
    tasks: { open: tasks.filter((t) => t.status !== "done").length, done: tasks.filter((t) => t.status === "done").length },
    carryover: store.carryover(date, 7).length,
    candidates: oneThingCandidates(date),
    inbox: {
      unsorted: ideas.filter((i) => i.horizon === "inbox").length,
      today: ideas.filter((i) => i.horizon === "today").map((i) => ({ id: i.id, text: i.text, area: i.area })),
      week: ideas.filter((i) => i.horizon === "week").length,
    },
    deepWorkWeekMin: deepWeek,
    launchStreak: streak,
    launchedDays,
  };
}

/** Plain-text version for MCP clients and the Obsidian daily note. */
export function briefText(date = store.today()) {
  const b = brief(date);
  const lines = [`Morning brief for ${date}`];
  if (b.yesterdaysNote) lines.push(`Yesterday you said the first step today is: ${b.yesterdaysNote}`);
  if (b.schedule.length) lines.push("", "Schedule:", ...b.schedule.map((e) => `- ${e.start ? `${e.start}${e.end ? `–${e.end}` : ""} ` : ""}${e.title}${e.location ? ` (${e.location})` : ""}`));
  if (b.upcoming.length) lines.push("", "Coming up:", ...b.upcoming.map((u) => `- ${u.title}: ${u.daysLeft === 0 ? "today" : `${u.daysLeft} day${u.daysLeft === 1 ? "" : "s"} left`} (${u.date})`));
  if (b.candidates.length) {
    const one = b.oneThingId ? b.candidates.find((c) => c.id === b.oneThingId) || b.candidates[0] : b.candidates[0];
    lines.push("", `Suggested one thing: ${one.title}${one.firstStep ? ` (start with: ${one.firstStep})` : ""}  id=${one.id}`);
    const rest = b.candidates.filter((c) => c.id !== one.id).slice(0, 4);
    if (rest.length) lines.push("Also open:", ...rest.map((c) => `- ${c.title}  id=${c.id}`));
  } else lines.push("", "No tasks yet today.");
  if (b.inbox.today.length) lines.push("", "Ideas marked for today:", ...b.inbox.today.map((i) => `- ${i.text}`));
  if (b.inbox.unsorted) lines.push(`${b.inbox.unsorted} idea${b.inbox.unsorted === 1 ? "" : "s"} waiting in the inbox.`);
  lines.push(`Deep work in the last 7 days: ${Math.round(b.deepWorkWeekMin / 6) / 10}h.`);
  return lines.join("\n");
}

/** Light guesses for quick capture: which area and what kind of thing an idea is. */
export function classifyIdea(text) {
  const t = String(text || "");
  const kind = /\?$/.test(t.trim())
    ? "question"
    : /^(read|watch|listen|book|course|article|video|podcast)\b|https?:\/\//i.test(t)
      ? "resource"
      : /^(buy|call|email|pay|book|fix|return|pick up|send)\b/i.test(t)
        ? "errand"
        : /\b(learn|get into|explore|try|interested in|look into)\b/i.test(t)
          ? "interest"
          : "idea";
  return { kind, area: guessArea(t) };
}
