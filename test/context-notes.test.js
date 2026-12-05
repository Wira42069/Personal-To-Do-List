// Context sticky notes matching, checkbox counting, momentum tracking, and widget settings cache.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keel-context-"));
process.env.KEEL_DATA_DIR = path.join(tmp, "data");

let store, contextNotes, widgetBridge;
before(async () => {
  store = await import("../server/store.js");
  contextNotes = await import("../server/contextNotes.js");
  widgetBridge = await import("../server/widgetBridge.js");
  store.load();
  widgetBridge.start();
});

test("parseContext distinguishes Google Docs by docId, portals by site, and desktop app threads", () => {
  const gdoc = contextNotes.parseContext({
    process: "brave.exe",
    title: "Data Mining Final Report - Google Docs - Brave",
    url: "docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit",
  });
  assert.equal(gdoc.process, "brave");
  assert.equal(gdoc.host, "docs.google.com");
  assert.equal(gdoc.docId, "gdoc:document:1AbCdEfGhIjKlMnOpQrStUvWxYz");
  assert.equal(gdoc.suggestedScope, "exact");
  assert.equal(gdoc.suggestedTitle, "Data Mining Final Report");

  const portal = contextNotes.parseContext({
    process: "brave.exe",
    title: "Assignments — BinusMaya - Brave",
    url: "https://binusmaya.binus.ac.id/lms/courses",
  });
  assert.equal(portal.host, "binusmaya.binus.ac.id");
  assert.equal(portal.suggestedScope, "site");

  const thread = contextNotes.parseContext({
    process: "T3 Code.exe",
    title: "Clock Widget Plan - T3 Code",
    url: "",
  });
  assert.equal(thread.process, "t3 code");
  assert.equal(thread.titleMatch, "Clock Widget Plan");
  assert.equal(thread.suggestedScope, "exact");

  const appOnly = contextNotes.parseContext({
    process: "Claude.exe",
    title: "Claude",
    url: "",
  });
  assert.equal(appOnly.suggestedScope, "app");
  assert.equal(appOnly.suggestedTitle, "Claude");
});

test("matchContext ranks exact docId above site and app notes, and layers app + thread matches", () => {
  const docA = store.create("contextNotes", {
    title: "Data Mining Doc",
    scope: "exact",
    matcher: { process: "brave", host: "docs.google.com", docId: "gdoc:document:111111111111", titleMatch: "Data Mining" },
    content: "- [ ] Fix methodology section\n- [ ] Add citations",
  });
  const docB = store.create("contextNotes", {
    title: "Global Marketing Doc",
    scope: "exact",
    matcher: { process: "brave", host: "docs.google.com", docId: "gdoc:document:222222222222", titleMatch: "Global Marketing" },
    content: "- [ ] Finish slide 4",
  });
  const portal = store.create("contextNotes", {
    title: "BinusMaya",
    scope: "site",
    matcher: { process: "brave", host: "binusmaya.binus.ac.id" },
    content: "- [ ] Submit forum post",
  });
  const t3App = store.create("contextNotes", {
    title: "All T3 Code",
    scope: "app",
    matcher: { process: "t3 code" },
    content: "Check Keel branch and portfolio",
  });
  const t3Thread = store.create("contextNotes", {
    title: "Keel Widget Thread",
    scope: "exact",
    matcher: { process: "t3 code", titleMatch: "Keel Widget" },
    content: "- [ ] Test transparency slider",
  });

  // Matches exact Google Doc even if renamed in title!
  const m1 = contextNotes.matchContext(store.list("contextNotes"), {
    process: "brave.exe",
    title: "Renamed Doc Title - Google Docs - Brave",
    url: "https://docs.google.com/document/d/111111111111/edit#heading=h.1",
  });
  assert.equal(m1.primary.id, docA.id);
  assert.equal(m1.matches.length, 1);

  // Doesn't cross-match the other doc
  const m2 = contextNotes.matchContext(store.list("contextNotes"), {
    process: "brave.exe",
    title: "Global Marketing - Google Docs - Brave",
    url: "https://docs.google.com/document/d/222222222222/edit",
  });
  assert.equal(m2.primary.id, docB.id);

  // Matches any page under BinusMaya
  const m3 = contextNotes.matchContext(store.list("contextNotes"), {
    process: "brave.exe",
    title: "Forum Week 9 - Brave",
    url: "https://binusmaya.binus.ac.id/lms/forum/9",
  });
  assert.equal(m3.primary.id, portal.id);

  // Layers specific T3 thread first with app-level note right behind it
  const m4 = contextNotes.matchContext(store.list("contextNotes"), {
    process: "T3 Code.exe",
    title: "Keel Widget — T3 Code",
  });
  assert.equal(m4.primary.id, t3Thread.id);
  assert.deepEqual(m4.matches.map((n) => n.id), [t3Thread.id, t3App.id]);
});

test("checking off sticky note checkboxes and settling flows increments today's momentum", () => {
  const today = store.today();
  const baseWins = store.getDay(today).momentumWins || 0;
  const note = store.create("contextNotes", {
    title: "Slides",
    scope: "app",
    matcher: { process: "powerpnt" },
    content: "- [ ] Fix slide 3\n- [ ] Export PDF",
  });
  assert.equal(note.openCount, 2);
  assert.equal(note.checkedCount, 0);

  // Check one box
  const afterTick = store.update("contextNotes", note.id, {
    content: "- [x] Fix slide 3\n- [ ] Export PDF",
  });
  assert.equal(afterTick.openCount, 1);
  assert.equal(afterTick.checkedCount, 1);
  assert.equal(store.getDay(today).momentumWins, baseWins + 1);

  // Settle the flow (+1 win) and ensure it stops matching
  const settled = store.update("contextNotes", note.id, { status: "settled" });
  assert.equal(settled.status, "settled");
  assert.ok(settled.settledAt);
  assert.equal(store.getDay(today).momentumWins, baseWins + 2);
  const afterMatch = contextNotes.matchContext(store.list("contextNotes"), { process: "powerpnt.exe", title: "Deck" });
  assert.equal(afterMatch.primary, null);
});

test("widget settings update writes standalone cache and tracks heartbeat & live focus", () => {
  store.updateSettings({ widget: { style: "floating", bgOpacity: 0.2, scale: 1.25, stickyEnabled: true } });
  const cachePath = path.join(store.DATA_DIR, "widget-cache.json");
  assert.ok(fs.existsSync(cachePath));
  const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  assert.equal(cached.widget.style, "floating");
  assert.equal(cached.widget.bgOpacity, 0.2);
  assert.equal(cached.widget.scale, 1.25);
  assert.equal(cached.widget.stickyEnabled, true);

  assert.equal(widgetBridge.status().running, false);
  widgetBridge.recordHeartbeat({ pid: process.pid, mode: "stopwatch", stickyEnabled: true });
  assert.equal(widgetBridge.status().running, true);
  assert.equal(widgetBridge.status().mode, "stopwatch");

  widgetBridge.setActiveFocus({ taskId: "t1", title: "Deep work", targetSec: 3000 });
  assert.equal(widgetBridge.getActiveFocus().title, "Deep work");
  widgetBridge.setActiveFocus(null);
  assert.equal(widgetBridge.getActiveFocus(), null);
});

test("HTTP API handles context notes CRUD, matching, settling, widget heartbeat and live focus", async () => {
  const http = await import("node:http");
  const { createHandler } = await import("../server/app.js");
  const server = http.createServer(createHandler({ port: 0 }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const req = async (method, p, body) => {
      const r = await fetch(`${base}${p}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, data: await r.json() };
    };

    const created = await req("POST", "/api/context-notes", {
      title: "API Flow",
      scope: "site",
      matcher: { process: "brave", host: "example.edu" },
      content: "- [ ] First item\n- [ ] Second item",
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.openCount, 2);

    const matched = await req("POST", "/api/widget/context", {
      process: "brave.exe",
      title: "Portal - Brave",
      url: "https://example.edu/assignments",
    });
    assert.equal(matched.status, 200);
    assert.equal(matched.data.primary.id, created.data.id);

    const settled = await req("POST", `/api/context-notes/${created.data.id}/settle`, {});
    assert.equal(settled.status, 200);
    assert.equal(settled.data.status, "settled");

    const hb = await req("POST", "/api/widget/heartbeat", { pid: process.pid, mode: "clock", stickyEnabled: true });
    assert.equal(hb.status, 200);
    assert.equal(hb.data.running, true);

    const focusOn = await req("POST", "/api/focus/live", { active: { taskId: "t9", title: "Write chapter", targetSec: 2700 } });
    assert.equal(focusOn.data.activeFocus.title, "Write chapter");
    const focusOff = await req("POST", "/api/focus/live", { active: null });
    assert.equal(focusOff.data.activeFocus, null);

    const st = await req("PATCH", "/api/settings", { widget: { bgOpacity: 0.45, font: "serif" } });
    assert.equal(st.status, 200);
    assert.equal(st.data.widget.bgOpacity, 0.45);
    assert.equal(st.data.widget.font, "serif");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
