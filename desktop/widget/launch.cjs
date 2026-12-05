// Clean launcher for the standalone Keel Desktop Clock / Stopwatch Widget.
// Clears ELECTRON_RUN_AS_NODE so launching from Electron-hosted terminals (VS Code, T3 Code, etc.) always works.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const ENTRY = path.join(__dirname, "main.cjs");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let electronBin;
try {
  electronBin = require("electron");
} catch {
  electronBin = path.join(ROOT, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
}

if (typeof electronBin !== "string" || !fs.existsSync(electronBin)) {
  console.error("Electron binary not found. Run `npm install` in the Keel folder first.");
  process.exit(1);
}

const detached = process.argv.includes("--detached");
const child = spawn(electronBin, [ENTRY], {
  cwd: ROOT,
  env,
  detached,
  windowsHide: false,
  stdio: detached ? "ignore" : "inherit",
});

if (detached) {
  child.unref();
  process.exit(0);
} else {
  child.on("exit", (code) => process.exit(code ?? 0));
}
