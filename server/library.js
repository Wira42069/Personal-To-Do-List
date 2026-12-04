// The library: passages from the user's own books, matched to what they're doing today.
// Text is extracted locally by scripts/library_index.py; nothing is fetched from the web.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as store from "./store.js";
import { ROOT, nowIso, dateKey, addDays } from "./util.js";

export const FIGURES = {
  jung: { name: "Carl Jung", short: "Jung", match: /carl jung|^jung\b|beginners-guide-to-jungian/i },
  dostoevsky: { name: "Fyodor Dostoevsky", short: "Dostoevsky", match: /dostoevsky|dostoyevsky/i, novel: true, skip: /graphic novel/i },
  nietzsche: { name: "Friedrich Nietzsche", short: "Nietzsche", match: /nietzsche/i },
  piaget: { name: "Jean Piaget", short: "Piaget", match: /jean piaget|piagetian/i, skip: /summary|original french|book list|comments on comments/i },
  peterson: { name: "Jordan Peterson", short: "Peterson", match: /jordan (b\. )?peterson|peterson_/i },
  kierkegaard: { name: "Søren Kierkegaard", short: "Kierkegaard", match: /kierkegaard/i },
  frankl: { name: "Frankl, Tillich & Becker", short: "Frankl", match: /frankl|tillich|ernest becker|scott peck/i },
  neumann: { name: "Erich Neumann", short: "Neumann", match: /erich neumann/i },
  stoics: { name: "The Stoics", short: "Stoics", match: /epictetus|seneca|stockdale|marcus aurelius/i },
  tolstoy: { name: "Leo Tolstoy", short: "Tolstoy", match: /tolstoy/i, novel: true },
  campbell: { name: "Campbell & Eliade", short: "Campbell", match: /joseph campbell|eliade - (the sacred|rites)|robert johnson - inner work/i },
  craft: {
    name: "Craft & habits",
    short: "Craft",
    blurb: "Deep Work, Make It Stick, Atomic Habits, Flow and other books on how to work and learn",
    match: /deep work|make it stick|atomic habits|tiny habits|csikszentmihalyi|four thousand weeks|eat that frog|smart but scattered|win friends|checklist manifesto|dweck|refactor your wetware|algorithms to live by|carl rogers - on becoming/i,
  },
};

const SKIP_ALWAYS = /general index|general bibliography|\bred book\.pdf$|catalog of programming/i;
const MAX_BYTES = 120 * 1024 * 1024;
const LIB_DIR = () => path.join(store.DATA_DIR, "library");
const PASSAGES_FILE = () => path.join(LIB_DIR(), "passages.json");

let corpus = { books: [], passages: [], builtAt: null };
let authors = new Map(); // "figure|title" -> the author named in the book's file name
let job = null; // { startedAt, done, total, book, log: [], error }
const recent = []; // passage ids shown lately, so a draw doesn't repeat

function cfg() {
  return store.settings().library || {};
}

// Download and OCR leftovers on a filename: "-en-ocr-tu", " (1)", " copy".
const DUP_SUFFIX = /(?:[-_ ](?:en|ocr|tu|copy|eng))+$|\s*\(\d+\)$/i;

/** Every PDF/EPUB under the folder that belongs to a chosen figure, one copy per title. */
export function scanBooks(folder = cfg().folder, figures = cfg().figures || Object.keys(FIGURES)) {
  if (!folder || !fs.existsSync(folder)) return [];
  const files = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3 && !/_files$/i.test(e.name)) walk(full, depth + 1);
      } else if (/\.(pdf|epub)$/i.test(e.name)) files.push(full);
    }
  };
  walk(folder, 0);
  const byTitle = new Map();
  for (const file of files) {
    const base = path.basename(file).replace(/\.(pdf|epub)$/i, "");
    if (SKIP_ALWAYS.test(path.basename(file))) continue;
    const figure = figures.find((f) => FIGURES[f] && FIGURES[f].match.test(base) && !FIGURES[f].skip?.test(base));
    if (!figure) continue;
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      continue;
    }
    if (size > MAX_BYTES || size < 20_000) continue;
    let title = base.replace(/^[^-–]+\s[-–]\s*/, "").replace(/^Vol \d+(\.\d)?_/i, "").replace(/_/g, ": ").replace(/\s+/g, " ").trim() || base;
    title = title.replace(DUP_SUFFIX, "").trim() || title;
    const key = `${figure}|${title.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "")}`;
    const prev = byTitle.get(key);
    // Prefer EPUB (cleaner text), then an OCR'd copy (it surely has a text layer), then the smaller PDF.
    const rank = (f) => (/\.epub$/i.test(f) ? 2 : /ocr/i.test(path.basename(f)) ? 1 : 0);
    const better = !prev || rank(file) > rank(prev.path) || (rank(file) === rank(prev.path) && size < prev.size);
    if (better) byTitle.set(key, { path: file, title, figure, size, novel: Boolean(FIGURES[figure].novel) });
  }
  return [...byTitle.values()].sort((a, b) => a.figure.localeCompare(b.figure) || a.title.localeCompare(b.title));
}

let loadedMtime = 0;

export function load() {
  try {
    loadedMtime = fs.statSync(PASSAGES_FILE()).mtimeMs;
    const data = JSON.parse(fs.readFileSync(PASSAGES_FILE(), "utf8"));
    corpus = { books: data.books || [], passages: data.passages || [], builtAt: data.builtAt || null };
  } catch {
    corpus = { books: [], passages: [], builtAt: null };
  }
  authors = new Map(corpus.books.map((b) => [`${b.figure}|${b.title}`, authorFromFile(b.path)]));
  return corpus;
}

/** Picks up a passages file rebuilt outside this process (e.g. the indexer run by hand). */
function fresh() {
  try {
    if (fs.statSync(PASSAGES_FILE()).mtimeMs !== loadedMtime) load();
  } catch { /* not built yet */ }
}

export function status() {
  fresh();
  const byFigure = {};
  for (const p of corpus.passages) byFigure[p.figure] = (byFigure[p.figure] || 0) + 1;
  const characters = {};
  for (const p of corpus.passages) if (p.character) characters[p.character] = (characters[p.character] || 0) + 1;
  return {
    folder: cfg().folder,
    folderExists: Boolean(cfg().folder && fs.existsSync(cfg().folder)),
    builtAt: corpus.builtAt,
    passages: corpus.passages.length,
    books: corpus.books,
    figures: Object.entries(FIGURES).map(([id, f]) => ({
      id,
      name: f.name,
      short: f.short,
      blurb: f.blurb || "",
      enabled: (cfg().figures || []).includes(id),
      passages: byFigure[id] || 0,
      books: corpus.books.filter((b) => b.figure === id && b.ok).length,
    })),
    characters: Object.entries(characters).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    job: job && { startedAt: job.startedAt, done: job.done, total: job.total, book: job.book, finishedAt: job.finishedAt, error: job.error, running: !job.finishedAt },
  };
}

/** Starts (re)indexing in the background. Already-indexed books come from the cache in seconds. */
export function startIndex() {
  if (job && !job.finishedAt) return status();
  const books = scanBooks();
  if (!books.length) throw new Error(cfg().folder && fs.existsSync(cfg().folder) ? "No books by the chosen figures were found in that folder." : "Choose the folder that holds your books first.");
  fs.mkdirSync(LIB_DIR(), { recursive: true });
  const jobFile = path.join(LIB_DIR(), "job.json");
  fs.writeFileSync(jobFile, JSON.stringify({ out: LIB_DIR(), maxPages: cfg().maxPagesPerBook || 900, books }));
  job = { startedAt: nowIso(), done: 0, total: books.length, book: "", finishedAt: null, error: null };
  const py = cfg().python || "python";
  const child = spawn(py, ["-I", path.join(ROOT, "scripts", "library_index.py"), jobFile], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf8" } });
  let buf = "";
  let errText = "";
  child.stdout.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const msg = JSON.parse(line);
        if (msg.type === "progress") Object.assign(job, { done: msg.done, total: msg.total, book: msg.book });
        store.bus.emit("library", { kind: "progress" });
      } catch { /* not ours */ }
    }
  });
  child.stderr.on("data", (d) => {
    errText = (errText + d.toString("utf8")).slice(-2000);
  });
  child.on("error", (err) => {
    job.error = err.code === "ENOENT" ? `Couldn't run "${py}". Install Python 3 with pypdf (pip install pypdf), or set its path in the Library settings.` : err.message;
    job.finishedAt = nowIso();
    store.bus.emit("library", { kind: "done" });
  });
  child.on("close", (code) => {
    if (job.finishedAt) return;
    job.finishedAt = nowIso();
    if (code !== 0) job.error = /No module named 'pypdf'/.test(errText) ? "Python is missing pypdf. Run: pip install pypdf" : errText.trim().split("\n").pop() || `Indexer stopped (code ${code}).`;
    load();
    store.bus.emit("library", { kind: "done" });
  });
  return status();
}

// ------------------------------------------------------------------ choosing passages

const STOP = new Set("the a an and or of to in on for with my me i is are be it this that at by from as do get make write finish start study read work task final project".split(" "));
const words = (s) => String(s || "").toLowerCase().match(/[a-z]{3,}/g)?.filter((w) => !STOP.has(w)) || [];

/** A small deterministic random generator so a "seed" gives the same draw. */
function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Themes that fit the moment: the area of today's main work, plus what's been hard lately. */
export function themesFor({ taskId, area } = {}) {
  const areas = store.settings().areas || [];
  const task = taskId ? store.get("tasks", taskId) : null;
  const idea = task ? store.list("ideas").find((i) => i.taskId === task.id) : null;
  const areaKey = area || idea?.area || guessArea(task?.title || "");
  const themes = new Set(areas.find((a) => a.key === areaKey)?.themes || ["work", "meaning"]);
  const today = store.today();
  const pulls = store.list("pulls").filter((p) => store.dayOf(p.at) >= addDays(today, -3)).length;
  if (pulls > 3) themes.add("discipline");
  const h = new Date().getHours();
  if (h < 11) themes.add("courage");
  if (h >= 20) themes.add("time");
  return { themes: [...themes], area: areaKey };
}

const AREA_WORDS = {
  study: /data mining|web prog|operating system|\bos\b|nlp|global marketing|venture|assignment|exam|course|lecture|class|quiz|final project|homework|binus/i,
  career: /intern|job|cv|resume|certif|portfolio|leetcode|interview|cto|startup|github|aws|cloud/i,
  mind: /read|book|psycholog|jung|dostoevsky|nietzsche|literature|novel|philosoph/i,
  social: /friend|social|talk|call|party|date|funny|humou?r|conversation|meet|anxiety|confiden/i,
  body: /gym|workout|run|lift|push|pull-up|squat|diet|protein|skin|hair|groom|fashion|clothes|outfit|sleep/i,
  systems: /learn|anki|memory|system|habit|plan|productiv|notes|obsidian|efficien|spaced|technique/i,
};

export function guessArea(text) {
  for (const [key, rx] of Object.entries(AREA_WORDS)) if (rx.test(text)) return key;
  return null;
}

const WISE = new Set(["Alyosha", "Father Zosima", "Zosima", "Prince Myshkin", "Myshkin"]);

/**
 * Draws one passage. Filters by figure/character when given, prefers the moment's themes and any
 * words shared with `query`, and avoids passages shown recently.
 */
export function draw({ figure, character, themes = [], query = "", seed, exclude = [] } = {}) {
  fresh();
  let pool = corpus.passages;
  if (!pool.length) return null;
  if (figure) pool = pool.filter((p) => p.figure === figure);
  if (character) pool = pool.filter((p) => p.character === character);
  if (!pool.length) return null;
  const q = new Set(words(query));
  const skip = new Set([...recent, ...exclude]);
  const scored = pool.map((p) => {
    let s = p.score || 0;
    for (const t of p.themes || []) if (themes.includes(t)) s += 2.2;
    if (q.size) {
      let overlap = 0;
      for (const w of new Set(words(p.text))) if (q.has(w)) overlap++;
      s += overlap * 2.5;
    }
    if (!character) {
      // Unfiltered draws lean toward the novels' wiser voices and away from plain narration.
      if (WISE.has(p.character)) s += 1.5;
      else if (p.character) s -= 1;
      if (FIGURES[p.figure]?.novel && !/[“‘"]/.test(p.text)) s -= 1.5;
    }
    if (skip.has(p.id)) s -= 50;
    return [s, p];
  });
  scored.sort((a, b) => b[0] - a[0]);
  const top = scored.slice(0, 40);
  const r = rng(seed ?? `${Date.now()}`);
  // Weighted pick among the best, so the same moment doesn't always give the same line.
  const min = top[top.length - 1][0];
  const weights = top.map(([s]) => Math.max(0.2, s - min + 0.5) ** 1.5);
  let x = r() * weights.reduce((a, b) => a + b, 0);
  let pick = top[0][1];
  for (let i = 0; i < top.length; i++) {
    x -= weights[i];
    if (x <= 0) {
      pick = top[i][1];
      break;
    }
  }
  recent.push(pick.id);
  if (recent.length > 60) recent.shift();
  return decorate(pick);
}

/** Several passages relevant to a question, for grounding an AI answer in the user's own books. */
export function retrieve({ query, figure, character, themes = [], limit = 6 }) {
  fresh();
  let pool = corpus.passages;
  if (figure) pool = pool.filter((p) => p.figure === figure);
  if (character) pool = pool.filter((p) => p.character === character);
  const q = new Set(words(query));
  return pool
    .map((p) => {
      let s = (p.score || 0) * 0.4;
      for (const t of p.themes || []) if (themes.includes(t)) s += 1.5;
      for (const w of new Set(words(p.text))) if (q.has(w)) s += 3;
      return [s, p];
    })
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit)
    .map(([, p]) => decorate(p));
}

/** "Robert Johnson - Inner Work.epub" -> "Robert Johnson" (files are named "Author - Title"). */
function authorFromFile(file = "") {
  const m = path.basename(file).match(/^(.+?)\s[-–]\s/);
  return m ? m[1].trim() : "";
}

function decorate(p) {
  const f = FIGURES[p.figure];
  const figureName = f?.name || p.figure;
  const figureShort = f?.short || p.figure;
  // Grouped figures (the Stoics, "Frankl, Tillich & Becker", craft books…) are cited by the book's real author.
  const group = /[,&]|^the /i.test(figureName) || p.figure === "craft";
  const fileAuthor = authors.get(`${p.figure}|${p.book}`) || "";
  const author = group && fileAuthor ? fileAuthor : figureName;
  const authorShort = group && fileAuthor ? fileAuthor : figureShort;
  return { ...p, figureName, figureShort, author, authorShort };
}

/** The passage for the morning: stable for the day unless the user asks for another. */
export function sparkFor({ date = store.today(), taskId, figure, character, again = 0 } = {}) {
  const task = taskId ? store.get("tasks", taskId) : null;
  const { themes, area } = themesFor({ taskId });
  const passage = draw({ figure, character, themes, query: task ? `${task.title} ${task.firstStep || ""}` : "", seed: `${date}|${taskId || ""}|${figure || ""}|${character || ""}|${again}` });
  return { passage, themes, area, task: task ? { id: task.id, title: task.title } : null };
}

export const passageById = (id) => {
  const p = corpus.passages.find((x) => x.id === id);
  return p ? decorate(p) : null;
};

export const ready = () => {
  fresh();
  return corpus.passages.length > 0;
};

/** Plain keyword search across passages, for the Library page. */
export function search(q, { figure, limit = 30 } = {}) {
  fresh();
  const needle = String(q || "").toLowerCase().trim();
  if (!needle) return [];
  const terms = needle.split(/\s+/).filter(Boolean);
  return corpus.passages
    .filter((p) => (!figure || p.figure === figure) && terms.every((t) => p.text.toLowerCase().includes(t) || p.book.toLowerCase().includes(t)))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, limit)
    .map(decorate);
}
export { dateKey };
