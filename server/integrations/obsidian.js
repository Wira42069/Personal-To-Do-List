// Obsidian: two-way sync with the vault's daily note, plus North Star / goal notes and page exports.
// Keel only ever touches the region between %% keel:start %% and %% keel:end %%, so the rest of the
// note is yours. Checking a box in Obsidian completes the task in Keel and the other way around.
import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { formatDate, readTextIfExists, atomicWriteSync, mtimeMs, sanitizeFileName, fmtMinutes } from "../util.js";
import { dayBody, goalNoteName, visionMarkdown, northStarDocument, pageMarkdown, taskText } from "../markdown.js";

export const id = "obsidian";
export const label = "Obsidian";

const START = "%% keel:start %%";
const END = "%% keel:end %%";
const ID_RE = /%%\s*keel:([a-z]+_[a-z0-9]+)\s*%%/i;
const TASK_RE = /^\s*[-*+]\s+\[( |x|X|\/|-)\]\s+(.*)$/;

const ownWrites = new Map(); // file -> mtime we produced, so polling ignores our own edits

const cfg = () => store.settings().integrations.obsidian;

export function configured(c = cfg()) {
  return Boolean(c.vaultPath && fs.existsSync(c.vaultPath));
}

/** Reads the vault's own Daily Notes settings so Keel writes where Obsidian expects. */
export function detect(vaultPath) {
  const vault = String(vaultPath || "").trim().replace(/^"|"$/g, "");
  if (!vault) return { ok: false, message: "Enter the folder that holds your vault." };
  if (!fs.existsSync(vault)) return { ok: false, message: "That folder doesn't exist." };
  const isVault = fs.existsSync(path.join(vault, ".obsidian"));
  const out = { ok: true, vaultPath: vault, isVault, dailyFolder: "", dailyFormat: "YYYY-MM-DD", template: "" };
  const tryRead = (rel) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", rel), "utf8"));
    } catch {
      return null;
    }
  };
  const core = tryRead("daily-notes.json");
  const periodic = tryRead(path.join("plugins", "periodic-notes", "data.json"));
  const src = periodic?.daily?.enabled ? periodic.daily : core;
  if (src) {
    out.dailyFolder = src.folder || "";
    out.dailyFormat = src.format || "YYYY-MM-DD";
    out.template = src.template || "";
    out.source = periodic?.daily?.enabled ? "Periodic Notes plugin" : "Daily notes settings";
  }
  out.message = isVault
    ? `Found your vault${out.source ? ` and read its ${out.source}` : ""}.`
    : "This folder has no .obsidian settings, but Keel can still write Markdown here.";
  return out;
}

export function dailyNotePath(date, c = cfg()) {
  const rel = `${formatDate(date, c.dailyFormat || "YYYY-MM-DD")}.md`;
  return path.join(c.vaultPath, c.dailyFolder || "", rel);
}

function vaultFile(rel, c = cfg()) {
  const p = path.resolve(c.vaultPath, rel);
  const root = path.resolve(c.vaultPath);
  if (!p.startsWith(root + path.sep) && p !== root) throw new Error("Refusing to write outside the vault.");
  return p;
}

/** Splits a note into [before, region, after]; region is null when Keel hasn't written yet. */
function splitRegion(text) {
  const s = text.indexOf(START);
  const e = s === -1 ? -1 : text.indexOf(END, s);
  if (s === -1 || e === -1) return [text, null, ""];
  return [text.slice(0, s), text.slice(s + START.length, e), text.slice(e + END.length)];
}

function withRegion(text, body) {
  const block = `${START}\n${body.trim()}\n${END}`;
  const [before, region, after] = splitRegion(text);
  if (region === null) return `${text.replace(/\s*$/, "")}${text.trim() ? "\n\n" : ""}${block}\n`;
  return `${before}${block}${after}`;
}

/** Strips the decorations Keel adds (time, goal link, length) so an edited title can be read back. */
function titleFromLine(rest) {
  return rest
    .replace(ID_RE, "")
    .trim()
    .replace(/\s+\((?:\d+h(?:\s\d+m)?|\d+m)\)$/, "")
    .replace(/\s+—\s+\[\[[^\]]+\]\]$/, "")
    .replace(/^\d{2}:\d{2}\s+/, "")
    .trim();
}

function parseRegion(region) {
  const items = [];
  for (const line of region.split(/\r?\n/)) {
    const m = line.match(TASK_RE);
    if (!m) continue;
    const idm = m[2].match(ID_RE);
    items.push({ id: idm ? idm[1] : null, done: m[1].toLowerCase() === "x", raw: m[2], title: titleFromLine(m[2]) });
  }
  return items;
}

function applyTemplate(c, date) {
  if (!c.template) return "";
  const candidates = [c.template, `${c.template}.md`].map((t) => path.join(c.vaultPath, t));
  const file = candidates.find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!file) return "";
  const tpl = fs.readFileSync(file, "utf8");
  if (/<%/.test(tpl)) return ""; // Templater syntax needs Obsidian to run; don't leave raw code behind.
  const title = formatDate(date, c.dailyFormat || "YYYY-MM-DD").split("/").pop();
  return tpl
    .replace(/{{\s*date\s*:\s*([^}]+)}}/g, (_, f) => formatDate(date, f.trim()))
    .replace(/{{\s*date\s*}}/g, formatDate(date, "YYYY-MM-DD"))
    .replace(/{{\s*title\s*}}/g, title)
    .replace(/{{\s*time\s*(?::[^}]*)?}}/g, new Date().toTimeString().slice(0, 5));
}

function write(file, content) {
  atomicWriteSync(file, content);
  ownWrites.set(file, mtimeMs(file));
}

/**
 * Pulls checkbox and title changes made in Obsidian, then writes Keel's current state back.
 * Conflicts resolve by recency: a note saved after the task's last change wins.
 */
export async function syncDay(date, ctx) {
  const c = cfg();
  const file = dailyNotePath(date, c);
  const existing = readTextIfExists(file);
  const fileTime = existing === null ? 0 : mtimeMs(file);
  let pulled = 0;
  let created = 0;

  // Obsidian autosaves while you type; wait for a quiet moment before reading or rewriting the note.
  if (existing !== null && Date.now() - fileTime < 4000 && ownWrites.get(file) !== fileTime) {
    return { file, deferred: true };
  }

  if (existing !== null && c.twoWay) {
    const [, region] = splitRegion(existing);
    if (region !== null) {
      for (const item of parseRegion(region)) {
        if (item.id) {
          const t = store.get("tasks", item.id);
          if (!t) continue;
          const noteIsNewer = fileTime > new Date(t.updatedAt).getTime() + 500;
          if (!noteIsNewer) continue;
          const patch = {};
          if (item.done !== (t.status === "done")) patch.status = item.done ? "done" : "todo";
          const unchanged = item.raw.replace(ID_RE, "").trim() === taskText(t, { wiki: true });
          if (!unchanged && item.title && item.title !== t.title) patch.title = item.title;
          if (Object.keys(patch).length) {
            store.update("tasks", t.id, patch, "obsidian");
            pulled++;
          }
        } else if (item.title) {
          // A line typed straight into the Keel section of the daily note becomes a task.
          store.create("tasks", { title: item.title, date, status: item.done ? "done" : "todo", source: "obsidian" }, "obsidian");
          created++;
        }
      }
    }
  }

  if (existing === null) {
    // Don't create empty daily notes for days you haven't planned in Keel.
    const day = store.getDay(date);
    if (!store.tasksForDay(date).length && !day.intention && !day.reflectedAt) return { file, skipped: true };
  }

  const heading = (c.heading || "Keel").trim();
  const body = `## ${heading}\n\n${dayBody(date, { wiki: true, ids: true })}`;
  let next;
  if (existing === null) {
    const tpl = applyTemplate(c, date);
    next = withRegion(tpl, body);
  } else {
    next = withRegion(existing, body);
  }
  if (next !== existing) write(file, next);
  lastSynced.set(file, mtimeMs(file));
  if (pulled || created) ctx?.log("info", `Read ${pulled + created} change${pulled + created === 1 ? "" : "s"} from ${path.basename(file)}.`);
  return { file, pulled, created, wrote: next !== existing };
}

function managedFile(file, title, body, frontmatter) {
  const existing = readTextIfExists(file);
  const fm = `---\n${Object.entries(frontmatter).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`;
  let next;
  if (existing === null) next = `${fm}# ${title}\n\n${START}\n${body.trim()}\n${END}\n\n## Notes\n\n`;
  else next = withRegion(existing, body);
  if (next !== existing) write(file, next);
}

/** One note per long-term desire and goal, so daily notes link into them and backlinks show the work. */
export function syncNorthStar(ctx) {
  const c = cfg();
  if (!c.writeNorthStar) return;
  const folder = vaultFile(c.northStarFolder || "Keel/North Star", c);
  fs.mkdirSync(folder, { recursive: true });
  for (const g of store.list("goals").filter((x) => !x.archived)) {
    const name = goalNoteName(g);
    const file = path.join(folder, `${name}.md`);
    const prev = g.ext?.obsidianFile;
    if (prev && prev !== file && fs.existsSync(prev) && !fs.existsSync(file)) {
      try { fs.renameSync(prev, file); } catch { /* keep old file if it's locked */ }
    }
    if (prev !== file) store.setExt("goals", g.id, "obsidianFile", file);
    const parent = g.parentId ? store.get("goals", g.parentId) : null;
    const body =
      g.kind === "vision"
        ? visionMarkdown(g, { wiki: true })
        : [
            parent ? `Part of [[${goalNoteName(parent)}]]` : "",
            g.why && `**Why it matters:** ${g.why}`,
            g.feeling && `**How it will feel:** *${g.feeling}*`,
            g.targetDate && `**Target:** ${g.targetDate}`,
          ]
            .filter(Boolean)
            .join("\n\n");
    managedFile(file, g.title, body, { keel: g.id, type: g.kind === "vision" ? "long-term desire" : "goal", tags: ["keel"] });
  }
  const summaryFile = path.join(path.dirname(folder), "North Star.md");
  const summary = northStarDocument({ wiki: true });
  if (readTextIfExists(summaryFile) !== summary) write(summaryFile, summary);
  ctx?.log("info", "Updated North Star notes.");
}

export function syncPages() {
  const c = cfg();
  if (!c.writePages) return;
  const folder = vaultFile(c.pagesFolder || "Keel/Pages", c);
  fs.mkdirSync(folder, { recursive: true });
  for (const p of store.list("pages")) {
    const file = path.join(folder, `${sanitizeFileName(p.title || "Untitled")}.md`);
    const md = pageMarkdown(p);
    if (readTextIfExists(file) !== md) write(file, md);
  }
}

export async function sync(ctx, { dates = [store.today()], full = false } = {}) {
  const c = cfg();
  if (!configured(c)) throw new Error("Choose your vault folder first.");
  const results = [];
  for (const d of dates) results.push(await syncDay(d, ctx));
  if (full || ctx?.reasons?.has("goals")) syncNorthStar(ctx);
  if (full || ctx?.reasons?.has("pages")) syncPages();
  return results;
}

const lastSynced = new Map(); // file -> mtime after our last completed sync

/** Cheap check: has today's daily note changed since Keel last synced it? */
export function hasExternalChange(date = store.today()) {
  const c = cfg();
  if (!configured(c) || !c.twoWay) return false;
  const file = dailyNotePath(date, c);
  const m = mtimeMs(file);
  if (!m) return false;
  return lastSynced.get(file) !== m;
}

export function status() {
  const c = cfg();
  const ok = configured(c);
  return {
    configured: ok,
    summary: ok ? `Daily note: ${path.relative(c.vaultPath, dailyNotePath(store.today(), c))}` : "Not set up",
  };
}

export async function test() {
  const c = cfg();
  if (!configured(c)) throw new Error("That vault folder doesn't exist.");
  const file = dailyNotePath(store.today(), c);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.accessSync(path.dirname(file), fs.constants.W_OK);
  return `Keel can write to ${path.relative(c.vaultPath, file)}.`;
}

export const fmt = fmtMinutes;
