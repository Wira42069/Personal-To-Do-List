// Folder export: plain Markdown + a JSON backup in any folder. Point it at Google Drive for desktop,
// OneDrive, Dropbox or iCloud and your plan shows up there too (and in any AI that can read that drive).
import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { atomicWriteSync, readTextIfExists } from "../util.js";
import { dayDocument, northStarDocument } from "../markdown.js";

export const id = "folder";
export const label = "Folder export";

const cfg = () => store.settings().integrations.folder;
let lastBackupAt = 0;

export const configured = () => Boolean(cfg().path && fs.existsSync(cfg().path));

function writeIfChanged(file, content) {
  if (readTextIfExists(file) === content) return false;
  atomicWriteSync(file, content);
  return true;
}

export async function sync(ctx, { dates = [store.today()], full = false } = {}) {
  const c = cfg();
  if (!configured()) throw new Error("Choose a folder that exists on this computer.");
  const root = path.join(c.path, "Keel");
  let wrote = 0;
  if (c.daily) for (const d of dates) wrote += writeIfChanged(path.join(root, "Daily", `${d}.md`), dayDocument(d)) ? 1 : 0;
  if (c.northStar && (full || ctx?.reasons?.has("goals") || !fs.existsSync(path.join(root, "North Star.md")))) {
    wrote += writeIfChanged(path.join(root, "North Star.md"), northStarDocument()) ? 1 : 0;
  }
  if (c.backup && (full || Date.now() - lastBackupAt > 10 * 60_000)) {
    atomicWriteSync(path.join(root, "keel-backup.json"), JSON.stringify(store.exportAll(), null, 1));
    lastBackupAt = Date.now();
  }
  if (wrote && ctx) ctx.log("info", `Wrote ${wrote} file${wrote === 1 ? "" : "s"} to ${root}.`);
  return { wrote };
}

export async function test() {
  const c = cfg();
  if (!c.path) throw new Error("Choose a folder first.");
  if (!fs.existsSync(c.path)) throw new Error("That folder doesn't exist.");
  const dir = path.join(c.path, "Keel");
  fs.mkdirSync(dir, { recursive: true });
  fs.accessSync(dir, fs.constants.W_OK);
  return `Keel can write to ${dir}.`;
}

export function status() {
  return { configured: configured(), summary: configured() ? `Writing to ${path.join(cfg().path, "Keel")}` : "Not set up" };
}
