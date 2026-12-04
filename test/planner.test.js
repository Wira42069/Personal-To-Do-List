// Inbox, calendar, morning brief, Obsidian inbox note and library draws, against a throwaway data folder.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keel-planner-"));
const vault = path.join(tmp, "vault");
process.env.KEEL_DATA_DIR = path.join(tmp, "data");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });

let store, calendar, morning, obsidian, library, util;
before(async () => {
  store = await import("../server/store.js");
  calendar = await import("../server/calendar.js");
  morning = await import("../server/morning.js");
  obsidian = await import("../server/integrations/obsidian.js");
  library = await import("../server/library.js");
  util = await import("../server/util.js");
  store.load();
});

test("ideas get a horizon, a valid area, and know when they were placed", () => {
  const i = store.create("ideas", { text: "  learn   to juggle ", area: "body", horizon: "nonsense" });
  assert.equal(i.text, "learn to juggle");
  assert.equal(i.horizon, "inbox");
  assert.equal(i.area, "body");
  const placed = i.placedAt;
  const moved = store.update("ideas", i.id, { horizon: "week" });
  assert.equal(moved.horizon, "week");
  assert.ok(moved.placedAt >= placed);
  assert.equal(store.create("ideas", { text: "x", area: "not-an-area" }).area, null);
});

test("quick capture guesses the kind and area", () => {
  assert.deepEqual(morning.classifyIdea("Read Make It Stick"), { kind: "resource", area: "mind" });
  assert.equal(morning.classifyIdea("Why do I avoid parties?").kind, "question");
  assert.equal(morning.classifyIdea("try a new haircut").area, "body");
  assert.equal(morning.classifyIdea("NLP final project idea").area, "study");
});

test("weekly classes repeat until their end date, deadlines count down", () => {
  const today = store.today();
  store.create("events", { title: "Data Mining", kind: "class", date: today, start: "07:20", end: "09:00", repeat: "weekly", until: util.addDays(today, 15) });
  store.create("events", { title: "NLP report", kind: "deadline", date: util.addDays(today, 5) });
  const occ = calendar.occurrences(today, util.addDays(today, 30)).filter((e) => e.title === "Data Mining");
  assert.deepEqual(occ.map((e) => e.occurrence), [today, util.addDays(today, 7), util.addDays(today, 14)]);
  assert.equal(calendar.agenda(today)[0].start, "07:20");
  const due = calendar.upcoming(30, today);
  assert.equal(due[0].title, "NLP report");
  assert.equal(due[0].daysLeft, 5);
});

test("events survive an .ics round trip, and re-importing doesn't duplicate", () => {
  const ics = calendar.toIcs({ includeTasks: false });
  assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=/);
  const drafts = calendar.parseIcs(ics);
  const dm = drafts.find((d) => d.title === "Data Mining");
  assert.equal(dm.start, "07:20");
  assert.equal(dm.end, "09:00");
  assert.equal(dm.repeat, "weekly");
  const first = calendar.upsertEvents(drafts, { source: "ics" });
  const again = calendar.upsertEvents(drafts, { source: "ics" });
  assert.equal(first.added, drafts.length);
  assert.equal(again.added, 0);
  assert.equal(again.updated, 0);
});

test("the morning brief puts critical and deadline work first and names the day's shape", () => {
  const today = store.today();
  const vision = store.create("goals", { kind: "vision", title: "Finish the semester strong" });
  const goal = store.create("goals", { kind: "goal", title: "NLP final", parentId: vision.id, targetDate: util.addDays(today, 3) });
  store.create("tasks", { title: "Reply to emails", date: today });
  const nlp = store.create("tasks", { title: "Train the baseline model", date: today, goalId: goal.id, estimateMin: 90 });
  const crit = store.create("tasks", { title: "Submit OS lab", date: today, priority: 3 });
  const b = morning.brief(today);
  assert.equal(b.candidates[0].id, crit.id);
  assert.equal(b.candidates[1].id, nlp.id);
  assert.equal(b.candidates[1].daysLeft, 3);
  assert.ok(b.schedule.some((e) => e.title === "Data Mining"));
  store.updateDay(today, { launchedAt: new Date().toISOString(), oneThingId: nlp.id });
  assert.equal(morning.brief(today).oneThingId, nlp.id);
  assert.match(morning.briefText(today), /Suggested one thing: Train the baseline model/);
});

test("Obsidian inbox note: writes ideas by horizon, reads ticks, moves and new lines", () => {
  store.updateSettings({ integrations: { obsidian: { enabled: true, vaultPath: vault } } });
  const keep = store.create("ideas", { text: "Try Anki for OS concepts", horizon: "inbox" });
  obsidian.syncInbox();
  const file = path.join(vault, "Keel", "Inbox.md");
  let note = fs.readFileSync(file, "utf8");
  assert.match(note, /## To sort\n(- \[ \] .*\n)*- \[ \] Try Anki for OS concepts %%keel:/);

  // In Obsidian: move it to "This week", tick another, and type a new line under Someday.
  const juggle = store.list("ideas").find((i) => i.text === "learn to juggle");
  note = note
    .replace(/- \[ \] Try Anki for OS concepts (%%keel:[^%]+%%)\n/, "")
    .replace("## This week\n", `## This week\n- [ ] Try Anki for OS concepts %%keel:${keep.id}%%\n`)
    .replace(new RegExp(`- \\[ \\] learn to juggle \\([^)]*\\) %%keel:${juggle.id}%%`), `- [x] learn to juggle %%keel:${juggle.id}%%`)
    .replace("## Someday\n- [ ] ", "## Someday\n- [ ] Write a short story set in Jakarta");
  for (const i of store.list("ideas")) i.updatedAt = new Date(Date.now() - 60_000).toISOString();
  fs.writeFileSync(file, note);
  const past = new Date(Date.now() - 10_000);
  fs.utimesSync(file, past, past);
  obsidian.syncInbox();

  assert.equal(store.get("ideas", keep.id).horizon, "week");
  assert.equal(store.get("ideas", juggle.id).status, "done");
  const story = store.list("ideas").find((i) => i.text === "Write a short story set in Jakarta");
  assert.ok(story);
  assert.equal(story.horizon, "someday");
  assert.equal(story.source, "obsidian");
  // And the rewritten note reflects it, without duplicating the new line.
  const after = fs.readFileSync(file, "utf8");
  assert.equal(after.match(/short story set in Jakarta/g).length, 1);
});

test("the daily note shows the one thing, the schedule and what's coming up", async () => {
  const { dayBody } = await import("../server/markdown.js");
  const body = dayBody(store.today());
  assert.match(body, /\*\*One thing:\*\* Train the baseline model/);
  assert.match(body, /\*\*Schedule:\*\* 07:20 Data Mining/);
  assert.match(body, /\*\*Coming up:\*\* .*NLP final/);
});

test("library draws favour the moment's themes and filter by character", () => {
  const dir = path.join(store.DATA_DIR, "library");
  fs.mkdirSync(dir, { recursive: true });
  const p = (id, figure, themes, text, character = "") => ({ id, figure, book: "Book", page: 1, unit: "page", themes, score: 5, text, character });
  fs.writeFileSync(
    path.join(dir, "passages.json"),
    JSON.stringify({
      books: [],
      passages: [
        p("a", "dostoevsky", ["love"], "Love one another, Alyosha said.", "Alyosha"),
        p("b", "jung", ["self"], "The shadow is the unknown side."),
        p("c", "peterson", ["responsibility", "work"], "Pick up the heaviest load you can carry and work."),
      ],
    }),
  );
  library.load();
  assert.equal(library.ready(), true);
  assert.equal(library.draw({ character: "Alyosha" }).id, "a");
  assert.equal(library.draw({ figure: "jung" }).figureName, "Carl Jung");
  const hits = library.retrieve({ query: "heaviest load", limit: 1 });
  assert.equal(hits[0].id, "c");
  assert.equal(library.guessArea("finish web programming assignment"), "study");
});

test("library finds books by the chosen figures and skips duplicates", () => {
  const books = path.join(tmp, "books");
  fs.mkdirSync(path.join(books, "DONE"), { recursive: true });
  const pad = Buffer.alloc(30_000, 1);
  fs.writeFileSync(path.join(books, "Fyodor Dostoevsky - The Brothers Karamazov.pdf"), pad);
  fs.writeFileSync(path.join(books, "Fyodor Dostoevsky - Brothers Karamazov.pdf"), Buffer.alloc(40_000, 1));
  fs.writeFileSync(path.join(books, "DONE", "Carl Jung - man and his symbols.pdf"), pad);
  fs.writeFileSync(path.join(books, "Adam Smith - The wealth of nations.pdf"), pad);
  fs.writeFileSync(path.join(books, "Jean Piaget - moral judgment of the child.pdf"), Buffer.alloc(25_000, 1));
  fs.writeFileSync(path.join(books, "Jean Piaget - moral judgment of the child-en-ocr-tu.pdf"), pad);
  const found = library.scanBooks(books, ["dostoevsky", "jung", "piaget"]);
  assert.deepEqual(found.map((b) => b.figure).sort(), ["dostoevsky", "jung", "piaget"]);
  assert.match(found.find((b) => b.figure === "piaget").path, /ocr/);
  assert.equal(found.find((b) => b.figure === "dostoevsky").novel, true);
});

test("a Thinking Corner conversation keeps the Library passages it started from", () => {
  const passages = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, figure: "jung", figureName: "Carl Jung", book: "Aion", page: i + 1, unit: "page", text: `Passage ${i}`, junk: "dropped" }));
  const t = store.create("thoughts", { title: "Why do I avoid the OS project?", mode: "ai", messages: [{ role: "me", text: "Why do I avoid it?" }], sources: passages });
  assert.equal(t.sources.length, 8);
  assert.deepEqual(Object.keys(t.sources[0]).sort(), ["author", "authorShort", "book", "character", "figure", "figureName", "figureShort", "id", "page", "text", "unit"]);
  // Later edits (a new message) don't drop them.
  const next = store.update("thoughts", t.id, { messages: [...t.messages, { role: "partner", text: "What would done look like?" }] });
  assert.equal(next.sources.length, 8);
  assert.equal(next.sources[2].text, "Passage 2");
});

test("grouped figures are cited by the book's real author, single figures by their name", () => {
  const dir = path.join(store.DATA_DIR, "library");
  fs.writeFileSync(
    path.join(dir, "passages.json"),
    JSON.stringify({
      books: [
        { title: "Inner Work", figure: "campbell", path: "D:/books/Robert Johnson - Inner Work.epub" },
        { title: "Aion", figure: "jung", path: "D:/books/Carl Jung - Aion.pdf" },
      ],
      passages: [
        { id: "ij", figure: "campbell", book: "Inner Work", page: 25, unit: "page", themes: [], score: 5, text: "What kind of a deal can we make?" },
        { id: "aj", figure: "jung", book: "Aion", page: 8, unit: "page", themes: [], score: 5, text: "The shadow is a moral problem." },
      ],
    }),
  );
  library.load();
  assert.equal(library.draw({ figure: "campbell" }).authorShort, "Robert Johnson");
  assert.equal(library.draw({ figure: "jung" }).authorShort, "Jung");
});
