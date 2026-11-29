import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLine, parseText } from "../server/parse.js";
import { formatDate, currentDayKey } from "../server/util.js";

const goals = [
  { id: "g1", kind: "vision", title: "Become a writer who finishes things", tag: "becomeawriterwhofinishesthings", keywords: ["chapter", "draft"] },
  { id: "g2", kind: "vision", title: "A strong, rested body", tag: "health", keywords: ["gym", "run"] },
];
const today = "2026-11-27"; // a Friday
const p = (line) => parseLine(line, { goals, today });

test("lengths", () => {
  assert.equal(p("draft chapter 3 2h").estimateMin, 120);
  assert.equal(p("reply to Sam 15m").estimateMin, 15);
  assert.equal(p("1h30 edit outline").estimateMin, 90);
  assert.equal(p("edit outline 1h 15m").estimateMin, 75);
  assert.equal(p("study for 45 minutes").estimateMin, 45);
  assert.equal(p("read 10 pages").estimateMin, null);
  assert.equal(p("buy 2 hats").estimateMin, null);
});

test("times and days", () => {
  assert.equal(p("gym at 6pm").time, "18:00");
  assert.equal(p("gym at 6").time, "18:00");
  assert.equal(p("standup 9:30am").time, "09:30");
  assert.equal(p("call the bank tomorrow").date, "2026-11-28");
  assert.equal(p("book flights next monday").date, "2026-11-30");
  assert.equal(p("clean the garage someday").date, null);
  assert.equal(p("water plants").date, today);
});

test("titles are cleaned up", () => {
  assert.equal(p("- draft chapter 3 2h").title, "Draft chapter 3");
  assert.equal(p("gym at 6pm").title, "Gym");
  assert.equal(p("call the bank tomorrow").title, "Call the bank");
});

test("#tags link a desire (by tag or by a word of its title) and leave the title", () => {
  const t = p("edit chapter 2 for 90 min #writer");
  assert.equal(t.title, "Edit chapter 2");
  assert.equal(t.goalId, "g1");
  assert.equal(t.estimateMin, 90);
  assert.equal(p("walk #health").goalId, "g2");
  assert.equal(p("plan trip #travel").title, "Plan trip #travel");
});

test("keywords link related tasks", () => {
  assert.equal(p("go for a run").goalId, "g2");
  assert.equal(p("call mom").goalId, null);
});

test("priority marks", () => {
  const t = p("pay rent !!");
  assert.equal(t.priority, 2);
  assert.equal(t.title, "Pay rent");
  assert.equal(p("send invoice (urgent)").priority, 2);
});

test("checklists, notes, headings", () => {
  const ts = parseText("- [x] done thing\n- [ ] open thing -- with a note\n## Afternoon\nMorning:\n\nsecond; third", { goals, today });
  assert.deepEqual(
    ts.map((t) => [t.title, t.status, t.notes]),
    [
      ["Done thing", "done", ""],
      ["Open thing", "todo", "with a note"],
      ["Second", "todo", ""],
      ["Third", "todo", ""],
    ],
  );
});

test("AI replies: only list items are imported", () => {
  const reply = "Here's a plan that fits your goals:\n\n1. **Outline the talk** 45m\n2. Email Dana\n- [ ] Walk at 5pm\n\nGood luck today!";
  const ts = parseText(reply, { goals, today, listItemsOnly: true });
  assert.deepEqual(ts.map((t) => t.title), ["Outline the talk", "Email Dana", "Walk"]);
  assert.equal(ts[0].estimateMin, 45);
  assert.equal(ts[2].time, "17:00");
});

test("Obsidian-style date formats", () => {
  assert.equal(formatDate("2026-11-27", "YYYY-MM-DD"), "2026-11-27");
  assert.equal(formatDate("2026-11-27", "dddd, MMMM Do YYYY"), "Friday, November 27th 2026");
  assert.equal(formatDate("2026-11-03", "YYYY/MM/[Daily] D"), "2026/11/Daily 3");
  assert.equal(formatDate("2026-11-27", "ddd DD MMM YY"), "Fri 27 Nov 26");
});

test("late nights count as the same day", () => {
  assert.equal(currentDayKey(4, new Date(2026, 10, 28, 1, 30)), "2026-11-27");
  assert.equal(currentDayKey(4, new Date(2026, 10, 28, 5, 0)), "2026-11-28");
});
