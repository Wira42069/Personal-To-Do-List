// Provider-neutral AI features: plan a day, sharpen it, think a problem through, reflect, break a task down.
// Each provider module only knows how to turn a prompt into text.
import * as claude from "./anthropic.js";
import * as gemini from "./gemini.js";
import * as antigravity from "./antigravity.js";
import * as claudecode from "./claudecode.js";
import { openai, openrouter, cloudflare, mistral, deepseek, ollama } from "./compat.js";
import { AiError } from "./errors.js";
import * as store from "../store.js";
import { addDays, isDateKey, longDate, fmtMinutes, looseJson } from "../util.js";

export { AiError };

const PROVIDERS = { claudecode, claude, openai, gemini, antigravity, openrouter, mistral, deepseek, cloudflare, ollama };
const SECRET_FOR = {
  claude: "anthropicKey", openai: "openaiKey", gemini: "geminiKey", openrouter: "openrouterKey",
  cloudflare: "cloudflareToken", mistral: "mistralKey", deepseek: "deepseekKey",
};
const ENV_FOR = {
  claude: ["ANTHROPIC_API_KEY"], openai: ["OPENAI_API_KEY"], gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"], cloudflare: ["CLOUDFLARE_API_TOKEN"], mistral: ["MISTRAL_API_KEY"], deepseek: ["DEEPSEEK_API_KEY"],
};

const envKey = (id) => (ENV_FOR[id] || []).map((k) => process.env[k]).find(Boolean) || "";

export function providerInfo() {
  const s = store.settings().ai;
  return Object.values(PROVIDERS).map((p) => {
    const cfg = s[p.id] || {};
    const needsKey = p.needsKey !== false;
    const stored = Boolean(store.getSecret(SECRET_FOR[p.id]));
    const hasKey = !needsKey || stored || Boolean(envKey(p.id));
    return {
      id: p.id,
      label: p.label,
      model: cfg.model || p.defaultModel,
      defaultModel: p.defaultModel,
      needsKey,
      secret: SECRET_FOR[p.id] || null,
      hasKey,
      ready: hasKey && (p.ready ? p.ready(cfg) : true),
      keyFromEnv: needsKey && !stored && Boolean(envKey(p.id)),
    };
  });
}

function resolve(providerId) {
  const id = providerId || store.settings().ai.provider;
  if (!id || id === "none") throw new AiError("Choose an AI provider in Connections to use this.", "setup");
  const p = PROVIDERS[id];
  if (!p) throw new AiError(`Unknown AI provider "${id}".`, "setup");
  const cfg = store.settings().ai[id] || {};
  return { p, cfg, apiKey: store.getSecret(SECRET_FOR[id]) || "" };
}

async function run({ providerId, system, user, schema, effort }) {
  const { p, cfg, apiKey } = resolve(providerId);
  const text = await p.generate({ apiKey, model: cfg.model || p.defaultModel, system, user, schema, effort: cfg.effort || effort, cfg });
  return { text, provider: p.id, model: cfg.model || p.defaultModel };
}

async function runJson(opts) {
  const res = await run(opts);
  const data = looseJson(res.text);
  if (!data) throw new AiError(`${PROVIDERS[res.provider].label} replied, but not in the expected format. Try again.`, "format");
  return { ...res, data };
}

export async function testProvider(providerId) {
  const res = await run({ providerId, system: "You are a connection test.", user: "Reply with exactly: Keel is connected.", effort: "low" });
  return { ok: true, provider: res.provider, model: res.model, reply: res.text.trim().slice(0, 200) };
}

export async function listModels(providerId) {
  const { p, apiKey, cfg } = resolve(providerId);
  return p.listModels({ apiKey, cfg });
}

// ------------------------------------------------------------------ context

export function goalsContext() {
  const goals = store.list("goals").filter((g) => !g.archived);
  if (!goals.length) return "(The user hasn't written down any long-term desires yet.)";
  const lines = [];
  const describe = (g) =>
    [
      `[${g.id}] ${g.title}`,
      g.why && `why it matters: ${g.why}`,
      g.feeling && `how it will feel: ${g.feeling}`,
      g.processFeeling && `how the work feels: ${g.processFeeling}`,
      g.keywords?.length && `related words: ${g.keywords.join(", ")}`,
    ]
      .filter(Boolean)
      .join("; ");
  for (const v of goals.filter((g) => g.kind === "vision")) {
    lines.push(`- Long-term desire ${describe(v)}`);
    for (const g of goals.filter((x) => x.kind === "goal" && x.parentId === v.id)) lines.push(`  - Goal ${describe(g)}`);
  }
  for (const g of goals.filter((x) => x.kind === "goal" && !x.parentId)) lines.push(`- Goal ${describe(g)}`);
  return lines.join("\n");
}

const VOICE =
  "Write in plain, warm, grounded language, in the second person. No hype, no exclamation marks, no therapy-speak, no emoji.";

// ------------------------------------------------------------------ plan my day

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    tasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          goalId: { type: "string" },
          estimateMin: { type: "integer" },
          time: { type: "string" },
          date: { type: "string" },
          notes: { type: "string" },
          suggested: { type: "boolean" },
        },
        required: ["title", "goalId", "estimateMin", "time", "date", "notes", "suggested"],
        additionalProperties: false,
      },
    },
    anchor: { type: "string" },
    firstStep: { type: "string" },
  },
  required: ["tasks", "anchor", "firstStep"],
  additionalProperties: false,
};

const PLAN_SYSTEM = `You are the planning assistant inside Keel, a personal to-do app whose purpose is to keep the user's days anchored to their long-term desires instead of short-term impulses.

Turn the user's free-form writing about their day into a clear task list.
- One task per distinct action. Keep the user's own words where you can; make each title a short imperative phrase without a trailing period.
- goalId: the id (in square brackets) of the single long-term desire or goal the task most clearly serves, or "" when none clearly fits. Don't force links.
- estimateMin: the duration the user gave, otherwise a realistic estimate in minutes, or 0 if you can't tell.
- time: "HH:MM" (24-hour) only if the user gave a time, else "".
- date: "today" unless the user put it on another day; then "tomorrow" or a YYYY-MM-DD date.
- notes: any extra detail the user gave about the task, else "".
- Don't invent tasks. You may add at most one small, concrete task with suggested=true, only when an important long-term desire has nothing today and the day still looks realistic. All other tasks have suggested=false.
- anchor: one or two sentences connecting today's plan to what the user wants long-term, using their own words for how it will feel. ${VOICE}
- firstStep: the very first physical action to start the most important task, under 12 words.

Reply with JSON only: {"tasks":[{"title":"","goalId":"","estimateMin":0,"time":"","date":"today","notes":"","suggested":false}],"anchor":"","firstStep":""}`;

export async function planDay({ text, date, intention, providerId }) {
  const day = date || store.today();
  const carry = store.carryover(day, 7).slice(0, 15);
  const user = [
    `Today is ${longDate(day)} (${day}).`,
    intention ? `How the user wants to feel today: ${intention}` : "",
    `\nThe user's long-term desires and goals:\n${goalsContext()}`,
    carry.length ? `\nUnfinished from recent days (only include if the writing mentions them):\n${carry.map((t) => `- ${t.title}`).join("\n")}` : "",
    `\nWhat the user wrote about today:\n"""\n${String(text || "").slice(0, 8000)}\n"""`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await runJson({ providerId, system: PLAN_SYSTEM, user, schema: PLAN_SCHEMA, effort: "medium" });
  const goalIds = new Set(store.list("goals").map((g) => g.id));
  const tasks = (Array.isArray(res.data.tasks) ? res.data.tasks : [])
    .filter((t) => t && typeof t.title === "string" && t.title.trim())
    .slice(0, 40)
    .map((t) => {
      let d = day;
      if (t.date === "tomorrow") d = addDays(day, 1);
      else if (isDateKey(t.date)) d = t.date;
      const est = Number(t.estimateMin);
      return {
        title: t.title.trim().replace(/\.$/, ""),
        goalId: goalIds.has(t.goalId) ? t.goalId : null,
        estimateMin: Number.isFinite(est) && est > 0 ? Math.min(est, 600) : null,
        time: /^\d{1,2}:\d{2}$/.test(t.time || "") ? t.time.padStart(5, "0") : null,
        date: d,
        notes: typeof t.notes === "string" ? t.notes : "",
        suggested: Boolean(t.suggested),
      };
    });
  return {
    tasks,
    anchor: typeof res.data.anchor === "string" ? res.data.anchor.trim() : "",
    firstStep: typeof res.data.firstStep === "string" ? res.data.firstStep.trim() : "",
    provider: res.provider,
    model: res.model,
  };
}

// ------------------------------------------------------------------ grounding

const GROUND_SYSTEM = `You are a calm companion inside Keel, a to-do app that helps the user choose their long-term desires over short-term pulls.
The user just noticed a pull toward something short-term. In two or three short sentences, under 60 words:
acknowledge the pull without judging it, remind them what they really want and how it will feel (use their own words), and point them back to one tiny next step.
${VOICE} Reply with the message only.`;

export async function groundingLine({ pull, visionId, taskId, providerId }) {
  const vision = visionId ? store.get("goals", visionId) : store.visions()[0];
  const task = taskId ? store.get("tasks", taskId) : null;
  const user = [
    `The pull: ${pull || "something short-term"}`,
    vision ? `Their long-term desire: ${vision.title}. Why: ${vision.why || "(not written)"}. How it will feel: ${vision.feeling || "(not written)"}.` : "",
    vision?.processFeeling ? `How working on it feels: ${vision.processFeeling}` : "",
    task ? `What they were working on: ${task.title}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const res = await run({ providerId, system: GROUND_SYSTEM, user, effort: "low" });
  return { text: res.text.trim(), provider: res.provider };
}

// ------------------------------------------------------------------ reflection

const REFLECT_SYSTEM = `You write the closing note for the user's day in Keel, a to-do app that keeps days anchored to long-term desires.
In three to five sentences: name what moved their long-term desires forward, note how they handled short-term pulls, make one kind and specific observation, and suggest the first step for tomorrow.
${VOICE} Be honest: if little happened, say so gently and without blame. Reply with the note only.`;

export async function reflectDay({ date, providerId }) {
  const day = date || store.today();
  const tasks = store.tasksForDay(day);
  const d = store.getDay(day);
  const focus = store.list("focus").filter((f) => f.startedAt && store.dayOf(f.startedAt) === day);
  const pulls = store.list("pulls").filter((p) => store.dayOf(p.at) === day);
  const label = (t) => {
    const v = store.visionFor(t.goalId);
    return `${t.title}${v ? ` (serves: ${v.title})` : ""}${t.estimateMin ? `, ${fmtMinutes(t.estimateMin)}` : ""}`;
  };
  const user = [
    `Day: ${longDate(day)}`,
    d.intention ? `Intention: ${d.intention}` : "",
    `Done:\n${tasks.filter((t) => t.status === "done").map((t) => `- ${label(t)}`).join("\n") || "- nothing marked done"}`,
    `Not done:\n${tasks.filter((t) => t.status !== "done").map((t) => `- ${label(t)}`).join("\n") || "- nothing"}`,
    `Focus minutes: ${focus.reduce((a, f) => a + (f.minutes || 0), 0)}`,
    `Short-term pulls noticed: ${pulls.length ? pulls.map((p) => `${p.text} (${p.outcome || "no outcome"})`).join("; ") : "none logged"}`,
    d.reflection?.wins ? `Their own words about wins: ${d.reflection.wins}` : "",
    d.reflection?.pulls ? `Their own words about what pulled them away: ${d.reflection.pulls}` : "",
    `\nTheir long-term desires:\n${goalsContext()}`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await run({ providerId, system: REFLECT_SYSTEM, user, effort: "low" });
  return { text: res.text.trim(), provider: res.provider };
}

// ------------------------------------------------------------------ break down a task

const STEPS_SCHEMA = {
  type: "object",
  properties: {
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, estimateMin: { type: "integer" } },
        required: ["title", "estimateMin"],
        additionalProperties: false,
      },
    },
  },
  required: ["steps"],
  additionalProperties: false,
};

export async function breakDown({ taskId, providerId }) {
  const task = store.get("tasks", taskId);
  if (!task) throw new AiError("That task no longer exists.", "request");
  const v = store.visionFor(task.goalId);
  const system = `Break the user's task into 3 to 7 concrete steps that each take 5 to 60 minutes. Start each with a verb, keep each under 10 words, and make the first step small enough to start right now. Reply with JSON only: {"steps":[{"title":"","estimateMin":15}]}`;
  const user = `Task: ${task.title}${task.notes ? `\nNotes: ${task.notes}` : ""}${v ? `\nIt serves this long-term desire: ${v.title}` : ""}`;
  const res = await runJson({ providerId, system, user, schema: STEPS_SCHEMA, effort: "low" });
  return {
    steps: (res.data.steps || [])
      .filter((s) => s && typeof s.title === "string" && s.title.trim())
      .slice(0, 10)
      .map((s) => ({ title: s.title.trim(), estimateMin: Number(s.estimateMin) > 0 ? Math.min(Number(s.estimateMin), 240) : null })),
    provider: res.provider,
  };
}

// ------------------------------------------------------------------ Thinking Corner

function transcript(thought) {
  return thought.messages
    .filter((m) => m.text.trim())
    .map((m) => `${m.role === "me" ? "Me" : "Partner"}: ${m.text.trim()}`)
    .join("\n");
}

function thoughtContext(thought) {
  const task = thought.taskId ? store.get("tasks", thought.taskId) : null;
  const v = task ? store.visionFor(task.goalId) : null;
  return [
    `Topic: ${thought.title}`,
    task ? `It's about this task on their list: ${task.title}${task.notes ? ` (notes: ${task.notes})` : ""}` : "",
    v ? `That task serves their long-term desire: ${v.title}` : "",
    thought.sources?.length
      ? [
          "This conversation started in their Library. Passages from their own books (cite as [n] if you use one; quote nothing that isn't here):",
          ...thought.sources.map((p, i) => `[${i + 1}] ${p.author || p.figureName || p.figure}, ${p.book}, ${p.unit === "section" ? "section" : "p."} ${p.page}${p.character ? ` (featuring ${p.character})` : ""}:\n${p.text}`),
        ].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const THINK_SYSTEM = `You are a thinking partner in Keel's Thinking Corner. The user is working out what a problem really is, so they can act on it without wasting energy on ambiguity.
Reply in one to three short sentences. Reflect the crux back in plain words if it helps, then ask exactly one sharp question that removes the biggest remaining ambiguity: what "done" looks like, the real blocker, a decision they're avoiding, missing information, or the smallest next action.
Don't give advice lists, don't lecture, don't repeat questions already answered. When the problem and the first step are clear, say so in one sentence and suggest they press "Make a plan".
If passages from their books are listed, you may connect one to what they just said in a sentence, citing it as [n]. Never quote or attribute anything that isn't in those passages.
${VOICE}`;

export async function thinkReply({ thoughtId, providerId }) {
  const thought = store.get("thoughts", thoughtId);
  if (!thought) throw new AiError("That thinking session no longer exists.", "request");
  const user = `${thoughtContext(thought)}\n\nConversation so far:\n${transcript(thought) || "(nothing yet)"}\n\nWrite the partner's next reply.`;
  const res = await run({ providerId, system: THINK_SYSTEM, user, effort: "low" });
  return { text: res.text.trim(), provider: res.provider };
}

const THINK_PLAN_SCHEMA = {
  type: "object",
  properties: {
    problem: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, estimateMin: { type: "integer" } },
        required: ["title", "estimateMin"],
        additionalProperties: false,
      },
    },
  },
  required: ["problem", "steps"],
  additionalProperties: false,
};

export async function thinkPlan({ thoughtId, providerId }) {
  const thought = store.get("thoughts", thoughtId);
  if (!thought) throw new AiError("That thinking session no longer exists.", "request");
  const system = `From the user's thinking session, write the plan of action.
- problem: the real problem in one plain sentence, in the user's terms.
- steps: 2 to 7 small, concrete, physical actions in order. Each starts with a verb, is under 12 words, and takes 5 to 45 minutes. The first one must be startable in under five minutes. Use only what the conversation supports; don't invent scope.
Reply with JSON only: {"problem":"","steps":[{"title":"","estimateMin":15}]}`;
  const user = `${thoughtContext(thought)}\n\nConversation:\n${transcript(thought) || "(empty)"}`;
  const res = await runJson({ providerId, system, user, schema: THINK_PLAN_SCHEMA, effort: "low" });
  return {
    problem: typeof res.data.problem === "string" ? res.data.problem.trim() : "",
    steps: (res.data.steps || [])
      .filter((s) => s && typeof s.title === "string" && s.title.trim())
      .slice(0, 10)
      .map((s) => ({ title: s.title.trim().replace(/\.$/, ""), estimateMin: Number(s.estimateMin) > 0 ? Math.min(Number(s.estimateMin), 240) : null })),
    provider: res.provider,
  };
}

// ------------------------------------------------------------------ sharpen today's list

const SHARPEN_SCHEMA = {
  type: "object",
  properties: {
    order: { type: "array", items: { type: "string" } },
    critical: { type: "array", items: { type: "string" } },
    tasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          clearer: { type: "string" },
          firstStep: { type: "string" },
          estimateMin: { type: "integer" },
          defer: { type: "boolean" },
          why: { type: "string" },
        },
        required: ["id", "clearer", "firstStep", "estimateMin", "defer", "why"],
        additionalProperties: false,
      },
    },
    note: { type: "string" },
  },
  required: ["order", "critical", "tasks", "note"],
  additionalProperties: false,
};

const SHARPEN_SYSTEM = `You help the user sharpen today's to-do list so they do the critical work first and spend no energy on ambiguity.
For the open tasks given (each has an id):
- critical: the ids of the 1 to 3 tasks that matter most today, judged by their long-term desires, real deadlines and consequences, not by what's easiest.
- order: every open task id, in the order to do them. Critical work first, ideally while energy is high; fixed-time tasks near their time; small chores batched later.
- tasks: one entry per open task.
  - clearer: if the title is vague, rewrite it as a concrete outcome under 10 words, else "".
  - firstStep: if the task is ambiguous or big, the first physical action that takes under five minutes (for example "Open the draft and list the three sections"), else "".
  - estimateMin: a realistic length in minutes if the task has none, else 0.
  - defer: true only if the day is clearly overloaded and this task can safely move to tomorrow.
  - why: up to 8 words on why it sits where it does.
- note: one or two sentences explaining the shape of the day. ${VOICE}
Reply with JSON only, matching: {"order":[],"critical":[],"tasks":[{"id":"","clearer":"","firstStep":"","estimateMin":0,"defer":false,"why":""}],"note":""}`;

export async function sharpenDay({ date, providerId }) {
  const day = date || store.today();
  const open = store.tasksForDay(day).filter((t) => t.status !== "done");
  if (!open.length) throw new AiError("There are no open tasks today to sharpen.", "request");
  const lines = open.map((t) => {
    const g = t.goalId ? store.get("goals", t.goalId) : null;
    const v = store.visionFor(t.goalId);
    const bits = [
      t.time && `at ${t.time}`,
      t.estimateMin && fmtMinutes(t.estimateMin),
      t.priority && `priority ${t.priority}`,
      v && `serves: ${v.title}${g && g.id !== v.id ? ` / ${g.title}` : ""}`,
      t.notes && `notes: ${t.notes.slice(0, 200)}`,
    ].filter(Boolean);
    return `- [${t.id}] ${t.title}${bits.length ? ` (${bits.join("; ")})` : ""}`;
  });
  const user = [
    `Today is ${longDate(day)}. It is now ${new Date().toTimeString().slice(0, 5)}.`,
    `Their long-term desires:\n${goalsContext()}`,
    `Open tasks:\n${lines.join("\n")}`,
  ].join("\n\n");
  const res = await runJson({ providerId, system: SHARPEN_SYSTEM, user, schema: SHARPEN_SCHEMA, effort: "medium" });
  const ids = new Set(open.map((t) => t.id));
  const order = [...new Set((res.data.order || []).filter((id) => ids.has(id)))];
  for (const t of open) if (!order.includes(t.id)) order.push(t.id);
  return {
    order,
    critical: (res.data.critical || []).filter((id) => ids.has(id)).slice(0, 3),
    tasks: (res.data.tasks || [])
      .filter((t) => t && ids.has(t.id))
      .map((t) => ({
        id: t.id,
        clearer: typeof t.clearer === "string" ? t.clearer.trim().replace(/\.$/, "") : "",
        firstStep: typeof t.firstStep === "string" ? t.firstStep.trim() : "",
        estimateMin: Number(t.estimateMin) > 0 ? Math.min(Number(t.estimateMin), 600) : null,
        defer: Boolean(t.defer),
        why: typeof t.why === "string" ? t.why.trim() : "",
      })),
    note: typeof res.data.note === "string" ? res.data.note.trim() : "",
    provider: res.provider,
  };
}

// ------------------------------------------------------------------ the library: the user's own books

const FIGURE_SYSTEM = `You help someone find courage and direction for today's work using passages from books they own.
You are given passages from their library (each with book and page) and what they are facing today.
Rules:
- Ground everything in the passages. Quote short phrases from them exactly, in quotation marks, and name the book.
- Never invent quotations or attribute words to an author or character that aren't in the passages.
- If asked what a character or author "would say", answer as an interpretation ("Alyosha's way here would be...", "Jung's view suggests..."), not as a fake quotation.
- Be concrete about today: end with one small action they can take in the next ten minutes.
- No pep-talk clichés, no exclamation marks, no flattery. Under 170 words. Plain text, no headings.`;

/** Answers a question in the spirit of a figure from the user's library, citing only retrieved passages. */
export async function askLibrary({ question, figureName, character, passages, task, providerId }) {
  const user = [
    `What they're facing: ${question}`,
    task ? `Today's main work: ${task.title}${task.firstStep ? ` (first step: ${task.firstStep})` : ""}` : "",
    character ? `They asked about the character ${character}${figureName ? ` (from ${figureName})` : ""}.` : figureName ? `They asked about ${figureName}.` : "",
    "",
    "Passages from their library:",
    ...passages.map((p, i) => `[${i + 1}] ${p.author || p.figureName}, ${p.book}, ${p.unit === "section" ? "section" : "p."} ${p.page}${p.character ? ` (featuring ${p.character})` : ""}:\n${p.text}`),
  ]
    .filter((l) => l !== null)
    .join("\n");
  const res = await run({ providerId, system: FIGURE_SYSTEM, user, effort: "low" });
  return { text: res.text.trim(), provider: res.provider };
}
