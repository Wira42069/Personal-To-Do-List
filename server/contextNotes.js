// Context parsing, matching, and Markdown checkbox counting for Context Sticky Notes.

const BROWSER_PROCS = new Set([
  "brave", "chrome", "msedge", "firefox", "opera", "vivaldi", "arc", "zen", "waterfox",
]);

const BROWSER_TITLE_SUFFIX_RE = /\s+[-–—]\s+(Brave|Google Chrome|Microsoft Edge|Mozilla Firefox|Opera|Vivaldi|Arc|Zen Browser)(?:\s*[-–—].*)?$/i;

const APP_LABELS = {
  brave: "Brave",
  chrome: "Chrome",
  msedge: "Edge",
  firefox: "Firefox",
  claude: "Claude",
  "t3 code": "T3 Code",
  "t3-code": "T3 Code",
  t3code: "T3 Code",
  code: "VS Code",
  cursor: "Cursor",
  obsidian: "Obsidian",
  notion: "Notion",
  discord: "Discord",
  slack: "Slack",
  spotify: "Spotify",
  windowsterminal: "Terminal",
  explorer: "File Explorer",
  winword: "Word",
  excel: "Excel",
  powerpnt: "PowerPoint",
};

/** Count open `- [ ]` and checked `- [x]` checkboxes in Markdown text. */
export function countCheckboxes(content = "") {
  let open = 0;
  let checked = 0;
  for (const line of String(content || "").split(/\r?\n/)) {
    if (/^\s*[-*+]\s+\[\s\]\s*/.test(line)) open += 1;
    else if (/^\s*[-*+]\s+\[[xX]\]\s*/.test(line)) checked += 1;
  }
  return { open, checked };
}

/** Normalize a Windows process name like "Brave.exe" -> "brave". */
export function normalizeProcess(proc = "") {
  return String(proc || "")
    .trim()
    .replace(/\.exe$/i, "")
    .toLowerCase();
}

function cleanTitle(rawTitle = "", proc = "") {
  let t = String(rawTitle || "").trim();
  if (!t) return "";
  if (BROWSER_PROCS.has(proc)) {
    t = t.replace(BROWSER_TITLE_SUFFIX_RE, "").trim();
  }
  return t;
}

function parseUrlParts(rawUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return { url: "", host: "", docId: "", pathHint: "" };
  let normalized = s;
  if (!/^https?:\/\//i.test(normalized)) {
    // UI Automation from Chromium address bar often omits "https://".
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i.test(normalized)) {
      normalized = `https://${normalized}`;
    } else if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(normalized)) {
      normalized = `http://${normalized}`;
    } else {
      return { url: "", host: "", docId: "", pathHint: "" };
    }
  }
  try {
    const u = new URL(normalized);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const p = u.pathname || "/";
    let docId = "";

    // Google Docs / Sheets / Slides / Forms
    const gdoc = /^\/(document|spreadsheets|presentation|forms)\/d\/([a-zA-Z0-9_-]{10,})/.exec(p);
    if (host === "docs.google.com" && gdoc) docId = `gdoc:${gdoc[1]}:${gdoc[2]}`;
    // Google Drive folder/file
    const gdrive = /^\/drive(?:\/u\/\d+)?\/folders\/([a-zA-Z0-9_-]{8,})/.exec(p);
    if (!docId && host === "drive.google.com" && gdrive) docId = `gdrive:${gdrive[1]}`;
    // Claude web chats
    const claudeChat = /^\/chat\/([a-zA-Z0-9_-]{8,})/.exec(p);
    if (!docId && host === "claude.ai" && claudeChat) docId = `claude:${claudeChat[1]}`;
    // ChatGPT conversations
    const gptChat = /^\/c\/([a-zA-Z0-9_-]{8,})/.exec(p);
    if (!docId && (host === "chatgpt.com" || host === "chat.openai.com") && gptChat) docId = `chatgpt:${gptChat[1]}`;
    // Gemini chats
    const gemChat = /^\/app\/([a-zA-Z0-9_-]{6,})/.exec(p);
    if (!docId && host === "gemini.google.com" && gemChat) docId = `gemini:${gemChat[1]}`;
    // Notion pages (32-hex suffix)
    const notionId = /([0-9a-f]{32})(?:$|[?#])/i.exec(p);
    if (!docId && (host === "notion.so" || host.endsWith(".notion.site")) && notionId) docId = `notion:${notionId[1].toLowerCase()}`;
    // GitHub PR / Issue / Repo
    const gh = /^\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)/.exec(p);
    if (!docId && host === "github.com" && gh) docId = `gh:${gh[1].toLowerCase()}#${gh[3]}`;
    // Figma files
    const figma = /^\/(file|design|board)\/([a-zA-Z0-9_-]{8,})/.exec(p);
    if (!docId && host === "figma.com" && figma) docId = `figma:${figma[2]}`;

    return { url: u.href, host, docId, pathHint: p };
  } catch {
    return { url: "", host: "", docId: "", pathHint: "" };
  }
}

function prettyAppLabel(proc, title) {
  if (APP_LABELS[proc]) return APP_LABELS[proc];
  if (proc) return proc.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return title ? title.slice(0, 40) : "Window";
}

/**
 * Turn a raw Windows foreground snapshot `{ process, title, url }` into structured
 * matcher metadata plus smart defaults for attaching a brand-new context sticky note.
 */
export function parseContext(raw = {}) {
  const process = normalizeProcess(raw.process || "");
  const isBrowser = BROWSER_PROCS.has(process);
  const title = cleanTitle(raw.title || "", process);
  const { url, host, docId } = parseUrlParts(raw.url || "");
  const appLabel = prettyAppLabel(process, title);

  // Extract a clean "thread / document" segment for desktop apps like "My Thread - T3 Code"
  let titleMatch = title;
  let suggestedTitle = title || host || appLabel;
  let suggestedScope = "exact";

  if (isBrowser) {
    if (docId) {
      suggestedScope = "exact";
      suggestedTitle = title
        .replace(/\s*[-–—]\s*Google (Docs|Sheets|Slides|Forms)$/i, "")
        .trim() || host;
    } else if (host) {
      // Multi-page portals (e.g. BinusMaya) default to site scope if there's no unique docId
      const looksLikePortal = /binusmaya|lms|canvas|moodle|blackboard|mail\.google|calendar\.google|slack|discord/i.test(host);
      suggestedScope = looksLikePortal ? "site" : "exact";
      suggestedTitle = looksLikePortal
        ? host.split(".")[0].replace(/\b\w/g, (c) => c.toUpperCase())
        : (title || host);
    } else if (title) {
      // Browser without URL detected: strip trailing site name if Google Docs
      suggestedScope = "exact";
      suggestedTitle = title;
    } else {
      suggestedScope = "app";
      suggestedTitle = appLabel;
    }
  } else {
    // Desktop app: if title equals app label or is empty, default to app scope;
    // if title contains a specific document / thread / project before " - App", allow exact thread scope!
    const escapedApp = appLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const appSuffixRe = new RegExp(`\\s+[-–—]\\s+${escapedApp}$`, "i");
    const specificPart = title.replace(appSuffixRe, "").trim();
    const hasSpecificThread = Boolean(specificPart && specificPart.toLowerCase() !== appLabel.toLowerCase() && specificPart.toLowerCase() !== process);
    if (hasSpecificThread) {
      titleMatch = specificPart;
      suggestedTitle = specificPart;
      suggestedScope = "exact";
    } else {
      titleMatch = "";
      suggestedTitle = appLabel;
      suggestedScope = "app";
    }
  }

  return {
    process,
    appLabel,
    isBrowser,
    title,
    titleMatch,
    url,
    host,
    docId,
    suggestedTitle: suggestedTitle.slice(0, 120),
    suggestedScope,
  };
}

function normStr(s = "") {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function scoreMatch(note, ctx) {
  if (!note || note.status === "settled") return 0;
  const m = note.matcher || {};
  const scope = note.scope || "exact";

  // 1. Exact scope: specific document, URL, or thread
  if (scope === "exact") {
    if (m.docId && ctx.docId && m.docId === ctx.docId) return 100;
    if (m.url && ctx.url) {
      const a = m.url.split("#")[0].replace(/\/$/, "").toLowerCase();
      const b = ctx.url.split("#")[0].replace(/\/$/, "").toLowerCase();
      if (a && a === b) return 95;
    }
    if (m.titleMatch && ctx.title) {
      const needle = normStr(m.titleMatch);
      const hay = normStr(ctx.title);
      const hayShort = normStr(ctx.titleMatch);
      if (needle.length >= 2) {
        const sameContext =
          (m.host && ctx.host && m.host === ctx.host) ||
          (m.process && ctx.process && m.process === ctx.process) ||
          (!m.host && !m.process);
        if (sameContext) {
          if (hay === needle || hayShort === needle) return 90;
          if (hay.includes(needle) || (needle.length >= 6 && needle.includes(hayShort) && hayShort.length >= 6)) return 82;
        }
      }
    }
    return 0;
  }

  // 2. Site scope: matches any page on the same domain (or matching title fallback if URL unavailable)
  if (scope === "site") {
    if (m.host && ctx.host) {
      if (ctx.host === m.host || ctx.host.endsWith(`.${m.host}`)) return 65;
    }
    if (m.host && !ctx.host && ctx.isBrowser && ctx.title) {
      const brand = m.host.split(".")[0];
      if (brand.length >= 4 && normStr(ctx.title).includes(brand)) return 55;
    }
    return 0;
  }

  // 3. App scope: matches the entire desktop application
  if (scope === "app") {
    if (m.process && ctx.process && m.process === ctx.process) return 40;
    return 0;
  }

  return 0;
}

/**
 * Find all active context notes matching `rawContext`, sorted by specificity.
 * Returns `{ parsed, primary, matches }`.
 */
export function matchContext(notes = [], rawContext = {}) {
  const parsed = parseContext(rawContext);
  const scored = [];
  for (const n of notes) {
    const score = scoreMatch(n, parsed);
    if (score > 0) scored.push({ note: n, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.note.updatedAt || "").localeCompare(a.note.updatedAt || ""));
  const matches = scored.map((s) => s.note);
  return {
    parsed,
    primary: matches[0] || null,
    matches,
  };
}
