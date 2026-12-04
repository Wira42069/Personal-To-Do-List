// Agents that can use Keel: Claude Code CLI, T3 Code and OpenMausBot (both run Claude Code / Codex
// underneath and read Claude's user-level MCP servers and skills), plus Codex.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { ROOT, readTextIfExists, atomicWriteSync } from "./util.js";

const home = os.homedir();
const CLAUDE_JSON = path.join(home, ".claude.json");
const SKILL_DIR = path.join(home, ".claude", "skills", "keel");
const SKILL_FILE = path.join(SKILL_DIR, "SKILL.md");

function readJson(file) {
  const raw = readTextIfExists(file);
  if (!raw) return null;
  try {
    return JSON.parse(raw.replace(/^﻿/, ""));
  } catch {
    return null;
  }
}

export function claudeCli() {
  const candidates = [
    path.join(home, ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude"),
    path.join(process.env.APPDATA || "", "npm", "claude.cmd"),
  ];
  return candidates.find((c) => c && fs.existsSync(c)) || null;
}

const mcpCommand = () => ({ command: process.execPath, args: [path.join(ROOT, "server", "mcp.js")] });

export function status() {
  const cj = readJson(CLAUDE_JSON);
  const omb = path.join(home, ".openmausbot");
  const ombCfg = readJson(path.join(omb, "config.json"));
  const codex = readTextIfExists(path.join(home, ".codex", "config.toml")) || "";
  const skill = readTextIfExists(SKILL_FILE);
  return {
    claudeCode: { cli: claudeCli(), installed: Boolean(cj?.mcpServers?.keel), configFile: CLAUDE_JSON },
    skill: { installed: Boolean(skill), current: skill === skillText(), file: SKILL_FILE },
    t3: { installed: fs.existsSync(path.join(home, ".t3")) },
    openmausbot: {
      installed: fs.existsSync(omb),
      readsClaudeMcp: Boolean(ombCfg?.features?.claudeUserMcp),
      readsClaudeSkills: Boolean(ombCfg?.features?.claudeUserSkills),
    },
    codex: { installed: /\[mcp_servers\.keel\]/.test(codex), exists: fs.existsSync(path.join(home, ".codex")) },
    command: `claude mcp add keel --scope user -- "${mcpCommand().command}" "${mcpCommand().args[0]}"`,
  };
}

/** Registers Keel's MCP server at Claude Code's user scope, through the claude CLI. */
export function installClaudeCode() {
  const cli = claudeCli();
  if (!cli) return Promise.reject(new Error("Couldn't find the claude command. Run this in a terminal instead: " + status().command));
  const { command, args } = mcpCommand();
  return new Promise((resolve, reject) => {
    execFile(cli, ["mcp", "add", "keel", "--scope", "user", "--", command, ...args], { windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => {
      const out = `${stdout || ""}${stderr || ""}`.trim();
      if (err && !/already exists/i.test(out)) return reject(new Error(out || err.message));
      resolve(/already exists/i.test(out) ? "Keel was already set up in Claude Code." : "Added Keel to Claude Code. New Claude sessions (in the terminal, T3 Code and OpenMausBot) can use it.");
    });
  });
}

export function skillText() {
  return `---
name: keel
description: Use Keel, the user's personal planner (tasks, inbox of ideas, calendar with classes and deadlines, long-term desires, and passages from their own book library). Use when the user plans their day or week, asks what to do now, mentions a new idea or interest to remember, a class, exam or deadline, feels unmotivated or distracted, or asks about their goals.
---

# Keel

Keel is the user's planner, running locally and exposed through the \`keel\` MCP server. Prefer Keel's tools over keeping lists in the chat, so everything ends up in one place (Keel also mirrors it to their Obsidian vault).

## Starting the day or "what should I do now?"
1. Call \`keel_morning_brief\`. It gives today's schedule, the nearest deadlines, and a suggested "one thing" with its first step.
2. Help them commit to ONE thing for the first deep-work block. Make the first step tiny and physical ("open the repo and run the tests"), since starting is the hard part for them.
3. When they agree, call \`keel_set_one_thing\` with that task's id and first step. Keel's Today page then leads with it and its Start button opens a focus timer. Add any missing steps with \`keel_add_tasks\`.

## Capturing
- A random idea, interest, thing to try, book to read, or "someday" pursuit: \`keel_capture_idea\` (it goes to the inbox; set \`horizon\` to today/week/month/someday if they said when).
- Concrete work for a specific day: \`keel_add_tasks\`.
- A class, exam, meeting or deadline: \`keel_add_event\`.

## Planning the week
Call \`keel_inbox\` and \`keel_calendar\`, then help them choose what belongs to this week (move ideas with \`keel_update_idea\`), what waits for the month, and what to drop. Keep the week small: three meaningful pursuits beat ten.

## Motivation
When they're stuck, anxious or unmotivated, call \`keel_library\` with what they're facing. It returns passages from books they own (Jung, Dostoevsky, Nietzsche, Piaget, Peterson, Kierkegaard and others). Quote only from what it returns, name the book, and turn it into one small action. Never invent quotations.

## Tone
Brief, warm, concrete, no judgment. They struggle with task initiation, prioritisation and working memory; reduce choices, don't add them.
`;
}

export function installSkill() {
  fs.mkdirSync(SKILL_DIR, { recursive: true });
  atomicWriteSync(SKILL_FILE, skillText());
  return `Installed the Keel skill at ${SKILL_FILE}. Claude Code, T3 Code and OpenMausBot pick it up in new sessions.`;
}
