// Two-way Obsidian sync against a throwaway vault and data folder.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keel-test-"));
const vault = path.join(tmp, "vault");
process.env.KEEL_DATA_DIR = path.join(tmp, "data");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.writeFileSync(path.join(vault, ".obsidian", "daily-notes.json"), JSON.stringify({ folder: "Daily", format: "YYYY-MM-DD" }));

let store;
let obsidian;
before(async () => {
  store = await import("../server/store.js");
  obsidian = await import("../server/integrations/obsidian.js");
  store.load();
});

const age = (task, ms) => {
  // Pretend the task was last edited `ms` ago, so a newer note edit wins.
  store.get("tasks", task.id).updatedAt = new Date(Date.now() - ms).toISOString();
};

test("detects the vault's daily note settings", () => {
  const d = obsidian.detect(vault);
  assert.equal(d.ok, true);
  assert.equal(d.dailyFolder, "Daily");
  assert.equal(d.dailyFormat, "YYYY-MM-DD");
});

test("writes, reads back ticks, renames and new lines, and keeps the rest of the note", async () => {
  store.updateSettings({ integrations: { obsidian: { enabled: true, vaultPath: vault, dailyFolder: "Daily" } } });
  const vision = store.create("goals", { kind: "vision", title: "Become a writer", feeling: "Quiet pride" });
  const date = store.today();
  const a = store.create("tasks", { title: "Draft chapter 3", goalId: vision.id, estimateMin: 120, date });
  const b = store.create("tasks", { title: "Call mom — about Sunday", date });

  const file = obsidian.dailyNotePath(date);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "# My day\n\nSome thoughts I wrote myself.\n");
  // A note saved seconds ago is left alone (you may still be typing in Obsidian).
  assert.equal((await obsidian.syncDay(date)).deferred, true);
  const earlier = new Date(Date.now() - 20_000);
  fs.utimesSync(file, earlier, earlier);
  await obsidian.syncDay(date);
  let text = fs.readFileSync(file, "utf8");
  assert.match(text, /^# My day\n\nSome thoughts I wrote myself\./);
  assert.match(text, /- \[ \] Draft chapter 3 — \[\[Become a writer\]\] \(2h\) %%keel:t_/);
  assert.match(text, /- \[ \] Call mom — about Sunday %%keel:/);

  // Simulate edits made in Obsidian a little later than the tasks' last change.
  age(a, 60_000);
  age(b, 60_000);
  text = text
    .replace("- [ ] Draft chapter 3", "- [x] Draft chapter 3")
    .replace("%% keel:end %%", "- [ ] Water the plants\n%% keel:end %%");
  fs.writeFileSync(file, text);
  const past = new Date(Date.now() - 10_000);
  fs.utimesSync(file, past, past);

  const res = await obsidian.syncDay(date);
  assert.equal(res.pulled, 1);
  assert.equal(res.created, 1);
  assert.equal(store.get("tasks", a.id).status, "done");
  assert.equal(store.get("tasks", b.id).title, "Call mom — about Sunday", "an em dash in a title is not mistaken for a goal link");
  const created = store.tasksForDay(date).find((t) => t.title === "Water the plants");
  assert.ok(created, "a line typed into the note becomes a task");
  assert.equal(created.source, "obsidian");

  const after = fs.readFileSync(file, "utf8");
  assert.match(after, new RegExp(`- \\[ \\] Water the plants %%keel:${created.id}%%`));
  assert.match(after, /Some thoughts I wrote myself\./);
});

test("Keel wins when its change is newer than the note", async () => {
  const date = store.today();
  const t = store.create("tasks", { title: "Stretch", date });
  await obsidian.syncDay(date);
  const file = obsidian.dailyNotePath(date);
  const past = new Date(Date.now() - 30_000);
  fs.utimesSync(file, past, past); // note is older than the task's last change
  store.update("tasks", t.id, { status: "done" });
  await obsidian.syncDay(date);
  assert.equal(store.get("tasks", t.id).status, "done");
  assert.match(fs.readFileSync(file, "utf8"), /- \[x\] Stretch/);
});

test("doesn't create empty daily notes", async () => {
  const res = await obsidian.syncDay("2030-01-01");
  assert.equal(res.skipped, true);
  assert.equal(fs.existsSync(obsidian.dailyNotePath("2030-01-01")), false);
});

test("North Star notes are written for each desire", () => {
  obsidian.syncNorthStar();
  const note = path.join(vault, "Keel", "North Star", "Become a writer.md");
  assert.ok(fs.existsSync(note));
  assert.match(fs.readFileSync(note, "utf8"), /How it will feel:\*\* \*Quiet pride\*/);
  assert.ok(fs.existsSync(path.join(vault, "Keel", "North Star.md")));
});
