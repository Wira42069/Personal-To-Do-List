// Starts Keel: loads data, serves the UI + API on http://localhost:5335 and runs the sync hub.
import http from "node:http";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import * as store from "./store.js";
import * as hub from "./integrations/index.js";
import * as library from "./library.js";
import * as binusmaya from "./integrations/binusmaya.js";
import * as widgetBridge from "./widgetBridge.js";
import { createHandler } from "./app.js";
import { DEFAULT_PORT, VERSION } from "./util.js";

export const port = () => Number(process.env.KEEL_PORT) || DEFAULT_PORT;

export function openBrowser(url) {
  const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" }).unref();
  } catch { /* opening a browser is a convenience */ }
}

/** Starts the server. `log` lets the MCP process keep stdout clean for the protocol. */
export async function startServer({ log = console.log } = {}) {
  const p = port();
  store.load();
  store.hookShutdown();
  const handler = createHandler({ port: p });
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(p, "127.0.0.1", resolve);
  });
  // Also answer on IPv6 loopback; some tools resolve "localhost" to ::1 first.
  const server6 = http.createServer(handler);
  server6.on("error", () => {});
  server6.listen(p, "::1");
  hub.start();
  library.load();
  binusmaya.start();
  widgetBridge.start();
  log(`Keel ${VERSION} is running at http://localhost:${p}`);
  log(`Data file: ${store.dataFile()}`);
  return { server, port: p };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer()
    .then(({ port: p }) => {
      if (process.argv.includes("--open")) openBrowser(`http://localhost:${p}`);
    })
    .catch((err) => {
      if (err.code === "EADDRINUSE") {
        console.error(`Port ${port()} is already in use. Keel may already be running: open http://localhost:${port()}`);
        if (process.argv.includes("--open")) openBrowser(`http://localhost:${port()}`);
        process.exit(0);
      }
      console.error(err);
      process.exit(1);
    });
}
