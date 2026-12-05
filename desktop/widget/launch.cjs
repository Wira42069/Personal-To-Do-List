// Builds (only if needed) and launches the native Windows WPF Keel Clock / Stopwatch Widget.
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(__dirname, "KeelWidget.cs");
const BUILD_PS1 = path.join(__dirname, "build.ps1");
const DATA_DIR = process.env.KEEL_DATA_DIR ? path.resolve(process.env.KEEL_DATA_DIR) : path.join(ROOT, "data");
const EXE = path.join(DATA_DIR, "KeelWidget.exe");

if (process.platform !== "win32") {
  console.error("Keel Desktop Widget is currently supported on Windows.");
  process.exit(1);
}

const needsBuild = !fs.existsSync(EXE) || (fs.existsSync(SRC) && fs.statSync(SRC).mtimeMs > fs.statSync(EXE).mtimeMs);
if (needsBuild) {
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", BUILD_PS1], {
    cwd: ROOT,
    env: process.env,
    windowsHide: true,
    stdio: "inherit",
  });
}

const detached = process.argv.includes("--detached");
const child = spawn(EXE, ["--root", ROOT], {
  cwd: ROOT,
  env: process.env,
  detached,
  windowsHide: false,
  stdio: "ignore",
});

if (detached) {
  child.unref();
  process.exit(0);
} else {
  child.on("exit", (code) => process.exit(code ?? 0));
}
