// Notion: mirrors Keel tasks into a Notion database and reads back what you change there.
// Works with a database Keel creates for you, or any existing one (missing columns are added).
import * as store from "../store.js";
import { addDays, extractNotionId, sleep, nowIso } from "../util.js";

export const id = "notion";
export const label = "Notion";

const API = process.env.KEEL_NOTION_API || "https://api.notion.com/v1"; // overridable for tests
const NOTION_VERSION = "2022-06-28";
const cfg = () => store.settings().integrations.notion;
const token = () => store.getSecret("notionToken");

let schemaCache = { dbId: null, at: 0, schema: null };
const pendingArchive = new Set();

export const configured = () => Boolean(token() && cfg().databaseId);

async function api(method, path, body) {
  if (!token()) throw new Error("Add your Notion integration token first.");
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token()}`,
        "Notion-Version": NOTION_VERSION,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 429) {
      await sleep((Number(res.headers.get("retry-after")) || 1) * 1000);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) throw new Error("Notion rejected the token. Create a new internal integration token and paste it again.");
      if (res.status === 404) throw new Error("Notion can't see that page or database. Open it in Notion, choose ⋯ > Connections, and add your Keel integration.");
      throw new Error(`Notion error ${res.status}: ${data.message || res.statusText}`);
    }
    return data;
  }
  throw new Error("Notion kept rate limiting requests. Keel will try again shortly.");
}

function tzOffset() {
  const m = -new Date().getTimezoneOffset();
  const sign = m >= 0 ? "+" : "-";
  const a = Math.abs(m);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

async function schema() {
  const dbId = cfg().databaseId;
  if (schemaCache.dbId === dbId && Date.now() - schemaCache.at < 10 * 60_000) return schemaCache.schema;
  const db = await api("GET", `/databases/${dbId}`);
  const entries = Object.entries(db.properties || {});
  const byType = (type) => entries.find(([, p]) => p.type === type)?.[0];
  const named = (re, type) => entries.find(([n, p]) => re.test(n) && p.type === type)?.[0];
  const s = {
    title: byType("title"),
    done: named(/^done$/i, "checkbox") || byType("checkbox"),
    date: named(/^(date|when|due)$/i, "date") || byType("date"),
    goal: named(/^goal$/i, "select"),
    estimate: named(/^estimate/i, "number"),
    keelId: named(/^keel id$/i, "rich_text"),
  };
  const add = {};
  if (!s.done) add.Done = { checkbox: {} };
  if (!s.date) add.Date = { date: {} };
  if (!s.goal) add.Goal = { select: {} };
  if (!s.estimate) add["Estimate (min)"] = { number: { format: "number" } };
  if (!s.keelId) add["Keel ID"] = { rich_text: {} };
  if (Object.keys(add).length) {
    await api("PATCH", `/databases/${dbId}`, { properties: add });
    if (add.Done) s.done = "Done";
    if (add.Date) s.date = "Date";
    if (add.Goal) s.goal = "Goal";
    if (add["Estimate (min)"]) s.estimate = "Estimate (min)";
    if (add["Keel ID"]) s.keelId = "Keel ID";
  }
  schemaCache = { dbId, at: Date.now(), schema: s };
  return s;
}

const plain = (rich) => (Array.isArray(rich) ? rich.map((r) => r.plain_text || r.text?.content || "").join("") : "");

function toProps(t, s) {
  const p = {};
  p[s.title] = { title: [{ type: "text", text: { content: t.title.slice(0, 1900) } }] };
  if (s.done) p[s.done] = { checkbox: t.status === "done" };
  if (s.date) p[s.date] = { date: t.date ? { start: t.time ? `${t.date}T${t.time}:00${tzOffset()}` : t.date } : null };
  if (s.goal) {
    const g = t.goalId ? store.get("goals", t.goalId) : null;
    p[s.goal] = { select: g ? { name: g.title.replace(/,/g, " ").slice(0, 100) } : null };
  }
  if (s.estimate) p[s.estimate] = { number: t.estimateMin ?? null };
  if (s.keelId) p[s.keelId] = { rich_text: [{ type: "text", text: { content: t.id } }] };
  return p;
}

function fromPage(page, s) {
  const pr = page.properties || {};
  const dateStart = s.date ? pr[s.date]?.date?.start : null;
  return {
    keelId: s.keelId ? plain(pr[s.keelId]?.rich_text).trim() : "",
    title: plain(pr[s.title]?.title).trim(),
    done: s.done ? Boolean(pr[s.done]?.checkbox) : false,
    date: dateStart ? dateStart.slice(0, 10) : null,
    time: dateStart && dateStart.length > 10 ? dateStart.slice(11, 16) : null,
    estimateMin: s.estimate ? pr[s.estimate]?.number ?? null : null,
  };
}

async function queryRecent(s, sinceDate) {
  const pages = [];
  let cursor;
  for (let i = 0; i < 10; i++) {
    const data = await api("POST", `/databases/${cfg().databaseId}/query`, {
      filter: { property: s.date, date: { on_or_after: sinceDate } },
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    pages.push(...(data.results || []));
    if (!data.has_more) break;
    cursor = data.next_cursor;
  }
  return pages;
}

export async function sync(ctx, { dates = [store.today()] } = {}) {
  if (!configured()) throw new Error("Add a Notion token and database first.");
  const s = await schema();
  const today = store.today();
  let pulled = 0;
  let pushed = 0;
  let imported = 0;

  for (const pageId of [...pendingArchive]) {
    await api("PATCH", `/pages/${pageId}`, { archived: true }).catch(() => {});
    pendingArchive.delete(pageId);
  }

  // 1) Pull: values changed in Notion while the Keel task stayed untouched since our last push.
  if (cfg().pull !== false && s.date) {
    for (const page of await queryRecent(s, addDays(today, -7))) {
      if (page.archived || page.in_trash) continue;
      const n = fromPage(page, s);
      const t = n.keelId ? store.get("tasks", n.keelId) : null;
      if (t) {
        const meta = t.ext?.notion;
        if (!meta || new Date(t.updatedAt) > new Date(meta.pushedAt)) continue; // Keel has newer edits; push wins
        const patch = {};
        if (n.done !== (t.status === "done")) patch.status = n.done ? "done" : "todo";
        if (n.title && n.title !== t.title) patch.title = n.title;
        if (n.date && n.date !== t.date) patch.date = n.date;
        if (Object.keys(patch).length) {
          store.update("tasks", t.id, patch, "notion");
          store.setExt("tasks", t.id, "notion", { ...meta, pushedAt: nowIso() });
          pulled++;
        }
      } else if (!n.keelId && n.title) {
        const created = store.create(
          "tasks",
          { title: n.title, date: n.date || today, time: n.time, status: n.done ? "done" : "todo", estimateMin: n.estimateMin, source: "notion" },
          "notion",
        );
        await api("PATCH", `/pages/${page.id}`, { properties: { [s.keelId]: { rich_text: [{ type: "text", text: { content: created.id } }] } } });
        store.setExt("tasks", created.id, "notion", { pageId: page.id, pushedAt: nowIso() });
        imported++;
      }
    }
  }

  // 2) Push: today's tasks (and any synced task edited in Keel since its last push).
  const dateSet = new Set(dates);
  const candidates = store
    .list("tasks")
    .filter((t) => dateSet.has(t.date) || (t.ext?.notion && new Date(t.updatedAt) > new Date(t.ext.notion.pushedAt)));
  for (const t of candidates) {
    const meta = t.ext?.notion;
    if (meta && new Date(t.updatedAt) <= new Date(meta.pushedAt)) continue;
    if (meta?.pageId) {
      await api("PATCH", `/pages/${meta.pageId}`, { properties: toProps(t, s) });
      store.setExt("tasks", t.id, "notion", { ...meta, pushedAt: nowIso() });
    } else {
      const page = await api("POST", "/pages", { parent: { database_id: cfg().databaseId }, properties: toProps(t, s) });
      store.setExt("tasks", t.id, "notion", { pageId: page.id, url: page.url, pushedAt: nowIso() });
    }
    pushed++;
    await sleep(340); // stay under Notion's ~3 requests/second
  }
  if (pulled || pushed || imported) {
    ctx?.log("info", [pushed && `sent ${pushed}`, pulled && `updated ${pulled} from Notion`, imported && `imported ${imported} new`].filter(Boolean).join(", ") + ".");
  }
  return { pulled, pushed, imported };
}

export function onEvent(evt) {
  if (evt.type === "task.deleted" && evt.data?.ext?.notion?.pageId && evt.origin !== "notion") pendingArchive.add(evt.data.ext.notion.pageId);
}

/** Creates a "Keel tasks" database inside a page the integration can access. */
export async function setup(parentInput) {
  const pageId = extractNotionId(parentInput);
  if (!pageId) throw new Error("Paste the link to a Notion page that your Keel integration can access.");
  const db = await api("POST", "/databases", {
    parent: { type: "page_id", page_id: pageId },
    icon: { type: "emoji", emoji: "⚓" },
    title: [{ type: "text", text: { content: "Keel tasks" } }],
    properties: {
      Name: { title: {} },
      Done: { checkbox: {} },
      Date: { date: {} },
      Goal: { select: {} },
      "Estimate (min)": { number: { format: "number" } },
      "Keel ID": { rich_text: {} },
    },
  });
  store.updateSettings({ integrations: { notion: { databaseId: db.id, databaseUrl: db.url || "" } } }, "notion");
  schemaCache = { dbId: null, at: 0, schema: null };
  return { databaseId: db.id, url: db.url };
}

export async function useDatabase(input) {
  const dbId = extractNotionId(input);
  if (!dbId) throw new Error("Paste the link to the Notion database.");
  const db = await api("GET", `/databases/${dbId}`);
  store.updateSettings({ integrations: { notion: { databaseId: db.id, databaseUrl: db.url || "" } } }, "notion");
  schemaCache = { dbId: null, at: 0, schema: null };
  await schema();
  return { databaseId: db.id, url: db.url, title: plain(db.title) };
}

export async function test() {
  const me = await api("GET", "/users/me");
  if (!cfg().databaseId) return `Token works (integration "${me.name || "Keel"}"). Next, create or choose a database.`;
  const db = await api("GET", `/databases/${cfg().databaseId}`);
  return `Connected to "${plain(db.title) || "Untitled"}" as ${me.name || "your integration"}.`;
}

export function status() {
  return {
    configured: configured(),
    summary: !token() ? "Not set up" : cfg().databaseId ? "Syncing tasks with your database" : "Token saved; choose a database",
  };
}
