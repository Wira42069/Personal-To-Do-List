// Google Docs & Drive: keeps a "Keel today" Google Doc mirroring your plan, appends each evening
// reflection to a "Keel journal" doc, and can back up your data to a Keel folder in Drive.
// Uses the drive.file scope, so Keel can only see files it created itself.
import crypto from "node:crypto";
import * as store from "../store.js";
import { longDate, fmtMinutes, nowIso, dateKey } from "../util.js";
import { reflectionMarkdown } from "../markdown.js";

export const id = "google";
export const label = "Google Docs & Drive";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DOCS = "https://docs.googleapis.com/v1";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const SCOPES = ["https://www.googleapis.com/auth/drive.file", "openid", "email"];

const cfg = () => store.settings().integrations.google;
const pendingAuth = new Map(); // state -> { verifier, redirectUri, at }
let lastBackupAt = 0;

export const connected = () => Boolean(store.getSecret("googleTokens")?.refresh_token);
export const configured = () => Boolean(cfg().clientId && store.getSecret("googleClientSecret") && connected());

export function redirectUri(port) {
  return `http://127.0.0.1:${port}/api/integrations/google/callback`;
}

export function authUrl(port) {
  const c = cfg();
  if (!c.clientId || !store.getSecret("googleClientSecret")) throw new Error("Paste your Google OAuth client ID and secret first.");
  const state = crypto.randomBytes(16).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const redirect = redirectUri(port);
  pendingAuth.set(state, { verifier, redirectUri: redirect, at: Date.now() });
  for (const [k, v] of pendingAuth) if (Date.now() - v.at > 15 * 60_000) pendingAuth.delete(k);
  const params = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${params}`;
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in failed: ${data.error_description || data.error || res.statusText}`);
  return data;
}

export async function handleCallback({ code, state, error }) {
  if (error) throw new Error(`Google sign-in was cancelled (${error}).`);
  const pending = pendingAuth.get(state);
  if (!pending) throw new Error("This sign-in link expired. Start again from Keel's Connections page.");
  pendingAuth.delete(state);
  const data = await tokenRequest({
    code,
    client_id: cfg().clientId,
    client_secret: store.getSecret("googleClientSecret"),
    redirect_uri: pending.redirectUri,
    grant_type: "authorization_code",
    code_verifier: pending.verifier,
  });
  if (!data.refresh_token) throw new Error("Google didn't return a refresh token. Remove Keel's access at myaccount.google.com/permissions and connect again.");
  let email = "";
  try {
    email = JSON.parse(Buffer.from(String(data.id_token).split(".")[1], "base64url").toString()).email || "";
  } catch { /* email is cosmetic */ }
  store.setSecret("googleTokens", { refresh_token: data.refresh_token, access_token: data.access_token, expiry: Date.now() + (data.expires_in || 3000) * 1000 }, "google");
  store.updateSettings({ integrations: { google: { enabled: true, email } } }, "google");
  return { email };
}

export function disconnect() {
  store.setSecret("googleTokens", null, "google");
  store.updateSettings({ integrations: { google: { enabled: false, email: "", todayDocId: "", journalDocId: "", folderId: "" } } }, "google");
}

async function accessToken() {
  const tok = store.getSecret("googleTokens");
  if (!tok?.refresh_token) throw new Error("Connect your Google account first.");
  if (tok.access_token && tok.expiry > Date.now() + 60_000) return tok.access_token;
  const data = await tokenRequest({
    client_id: cfg().clientId,
    client_secret: store.getSecret("googleClientSecret"),
    refresh_token: tok.refresh_token,
    grant_type: "refresh_token",
  });
  store.setSecret("googleTokens", { ...tok, access_token: data.access_token, expiry: Date.now() + (data.expires_in || 3000) * 1000 }, "google");
  return data.access_token;
}

async function gapi(method, url, body, headers = {}) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body && typeof body === "object" ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body && typeof body === "object" ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    if (res.status === 403 && /has not been used|is disabled/i.test(msg)) throw new Error(`Turn on the Google Docs API and Google Drive API for your Cloud project, then retry. (${msg})`);
    if (res.status === 404) throw new Error("A Keel document in Google Drive is missing. Keel will make a new one on the next sync.");
    throw new Error(`Google error ${res.status}: ${msg}`);
  }
  return data;
}

async function ensureDoc(key, title) {
  const c = cfg();
  if (c[key]) {
    try {
      const doc = await gapi("GET", `${DOCS}/documents/${c[key]}`);
      return doc;
    } catch (err) {
      if (!/missing/.test(err.message)) throw err;
    }
  }
  const created = await gapi("POST", `${DOCS}/documents`, { title });
  store.updateSettings({ integrations: { google: { [key]: created.documentId } } }, "google");
  return gapi("GET", `${DOCS}/documents/${created.documentId}`);
}

const docEnd = (doc) => doc.body?.content?.at(-1)?.endIndex || 2;

/** Builds text plus the style ranges to apply, starting at `base` (a document index). */
function buildToday(date, base) {
  let text = "";
  const headings = [];
  const strike = [];
  let tasksStart = null;
  let tasksEnd = null;
  const add = (s) => {
    const start = base + text.length;
    text += s;
    return [start, base + text.length];
  };
  headings.push(["HEADING_1", ...add(`${longDate(date)}\n`)]);
  const day = store.getDay(date);
  if (day.intention) add(`Today I want to feel: ${day.intention}\n`);
  if (day.anchor) add(`${day.anchor}\n`);
  const tasks = store.tasksForDay(date);
  if (tasks.length) {
    headings.push(["HEADING_2", ...add("Plan\n")]);
    for (const t of tasks) {
      const g = t.goalId ? store.get("goals", t.goalId) : null;
      const range = add(`${t.time ? `${t.time} ` : ""}${t.title}${g ? ` (${g.title})` : ""}${t.estimateMin ? `, ${fmtMinutes(t.estimateMin)}` : ""}\n`);
      if (tasksStart === null) tasksStart = range[0];
      tasksEnd = range[1];
      if (t.status === "done") strike.push([range[0], range[1] - 1]);
    }
  } else {
    add("Nothing planned yet.\n");
  }
  const refl = reflectionMarkdown(day).replace(/\*\*/g, "").replace(/^> /gm, "");
  if (refl) {
    headings.push(["HEADING_2", ...add("Reflection\n")]);
    add(`${refl}\n`);
  }
  add(`Mirrored from Keel at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. Edits here are replaced on the next sync.\n`);
  return { text, headings, strike, tasksStart, tasksEnd };
}

function styleRequests({ text, headings, strike, tasksStart, tasksEnd }, base) {
  const end = base + text.length;
  const reqs = [
    { updateParagraphStyle: { range: { startIndex: base, endIndex: end }, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } },
    { deleteParagraphBullets: { range: { startIndex: base, endIndex: end } } },
  ];
  for (const [style, s, e] of headings) {
    reqs.push({ updateParagraphStyle: { range: { startIndex: s, endIndex: e }, paragraphStyle: { namedStyleType: style }, fields: "namedStyleType" } });
  }
  if (tasksStart !== null) reqs.push({ createParagraphBullets: { range: { startIndex: tasksStart, endIndex: tasksEnd }, bulletPreset: "BULLET_CHECKBOX" } });
  for (const [s, e] of strike) {
    if (e > s) reqs.push({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: { strikethrough: true }, fields: "strikethrough" } });
  }
  return reqs;
}

async function mirrorToday(date) {
  const doc = await ensureDoc("todayDocId", "Keel today");
  const end = docEnd(doc);
  const built = buildToday(date, 1);
  const requests = [];
  if (end > 2) requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } });
  requests.push({ insertText: { location: { index: 1 }, text: built.text } }, ...styleRequests(built, 1));
  await gapi("POST", `${DOCS}/documents/${doc.documentId}:batchUpdate`, { requests });
}

async function appendJournal(date) {
  const c = cfg();
  const done = c.journaled || {};
  const day = store.getDay(date);
  if (!day.reflectedAt || done[date] === day.reflectedAt) return false;
  const doc = await ensureDoc("journalDocId", "Keel journal");
  const at = docEnd(doc) - 1; // just before the document's final newline
  // Start a new paragraph if the journal already has text, so the new day doesn't join the last line.
  const lead = docEnd(doc) > 2 ? "\n" : "";
  const built = buildToday(date, at + lead.length);
  built.text = built.text.replace(/Mirrored from Keel[^\n]*\n$/, "\n");
  await gapi("POST", `${DOCS}/documents/${doc.documentId}:batchUpdate`, {
    requests: [{ insertText: { location: { index: at }, text: lead + built.text } }, ...styleRequests(built, at + lead.length)],
  });
  const keep = Object.fromEntries(Object.entries({ ...done, [date]: day.reflectedAt }).sort().slice(-60));
  store.updateSettings({ integrations: { google: { journaled: keep } } }, "google");
  return true;
}

async function ensureFolder() {
  const c = cfg();
  if (c.folderId) return c.folderId;
  const folder = await gapi("POST", `${DRIVE}/files`, { name: "Keel", mimeType: "application/vnd.google-apps.folder" });
  store.updateSettings({ integrations: { google: { folderId: folder.id } } }, "google");
  return folder.id;
}

async function backup() {
  if (Date.now() - lastBackupAt < 60 * 60_000) return false;
  const folderId = await ensureFolder();
  const name = `keel-backup-${dateKey()}.json`;
  const content = JSON.stringify(store.exportAll());
  const existing = (cfg().backups || {})[dateKey()];
  if (existing) {
    await gapi("PATCH", `${UPLOAD}/files/${existing}?uploadType=media`, content, { "Content-Type": "application/json" });
  } else {
    const boundary = `keel${crypto.randomBytes(8).toString("hex")}`;
    const body = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify({ name, parents: [folderId], mimeType: "application/json" }),
      `--${boundary}`,
      "Content-Type: application/json",
      "",
      content,
      `--${boundary}--`,
    ].join("\r\n");
    const file = await gapi("POST", `${UPLOAD}/files?uploadType=multipart`, body, { "Content-Type": `multipart/related; boundary=${boundary}` });
    const backups = Object.fromEntries(Object.entries({ ...(cfg().backups || {}), [dateKey()]: file.id }).sort().slice(-30));
    store.updateSettings({ integrations: { google: { backups } } }, "google");
  }
  lastBackupAt = Date.now();
  return true;
}

export async function sync(ctx, { dates = [store.today()] } = {}) {
  if (!configured()) throw new Error("Connect your Google account first.");
  const c = cfg();
  const today = store.today();
  const notes = [];
  if (c.mirrorToday) {
    await mirrorToday(today);
    notes.push("updated Keel today");
  }
  if (c.appendJournal) {
    for (const d of dates) if (await appendJournal(d)) notes.push(`added ${d} to the journal`);
  }
  if (c.backupToDrive && (await backup())) notes.push("backed up to Drive");
  if (notes.length && ctx) ctx.log("info", `${notes.join(", ")}.`);
  return { at: nowIso() };
}

export async function test() {
  const about = await gapi("GET", `${DRIVE}/about?fields=user(emailAddress,displayName)`);
  return `Connected as ${about.user?.emailAddress || about.user?.displayName || "your Google account"}.`;
}

export function status() {
  const c = cfg();
  return {
    configured: configured(),
    summary: configured() ? `Signed in${c.email ? ` as ${c.email}` : ""}` : c.clientId ? "Client saved; sign in to finish" : "Not set up",
    links: {
      today: c.todayDocId ? `https://docs.google.com/document/d/${c.todayDocId}/edit` : "",
      journal: c.journalDocId ? `https://docs.google.com/document/d/${c.journalDocId}/edit` : "",
      folder: c.folderId ? `https://drive.google.com/drive/folders/${c.folderId}` : "",
    },
  };
}
