// Notion sync against an in-process mock of the Notion API (same request/response shapes).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keel-notion-"));
process.env.KEEL_DATA_DIR = path.join(tmp, "data");

// ---- a tiny fake Notion
const dbs = new Map();
const pages = new Map();
const calls = [];
const toResponseValue = (schemaType, v) => {
  if (v === undefined) return undefined;
  switch (schemaType) {
    case "title": return { type: "title", title: (v.title || []).map((t) => ({ plain_text: t.text.content })) };
    case "rich_text": return { type: "rich_text", rich_text: (v.rich_text || []).map((t) => ({ plain_text: t.text.content })) };
    case "checkbox": return { type: "checkbox", checkbox: Boolean(v.checkbox) };
    case "date": return { type: "date", date: v.date };
    case "select": return { type: "select", select: v.select };
    case "number": return { type: "number", number: v.number };
    default: return v;
  }
};
const typeOf = (prop) => Object.keys(prop).find((k) => k !== "id" && k !== "name");
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const json = body ? JSON.parse(body) : {};
    calls.push(`${req.method} ${req.url}`);
    assert.equal(req.headers["notion-version"], "2022-06-28");
    assert.match(req.headers.authorization, /^Bearer secret_test/);
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const url = req.url.replace(/^\/v1/, "");
    let m;
    if (req.method === "GET" && url === "/users/me") return send(200, { name: "Keel test" });
    if (req.method === "POST" && url === "/databases") {
      const id = crypto.randomUUID();
      const props = Object.fromEntries(Object.entries(json.properties).map(([n, p]) => [n, { type: typeOf(p) }]));
      dbs.set(id, { id, url: `https://notion.so/${id}`, title: [{ plain_text: json.title[0].text.content }], properties: props });
      return send(200, dbs.get(id));
    }
    if ((m = url.match(/^\/databases\/([^/]+)$/))) {
      const db = dbs.get(m[1]);
      if (!db) return send(404, { message: "not found" });
      if (req.method === "PATCH") for (const [n, p] of Object.entries(json.properties || {})) db.properties[n] = { type: typeOf(p) };
      return send(200, db);
    }
    if ((m = url.match(/^\/databases\/([^/]+)\/query$/))) {
      const since = json.filter?.date?.on_or_after;
      const results = [...pages.values()].filter((p) => p.parent === m[1] && (!since || (p.properties.Date?.date?.start || "") >= since));
      return send(200, { results, has_more: false });
    }
    if (req.method === "POST" && url === "/pages") {
      const db = dbs.get(json.parent.database_id);
      const id = crypto.randomUUID();
      const properties = Object.fromEntries(Object.entries(json.properties).map(([n, v]) => [n, toResponseValue(db.properties[n].type, v)]));
      pages.set(id, { id, url: `https://notion.so/${id}`, parent: db.id, properties, archived: false });
      return send(200, pages.get(id));
    }
    if ((m = url.match(/^\/pages\/([^/]+)$/)) && req.method === "PATCH") {
      const p = pages.get(m[1]);
      const db = dbs.get(p.parent);
      for (const [n, v] of Object.entries(json.properties || {})) p.properties[n] = toResponseValue(db.properties[n].type, v);
      if (json.archived) p.archived = true;
      return send(200, p);
    }
    send(404, { message: `no mock for ${req.method} ${url}` });
  });
});

let store;
let notion;
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.KEEL_NOTION_API = `http://127.0.0.1:${server.address().port}/v1`;
  store = await import("../server/store.js");
  notion = await import("../server/integrations/notion.js");
  store.load();
  store.setSecret("notionToken", "secret_test_token");
});
after(() => server.close());

const byKeelId = (id) => [...pages.values()].find((p) => p.properties["Keel ID"]?.rich_text?.[0]?.plain_text === id);

test("creates a database and pushes today's tasks", async () => {
  const out = await notion.setup("https://www.notion.so/My-page-0123456789abcdef0123456789abcdef");
  assert.ok(out.databaseId);
  assert.equal(store.settings().integrations.notion.databaseId, out.databaseId);
  const g = store.create("goals", { kind: "vision", title: "Become a writer" });
  const a = store.create("tasks", { title: "Draft chapter 3", goalId: g.id, estimateMin: 120 });
  store.create("tasks", { title: "Gym", time: "18:00" });
  const r = await notion.sync(null, { dates: [store.today()] });
  assert.equal(r.pushed, 2);
  const page = byKeelId(a.id);
  assert.equal(page.properties.Name.title[0].plain_text, "Draft chapter 3");
  assert.equal(page.properties.Goal.select.name, "Become a writer");
  assert.equal(page.properties["Estimate (min)"].number, 120);
  assert.equal(page.properties.Done.checkbox, false);
});

test("reads back a tick and new rows made in Notion", async () => {
  const task = store.tasksForDay(store.today()).find((t) => t.title === "Draft chapter 3");
  byKeelId(task.id).properties.Done = { type: "checkbox", checkbox: true };
  const id = crypto.randomUUID();
  pages.set(id, {
    id,
    parent: store.settings().integrations.notion.databaseId,
    archived: false,
    properties: {
      Name: { type: "title", title: [{ plain_text: "Buy a notebook" }] },
      Done: { type: "checkbox", checkbox: false },
      Date: { type: "date", date: { start: store.today() } },
      "Keel ID": { type: "rich_text", rich_text: [] },
    },
  });
  const r = await notion.sync(null, { dates: [store.today()] });
  assert.equal(r.pulled, 1);
  assert.equal(r.imported, 1);
  assert.equal(store.get("tasks", task.id).status, "done");
  const imported = store.tasksForDay(store.today()).find((t) => t.title === "Buy a notebook");
  assert.equal(imported.source, "notion");
  assert.equal(pages.get(id).properties["Keel ID"].rich_text[0].plain_text, imported.id, "Keel writes its id back to the row");
});

test("pushes Keel edits and archives deleted tasks", async () => {
  const gym = store.tasksForDay(store.today()).find((t) => t.title === "Gym");
  await new Promise((r) => setTimeout(r, 5));
  store.update("tasks", gym.id, { title: "Gym, legs day" });
  const pageId = gym.ext.notion.pageId;
  await notion.sync(null, { dates: [store.today()] });
  assert.equal(pages.get(pageId).properties.Name.title[0].plain_text, "Gym, legs day");
  const removed = store.get("tasks", gym.id);
  store.remove("tasks", gym.id);
  notion.onEvent({ type: "task.deleted", data: removed, origin: "test" });
  await notion.sync(null, { dates: [store.today()] });
  assert.equal(pages.get(pageId).archived, true);
});
