#!/usr/bin/env node
// Keel as an MCP server (stdio), for Claude Desktop, Claude Code, Antigravity CLI, Codex and any MCP client.
// If Keel isn't already running, this process starts it, so the web app is available too.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { DEFAULT_PORT, VERSION, ROOT, fmtMinutes } from "./util.js";

// stdout belongs to the protocol; everything else goes to stderr.
console.log = (...a) => console.error(...a);
const log = (...a) => console.error("[keel-mcp]", ...a);

const PORT = Number(process.env.KEEL_PORT) || DEFAULT_PORT;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = process.env.KEEL_DATA_DIR ? path.resolve(process.env.KEEL_DATA_DIR) : path.join(ROOT, "data");
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

let ready = null;
async function ensureServer() {
  if (ready) return ready;
  ready = (async () => {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return "external";
    } catch { /* not running */ }
    const { startServer } = await import("./index.js");
    try {
      await startServer({ log });
      return "embedded";
    } catch (err) {
      if (err.code === "EADDRINUSE") return "external";
      throw err;
    }
  })();
  return ready;
}

function token() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, "secrets.json"), "utf8")).apiToken || "";
  } catch {
    return "";
  }
}

async function api(method, p, body) {
  await ensureServer();
  const res = await fetch(BASE + p, {
    method,
    headers: { "Content-Type": "application/json", "X-Keel-Client": "mcp", Authorization: `Bearer ${token()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const isJson = (res.headers.get("content-type") || "").includes("json");
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) throw new Error((isJson && data.error) || res.statusText);
  return data;
}

// ------------------------------------------------------------------ formatting

const box = (t) => (t.status === "done" ? "[x]" : t.status === "doing" ? "[~]" : "[ ]");

function taskLine(t, goals) {
  const g = t.goalId ? goals.get(t.goalId) : null;
  const bits = [t.time, t.estimateMin ? fmtMinutes(t.estimateMin) : null, g ? `serves: ${g.title}` : null].filter(Boolean);
  return `${box(t)} ${t.title}${bits.length ? ` (${bits.join("; ")})` : ""}  id=${t.id}`;
}

async function goalMap() {
  const { goals } = await api("GET", "/api/goals");
  return new Map(goals.map((g) => [g.id, g]));
}

function text(t, extra = {}) {
  return { content: [{ type: "text", text: t }], ...extra };
}

// ------------------------------------------------------------------ tools

const TOOLS = [
  {
    name: "keel_get_today",
    title: "Get today's plan",
    description:
      "Get the user's plan for a day from Keel, their personal to-do list: the long-term desire featured that day, their intention, every task (status, time, length, which long-term desire it serves, id) and unfinished tasks from recent days.",
    inputSchema: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD. Defaults to today." } } },
    annotations: { readOnlyHint: true },
    async run({ date }) {
      const v = await api("GET", `/api/today${date ? `?date=${encodeURIComponent(date)}` : ""}`);
      const goals = await goalMap();
      const lines = [`Plan for ${v.date}`];
      if (v.northStar) lines.push(`North Star today: ${v.northStar.title}${v.northStar.feeling ? ` (how it will feel: ${v.northStar.feeling})` : ""}`);
      if (v.day.intention) lines.push(`Intention: ${v.day.intention}`);
      if (v.day.anchor) lines.push(`Anchor: ${v.day.anchor}`);
      lines.push("", v.tasks.length ? v.tasks.map((t) => taskLine(t, goals)).join("\n") : "No tasks planned yet.");
      if (v.carryover.length) lines.push("", "Unfinished from recent days:", ...v.carryover.map((t) => `[ ] ${t.title} (from ${t.date})  id=${t.id}`));
      return text(lines.join("\n"), { structuredContent: v });
    },
  },
  {
    name: "keel_add_tasks",
    title: "Add tasks",
    description:
      "Add tasks to Keel. Write each task the way a person would: it may include a length (45m, 2h), a time (at 3pm), a day (tomorrow, friday, next week) and a #tag naming a long-term desire. Keel links tasks to the user's long-term desires automatically and syncs them to Obsidian, Notion, Google Docs and their other apps.",
    inputSchema: {
      type: "object",
      properties: {
        tasks: { type: "array", items: { type: "string" }, description: "One task per item." },
        date: { type: "string", description: "YYYY-MM-DD for tasks without a day of their own. Defaults to today." },
      },
      required: ["tasks"],
    },
    async run({ tasks, date }) {
      const out = await api("POST", "/api/capture", { tasks, date });
      const goals = await goalMap();
      return text(`Added ${out.tasks.length} task${out.tasks.length === 1 ? "" : "s"}:\n${out.tasks.map((t) => `${taskLine(t, goals)}${t.date !== (date || t.date) ? ` on ${t.date}` : ""}`).join("\n")}`);
    },
  },
  {
    name: "keel_plan_day",
    title: "Plan the day",
    description:
      "Record the user's plan for today from free-form writing (a brain dump). Keel turns it into tasks linked to their long-term desires, saves it as the day's plan, and syncs it everywhere. Set use_ai to let Keel's configured AI planner do the breakdown; otherwise Keel's offline parser splits it line by line.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "What the user wants to do today, one thing per line works best." },
        intention: { type: "string", description: "How the user wants to feel today, in a few words." },
        use_ai: { type: "boolean", description: "Use the AI planner configured in Keel (default false)." },
      },
      required: ["text"],
    },
    async run({ text: t, intention, use_ai }) {
      const out = await api("POST", "/api/plan", { text: t, intention, useAi: Boolean(use_ai) });
      const goals = await goalMap();
      return text(
        [`Planned ${out.tasks.length} task${out.tasks.length === 1 ? "" : "s"} for ${out.day ? "today" : "the day"}:`, ...out.tasks.map((x) => taskLine(x, goals)), out.day?.anchor ? `\n${out.day.anchor}` : ""].join("\n"),
      );
    },
  },
  {
    name: "keel_complete_task",
    title: "Complete a task",
    description: "Mark a Keel task done (or not done). Identify it by id, or by part of its title among today's tasks.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string", description: "Part of the task's title, matched against today's tasks." },
        done: { type: "boolean", description: "false re-opens the task. Defaults to true." },
      },
    },
    async run({ id, title, done = true }) {
      let taskId = id;
      if (!taskId && title) {
        const v = await api("GET", "/api/today");
        const needle = title.toLowerCase();
        const hits = [...v.tasks, ...v.carryover].filter((t) => t.title.toLowerCase().includes(needle));
        if (!hits.length) return text(`No task matching "${title}" today.`, { isError: true });
        if (hits.length > 1) return text(`Several tasks match "${title}":\n${hits.map((t) => `${t.title}  id=${t.id}`).join("\n")}\nCall again with an id.`, { isError: true });
        taskId = hits[0].id;
      }
      if (!taskId) return text("Give an id or part of a title.", { isError: true });
      const t = await api("POST", `/api/tasks/${encodeURIComponent(taskId)}/complete`, { done });
      return text(`${done ? "Done" : "Reopened"}: ${t.title}`);
    },
  },
  {
    name: "keel_update_task",
    title: "Update a task",
    description: "Change a Keel task: rename it, move it to another day, add notes, set its length, link it to a long-term desire or goal, or set its status.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        date: { type: ["string", "null"], description: "YYYY-MM-DD, or null for someday." },
        time: { type: ["string", "null"], description: "HH:MM (24-hour) or null." },
        notes: { type: "string" },
        estimate_minutes: { type: ["integer", "null"] },
        goal_id: { type: ["string", "null"], description: "Id from keel_get_north_star." },
        status: { type: "string", enum: ["todo", "doing", "done"] },
      },
      required: ["id"],
    },
    async run({ id, estimate_minutes, goal_id, ...rest }) {
      const patch = { ...rest };
      if (estimate_minutes !== undefined) patch.estimateMin = estimate_minutes;
      if (goal_id !== undefined) patch.goalId = goal_id;
      const t = await api("PATCH", `/api/tasks/${encodeURIComponent(id)}`, patch);
      return text(`Updated: ${t.title} (${t.date || "someday"}, ${t.status})`);
    },
  },
  {
    name: "keel_get_north_star",
    title: "Get long-term desires",
    description:
      "Get the user's long-term desires and goals from Keel (their North Star): what they want, why it matters, how achieving it will feel, how the work feels, the short-term pulls they're steering away from, and their progress over the last 7 days. Use this to connect any plan or advice to what they really want.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    async run() {
      const [{ goals }, week, state] = await Promise.all([api("GET", "/api/goals"), api("GET", "/api/week"), api("GET", "/api/state")]);
      const active = goals.filter((g) => !g.archived);
      if (!active.length) return text("The user hasn't written any long-term desires in Keel yet. You could help them name one, then add it with keel_add_goal.");
      const lines = [];
      for (const v of active.filter((g) => g.kind === "vision")) {
        const w = week.byVision.find((r) => r.visionId === v.id);
        lines.push(`## ${v.title}  (id=${v.id})`);
        if (v.why) lines.push(`Why it matters: ${v.why}`);
        if (v.feeling) lines.push(`How it will feel: ${v.feeling}`);
        if (v.processFeeling) lines.push(`How the work feels: ${v.processFeeling}`);
        for (const g of active.filter((x) => x.parentId === v.id)) lines.push(`- Goal: ${g.title}${g.targetDate ? ` (by ${g.targetDate})` : ""}  id=${g.id}`);
        lines.push(`Last 7 days: ${w?.tasksDone || 0} task${(w?.tasksDone || 0) === 1 ? "" : "s"} done, ${fmtMinutes(w?.focusMin || 0) || "0m"} of focus`, "");
      }
      const loose = active.filter((g) => g.kind === "goal" && !g.parentId);
      if (loose.length) lines.push("## Other goals", ...loose.map((g) => `- ${g.title}  id=${g.id}`), "");
      if (state.temptations?.length) {
        lines.push("## Short-term pulls they're steering away from");
        for (const t of state.temptations) lines.push(`- ${t.pull}${t.instead ? ` (better alternative: ${t.instead})` : ""}`);
      }
      return text(lines.join("\n").trim());
    },
  },
  {
    name: "keel_add_goal",
    title: "Add a long-term desire or goal",
    description:
      "Add to the user's North Star in Keel. kind 'vision' is a long-term desire (years); kind 'goal' is a concrete milestone, usually under a vision via parent_id. Ask the user for 'feeling' (how achieving it will feel) since Keel uses it to keep them motivated.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["vision", "goal"] },
        title: { type: "string" },
        why: { type: "string" },
        feeling: { type: "string", description: "How achieving it will feel, in the user's words." },
        process_feeling: { type: "string", description: "How doing the work feels at its best." },
        parent_id: { type: "string", description: "For a goal: the id of the long-term desire it serves." },
        keywords: { type: "array", items: { type: "string" }, description: "Words that mark related tasks, for automatic linking." },
        target_date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["kind", "title"],
    },
    async run({ process_feeling, parent_id, target_date, ...rest }) {
      const g = await api("POST", "/api/goals", { ...rest, processFeeling: process_feeling, parentId: parent_id, targetDate: target_date });
      return text(`Added ${g.kind === "vision" ? "long-term desire" : "goal"}: ${g.title}  id=${g.id}`);
    },
  },
  {
    name: "keel_log_pull",
    title: "Log a short-term pull",
    description:
      "Use when the user feels pulled toward a short-term desire (scrolling, gaming, snacking, procrastinating). Logs it in Keel without judgment and returns the long-term desire it competes with, how achieving that will feel, a better alternative if they've written one, and what they were working on, so you can help them refocus.",
    inputSchema: {
      type: "object",
      properties: {
        what: { type: "string", description: "What's pulling at them, in a few words." },
        intensity: { type: "integer", minimum: 1, maximum: 5 },
        outcome: { type: "string", enum: ["rode", "allowed", "break"], description: "If already decided: rode = let it pass, break = took a deliberate break, allowed = gave in mindfully." },
      },
      required: ["what"],
    },
    async run({ what, intensity, outcome }) {
      const state = await api("GET", "/api/state");
      const needle = what.toLowerCase();
      const map = (state.temptations || []).find((t) => needle.includes(t.pull.toLowerCase()) || t.pull.toLowerCase().includes(needle));
      const visions = state.goals.filter((g) => g.kind === "vision" && !g.archived);
      const vision = (map?.visionId && state.goals.find((g) => g.id === map.visionId)) || visions[Math.floor(Date.now() / 3.6e6) % Math.max(1, visions.length)];
      const pull = await api("POST", "/api/pulls", { text: what, intensity, outcome, visionId: vision?.id });
      const today = await api("GET", "/api/today");
      const current = today.tasks.find((t) => t.status === "doing") || today.tasks.find((t) => t.status !== "done");
      const week = await api("GET", "/api/week");
      const lines = [`Logged the pull: ${pull.text}.`];
      if (vision) {
        lines.push(`What they really want: ${vision.title}.`);
        if (vision.feeling) lines.push(`How it will feel: ${vision.feeling}`);
        if (vision.processFeeling) lines.push(`How the work feels: ${vision.processFeeling}`);
      }
      if (map?.instead) lines.push(`Their better alternative: ${map.instead}`);
      if (current) lines.push(`They were working on: ${current.title}`);
      lines.push(`Pulls ridden out this week: ${week.pulls.rode} of ${week.pulls.total}.`);
      lines.push("Respond briefly and without judgment: acknowledge the pull, use their own words about the feeling, and suggest one tiny next step.");
      return text(lines.join("\n"));
    },
  },
  {
    name: "keel_week_review",
    title: "Review the week",
    description: "Summarize the last 7 days from Keel: tasks done and focus time per long-term desire, plus how many short-term pulls they rode out and the most common ones.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    async run() {
      const w = await api("GET", "/api/week");
      const lines = [`Week ${w.from} to ${w.to}`];
      for (const r of w.byVision) lines.push(`- ${r.title}: ${r.tasksDone} task${r.tasksDone === 1 ? "" : "s"} done, ${fmtMinutes(r.focusMin) || "0m"} of focus`);
      lines.push(`Short-term pulls: ${w.pulls.total} noticed, ${w.pulls.rode} ridden out, ${w.pulls.allowed} allowed.`);
      if (w.pulls.common.length) lines.push(`Most common: ${w.pulls.common.map((c) => `${c.text} (${c.count})`).join(", ")}`);
      return text(lines.join("\n"), { structuredContent: w });
    },
  },
  {
    name: "keel_save_reflection",
    title: "Save an evening reflection",
    description: "Save the user's end-of-day reflection in Keel. It goes to their journal and their Obsidian daily note.",
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD, defaults to today." },
        wins: { type: "string", description: "What went well." },
        pulls: { type: "string", description: "What pulled them away." },
        tomorrow: { type: "string", description: "Tomorrow's first step." },
        feeling: { type: "integer", minimum: 1, maximum: 5, description: "How the day felt, 1 to 5." },
      },
    },
    async run({ date, ...reflection }) {
      const d = date || (await api("GET", "/api/health")).today;
      await api("PUT", `/api/days/${d}`, { reflection });
      return text(`Saved the reflection for ${d}.`);
    },
  },
  {
    name: "keel_search",
    title: "Search Keel",
    description: "Search the user's Keel tasks, pages and goals by text.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    annotations: { readOnlyHint: true },
    async run({ query }) {
      const r = await api("GET", `/api/search?q=${encodeURIComponent(query)}`);
      const lines = [];
      if (r.goals.length) lines.push("Goals:", ...r.goals.map((g) => `- ${g.title}  id=${g.id}`));
      if (r.tasks.length) lines.push("Tasks:", ...r.tasks.slice(0, 25).map((t) => `${box(t)} ${t.title} (${t.date || "someday"})  id=${t.id}`));
      if (r.pages.length) lines.push("Pages:", ...r.pages.map((p) => `- ${p.title || "Untitled"}  id=${p.id}`));
      return text(lines.length ? lines.join("\n") : `Nothing in Keel matches "${query}".`);
    },
  },
  {
    name: "keel_morning_brief",
    title: "Morning brief",
    description:
      "Start the day or answer 'what should I do now?'. Returns today's schedule (classes, events), the nearest deadlines and exams with days left, a suggested 'one thing' for the first deep-work block (with its first step and id), other open tasks, ideas marked for today and how much is waiting in the inbox.",
    inputSchema: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD. Defaults to today." } } },
    annotations: { readOnlyHint: true },
    async run({ date }) {
      const t = await api("GET", `/api/morning/text${date ? `?date=${encodeURIComponent(date)}` : ""}`);
      return text(t);
    },
  },
  {
    name: "keel_set_one_thing",
    title: "Set today's one thing",
    description:
      "Commit to the one task for today's first deep-work block, with a tiny physical first step. Keel's Today page then leads with it and its Start button opens a focus timer. Use an id from keel_morning_brief or keel_get_today.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string" },
        first_step: { type: "string", description: "Something they can start in under two minutes, e.g. 'open the notebook and run the first cell'." },
      },
      required: ["task_id"],
    },
    async run({ task_id, first_step }) {
      const out = await api("POST", "/api/morning/launch", { taskId: task_id, firstStep: first_step });
      return text(`Today's one thing: ${out.task?.title}${out.task?.firstStep ? ` (first step: ${out.task.firstStep})` : ""}. It's at the top of Keel's Today page.`);
    },
  },
  {
    name: "keel_capture_idea",
    title: "Capture an idea",
    description:
      "Put a random idea, interest, thing to try, book or course to look at, question or someday pursuit into Keel's inbox, so it's out of their head without becoming today's work. Keel guesses the life area. Set horizon if they said when (today, week, month, someday).",
    inputSchema: {
      type: "object",
      properties: {
        ideas: { type: "array", items: { type: "string" }, description: "One idea per item." },
        horizon: { type: "string", enum: ["inbox", "today", "week", "month", "someday"] },
        area: { type: "string", description: "study, career, mind, social, body, systems or life. Usually leave it to Keel." },
        notes: { type: "string" },
      },
      required: ["ideas"],
    },
    async run({ ideas, horizon, area, notes }) {
      const out = await api("POST", "/api/ideas", { lines: ideas, horizon, area, notes });
      return text(`Captured ${out.ideas.length}:\n${out.ideas.map((i) => `- ${i.text} [${i.horizon}${i.area ? `, ${i.area}` : ""}]  id=${i.id}`).join("\n")}`);
    },
  },
  {
    name: "keel_inbox",
    title: "Read the inbox",
    description: "List the user's captured ideas, interests and pursuits, grouped by horizon (inbox = unsorted, today, week, month, someday), with life area and id. Use for weekly planning.",
    inputSchema: { type: "object", properties: { include_done: { type: "boolean" } } },
    annotations: { readOnlyHint: true },
    async run({ include_done }) {
      const [{ ideas }, state] = await Promise.all([api("GET", "/api/ideas"), api("GET", "/api/state")]);
      const areas = new Map((state.settings.areas || []).map((a) => [a.key, a.label]));
      const live = ideas.filter((i) => include_done || i.status === "open" || i.status === "doing");
      if (!live.length) return text("The inbox is empty.");
      const lines = [];
      for (const h of ["inbox", "today", "week", "month", "someday"]) {
        const group = live.filter((i) => i.horizon === h);
        if (!group.length) continue;
        lines.push(`## ${h === "inbox" ? "Unsorted" : h}`);
        for (const i of group) lines.push(`- ${i.text} (${i.kind}${i.area ? `, ${areas.get(i.area) || i.area}` : ""}${i.status !== "open" ? `, ${i.status}` : ""})  id=${i.id}`);
        lines.push("");
      }
      return text(lines.join("\n").trim());
    },
  },
  {
    name: "keel_update_idea",
    title: "Update an idea",
    description: "Move an inbox idea to another horizon, change its area, mark it done or dropped, or turn it into a task on a day (to_task_date).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        horizon: { type: "string", enum: ["inbox", "today", "week", "month", "someday"] },
        area: { type: ["string", "null"] },
        status: { type: "string", enum: ["open", "doing", "done", "dropped"] },
        text: { type: "string" },
        notes: { type: "string" },
        to_task_date: { type: "string", description: "YYYY-MM-DD: create a task from this idea on that day." },
      },
      required: ["id"],
    },
    async run({ id, to_task_date, ...patch }) {
      if (Object.keys(patch).length) await api("PATCH", `/api/ideas/${encodeURIComponent(id)}`, patch);
      if (to_task_date) {
        const out = await api("POST", `/api/ideas/${encodeURIComponent(id)}/task`, { date: to_task_date });
        return text(`Made it a task on ${out.task.date}: ${out.task.title}  id=${out.task.id}`);
      }
      return text("Updated.");
    },
  },
  {
    name: "keel_add_event",
    title: "Add a calendar event",
    description: "Add a class, exam, deadline, meeting or reminder to Keel's calendar. Deadlines and exams show up in the morning brief with days left.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        start: { type: "string", description: "HH:MM 24-hour (optional; for a deadline, the time it's due)" },
        end: { type: "string", description: "HH:MM 24-hour (optional)" },
        kind: { type: "string", enum: ["event", "class", "deadline", "exam", "reminder"] },
        course: { type: "string" },
        location: { type: "string" },
        notes: { type: "string" },
        weekly_until: { type: "string", description: "YYYY-MM-DD: repeat weekly until this date." },
      },
      required: ["title", "date"],
    },
    async run({ weekly_until, ...e }) {
      const ev = await api("POST", "/api/calendar/events", { ...e, ...(weekly_until ? { repeat: "weekly", until: weekly_until } : {}) });
      return text(`Added ${ev.kind}: ${ev.title} on ${ev.date}${ev.start ? ` at ${ev.start}` : ""}  id=${ev.id}`);
    },
  },
  {
    name: "keel_calendar",
    title: "Read the calendar",
    description: "Classes, events, deadlines, exams and dated tasks between two dates (default: the next 14 days), plus deadlines coming up.",
    inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } },
    annotations: { readOnlyHint: true },
    async run({ from, to }) {
      const today = (await api("GET", "/api/health")).today;
      const f = from || today;
      const t = to || new Date(new Date(`${f}T00:00:00`).getTime() + 14 * 86400000).toISOString().slice(0, 10);
      const c = await api("GET", `/api/calendar?from=${f}&to=${t}`);
      const byDay = new Map();
      const add = (d, line) => byDay.set(d, [...(byDay.get(d) || []), line]);
      for (const e of c.occurrences) add(e.occurrence, `${e.start ? `${e.start}${e.end ? `–${e.end}` : ""} ` : ""}${e.kind === "deadline" ? "DUE: " : e.kind === "exam" ? "EXAM: " : ""}${e.title}${e.location ? ` (${e.location})` : ""}  id=${e.id}`);
      for (const x of c.tasks) add(x.date, `${box(x)} ${x.title}  id=${x.id}`);
      const days = [...byDay.keys()].sort();
      const lines = days.length ? days.flatMap((d) => [`## ${d}`, ...byDay.get(d), ""]) : [`Nothing on the calendar from ${f} to ${t}.`];
      if (c.upcoming.length) lines.push("Coming up:", ...c.upcoming.slice(0, 8).map((u) => `- ${u.title} (${u.kind}, ${u.date}, ${u.daysLeft} days left)`));
      return text(lines.join("\n").trim());
    },
  },
  {
    name: "keel_library",
    title: "Passages from the user's books",
    description:
      "When the user is stuck, anxious, unmotivated or asks what Jung, Dostoevsky (or a character like Alyosha or Raskolnikov), Nietzsche, Piaget, Peterson, Kierkegaard or the Stoics would say: returns relevant passages from books they own, with book and page. Quote only from these, name the book, never invent quotations, and turn it into one small action.",
    inputSchema: {
      type: "object",
      properties: {
        facing: { type: "string", description: "What they're facing or asking, in a sentence." },
        figure: { type: "string", enum: ["jung", "dostoevsky", "nietzsche", "piaget", "peterson", "kierkegaard", "frankl", "neumann", "stoics", "tolstoy", "campbell", "craft"] },
        character: { type: "string", description: "A character, e.g. Alyosha, Raskolnikov, Prince Myshkin, Zarathustra." },
        limit: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: ["facing"],
    },
    annotations: { readOnlyHint: true },
    async run({ facing, figure, character, limit = 5 }) {
      const q = new URLSearchParams({ q: facing });
      if (figure) q.set("figure", figure);
      let { passages } = await api("GET", `/api/library/search?${q}`);
      if (passages.length < limit) {
        // Fall back to theme-aware retrieval through the spark endpoint, a few draws.
        const seen = new Set(passages.map((p) => p.id));
        for (let i = 0; i < limit * 2 && passages.length < limit; i++) {
          const s = await api("GET", `/api/library/spark?again=${Date.now() + i}${figure ? `&figure=${figure}` : ""}${character ? `&character=${encodeURIComponent(character)}` : ""}`);
          if (s.passage && !seen.has(s.passage.id)) {
            seen.add(s.passage.id);
            passages.push(s.passage);
          }
        }
      }
      passages = passages.slice(0, limit);
      if (!passages.length) return text("The library isn't indexed yet, or nothing matched. The user can index it from Keel's Library page.", { isError: true });
      return text(passages.map((p, i) => `[${i + 1}] ${p.figureName} — ${p.book}, ${p.unit === "section" ? "section" : "p."} ${p.page}${p.character ? ` (${p.character})` : ""}\n${p.text}`).join("\n\n"));
    },
  },
];

// ------------------------------------------------------------------ resources & prompts

const RESOURCES = [
  { uri: "keel://context", name: "Keel context", title: "My North Star and today's plan", mimeType: "text/markdown", description: "Long-term desires, today's tasks and unfinished work, as one Markdown briefing." },
];

const PROMPTS = [
  {
    name: "plan_my_day",
    title: "Plan my day with Keel",
    description: "Plan today around your long-term desires, then save the plan to Keel.",
    arguments: [{ name: "notes", description: "Anything you already know about today", required: false }],
    messages: ({ notes }) =>
      `Help me plan today with Keel. First call keel_get_north_star and keel_get_today. Then ask me what today holds${notes ? ` (here's what I know so far: ${notes})` : ""}, suggest a realistic plan that serves my long-term desires, and when I agree, save it with keel_plan_day. Keep it short and warm.`,
  },
  {
    name: "evening_reflection",
    title: "Evening reflection",
    description: "Look back at today and save a short reflection to Keel.",
    arguments: [],
    messages: () =>
      "Help me close the day. Call keel_get_today, tell me plainly what moved my long-term desires forward, ask me what went well, what pulled me away and what tomorrow's first step is, then save my answers with keel_save_reflection.",
  },
];

// ------------------------------------------------------------------ JSON-RPC over stdio

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handle(msg) {
  const { id, method, params = {} } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case "initialize": {
        const requested = params.protocolVersion;
        result = {
          protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
          serverInfo: { name: "keel", title: "Keel", version: VERSION },
          instructions:
            "Keel is the user's personal to-do list. It anchors each day's tasks to their long-term desires (their North Star) so short-term pulls lose their grip. Read keel_get_north_star before giving planning advice and connect suggestions to what they really want, using their own words about how it will feel. Offer to add concrete next steps with keel_add_tasks. If the user mentions being distracted or tempted, use keel_log_pull and respond briefly and without judgment.",
        };
        ensureServer().catch((err) => log("Couldn't start Keel:", err.message));
        break;
      }
      case "ping":
        result = {};
        break;
      case "tools/list":
        result = { tools: TOOLS.map(({ run, ...t }) => t) };
        break;
      case "tools/call": {
        const tool = TOOLS.find((t) => t.name === params.name);
        if (!tool) throw Object.assign(new Error(`Unknown tool ${params.name}`), { code: -32602 });
        try {
          result = await tool.run(params.arguments || {});
        } catch (err) {
          result = text(`Keel couldn't do that: ${err.message}`, { isError: true });
        }
        break;
      }
      case "resources/list":
        result = { resources: RESOURCES };
        break;
      case "resources/read": {
        if (params.uri !== "keel://context") throw Object.assign(new Error("Unknown resource"), { code: -32002 });
        result = { contents: [{ uri: params.uri, mimeType: "text/markdown", text: await api("GET", "/api/context") }] };
        break;
      }
      case "prompts/list":
        result = { prompts: PROMPTS.map(({ messages, ...p }) => p) };
        break;
      case "prompts/get": {
        const p = PROMPTS.find((x) => x.name === params.name);
        if (!p) throw Object.assign(new Error("Unknown prompt"), { code: -32602 });
        result = { description: p.description, messages: [{ role: "user", content: { type: "text", text: p.messages(params.arguments || {}) } }] };
        break;
      }
      default:
        if (!isRequest) return; // notifications (initialized, cancelled, ...) need no reply
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
    if (isRequest) send({ jsonrpc: "2.0", id, result });
  } catch (err) {
    if (isRequest) send({ jsonrpc: "2.0", id, error: { code: err.code || -32603, message: err.message } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
});
// The client closed the connection: exit (saving first if this process was hosting Keel).
rl.on("close", () => process.exit(0));
log(`Keel MCP server ${VERSION} ready (Keel at ${BASE}).`);
