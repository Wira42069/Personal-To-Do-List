// BinusMaya reader: turns the dashboard's own widget data into classes and deadlines (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const day = (offset, hm) => {
  const d = new Date(Date.now() + offset * 86400000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${hm}:00`;
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

test("the BinusMaya reader uses the attendance slot, topics, assignment notices and the calendar widget", () => {
  const sess = "s-os-11";
  const todo = (type, resourceType, start, end, subject) => ({
    type, text: `Completing 1 ${resourceType} resource`, startDate: start, endDate: end,
    resource: { classSessionId: sess, resourceType, classSessionNumber: "11", courseTitleEn: "Operating System" },
    resourcesDate: [{ contentSubject: subject }],
  });
  const due = new Date(Date.now() + 3 * 86400000);
  const captures = [
    { url: "https://x.azure-api.net/func-bm7-course-prod/Widget/ToDo", body: { data: [
      todo("resource", "link", day(4, "11:20"), day(4, "13:00"), "Page Replacement"),
      todo("resource", "wifi attendance", day(4, "13:20"), day(4, "15:00"), "Wifi Attendance"),
    ] } },
    { url: "https://x.azure-api.net/func-bm7-notification-prod/Notification/Get/version/MyDashboard", body: { notifications: [
      { message: `Assignment 2 for class LB02, Operating System will end soon, complete the assessment before Thursday, ${String(due.getDate()).padStart(2, "0")} ${MON[due.getMonth()]} ${due.getFullYear()} 23:59 UTC+7.` },
      { message: "In 30 minutes your class LC02 COMP6821001 - Web Programming in classroom A1403 will start" },
      { message: "New Announcement TLE Survey" },
    ] } },
    { url: "https://func-bm5-widget-prod.azurewebsites.net/api/Calender/GetCalenderInformation", body: [
      { date: "x", items: [{ type: "AR", typeDescription: "Administration", title: "Course Registration", description: "Even Semester", endDate: day(10, "13:00"), completed: false }] },
      { date: "y", items: [{ type: "AR", typeDescription: "Administration", title: "Course Registration", description: "Even Semester", endDate: day(10, "13:00"), completed: false }] },
    ] },
    { url: "https://x/func-mdb-msgraphapi-prod-idc/OutlookMail", body: { value: [{ subject: "not for Keel", receivedDateTime: day(1, "10:00") }] } },
  ];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keel-bm-"));
  const raw = path.join(tmp, "capture.json");
  fs.writeFileSync(raw, JSON.stringify({ captures }));
  const outText = execFileSync(process.env.KEEL_TEST_PYTHON || "python", ["-I", "scripts/binusmaya.py", "extract", "--raw", raw], { encoding: "utf8" });
  const { events } = JSON.parse(outText.trim().split("\n").pop());
  assert.equal(events.length, 3, JSON.stringify(events));
  const cls = events.find((e) => e.kind === "class");
  assert.equal(cls.start, "13:20");
  assert.match(cls.notes, /Session 11 · Topics: Page Replacement/);
  const hw = events.find((e) => e.title === "Operating System: Assignment 2");
  assert.equal(hw.kind, "deadline");
  assert.equal(hw.start, "23:59");
  assert.ok(events.some((e) => e.title === "Course Registration (Even Semester)" && e.start === "13:00"));
});
