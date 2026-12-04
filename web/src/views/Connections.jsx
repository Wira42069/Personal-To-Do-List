import { useEffect, useState } from "react";
import {
  Bot, Check, ClipboardCopy, GraduationCap, Sparkle, ClipboardPaste, Copy, ExternalLink, FolderSync, Globe, KeyRound, MessagesSquare, NotebookTabs, Plus, RefreshCw, ScrollText, Terminal, Trash2, Webhook,
} from "lucide-react";
import { useKeel } from "../store.jsx";
import { Field, LazyInput, Switch } from "../components/ui.jsx";
import { copyText, cx, timeAgo, useRoute } from "../lib.js";

const KEY_URL = {
  claude: ["https://console.anthropic.com/settings/keys", "Anthropic Console"],
  openai: ["https://platform.openai.com/api-keys", "OpenAI Platform"],
  gemini: ["https://aistudio.google.com/apikey", "Google AI Studio"],
  openrouter: ["https://openrouter.ai/settings/keys", "OpenRouter"],
  cloudflare: ["https://dash.cloudflare.com/profile/api-tokens", "Cloudflare (use the Workers AI token template)"],
  mistral: ["https://console.mistral.ai/api-keys", "Mistral console"],
  deepseek: ["https://platform.deepseek.com/api_keys", "DeepSeek platform"],
  ollama: ["https://ollama.com/download", "ollama.com (install, then run: ollama pull llama3.2)"],
  claudecode: ["https://claude.com/claude-code", "Claude Code (install it, run claude once and sign in with your Claude account)"],
  antigravity: ["https://antigravity.google", "antigravity.google (install the CLI, run agy once and sign in)"],
};
const KEY_PLACEHOLDER = { claude: "sk-ant-…", openai: "sk-…", gemini: "AIza…", openrouter: "sk-or-…", deepseek: "sk-…", cloudflare: "Workers AI API token", mistral: "Mistral API key" };

function useIntegration(id) {
  const { state } = useKeel();
  return (state.integrations || []).find((i) => i.id === id) || {};
}

function StatusPill({ info, okText = "Connected" }) {
  if (info.lastError) return <span className="pill err"><span className="dot" />Needs attention</span>;
  if (info.enabled && info.configured) return <span className="pill ok"><span className="dot" />{okText}</span>;
  if (info.configured) return <span className="pill warn"><span className="dot" />Paused</span>;
  return <span className="pill"><span className="dot" />Not set up</span>;
}

function Panel({ icon: Icon, title, desc, status, children, toggle, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon"><Icon size={18} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{title}</h2>
          <p>{desc}</p>
        </div>
        {status}
        {toggle}
        <button className="btn small ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Close" : "Open"}
        </button>
      </div>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}

function SecretInput({ secretKey, label, placeholder }) {
  const { state, actions, toast } = useKeel();
  const [v, setV] = useState("");
  const hint = state.secrets?.[secretKey];
  const save = async () => {
    if (!v.trim()) return;
    const r = await actions.setSecret(secretKey, v.trim());
    if (r) {
      setV("");
      toast(`Saved ${label.toLowerCase()}.`);
    }
  };
  return (
    <Field label={label} hint={hint ? `Saved (${hint}). Paste a new one to replace it.` : "Stored only on this computer, in Keel's data folder."}>
      <div className="inline-form">
        <input className="field" type="password" autoComplete="off" value={v} placeholder={hint ? "••••••••" : placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} aria-label={label} />
        <button className="btn" disabled={!v.trim()} onClick={save}>Save</button>
        {hint && <button className="btn ghost" onClick={() => actions.setSecret(secretKey, null)}>Remove</button>}
      </div>
    </Field>
  );
}

function TestSync({ id, canSync = true }) {
  const { actions, toast } = useKeel();
  const info = useIntegration(id);
  const [busy, setBusy] = useState(null);
  const run = async (kind) => {
    setBusy(kind);
    const r = await actions.call("post", `/api/integrations/${id}/${kind}`, {});
    setBusy(null);
    if (r) toast(kind === "test" ? r.message : "Synced.");
    actions.refreshIntegrations();
  };
  return (
    <div className="status-line">
      <button className="btn small" disabled={Boolean(busy)} onClick={() => run("test")}>{busy === "test" ? "Checking…" : "Check connection"}</button>
      {canSync && (
        <button className="btn small" disabled={Boolean(busy)} onClick={() => run("sync")}>
          <RefreshCw size={13} /> {busy === "sync" ? "Syncing…" : "Sync now"}
        </button>
      )}
      {info.summary && <span>{info.summary}</span>}
      {info.lastSync && <span>Last synced {timeAgo(info.lastSync)}</span>}
      {info.lastError && <span className="pill err">{info.lastError}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ AI

function AiPanel() {
  const { state, actions, toast } = useKeel();
  const active = state.settings.ai.provider;
  const [viewing, setViewing] = useState(active === "none" ? "claude" : active);
  const [models, setModels] = useState({});
  const [busy, setBusy] = useState(null);
  const providers = state.ai || [];
  const p = providers.find((x) => x.id === viewing);

  const choose = (id) => {
    actions.updateSettings({ ai: { provider: id } });
    if (id !== "none") setViewing(id);
  };
  const loadModels = async () => {
    setBusy("models");
    const r = await actions.call("get", `/api/ai/models?provider=${viewing}`);
    setBusy(null);
    if (r) {
      setModels((m) => ({ ...m, [viewing]: r.models }));
      toast(`Found ${r.models.length} models.`);
    }
  };
  const test = async () => {
    setBusy("test");
    const r = await actions.call("post", "/api/ai/test", { provider: viewing });
    setBusy(null);
    if (r) toast(`${p.label} answered: "${r.reply}" (${r.model})`);
  };

  return (
    <Panel
      icon={Bot}
      title="Your AI"
      desc="Claude, ChatGPT, Gemini, OpenRouter, Mistral, DeepSeek, Cloudflare or a local Ollama model, for planning, sharpening your list and thinking things through."
      status={active === "none" ? <span className="pill"><span className="dot" />Off</span> : <span className="pill ok"><span className="dot" />{providers.find((x) => x.id === active)?.label}</span>}
      defaultOpen={active === "none"}
    >
      <p>Keel works fully without AI. Choose one to turn on "Plan with…", "Sharpen my plan", the Thinking Corner partner and day summaries. Your key stays on this computer.</p>
      <div className="provider-grid" role="radiogroup" aria-label="AI provider">
        {[
          { id: "none", label: "None", sub: "Offline parser only" },
          ...providers.map((x) => ({ id: x.id, label: x.label, sub: x.ready ? x.model : x.needsKey && !x.hasKey ? "Needs a key" : "Needs setup" })),
        ].map((x) => (
          <button key={x.id} role="radio" aria-checked={active === x.id} className={cx(active === x.id && "on")} onClick={() => choose(x.id)}>
            {x.label}
            <small>{x.sub}</small>
          </button>
        ))}
      </div>
      {p && (
        <div style={{ marginTop: 8 }}>
          <div className="segmented" aria-label="Configure provider">
            {providers.map((x) => (
              <button key={x.id} className={cx(viewing === x.id && "on")} onClick={() => setViewing(x.id)}>
                {x.label}
              </button>
            ))}
          </div>
          {p.needsKey && (
            <SecretInput secretKey={p.secret} label={`${p.label} ${viewing === "cloudflare" ? "API token" : "API key"}`} placeholder={KEY_PLACEHOLDER[viewing] || "API key"} />
          )}
          {p.keyFromEnv && <div className="field-hint">Using the key from your environment variables.</div>}
          <div className="field-hint">
            {p.needsKey ? "Get one from" : viewing === "antigravity" ? "Uses your Google AI Pro plan through the Antigravity CLI you're signed in to, no key needed. Get it from" : viewing === "claudecode" ? "Uses your Claude Pro plan through Claude Code, which you're signed in to. No key and no API bill. Get it from" : "Runs on your own computer, no key needed. Get it from"}{" "}
            <a href={KEY_URL[viewing][0]} target="_blank" rel="noreferrer">
              {KEY_URL[viewing][1]} <ExternalLink size={11} />
            </a>
            .
          </div>
          {viewing === "cloudflare" && (
            <Field label="Account ID" hint="On your Cloudflare dashboard's overview page, under API.">
              <LazyInput value={state.settings.ai.cloudflare?.accountId} placeholder="32-character account ID" onSave={(accountId) => actions.updateSettings({ ai: { cloudflare: { accountId: accountId.trim() } } })} />
            </Field>
          )}
          {viewing === "claudecode" && (
            <>
              <Field label="Claude Code" hint="Leave empty to find claude where it normally installs.">
                <LazyInput value={state.settings.ai.claudecode?.path} placeholder="…\.local\bin\claude.exe" onSave={(v) => actions.updateSettings({ ai: { claudecode: { path: v.trim() } } })} />
              </Field>
              <div className="field-hint">Haiku is the quickest and lightest on your plan's limits; Sonnet and Opus think harder. Keel turns off Claude's tools and keeps these requests out of your Claude Code history.</div>
            </>
          )}
          {viewing === "antigravity" && (
            <>
              <Field label="Antigravity CLI" hint="Leave empty to find agy where it normally installs.">
                <LazyInput value={state.settings.ai.antigravity?.path} placeholder="…\AppData\Local\agy\bin\agy.exe" onSave={(v) => actions.updateSettings({ ai: { antigravity: { path: v.trim() } } })} />
              </Field>
              <div className="field-hint">Hydrogen and Neon are the strongest; Carbon is quicker. Each answer takes a few seconds longer than an API because the CLI starts fresh every time.</div>
              <Switch checked={Boolean(state.settings.ai.antigravity?.keepHistory)} onChange={(keepHistory) => actions.updateSettings({ ai: { antigravity: { keepHistory } } })} label="Keep Keel's requests in my Antigravity history" />
            </>
          )}
          {viewing === "ollama" && (
            <Field label="Ollama address" hint="Where Ollama listens. The default works for a normal install.">
              <LazyInput value={state.settings.ai.ollama?.host} placeholder="http://127.0.0.1:11434" onSave={(host) => actions.updateSettings({ ai: { ollama: { host: host.trim() || "http://127.0.0.1:11434" } } })} />
            </Field>
          )}
          <Field label="Model" hint={`Default: ${p.defaultModel}.${viewing === "claude" ? " If Claude declines a request, Anthropic's fallback model answers instead." : ""}`}>
            <div className="inline-form">
              <LazyInput className="field" value={state.settings.ai[viewing]?.model || p.defaultModel} list={`models-${viewing}`} onSave={(model) => actions.updateSettings({ ai: { [viewing]: { model: model.trim() || p.defaultModel } } })} aria-label="Model" />
              <datalist id={`models-${viewing}`}>{(models[viewing] || []).map((m) => <option key={m} value={m} />)}</datalist>
              <button className="btn" disabled={!p.ready || Boolean(busy)} onClick={loadModels}>{busy === "models" ? "Loading…" : "Load models"}</button>
            </div>
          </Field>
          {(viewing === "claude" || viewing === "claudecode") && (
            <Field label="Thinking effort" hint={viewing === "claude" ? "Higher effort plans more carefully and costs a little more." : "Higher effort plans more carefully and uses more of your plan's limit."}>
              <select className="select" style={{ width: "auto" }} value={state.settings.ai[viewing]?.effort || "medium"} onChange={(e) => actions.updateSettings({ ai: { [viewing]: { effort: e.target.value } } })}>
                {["low", "medium", "high"].map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
              </select>
            </Field>
          )}
          <div className="status-line">
            <button className="btn small" disabled={!p.ready || Boolean(busy)} onClick={test}>{busy === "test" ? "Asking…" : `Test ${p.label}`}</button>
            <Switch checked={state.settings.ai.autoPlan} onChange={(v) => actions.updateSettings({ ai: { autoPlan: v } })} label="Use AI when I press Ctrl+Enter" />
          </div>
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ MCP

function McpPanel() {
  const { actions, toast } = useKeel();
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    actions.call("get", "/api/mcp/config").then(setCfg);
  }, [actions]);
  const install = async (target) => {
    setBusy(target);
    const r = await actions.call("post", "/api/mcp/install", { target });
    setBusy(null);
    if (r) {
      setCfg(r.config);
      toast(r.message);
    }
  };
  const copy = async (text, what) => (await copyText(text)) && toast(`Copied ${what}.`);
  const desktopInstalled = cfg?.claudeDesktop.paths.some((p) => p.installed);
  return (
    <Panel icon={Terminal} title="Claude, Antigravity and Codex" desc="Let your assistants read your North Star and plan, add tasks, and help when you feel a pull (MCP)." status={desktopInstalled ? <span className="pill ok"><span className="dot" />In Claude Desktop</span> : null}>
      <p>
        Keel speaks the Model Context Protocol. Once added, you can say things like "add call the bank to my list", "what's on today?", "plan my day around my North Star" or "I keep
        checking YouTube" and your assistant works with Keel directly. Keel starts by itself when they need it.
      </p>
      {!cfg ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="setting-row">
            <div>
              <div className="title">Claude Desktop</div>
              <div className="desc">{cfg.claudeDesktop.paths.map((p) => p.path).join(" and ")}</div>
            </div>
            <button className="btn" disabled={busy === "claude-desktop"} onClick={() => install("claude-desktop")}>
              {desktopInstalled ? <><Check size={14} /> Added. Update</> : "Add to Claude Desktop"}
            </button>
          </div>
          <div className="setting-row">
            <div>
              <div className="title">Claude Code</div>
              <div className="desc">Run this once in a terminal:</div>
              <pre className="code">{cfg.claudeCode.command}</pre>
            </div>
            <button className="btn" onClick={() => copy(cfg.claudeCode.command, "the command")}><Copy size={14} /> Copy</button>
          </div>
          <div className="setting-row">
            <div>
              <div className="title">Antigravity CLI</div>
              <div className="desc">{cfg.antigravity.path}</div>
            </div>
            <button className="btn" disabled={busy === "antigravity"} onClick={() => install("antigravity")}>
              {cfg.antigravity.installed ? <><Check size={14} /> Added. Update</> : "Add to Antigravity"}
            </button>
          </div>
          <div className="setting-row">
            <div>
              <div className="title">Codex (OpenAI)</div>
              <div className="desc">{cfg.codex.path}</div>
            </div>
            <button className="btn" disabled={busy === "codex" || cfg.codex.installed} onClick={() => install("codex")}>
              {cfg.codex.installed ? <><Check size={14} /> Added</> : "Add to Codex"}
            </button>
          </div>
          <details>
            <summary>Set it up by hand, or in another MCP app</summary>
            <p className="small muted">Add this to the app's MCP settings. Keel backs up any config file before changing it.</p>
            <pre className="code">{cfg.claudeDesktop.json}</pre>
            <button className="btn small" onClick={() => copy(cfg.claudeDesktop.json, "the JSON")}><Copy size={13} /> Copy JSON</button>
          </details>
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ agents: Claude CLI, T3 Code, OpenMausBot

function AgentsPanel() {
  const { actions, toast } = useKeel();
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    actions.call("get", "/api/agents").then(setSt);
  }, [actions]);
  const install = async (target) => {
    setBusy(target);
    const r = await actions.call("post", "/api/agents/install", { target });
    setBusy(null);
    if (r) {
      setSt(r.status);
      toast(r.message);
    }
  };
  const ready = st?.claudeCode.installed && st?.skill.installed;
  return (
    <Panel
      icon={Sparkle}
      title="Claude CLI, T3 Code and OpenMausBot"
      desc="One setup for all three: they share Claude's user-level tools and skills."
      status={ready ? <span className="pill ok"><span className="dot" />Set up</span> : null}
    >
      <p>
        T3 Code and OpenMausBot run Claude Code underneath, and both read the MCP servers and skills you add to Claude Code at user level. Adding Keel there once lets
        all three answer "what should I do this morning?", catch ideas into your inbox, add deadlines to your calendar and pull passages from your library.
      </p>
      {!st ? (
        <p className="muted">Checking…</p>
      ) : (
        <>
          <div className="setting-row">
            <div>
              <div className="title">Keel tools in Claude Code (user scope)</div>
              <div className="desc">{st.claudeCode.cli ? `Uses ${st.claudeCode.cli}` : "The claude command wasn't found. Run this in a terminal:"}</div>
              {!st.claudeCode.cli && <pre className="code">{st.command}</pre>}
            </div>
            <button className="btn" disabled={busy === "claude-code" || !st.claudeCode.cli} onClick={() => install("claude-code")}>
              {st.claudeCode.installed ? <><Check size={14} /> Added</> : busy === "claude-code" ? "Adding…" : "Add Keel"}
            </button>
          </div>
          <div className="setting-row">
            <div>
              <div className="title">Keel skill</div>
              <div className="desc">Tells Claude when and how to use Keel: morning brief, capturing ideas, deadlines, motivation from your books. {st.skill.file}</div>
            </div>
            <button className="btn" disabled={busy === "skill"} onClick={() => install("skill")}>
              {st.skill.installed ? (st.skill.current ? <><Check size={14} /> Installed</> : "Update skill") : "Install skill"}
            </button>
          </div>
          <div className="status-line">
            <span>T3 Code: {st.t3.installed ? "found" : "not found"}</span>
            <span>
              OpenMausBot: {st.openmausbot.installed ? (st.openmausbot.readsClaudeMcp ? "found, reads Claude's tools" : "found, but its Claude tools setting is off") : "not found"}
            </span>
            <span>Codex (for T3's Codex threads): {st.codex.installed ? "added" : "add it in the panel above"}</span>
          </div>
          <p className="small muted">Start a new session in each app after adding. Nothing here sends your data anywhere; the apps talk to Keel on this computer.</p>
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ BinusMaya

function BinusMayaPanel() {
  const { state, actions, toast } = useKeel();
  const bm = state.binusmaya || {};
  const c = state.settings.integrations.binusmaya || {};
  const [busy, setBusy] = useState(false);
  const login = async () => {
    const r = await actions.call("post", "/api/binusmaya/login", {});
    if (r) toast("An Edge window is opening. Sign in there (Microsoft and MFA as usual). Keel closes it when you're in.", { duration: 9000 });
    actions.refreshIntegrations();
  };
  const fetchNow = async () => {
    setBusy(true);
    const r = await actions.call("post", "/api/binusmaya/fetch", {});
    setBusy(false);
    if (r) toast(r.message, { duration: 8000 });
    actions.refresh();
  };
  return (
    <Panel
      icon={GraduationCap}
      title="BinusMaya"
      desc="Your classes, exams and assignment deadlines, in Keel's calendar and morning launch."
      status={bm.lastError ? <span className="pill err"><span className="dot" />Needs attention</span> : bm.configured ? <span className="pill ok"><span className="dot" />Signed in</span> : <span className="pill"><span className="dot" />Not set up</span>}
      toggle={<Switch checked={Boolean(c.enabled)} onChange={(v) => actions.updateSettings({ integrations: { binusmaya: { enabled: v } } })} label={<span className="sr-only">Refresh BinusMaya automatically</span>} disabled={!bm.configured} />}
    >
      <p>
        BinusMaya has no public API, so Keel opens it the way you do: in a browser window where you sign in yourself. Keel keeps that sign-in in its own browser profile (in Keel's
        data folder) and never sees your password. After that it quietly reads your schedule and deadlines every few hours while this switch is on.
      </p>
      {bm.running === "login" && <div className="callout">{bm.message || "Waiting for you to sign in in the Edge window…"} If the window is gone or stuck, press Cancel.</div>}
      <div className="row wrap">
        <button className="btn primary" onClick={login} disabled={Boolean(bm.running)}>
          {bm.configured ? "Sign in again" : "Sign in to BinusMaya"}
        </button>
        <button className="btn" onClick={fetchNow} disabled={!bm.configured || busy || Boolean(bm.running)}>
          <RefreshCw size={14} /> {busy || bm.running === "fetch" ? "Reading…" : "Read my schedule now"}
        </button>
        {bm.running && (
          <button className="btn ghost" onClick={() => actions.call("post", "/api/binusmaya/cancel", {}).then(() => actions.refreshIntegrations())}>
            Cancel
          </button>
        )}
        {bm.configured && (
          <button className="btn ghost" onClick={() => actions.call("post", "/api/binusmaya/signout", {}).then(() => actions.refresh())}>
            Forget sign-in
          </button>
        )}
      </div>
      <div className="status-line">
        {bm.events ? <span>{bm.events} items in your calendar from BinusMaya</span> : null}
        {bm.lastFetch && <span>Last read {timeAgo(bm.lastFetch)}</span>}
        {bm.lastResult && <span>{bm.lastResult}</span>}
        {bm.lastError && <span className="pill err">{bm.lastError}</span>}
      </div>
      <Field label="Python with Playwright" hint="Keel uses your Bimay-sync project's Python by default, since it already has Playwright.">
        <LazyInput className="field" value={c.python || ""} placeholder={bm.python} onSave={(python) => actions.updateSettings({ integrations: { binusmaya: { python } } })} />
      </Field>
      <p className="small muted">You can also import any .ics calendar file from the Calendar page.</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ chat apps

function ChatAppsPanel() {
  const { actions, setUi, toast, today } = useKeel();
  const copyContext = async () => {
    const t = await actions.call("get", `/api/context?date=${today}`);
    if (t && (await copyText(t))) toast("Copied. Paste it into Claude, ChatGPT or Gemini.");
  };
  return (
    <Panel icon={MessagesSquare} title="Claude, ChatGPT and Gemini in the browser" desc="Carry your context into any chat, and bring the plan back in one paste.">
      <p>
        Copy a short briefing (your long-term desires, today's plan, what's unfinished) and paste it at the start of a chat. It asks the assistant to answer with a checklist, which you can
        paste straight back into Keel.
      </p>
      <div className="row wrap">
        <button className="btn primary" onClick={copyContext}><ClipboardCopy size={15} /> Copy my context</button>
        <button className="btn" onClick={() => setUi({ importOpen: true })}><ClipboardPaste size={15} /> Paste a plan back</button>
      </div>
      <div className="row wrap" style={{ marginTop: 12 }}>
        <a className="btn ghost" href="https://claude.ai/new" target="_blank" rel="noreferrer">Open Claude <ExternalLink size={13} /></a>
        <a className="btn ghost" href="https://chatgpt.com/" target="_blank" rel="noreferrer">Open ChatGPT <ExternalLink size={13} /></a>
        <a className="btn ghost" href="https://gemini.google.com/app" target="_blank" rel="noreferrer">Open Gemini <ExternalLink size={13} /></a>
      </div>
      <div className="callout">Tip: turn on Folder export below and point it at your Google Drive folder. Claude, ChatGPT and Gemini can then read your North Star through their Google Drive connections.</div>
    </Panel>
  );
}

// ------------------------------------------------------------------ Obsidian

function ObsidianPanel() {
  const { state, actions, toast } = useKeel();
  const c = state.settings.integrations.obsidian;
  const info = useIntegration("obsidian");
  const [vault, setVault] = useState(c.vaultPath);
  const set = (patch) => actions.updateSettings({ integrations: { obsidian: patch } });
  const detect = async () => {
    const r = await actions.call("post", "/api/integrations/obsidian/detect", { vaultPath: vault });
    if (!r) return;
    if (!r.ok) {
      toast(r.message, { tone: "error" });
      return;
    }
    await set({ vaultPath: r.vaultPath, dailyFolder: r.dailyFolder, dailyFormat: r.dailyFormat, template: r.template, enabled: true });
    toast(r.message);
  };
  return (
    <Panel
      icon={NotebookTabs}
      title="Obsidian"
      desc="Two-way sync with your daily note, plus a note for each long-term desire."
      status={<StatusPill info={info} />}
      toggle={<Switch checked={c.enabled} disabled={!c.vaultPath} onChange={(enabled) => set({ enabled })} label={<span className="sr-only">Sync with Obsidian</span>} />}
      defaultOpen={!c.vaultPath}
    >
      <p>
        Keel writes today's plan into your daily note between two hidden markers and leaves the rest of the note alone. Tick a box or add a line there and it shows up here within
        seconds. Each task links to its long-term desire, so Obsidian's backlinks show every day you worked toward it.
      </p>
      <Field label="Vault folder" hint="The folder that contains your vault's .obsidian folder.">
        <div className="inline-form">
          <input className="field" value={vault} placeholder="C:\Users\you\Documents\My Vault" onChange={(e) => setVault(e.target.value)} onKeyDown={(e) => e.key === "Enter" && detect()} aria-label="Vault folder" />
          <button className="btn primary" disabled={!vault.trim()} onClick={detect}>Connect vault</button>
        </div>
      </Field>
      {c.vaultPath && (
        <>
          <div className="grid-2">
            <Field label="Daily notes folder" hint="Read from your vault settings.">
              <LazyInput value={c.dailyFolder} placeholder="(vault root)" onSave={(dailyFolder) => set({ dailyFolder })} />
            </Field>
            <Field label="Daily note name format" hint="Same tokens as Obsidian, like YYYY-MM-DD.">
              <LazyInput value={c.dailyFormat} onSave={(dailyFormat) => set({ dailyFormat: dailyFormat || "YYYY-MM-DD" })} />
            </Field>
            <Field label="Template for new daily notes" hint="Used when Keel creates the note before you do.">
              <LazyInput value={c.template} placeholder="Templates/Daily" onSave={(template) => set({ template })} />
            </Field>
            <Field label="Section heading">
              <LazyInput value={c.heading} onSave={(heading) => set({ heading: heading || "Keel" })} />
            </Field>
          </div>
          <div className="stack" style={{ marginTop: 14 }}>
            <Switch checked={c.twoWay} onChange={(twoWay) => set({ twoWay })} label="Read changes I make in Obsidian" />
            <Switch checked={c.writeNorthStar} onChange={(writeNorthStar) => set({ writeNorthStar })} label={`Keep a note for each long-term desire in ${c.northStarFolder}`} />
            <Switch checked={c.writePages} onChange={(writePages) => set({ writePages })} label={`Copy Keel pages to ${c.pagesFolder}`} />
          </div>
          <TestSync id="obsidian" />
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ Notion

function NotionPanel() {
  const { state, actions, toast } = useKeel();
  const c = state.settings.integrations.notion;
  const info = useIntegration("notion");
  const hasToken = Boolean(state.secrets?.notionToken);
  const [parent, setParent] = useState("");
  const [db, setDb] = useState("");
  const set = (patch) => actions.updateSettings({ integrations: { notion: patch } });
  const create = async () => {
    const r = await actions.call("post", "/api/integrations/notion/setup", { parent });
    if (r) {
      await set({ enabled: true });
      toast("Created \"Keel tasks\" in Notion.");
      actions.refresh();
    }
  };
  const use = async () => {
    const r = await actions.call("post", "/api/integrations/notion/database", { database: db });
    if (r) {
      await set({ enabled: true });
      toast(`Connected to ${r.title || "your database"}.`);
      actions.refresh();
    }
  };
  return (
    <Panel
      icon={NotebookTabs}
      title="Notion"
      desc="Mirror your tasks into a Notion database and read back what you change there."
      status={<StatusPill info={info} />}
      toggle={<Switch checked={c.enabled} disabled={!c.databaseId} onChange={(enabled) => set({ enabled })} label={<span className="sr-only">Sync with Notion</span>} />}
    >
      <ol className="steps">
        <li>
          Create an internal integration at <a href="https://www.notion.so/profile/integrations" target="_blank" rel="noreferrer">notion.so/profile/integrations</a> and copy its secret.
        </li>
        <li>In Notion, open the page where Keel should live, choose ⋯, then Connections, and add your integration.</li>
        <li>Paste the secret and the page link below.</li>
      </ol>
      <SecretInput secretKey="notionToken" label="Integration secret" placeholder="ntn_…" />
      {hasToken && (
        <div className="grid-2">
          <Field label="Create a new database in this page">
            <div className="inline-form">
              <input className="field" value={parent} placeholder="https://www.notion.so/My-page-…" onChange={(e) => setParent(e.target.value)} aria-label="Notion page link" />
              <button className="btn" disabled={!parent.trim()} onClick={create}>Create</button>
            </div>
          </Field>
          <Field label="Or use a database you already have">
            <div className="inline-form">
              <input className="field" value={db} placeholder="https://www.notion.so/…?v=…" onChange={(e) => setDb(e.target.value)} aria-label="Notion database link" />
              <button className="btn" disabled={!db.trim()} onClick={use}>Use</button>
            </div>
          </Field>
        </div>
      )}
      {c.databaseId && (
        <>
          <div className="stack" style={{ marginTop: 14 }}>
            <Switch checked={c.pull !== false} onChange={(pull) => set({ pull })} label="Read changes I make in Notion (new rows, ticks, renames)" />
          </div>
          {c.databaseUrl && <p className="small"><a href={c.databaseUrl} target="_blank" rel="noreferrer">Open the database in Notion <ExternalLink size={11} /></a></p>}
          <TestSync id="notion" />
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ Google

function GooglePanel() {
  const { state, actions, toast } = useKeel();
  const c = state.settings.integrations.google;
  const info = useIntegration("google");
  const connected = Boolean(state.secrets?.googleTokens);
  const set = (patch) => actions.updateSettings({ integrations: { google: patch } });
  const port = window.location.port === "5173" ? "5335" : window.location.port || "5335";
  return (
    <Panel
      icon={Globe}
      title="Google Docs and Drive"
      desc="A live 'Keel today' doc, a running journal doc, and optional backups in Drive."
      status={<StatusPill info={info} okText={c.email ? `Signed in as ${c.email}` : "Connected"} />}
      toggle={<Switch checked={c.enabled} disabled={!connected} onChange={(enabled) => set({ enabled })} label={<span className="sr-only">Sync with Google</span>} />}
    >
      {!connected ? (
        <>
          <p>Google requires your own sign-in app for personal tools like Keel. It takes about five minutes, once.</p>
          <details>
            <summary>How to get a client ID and secret</summary>
            <ol className="steps">
              <li>Open <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">Google Cloud console</a> and create a project (any name).</li>
              <li>Under APIs and services, enable the Google Docs API and the Google Drive API.</li>
              <li>Set up the OAuth consent screen: choose External, fill in the app name, and add your own Google address as a test user.</li>
              <li>Under Credentials, create an OAuth client ID with application type Desktop app.</li>
              <li>Copy the client ID and secret into the fields below, then sign in.</li>
            </ol>
            <p className="small muted">Keel asks only for the drive.file permission, so it can see just the files it creates. Sign-in returns to http://127.0.0.1:{port}.</p>
          </details>
          <Field label="Client ID">
            <LazyInput value={c.clientId} placeholder="1234-abc.apps.googleusercontent.com" onSave={(clientId) => set({ clientId: clientId.trim() })} />
          </Field>
          <SecretInput secretKey="googleClientSecret" label="Client secret" placeholder="GOCSPX-…" />
          <div className="status-line">
            <button
              className="btn primary"
              disabled={!c.clientId || !state.secrets?.googleClientSecret}
              onClick={() => {
                window.location.href = `http://127.0.0.1:${port}/api/integrations/google/connect`;
              }}
            >
              Sign in with Google
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="stack">
            <Switch checked={c.mirrorToday} onChange={(mirrorToday) => set({ mirrorToday })} label="Keep a 'Keel today' doc that always shows today's plan" />
            <Switch checked={c.appendJournal} onChange={(appendJournal) => set({ appendJournal })} label="Add each day to a 'Keel journal' doc when I close it" />
            <Switch checked={c.backupToDrive} onChange={(backupToDrive) => set({ backupToDrive })} label="Back up my Keel data to a Keel folder in Drive (hourly)" />
          </div>
          <div className="row wrap" style={{ marginTop: 12 }}>
            {info.links?.today && <a className="btn small ghost" href={info.links.today} target="_blank" rel="noreferrer">Keel today <ExternalLink size={12} /></a>}
            {info.links?.journal && <a className="btn small ghost" href={info.links.journal} target="_blank" rel="noreferrer">Keel journal <ExternalLink size={12} /></a>}
            {info.links?.folder && <a className="btn small ghost" href={info.links.folder} target="_blank" rel="noreferrer">Drive folder <ExternalLink size={12} /></a>}
            <button
              className="btn small ghost danger"
              onClick={async () => {
                if (await actions.call("post", "/api/integrations/google/disconnect")) {
                  toast("Disconnected Google.");
                  actions.refresh();
                }
              }}
            >
              Disconnect
            </button>
          </div>
          <TestSync id="google" />
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ folder export

function FolderPanel() {
  const { state, actions } = useKeel();
  const c = state.settings.integrations.folder;
  const info = useIntegration("folder");
  const set = (patch) => actions.updateSettings({ integrations: { folder: patch } });
  return (
    <Panel
      icon={FolderSync}
      title="Folder export"
      desc="Markdown copies of each day and your North Star, in any folder. Works with Google Drive, OneDrive and Dropbox."
      status={<StatusPill info={info} />}
      toggle={<Switch checked={c.enabled} disabled={!c.path} onChange={(enabled) => set({ enabled })} label={<span className="sr-only">Export to a folder</span>} />}
    >
      <p>Point this at a synced folder (for example G:\My Drive with Google Drive for desktop) and your plan follows you to every device, readable by any app.</p>
      <Field label="Folder" hint="Keel writes into a Keel subfolder here.">
        <LazyInput value={c.path} placeholder="G:\My Drive" onSave={(path) => set({ path: path.trim().replace(/^"|"$/g, ""), enabled: Boolean(path.trim()) })} />
      </Field>
      {c.path && (
        <>
          <div className="stack" style={{ marginTop: 14 }}>
            <Switch checked={c.daily} onChange={(daily) => set({ daily })} label="A Markdown file for each day" />
            <Switch checked={c.northStar} onChange={(northStar) => set({ northStar })} label="North Star.md with your long-term desires" />
            <Switch checked={c.backup} onChange={(backup) => set({ backup })} label="keel-backup.json, a full copy of your data" />
          </div>
          <TestSync id="folder" />
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ your own apps

function AppsPanel() {
  const { state, actions, toast } = useKeel();
  const c = state.settings.integrations.webhooks;
  const [token, setToken] = useState("");
  const base = `${window.location.protocol}//${window.location.hostname}:${window.location.port === "5173" ? "5335" : window.location.port || "5335"}`;
  const hooks = c.hooks || [];
  const events = state.webhookEvents || [];
  const saveHooks = (next) => actions.updateSettings({ integrations: { webhooks: { enabled: true, hooks: next } } });
  const showToken = async () => {
    const r = await actions.call("get", "/api/token");
    if (r) setToken(r.token);
  };
  const testHook = async (id) => {
    const r = await actions.call("post", "/api/integrations/webhooks/test", { hookId: id });
    if (r) toast(r.message);
  };
  const curl = `curl -X POST ${base}/api/capture -H "Content-Type: application/json" -d "{\\"text\\": \\"stretch 10m #health\\"}"`;
  const pull = `curl -X POST ${base}/api/pulls -H "Content-Type: application/json" -d "{\\"text\\": \\"Opened a game\\", \\"prompt\\": true, \\"source\\": \\"game-timer\\"}"`;
  return (
    <Panel icon={Webhook} title="Your own apps" desc="A local API to add tasks and log pulls, and webhooks that tell your apps what happened.">
      <p>
        Anything on this computer can talk to Keel at <code>{base}/api</code>. Scripts and local apps need no key. A web app hosted elsewhere must be listed below and send the API key.
        Sending <code>"prompt": true</code> with a pull opens Keel's grounding screen right away, which is handy for a game timer or site blocker.
      </p>
      <pre className="code">{curl}</pre>
      <pre className="code">{pull}</pre>
      <div className="row wrap">
        <button className="btn small" onClick={() => copyText(curl).then(() => toast("Copied."))}><Copy size={13} /> Copy first example</button>
        <button className="btn small" onClick={() => copyText(pull).then(() => toast("Copied."))}><Copy size={13} /> Copy second example</button>
      </div>

      <div className="section-title" style={{ marginTop: 24 }}>API key</div>
      <div className="inline-form">
        <input className="field" readOnly value={token || "••••••••••••••••"} aria-label="API key" />
        {!token ? (
          <button className="btn" onClick={showToken}><KeyRound size={14} /> Show</button>
        ) : (
          <button className="btn" onClick={() => copyText(token).then(() => toast("Copied the API key."))}><Copy size={14} /> Copy</button>
        )}
        <button
          className="btn ghost"
          onClick={async () => {
            if (!window.confirm("Make a new API key? Apps using the old one will stop working until you update them.")) return;
            const r = await actions.call("post", "/api/token/rotate");
            if (r) {
              setToken(r.token);
              toast("Made a new API key.");
            }
          }}
        >
          New key
        </button>
      </div>
      <Field label="Web apps allowed to call Keel" hint="One origin per line, like https://my-app.example. Apps on localhost are always allowed.">
        <LazyInput
          multiline
          className="textarea"
          value={(state.settings.api.allowedOrigins || []).join("\n")}
          onSave={(v) => actions.updateSettings({ api: { allowedOrigins: v.split(/\s+/).map((s) => s.trim().replace(/\/$/, "")).filter(Boolean) } })}
        />
      </Field>

      <div className="section-title" style={{ marginTop: 24 }}>
        Webhooks
        <span className="spacer" />
        <Switch checked={c.enabled} onChange={(enabled) => actions.updateSettings({ integrations: { webhooks: { enabled } } })} label="On" />
      </div>
      <p className="small muted">Keel POSTs JSON like {"{ event, at, data }"} to each address. With a secret, it signs the body: X-Keel-Signature: sha256=HMAC(secret, body).</p>
      {hooks.map((h, i) => (
        <div key={h.id || i} className="hook">
          <div className="grid-2">
            <Field label="Name"><LazyInput value={h.name} placeholder="Game timer" onSave={(name) => saveHooks(hooks.map((x, j) => (j === i ? { ...x, name } : x)))} /></Field>
            <Field label="Address"><LazyInput value={h.url} placeholder="http://localhost:3000/keel" onSave={(url) => saveHooks(hooks.map((x, j) => (j === i ? { ...x, url } : x)))} /></Field>
            <Field label="Events" hint={`* for everything, or a list like task.completed, pull.created. Available: ${events.join(", ")}`}>
              <LazyInput value={(h.events || ["*"]).join(", ")} onSave={(v) => saveHooks(hooks.map((x, j) => (j === i ? { ...x, events: v.split(",").map((s) => s.trim()).filter(Boolean) } : x)))} />
            </Field>
            <Field label="Signing secret (optional)"><LazyInput value={h.secret} type="password" onSave={(secret) => saveHooks(hooks.map((x, j) => (j === i ? { ...x, secret } : x)))} /></Field>
          </div>
          <div className="status-line">
            <Switch checked={h.enabled !== false} onChange={(enabled) => saveHooks(hooks.map((x, j) => (j === i ? { ...x, enabled } : x)))} label="Active" />
            <button className="btn small" disabled={!h.url} onClick={() => testHook(h.id)}>Send a test</button>
            <button className="btn small ghost danger" onClick={() => saveHooks(hooks.filter((_, j) => j !== i))}><Trash2 size={13} /> Remove</button>
          </div>
        </div>
      ))}
      <button className="btn small" onClick={() => saveHooks([...hooks, { name: "", url: "", events: ["*"], secret: "", enabled: true }])}>
        <Plus size={14} /> Add a webhook
      </button>
    </Panel>
  );
}

function ActivityPanel() {
  const { state } = useKeel();
  const log = state.integrationLog || [];
  return (
    <Panel icon={ScrollText} title="Activity" desc="What Keel synced recently, and anything that went wrong.">
      {!log.length ? (
        <p className="muted">Nothing yet. Connect something above.</p>
      ) : (
        <ul className="log">
          {log.slice(0, 40).map((l, i) => (
            <li key={i}>
              <span className="when">{timeAgo(l.at)}</span>
              <span>{l.id}</span>
              <span className={l.level === "error" ? "err" : ""}>{l.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function Connections() {
  const { toast, actions } = useKeel();
  const route = useRoute();
  useEffect(() => {
    const g = route.query.get("google");
    if (!g) return;
    if (g === "connected") toast(`Google connected${route.query.get("email") ? ` as ${route.query.get("email")}` : ""}.`);
    else toast(route.query.get("message") || "Google sign-in didn't finish.", { tone: "error" });
    actions.refresh();
    window.history.replaceState(null, "", "#/connections");
  }, [route.query, toast, actions]);

  return (
    <div className="page">
      <h1 className="page-title">Connections</h1>
      <p className="page-sub">Write your day once. Keel carries it into the tools you already use, and lets your AI assistants see what you're steering toward.</p>
      <AiPanel />
      <BinusMayaPanel />
      <AgentsPanel />
      <McpPanel />
      <ChatAppsPanel />
      <ObsidianPanel />
      <NotionPanel />
      <GooglePanel />
      <FolderPanel />
      <AppsPanel />
      <ActivityPanel />
    </div>
  );
}
