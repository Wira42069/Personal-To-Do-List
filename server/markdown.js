// Markdown renderings shared by Obsidian, folder export, Google and the AI "context pack".
import * as store from "./store.js";
import { longDate, fmtMinutes, sanitizeFileName, addDays } from "./util.js";
import { agenda, upcoming } from "./calendar.js";

export const goalNoteName = (g) => sanitizeFileName(g.title, "Goal");

function feelingLine(v) {
  return v.feeling ? `*${v.feeling.replace(/\*/g, "")}*` : "";
}

/** "Draft chapter 3 — [[Write a novel]] (2h)". Obsidian-style links are optional. */
export function taskText(t, { wiki = false } = {}) {
  const g = t.goalId ? store.get("goals", t.goalId) : null;
  const goal = g ? ` — ${wiki ? `[[${goalNoteName(g)}]]` : g.title}` : "";
  const est = t.estimateMin ? ` (${fmtMinutes(t.estimateMin)})` : "";
  return `${t.time ? `${t.time} ` : ""}${t.title}${goal}${est}`;
}

export function checklist(tasks, opts = {}) {
  return tasks.map((t) => `- [${t.status === "done" ? "x" : " "}] ${taskText(t, opts)}`).join("\n");
}

export function northStarOfDay(date) {
  const vs = store.visions();
  if (!vs.length) return null;
  // Rotate one long-term desire per day so each gets a turn at the top.
  const n = Math.floor(new Date(`${date}T12:00:00`).getTime() / 86400000);
  return vs[n % vs.length];
}

export function reflectionMarkdown(day) {
  const r = day.reflection || {};
  const parts = [];
  if (r.wins) parts.push(`**What went well:** ${r.wins}`);
  if (r.pulls) parts.push(`**What pulled me away:** ${r.pulls}`);
  if (r.tomorrow) parts.push(`**Tomorrow's first step:** ${r.tomorrow}`);
  if (r.text) parts.push(r.text);
  if (day.summary) parts.push(`> ${day.summary.replace(/\n+/g, "\n> ")}`);
  return parts.join("\n\n");
}

/** The body of a day, used inside the Obsidian daily-note section and in exported files. */
export function dayBody(date, { wiki = false, ids = null } = {}) {
  const day = store.getDay(date);
  const tasks = store.tasksForDay(date);
  const out = [];
  if (day.intention) out.push(`**Today I want to feel:** ${day.intention}`);
  if (day.anchor) out.push(day.anchor);
  const one = day.oneThingId ? store.get("tasks", day.oneThingId) : null;
  if (one) out.push(`**One thing:** ${one.title}${one.firstStep ? ` (start with: ${one.firstStep})` : ""}`);
  const sched = agenda(date);
  if (sched.length) {
    out.push(`**Schedule:** ${sched.map((e) => `${e.start ? `${e.start} ` : ""}${e.title}${e.location ? ` (${e.location})` : ""}`).join(" · ")}`);
  }
  const due = upcoming(14, date).slice(0, 4);
  if (due.length) out.push(`**Coming up:** ${due.map((u) => `${u.title} (${u.daysLeft === 0 ? "today" : `${u.daysLeft}d`})`).join(" · ")}`);
  if (tasks.length) {
    out.push(
      tasks
        .map((t) => `- [${t.status === "done" ? "x" : " "}] ${taskText(t, { wiki })}${ids ? ` %%keel:${t.id}%%` : ""}`)
        .join("\n"),
    );
  } else {
    out.push("*Nothing planned yet.*");
  }
  const focusMin = store.list("focus").filter((f) => store.dayOf(f.startedAt) === date).reduce((a, f) => a + (f.minutes || 0), 0);
  const pulls = store.list("pulls").filter((p) => store.dayOf(p.at) === date);
  const stats = [];
  if (focusMin) stats.push(`${fmtMinutes(focusMin)} of focus`);
  if (pulls.length) stats.push(`${pulls.length} pull${pulls.length === 1 ? "" : "s"} noticed, ${pulls.filter((p) => p.outcome && p.outcome !== "allowed").length} ridden out`);
  if (stats.length) out.push(`*${stats.join(", ")}*`);
  const refl = reflectionMarkdown(day);
  if (refl) out.push(`### Reflection\n\n${refl}`);
  return out.join("\n\n");
}

export function dayDocument(date) {
  return `# ${longDate(date)}\n\n${dayBody(date)}\n`;
}

export function goalStats(goalId, days = 7) {
  const end = store.today();
  const start = addDays(end, -(days - 1));
  const ids = new Set([goalId, ...store.list("goals").filter((g) => g.parentId === goalId).map((g) => g.id)]);
  const inRange = (iso) => {
    if (!iso) return false;
    const k = store.dayOf(iso);
    return k >= start && k <= end;
  };
  const tasksDone = store.list("tasks").filter((t) => ids.has(t.goalId) && t.status === "done" && inRange(t.completedAt)).length;
  const focusMin = store.list("focus").filter((f) => ids.has(f.goalId) && inRange(f.startedAt)).reduce((a, f) => a + (f.minutes || 0), 0);
  return { tasksDone, focusMin };
}

export function visionMarkdown(v, { wiki = false } = {}) {
  const goals = store.list("goals").filter((g) => g.kind === "goal" && g.parentId === v.id && !g.archived);
  const s = goalStats(v.id);
  const lines = [];
  if (v.why) lines.push(`**Why it matters:** ${v.why}`);
  if (v.feeling) lines.push(`**How it will feel:** ${feelingLine(v)}`);
  if (v.processFeeling) lines.push(`**How the work feels:** ${v.processFeeling}`);
  if (goals.length) {
    lines.push(
      `**Goals:**\n${goals
        .map((g) => `- ${wiki ? `[[${goalNoteName(g)}]]` : g.title}${g.targetDate ? ` (by ${g.targetDate})` : ""}`)
        .join("\n")}`,
    );
  }
  lines.push(`**Last 7 days:** ${s.tasksDone} task${s.tasksDone === 1 ? "" : "s"} done${s.focusMin ? `, ${fmtMinutes(s.focusMin)} of focus` : ""}.`);
  return lines.join("\n\n");
}

export function northStarDocument({ wiki = false } = {}) {
  const vs = store.visions();
  const temptations = store.list("temptations");
  const parts = [`# North Star`, `*What I really want, kept by Keel. Updated ${longDate(store.today())}.*`];
  if (!vs.length) parts.push("*No long-term desires written yet.*");
  for (const v of vs) parts.push(`## ${v.title}\n\n${visionMarkdown(v, { wiki })}`);
  if (temptations.length) {
    parts.push(
      `## Short-term pulls and what I want instead\n\n${temptations
        .map((t) => {
          const v = t.visionId ? store.get("goals", t.visionId) : null;
          return `- **${t.pull}**${v ? `: I'd rather ${wiki ? `[[${goalNoteName(v)}]]` : v.title.charAt(0).toLowerCase() + v.title.slice(1)}` : ""}${t.instead ? `. Instead: ${t.instead}` : ""}`;
        })
        .join("\n")}`,
    );
  }
  return `${parts.join("\n\n")}\n`;
}

/** Notion-like page blocks to Markdown. */
export function pageMarkdown(page) {
  let n = 0;
  const lines = [`# ${page.icon ? `${page.icon} ` : ""}${page.title || "Untitled"}`, ""];
  for (const b of page.blocks || []) {
    const pad = "  ".repeat(b.indent || 0);
    if (b.type !== "number") n = 0;
    switch (b.type) {
      case "h1": lines.push(`## ${b.text}`); break;
      case "h2": lines.push(`### ${b.text}`); break;
      case "h3": lines.push(`#### ${b.text}`); break;
      case "todo": lines.push(`${pad}- [${b.checked ? "x" : " "}] ${b.text}`); break;
      case "bullet": lines.push(`${pad}- ${b.text}`); break;
      case "number": lines.push(`${pad}${(n += 1)}. ${b.text}`); break;
      case "quote": lines.push(`> ${b.text}`); break;
      case "callout": lines.push(`> [!note]\n> ${b.text}`); break;
      case "divider": lines.push("---"); break;
      case "toggle": lines.push(`- ${b.text}`); break;
      default: lines.push(b.text ? `${pad}${b.text}` : "");
    }
  }
  return `${lines.join("\n")}\n`;
}

/** A self-contained briefing to paste into Claude, ChatGPT or Gemini. */
export function contextPack(date = store.today()) {
  const tasks = store.tasksForDay(date);
  const carry = store.carryover(date, 7).slice(0, 10);
  const day = store.getDay(date);
  const name = store.settings().name;
  const parts = [
    `# ${name ? `${name}'s` : "My"} context from Keel, ${longDate(date)}`,
    `## What I want long-term`,
    store.visions().length
      ? store
          .visions()
          .map((v) => `### ${v.title}\n${visionMarkdown(v)}`)
          .join("\n\n")
      : "*I haven't written my long-term desires down yet.*",
    `## Today${day.intention ? ` (I want to feel ${day.intention})` : ""}`,
    tasks.length ? checklist(tasks) : "*Nothing planned yet.*",
  ];
  if (carry.length) parts.push(`## Unfinished from recent days\n${checklist(carry)}`);
  parts.push(
    `## How to help me`,
    `Keep my long-term desires in mind when you help with today. If you suggest tasks or a plan, write them as a Markdown checklist (\`- [ ] task\`) with a length like "45m" where useful, so I can paste it straight back into Keel.`,
  );
  return `${parts.join("\n\n")}\n`;
}
