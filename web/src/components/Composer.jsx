import { useEffect, useRef, useState } from "react";
import { ClipboardPaste, Sparkles } from "lucide-react";
import { useKeel } from "../store.jsx";
import { autosize, fmtMin, plural, relDay, storageGet, storageSet } from "../lib.js";

const PLACEHOLDER = `Write it however it comes, one thing per line:
draft chapter 3 2h
reply to Sam 15m
gym at 6pm
call the bank tomorrow`;

/** "Write your day": free text in, tasks out (offline parser, or the AI planner you chose). */
export default function Composer({ date, onPlanned, focusSignal }) {
  const { state, actions, setUi, toast, today } = useKeel();
  const key = `keel.draft.${date}`;
  const [text, setText] = useState(() => storageGet(key, ""));
  const [drafts, setDrafts] = useState([]);
  const [busy, setBusy] = useState(null);
  const ref = useRef(null);
  const provider = state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready);

  useEffect(() => {
    if (focusSignal) ref.current?.focus();
  }, [focusSignal]);

  useEffect(() => {
    storageSet(key, text);
    if (!text.trim()) {
      setDrafts([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await actions.api.post("/api/parse", { text, date });
        setDrafts(r.drafts);
      } catch {
        /* preview is optional */
      }
    }, 220);
    return () => clearTimeout(t);
  }, [text, date, key, actions.api]);

  const plan = async (useAi) => {
    if (!text.trim() || busy) return;
    setBusy(useAi ? "ai" : "local");
    const r = await actions.plan({ text, date, useAi });
    setBusy(null);
    if (!r) return;
    setText("");
    storageSet(key, "");
    toast(`Planned ${plural(r.tasks.length, "task")}${useAi && provider ? ` with ${provider.label}` : ""}.`);
    onPlanned?.(r);
  };

  const goalTitle = (id) => state.goals.find((g) => g.id === id)?.title;
  const goalColor = (id) => {
    const g = state.goals.find((x) => x.id === id);
    if (!g) return undefined;
    return g.kind === "vision" ? g.color : state.goals.find((x) => x.id === g.parentId)?.color || g.color;
  };

  return (
    <section className="composer" aria-label="Write your day">
      <div className="composer-box">
        <p className="composer-label">What does today hold?</p>
        <textarea
          ref={(el) => {
            ref.current = el;
            autosize(el);
          }}
          className="plain-input"
          value={text}
          placeholder={PLACEHOLDER}
          aria-label="Write your day"
          onChange={(e) => {
            setText(e.target.value);
            autosize(e.target);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              plan(Boolean(provider && state.settings.ai.autoPlan));
            }
          }}
        />
        {drafts.length > 0 && (
          <ul className="drafts" aria-label="Preview">
            {drafts.map((d, i) => (
              <li key={i}>
                <span>{d.title}</span>
                {d.goalId && (
                  <span className="chip">
                    <span className="dot" style={{ "--dot": goalColor(d.goalId) }} />
                    <span>{goalTitle(d.goalId)}</span>
                  </span>
                )}
                {d.estimateMin ? <span className="meta">{fmtMin(d.estimateMin)}</span> : null}
                {d.time ? <span className="meta">{d.time}</span> : null}
                {d.date !== date ? <span className="meta">{relDay(d.date, today)}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="composer-actions">
        <button type="button" className="btn primary" disabled={!text.trim() || Boolean(busy)} onClick={() => plan(false)}>
          {busy === "local" ? "Planning…" : "Plan my day"}
        </button>
        {provider && (
          <button type="button" className="btn" disabled={!text.trim() || Boolean(busy)} onClick={() => plan(true)}>
            <Sparkles size={15} />
            {busy === "ai" ? `Asking ${provider.label}…` : `Plan with ${provider.label}`}
          </button>
        )}
        <button type="button" className="btn ghost" onClick={() => setUi({ importOpen: true })}>
          <ClipboardPaste size={15} />
          Paste from an AI chat
        </button>
        <span className="hint">
          <kbd>Ctrl</kbd> <kbd>Enter</kbd> to plan
        </span>
      </div>
    </section>
  );
}
