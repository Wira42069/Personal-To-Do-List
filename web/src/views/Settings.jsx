import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { useKeel } from "../store.jsx";
import { LazyInput, Switch } from "../components/ui.jsx";
import WidgetSettings from "../components/WidgetSettings.jsx";

const PALETTES = [
  { id: "obsidian", name: "Obsidian", desc: "Black and purple", paper: "#1e1e1e", side: "#161616", accent: "#8b6cef", star: "#c58af9" },
  { id: "gemini", name: "Gemini", desc: "Deep blue", paper: "#131314", side: "#1b1c1d", accent: "#a8c7fa", star: "#d7aefb" },
  { id: "claude", name: "Claude", desc: "Warm orange", paper: "#262624", side: "#1f1e1d", accent: "#d97757", star: "#e6b566" },
  { id: "chatgpt", name: "ChatGPT", desc: "Monochrome and green", paper: "#212121", side: "#171717", accent: "#ececec", star: "#10a37f" },
  { id: "sea", name: "Sea glass", desc: "Keel's original green-blue", paper: "#f6f7f5", side: "#edf0ee", accent: "#0e4a57", star: "#b0246a" },
];

function Row({ title, desc, children }) {
  return (
    <div className="setting-row">
      <div>
        <div className="title">{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export default function Settings() {
  const { state, actions, toast } = useKeel();
  const s = state.settings;
  const r = s.reminders;
  const [perm, setPerm] = useState(() => ("Notification" in window ? Notification.permission : "unsupported"));
  const fileRef = useRef(null);
  const set = (patch) => actions.updateSettings(patch);

  const askNotifications = async () => {
    if (!("Notification" in window)) return;
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p === "granted") {
      set({ reminders: { notifications: true } });
      new Notification("Keel", { body: "Reminders will appear like this.", icon: "/favicon.svg" });
    }
  };

  const setTheme = (theme) => set({ theme });

  const importFile = async (file) => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!window.confirm("Replace everything in Keel with this file? Your current data is backed up first.")) return;
      if (await actions.call("post", "/api/import", { data })) {
        await actions.refresh();
        toast("Imported. Your previous data is in data/backups.");
      }
    } catch {
      toast("That file isn't a Keel export.", { tone: "error" });
    }
  };

  return (
    <div className="page">
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Make Keel fit the shape of your days.</p>

      <div className="section-title">You</div>
      <Row title="Name" desc="Used in greetings and in the context you share with AI chats.">
        <LazyInput value={s.name} placeholder="Your first name" onSave={(name) => set({ name: name.trim() })} />
      </Row>
      <Row title="Light or dark" desc="System follows your computer's setting.">
        <div className="segmented">
          {["dark", "light", "system"].map((t) => (
            <button key={t} className={s.theme === t ? "on" : ""} onClick={() => setTheme(t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </Row>
      <div className="setting-row" style={{ display: "block" }}>
        <div className="title">Colours</div>
        <div className="palette-grid" role="radiogroup" aria-label="Colour palette">
          {PALETTES.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={(s.palette || "obsidian") === p.id}
              className={(s.palette || "obsidian") === p.id ? "on" : ""}
              onClick={() => set({ palette: p.id })}
            >
              <span className="swatch" style={{ background: p.paper }}>
                <i style={{ background: p.side }} />
                <b style={{ background: p.accent }} />
                <em style={{ background: p.star }} />
              </span>
              <span className="name">{p.name}</span>
              <span className="desc">{p.desc}</span>
            </button>
          ))}
        </div>
      </div>
      <Row title="A new day starts at" desc="Late nights still count as the same day until this hour.">
        <select className="select" value={s.dayStartsAt} onChange={(e) => set({ dayStartsAt: Number(e.target.value) })}>
          {[0, 1, 2, 3, 4, 5, 6].map((h) => (
            <option key={h} value={h}>
              {h === 0 ? "Midnight" : `${h}:00 am`}
            </option>
          ))}
        </select>
      </Row>

      <div className="section-title">Staying on course</div>
      <Row title="Desktop notifications" desc="So check-ins and the evening prompt reach you while Keel is in a background tab.">
        {perm === "granted" ? <span className="pill ok"><span className="dot" />Allowed</span> : perm === "denied" ? <span className="small muted">Blocked in your browser's site settings</span> : perm === "unsupported" ? <span className="small muted">Not supported here</span> : <button className="btn" onClick={askNotifications}>Allow notifications</button>}
      </Row>
      <Row title="Welcome-back nudge" desc="When you return after a while away, Keel shows what you were doing and why it matters.">
        <Switch checked={r.returnNudge} onChange={(returnNudge) => set({ reminders: { returnNudge } })} />
        <select className="select" value={r.returnAfterMin} disabled={!r.returnNudge} onChange={(e) => set({ reminders: { returnAfterMin: Number(e.target.value) } })} aria-label="After how long away">
          {[10, 20, 30, 60].map((m) => (
            <option key={m} value={m}>
              after {m} min away
            </option>
          ))}
        </select>
      </Row>
      <Row title="Evening reflection" desc="When Keel invites you to close the day.">
        <input className="field" type="time" value={s.reflection.time} onChange={(e) => set({ reflection: { time: e.target.value } })} aria-label="Reflection time" />
      </Row>

      <div className="section-title">Focus</div>
      <Row title="Default session length" desc="Used when a task has no length of its own.">
        <select className="select" value={s.focus.defaultMinutes} onChange={(e) => set({ focus: { defaultMinutes: Number(e.target.value) } })}>
          {[15, 20, 25, 30, 45, 50, 60, 90].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </Row>
      <Row title="Soft chime when time is up">
        <Switch checked={s.focus.chime} onChange={(chime) => set({ focus: { chime } })} />
      </Row>

      <div className="section-title">Morning launch</div>
      <Row title="Open each day with the morning launch" desc="Today starts with your schedule, nearest deadlines and one thing to begin with.">
        <Switch checked={s.morning?.enabled !== false} onChange={(enabled) => set({ morning: { enabled } })} />
      </Row>
      <Row title="Show it until" desc="After this time Today opens normally (you can still open the launch by hand).">
        <input className="field" type="time" value={s.morning?.until || "13:00"} onChange={(e) => set({ morning: { until: e.target.value } })} aria-label="Morning launch until" />
      </Row>
      <Row title="Deep work block" desc="The length of the main Start button.">
        <select className="select" value={s.morning?.deepWorkMinutes || 50} onChange={(e) => set({ morning: { deepWorkMinutes: Number(e.target.value) } })}>
          {[25, 45, 50, 60, 75, 90, 120].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </Row>
      <Row title="A passage from your books" desc="One passage from your Library, chosen for your one thing. Only in the morning launch, never as a pop-up.">
        <Switch checked={s.morning?.spark !== false} onChange={(spark) => set({ morning: { spark } })} />
      </Row>

      <WidgetSettings />

      <div className="section-title">Your data</div>
      <Row title="Stored in" desc={state.dataFile}>
        <a className="btn" href="/api/export" download>
          <Download size={15} /> Export
        </a>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          <Upload size={15} /> Import
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => importFile(e.target.files?.[0])} />
      </Row>
      <p className="small muted">Keel keeps a daily backup of the last 14 days in data/backups. API keys live in data/secrets.json and are never exported.</p>
      <Row title="Show the welcome again">
        <button className="btn ghost" onClick={() => set({ onboarded: false })}>
          Start setup
        </button>
      </Row>

      <div className="section-title">Keyboard</div>
      <div className="shortcuts">
        <span><kbd>Ctrl</kbd> <kbd>K</kbd></span><span>Search and commands</span>
        <span><kbd>Alt</kbd> <kbd>G</kbd></span><span>Feeling a pull?</span>
        <span><kbd>Alt</kbd> <kbd>N</kbd></span><span>Write my day</span>
        <span><kbd>Ctrl</kbd> <kbd>Enter</kbd></span><span>Plan what you wrote</span>
        <span><kbd>Alt</kbd> <kbd>↑</kbd> <kbd>↓</kbd></span><span>Move a task up or down</span>
        <span><kbd>/</kbd></span><span>Block menu in a page</span>
      </div>
      <p className="small faint" style={{ marginTop: 30 }}>Keel {state.version}</p>
    </div>
  );
}
