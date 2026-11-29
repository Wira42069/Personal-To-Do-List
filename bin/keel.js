#!/usr/bin/env node
// Keel from the terminal. Starts Keel in the background if it isn't running.
//   keel                       today's plan
//   keel add "call mom 15m"    add tasks (several arguments = several tasks)
//   keel plan                  type or pipe your day; Ctrl+Z then Enter (Windows) or Ctrl+D to finish
//   keel done 2 | keel done mom  complete by number or title
//   keel pull "scrolling"      log a short-term pull and get grounded
//   keel goals | keel week | keel sync | keel context | keel open | keel start
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.KEEL_PORT) || 5335;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = process.env.KEEL_DATA_DIR ? path.resolve(process.env.KEEL_DATA_DIR) : path.join(ROOT, "data");

const dim = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);

function token() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, "secrets.json"), "utf8")).apiToken || "";
  } catch {
    return "";
  }
}

async function alive() {
  try {
    return (await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1200) })).ok;
  } catch {
    return false;
  }
}

async function ensureRunning() {
  if (await alive()) return;
  const child = spawn(process.execPath, [path.join(ROOT, "server", "index.js")], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await alive()) return;
  }
  throw new Error(`Keel didn't start. Try: node "${path.join(ROOT, "server", "index.js")}"`);
}

async function api(method, p, body) {
  await ensureRunning();
  const res = await fetch(BASE + p, {
    method,
    headers: { "Content-Type": "application/json", "X-Keel-Client": "cli", Authorization: `Bearer ${token()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const isJson = (res.headers.get("content-type") || "").includes("json");
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) throw new Error((isJson && data.error) || res.statusText);
  return data;
}

const fmt = (m) => (!m ? "" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);

async function showToday() {
  const v = await api("GET", "/api/today");
  console.log(bold(new Date(`${v.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })));
  if (v.day.intention) console.log(dim(`Today I want to feel: ${v.day.intention}`));
  console.log("");
  if (!v.tasks.length) console.log('Nothing planned yet. Try: keel add "first thing 30m"');
  v.tasks.forEach((t, i) => {
    const meta = [t.time, fmt(t.estimateMin), t.goal].filter(Boolean).join(", ");
    console.log(`${String(i + 1).padStart(2)}. ${t.status === "done" ? "[x]" : "[ ]"} ${t.status === "done" ? dim(t.title) : t.title}${meta ? dim(`  ${meta}`) : ""}`);
  });
  return v;
}

function readStdin() {
  return new Promise((resolve) => {
    let s = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => (s += d));
    process.stdin.on("end", () => resolve(s));
  });
}

async function main() {
  const [cmd = "today", ...args] = process.argv.slice(2);
  switch (cmd) {
    case "today":
    case "ls":
      await showToday();
      break;
    case "add": {
      if (!args.length) throw new Error('Usage: keel add "task one 30m" "task two"');
      const out = await api("POST", "/api/capture", { tasks: args });
      for (const t of out.tasks) console.log(`Added: ${t.title}${t.date !== out.tasks[0].date ? ` (${t.date})` : ""}`);
      break;
    }
    case "plan": {
      if (process.stdin.isTTY) console.log(dim("Write your day, one thing per line. Finish with Ctrl+Z then Enter (Windows) or Ctrl+D."));
      const text = args.length ? args.join("\n") : await readStdin();
      const out = await api("POST", "/api/plan", { text });
      console.log(`Planned ${out.tasks.length} task${out.tasks.length === 1 ? "" : "s"}.`);
      await showToday();
      break;
    }
    case "done":
    case "undo": {
      const v = await api("GET", "/api/today");
      const q = args.join(" ").trim();
      const t = /^\d+$/.test(q) ? v.tasks[Number(q) - 1] : v.tasks.find((x) => x.title.toLowerCase().includes(q.toLowerCase()));
      if (!t) throw new Error(`No task matches "${q}". Run keel to see today's list.`);
      await api("POST", `/api/tasks/${t.id}/complete`, { done: cmd === "done" });
      console.log(`${cmd === "done" ? "Done" : "Reopened"}: ${t.title}`);
      break;
    }
    case "pull": {
      const what = args.join(" ") || "something short-term";
      const state = await api("GET", "/api/state");
      const visions = state.goals.filter((g) => g.kind === "vision" && !g.archived);
      const map = state.temptations.find((t) => what.toLowerCase().includes(t.pull.toLowerCase()));
      const v = (map && state.goals.find((g) => g.id === map.visionId)) || visions[Math.floor(Math.random() * visions.length)];
      await api("POST", "/api/pulls", { text: what, visionId: v?.id, outcome: "rode" });
      console.log(dim("Noticed. Let it crest and pass; it will."));
      if (v) {
        console.log(`\n  ${bold(v.title)}`);
        if (v.feeling) console.log(`  ${v.feeling}`);
      }
      if (map?.instead) console.log(dim(`\n  Instead: ${map.instead}`));
      break;
    }
    case "goals": {
      const { goals } = await api("GET", "/api/goals");
      for (const v of goals.filter((g) => g.kind === "vision" && !g.archived)) {
        console.log(bold(v.title));
        if (v.feeling) console.log(dim(`  ${v.feeling}`));
        for (const g of goals.filter((x) => x.parentId === v.id && !x.archived)) console.log(`  - ${g.title}`);
      }
      break;
    }
    case "week": {
      const w = await api("GET", "/api/week");
      for (const r of w.byVision) console.log(`${r.title}: ${r.tasksDone} done, ${fmt(r.focusMin) || "0m"} focus`);
      console.log(dim(`Pulls: ${w.pulls.total} noticed, ${w.pulls.rode} ridden out`));
      break;
    }
    case "sync":
      await api("POST", "/api/sync", {});
      console.log("Synced.");
      break;
    case "context":
      process.stdout.write(await api("GET", "/api/context"));
      break;
    case "open":
      await ensureRunning();
      spawn(process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open", process.platform === "win32" ? ["/c", "start", "", `http://localhost:${PORT}`] : [`http://localhost:${PORT}`], { detached: true, stdio: "ignore" }).unref();
      break;
    case "start":
      await import(pathToFileURL(path.join(ROOT, "server", "index.js")).href).then((m) => m.startServer());
      break;
    case "help":
    case "--help":
    case "-h":
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 9).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
      break;
    default:
      throw new Error(`Unknown command "${cmd}". Run keel help.`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
