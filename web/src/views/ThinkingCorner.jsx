// Thinking Corner: talk a problem through (with an AI partner, guided questions, or alone)
// until it turns into a few small, concrete steps you can put on today's list.
import { useEffect, useMemo, useRef, useState } from "react";
import { Lightbulb, ListChecks, Plus, Send, Sparkles, Trash2, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { LazyInput } from "../components/ui.jsx";
import { Passage } from "../components/Spark.jsx";
import { autosize, cx, fmtMin, navigate, plural, relDay, dayOf } from "../lib.js";

export const GUIDE = [
  "What exactly is the problem, in one sentence?",
  "What would done look like? How will you know it's finished?",
  "Which part feels unclear or heavy right now?",
  "Is anything blocking you: a decision, missing information, or another person?",
  "What's the smallest step you could take in the next five minutes?",
  "Anything else about it? When you're ready, press Make a plan.",
];

const MODES = [
  ["ai", "AI partner"],
  ["guided", "Guided questions"],
  ["solo", "Just me"],
];

const mid = () => `m_${Math.random().toString(36).slice(2, 10)}`;
const msg = (role, text, by) => ({ id: mid(), role, text, by, at: new Date().toISOString() });

/** Opens (or creates) a thinking session, optionally about a task. Used from Today too. */
export async function startThought(actions, state, { task, text } = {}) {
  if (task) {
    const existing = state.thoughts.find((t) => t.taskId === task.id && t.status === "open");
    if (existing) {
      navigate(`/think/${existing.id}`);
      return existing;
    }
  }
  const aiReady = state.ai?.find((p) => p.id === state.settings.ai.provider)?.ready;
  const messages = [];
  if (task) messages.push(msg("partner", `What's going on with "${task.title}"? Say it however it comes.`, "guide"));
  if (text) messages.push(msg("me", text));
  if (text && !aiReady) messages.push(msg("partner", GUIDE[0], "guide"));
  const title = task ? task.title : (text || "A new thought").split("\n")[0].slice(0, 80);
  const t = await actions.createThought({ title, taskId: task?.id || null, mode: aiReady ? "ai" : "guided", messages });
  if (t) navigate(`/think/${t.id}`);
  return t;
}

function Starter() {
  const { state, actions, today } = useKeel();
  const [text, setText] = useState("");
  const open = state.tasks.filter((t) => t.date === today && t.status !== "done").sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.order - b.order);
  const begin = () => text.trim() && startThought(actions, state, { text: text.trim() });
  return (
    <div className="think-start">
      <p className="composer-label">What's on your mind?</p>
      <textarea
        className="textarea"
        rows={3}
        autoFocus
        value={text}
        placeholder="The thing you keep circling around. Messy is fine."
        onChange={(e) => {
          setText(e.target.value);
          autosize(e.target);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            begin();
          }
        }}
      />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={!text.trim()} onClick={begin}>
          Start thinking
        </button>
      </div>
      {open.length > 0 && (
        <>
          <div className="section-title">Or pick something from today</div>
          <div className="think-chips">
            {open.slice(0, 10).map((t) => (
              <button key={t.id} type="button" className="chip" onClick={() => startThought(actions, state, { task: t })}>
                <span>{t.title}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function PlanEditor({ thought, task, onDone }) {
  const { state, actions, toast, today } = useKeel();
  const [problem, setProblem] = useState(thought.problem || "");
  const [steps, setSteps] = useState(thought.steps?.length ? thought.steps : [{ title: "", estimateMin: null }]);
  const setStep = (i, patch) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const valid = steps.filter((s) => s.title.trim());

  const save = () => actions.updateThought(thought.id, { problem, steps: valid });

  const addToToday = async () => {
    const base = task?.date === today ? task.order : null;
    let i = 0;
    for (const s of valid) {
      i += 1;
      await actions.createTask({
        title: s.title.trim(),
        estimateMin: s.estimateMin || null,
        date: today,
        goalId: task?.goalId || null,
        source: "thinking",
        ...(base !== null ? { order: base + i / 100 } : {}),
      });
    }
    if (task) {
      await actions.updateTask(task.id, {
        firstStep: valid[0].title.trim(),
        notes: [task.notes, problem && `The real problem: ${problem}`, `Plan: ${valid.map((s, k) => `${k + 1}. ${s.title.trim()}`).join("; ")}`].filter(Boolean).join("\n"),
      });
    }
    await actions.updateThought(thought.id, { problem, steps: valid, status: "planned" });
    toast(`Added ${plural(valid.length, "step")} to today.`, { action: { label: "Go to Today", run: () => navigate("/today") } });
    onDone?.();
  };

  return (
    <section className="think-plan" aria-label="Plan of action">
      <h2>Plan of action</h2>
      <label className="field-label">The real problem, in one sentence</label>
      <input className="field" value={problem} onChange={(e) => setProblem(e.target.value)} onBlur={save} placeholder="I don't know which of the two offers to answer first" />
      <label className="field-label">Small steps, in order</label>
      <ol className="plan-steps">
        {steps.map((s, i) => (
          <li key={i}>
            <input
              className="field"
              value={s.title}
              placeholder={i === 0 ? "Something you could start in five minutes" : "Next step"}
              onChange={(e) => setStep(i, { title: e.target.value })}
              onBlur={save}
              onKeyDown={(e) => {
                if (e.key === "Enter") setSteps((x) => [...x.slice(0, i + 1), { title: "", estimateMin: null }, ...x.slice(i + 1)]);
              }}
              aria-label={`Step ${i + 1}`}
            />
            <input
              className="field tabular"
              style={{ width: 76 }}
              inputMode="numeric"
              placeholder="min"
              value={s.estimateMin || ""}
              onChange={(e) => setStep(i, { estimateMin: Number(e.target.value) || null })}
              onBlur={save}
              aria-label={`Minutes for step ${i + 1}`}
            />
            <button className="icon-btn" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps((x) => (x.length > 1 ? x.filter((_, j) => j !== i) : [{ title: "", estimateMin: null }]))}>
              <X size={15} />
            </button>
          </li>
        ))}
      </ol>
      <div className="row wrap">
        <button className="btn small ghost" onClick={() => setSteps((x) => [...x, { title: "", estimateMin: null }])}>
          <Plus size={14} /> Add a step
        </button>
        <span className="spacer" />
        <span className="small muted">{valid.length ? `${plural(valid.length, "step")}${valid.some((s) => s.estimateMin) ? `, about ${fmtMin(valid.reduce((a, s) => a + (s.estimateMin || 0), 0))}` : ""}` : ""}</span>
        <button className="btn primary" disabled={!valid.length} onClick={addToToday}>
          <ListChecks size={15} /> Add {valid.length > 1 ? `${valid.length} steps` : "it"} to today
        </button>
      </div>
      {task && <p className="small muted">The first step also shows under "{task.title}" on Today, so you know exactly where to start.</p>}
    </section>
  );
}

function Session({ thought }) {
  const { state, actions, toast } = useKeel();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(null);
  const [planOpen, setPlanOpen] = useState(thought.status === "planned" || thought.steps?.length > 0);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const task = thought.taskId ? state.tasks.find((t) => t.id === thought.taskId) : null;
  const provider = state.ai?.find((p) => p.id === state.settings.ai.provider);
  const aiReady = Boolean(provider?.ready);
  const mode = thought.mode === "ai" && !aiReady ? "guided" : thought.mode;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [thought.messages.length, busy]);
  useEffect(() => {
    inputRef.current?.focus();
  }, [thought.id]);

  const guideNext = (messages) => {
    const asked = messages.filter((m) => m.by === "guide").length - (thought.taskId ? 1 : 0);
    return asked < GUIDE.length ? msg("partner", GUIDE[Math.max(0, asked)], "guide") : null;
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    let messages = [...thought.messages, msg("me", text)];
    if (mode === "guided") {
      const q = guideNext(messages);
      if (q) messages = [...messages, q];
      await actions.updateThought(thought.id, { messages });
      return;
    }
    const saved = await actions.updateThought(thought.id, { messages });
    if (mode === "ai" && saved) await aiReply(messages);
  };

  const aiReply = async (messages) => {
    setBusy("reply");
    try {
      const r = await actions.api.post("/api/ai/think", { thoughtId: thought.id });
      await actions.updateThought(thought.id, { messages: [...messages, msg("partner", r.text, "ai")] });
    } catch (e) {
      toast(`${e.message} Switched to guided questions for now.`, { tone: "error" });
      const q = guideNext(messages);
      await actions.updateThought(thought.id, { mode: "guided", messages: q ? [...messages, q] : messages });
    }
    setBusy(null);
  };

  // A session started from a written thought gets its first AI reply right away.
  useEffect(() => {
    const last = thought.messages[thought.messages.length - 1];
    if (mode === "ai" && last?.role === "me" && thought.messages.length === 1) aiReply(thought.messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thought.id]);

  const makePlan = async () => {
    if (mode === "ai" && aiReady) {
      setBusy("plan");
      try {
        const r = await actions.api.post("/api/ai/think/plan", { thoughtId: thought.id });
        await actions.updateThought(thought.id, { problem: r.problem, steps: r.steps });
      } catch (e) {
        toast(e.message, { tone: "error" });
      }
      setBusy(null);
    } else if (!thought.steps?.length) {
      // Without AI: collect anything that looks like a list in what you wrote, else your last answer.
      const mine = thought.messages.filter((m) => m.role === "me").map((m) => m.text);
      let steps = [];
      try {
        const r = await actions.api.post("/api/parse", { text: mine.join("\n"), listItemsOnly: true });
        const looksListed = mine.some((t) => /^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s+/m.test(t));
        steps = looksListed ? r.drafts.map((d) => ({ title: d.title, estimateMin: d.estimateMin })) : [];
      } catch {
        /* fall through */
      }
      if (!steps.length && mine.length) steps = [{ title: mine[mine.length - 1].slice(0, 200), estimateMin: null }];
      await actions.updateThought(thought.id, { steps, problem: thought.problem || (mine[0] || "").split(/(?<=[.!?])\s/)[0].slice(0, 300) });
    }
    setPlanOpen(true);
  };

  return (
    <div className="think-session">
      <LazyInput
        multiline
        rows={1}
        className="plain-input think-title"
        value={thought.title}
        aria-label="Topic"
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onSave={(title) => title.trim() && actions.updateThought(thought.id, { title: title.replace(/\s+/g, " ").trim() })}
      />
      <div className="doc-meta">
        {task ? (
          <span>
            About <a href="#/today">{task.title}</a>
            {task.date ? ` (${relDay(task.date, dayOf(new Date(), state.settings.dayStartsAt))})` : ""}
          </span>
        ) : thought.sources?.length ? (
          <span>
            Started in the <a href="#/library">Library</a>
          </span>
        ) : (
          <span>A loose thought</span>
        )}
        <span className="spacer" />
        <div className="segmented" role="radiogroup" aria-label="Who answers">
          {MODES.map(([k, label]) => (
            <button
              key={k}
              role="radio"
              aria-checked={mode === k}
              className={cx(mode === k && "on")}
              disabled={k === "ai" && !aiReady}
              title={k === "ai" && !aiReady ? "Choose an AI in Connections first" : undefined}
              onClick={() => actions.updateThought(thought.id, { mode: k })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {thought.sources?.length > 0 && (
        <details className="think-sources">
          <summary className="small">
            From your library: {thought.sources.length} {thought.sources.length === 1 ? "passage" : "passages"} {mode === "ai" ? "the partner can cite as [1], [2]…" : ""}
          </summary>
          {thought.sources.map((p, i) => (
            <Passage key={p.id || i} p={p} compact label={`[${i + 1}]`} />
          ))}
        </details>
      )}

      <div className="thread" aria-live="polite">
        {thought.messages.length === 0 && <p className="muted">{mode === "solo" ? "Write it out. Nobody answers here unless you ask." : GUIDE[0]}</p>}
        {thought.messages.map((m) => (
          <div key={m.id} className={cx("msg", m.role === "me" ? "mine" : "theirs")}>
            <span className="who">{m.role === "me" ? "You" : m.by === "ai" ? provider?.label || "Partner" : "Keel"}</span>
            <p>{m.text}</p>
          </div>
        ))}
        {busy === "reply" && (
          <div className="msg theirs">
            <span className="who">{provider?.label}</span>
            <p className="muted">Thinking…</p>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="think-input">
        <textarea
          ref={inputRef}
          className="plain-input"
          rows={1}
          value={draft}
          placeholder="Think out loud. Enter sends, Shift+Enter adds a line."
          onChange={(e) => {
            setDraft(e.target.value);
            autosize(e.target);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          aria-label="Your thought"
        />
        <button className="icon-btn on" aria-label="Send" disabled={!draft.trim() || Boolean(busy)} onClick={send}>
          <Send size={17} />
        </button>
      </div>
      <div className="row wrap" style={{ marginTop: 10 }}>
        <button className="btn" disabled={busy === "plan" || !thought.messages.some((m) => m.role === "me")} onClick={makePlan}>
          {mode === "ai" && aiReady ? <Sparkles size={15} /> : <ListChecks size={15} />}
          {busy === "plan" ? `Asking ${provider?.label}…` : "Make a plan"}
        </button>
        {thought.status === "planned" && <span className="pill ok"><span className="dot" />Steps added to today</span>}
      </div>

      {planOpen && <PlanEditor key={`${thought.id}-${thought.steps?.length}-${thought.problem?.length}`} thought={thought} task={task} />}
    </div>
  );
}

export default function ThinkingCorner({ id }) {
  const { state, actions } = useKeel();
  const thoughts = useMemo(() => [...state.thoughts].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))), [state.thoughts]);
  const current = id ? state.thoughts.find((t) => t.id === id) : null;
  const today = dayOf(new Date(), state.settings.dayStartsAt);

  return (
    <div className="page wide">
      <h1 className="page-title">Thinking Corner</h1>
      <p className="page-sub">Talk a problem through until the next step is obvious. Thirty seconds is often enough.</p>
      <div className="think-layout">
        <aside className="think-list" aria-label="Thinking sessions">
          <button className="btn small" onClick={() => navigate("/think")}>
            <Plus size={14} /> New thought
          </button>
          {thoughts.map((t) => (
            <div key={t.id} className={cx("think-item", t.id === id && "on")}>
              <a href={`#/think/${t.id}`}>
                <span className="label">{t.title}</span>
                <span className="small faint">
                  {relDay(dayOf(t.updatedAt, state.settings.dayStartsAt), today)}
                  {t.status === "planned" ? ", planned" : ""}
                </span>
              </a>
              <button
                className="icon-btn"
                aria-label={`Delete ${t.title}`}
                onClick={async () => {
                  if (!window.confirm(`Delete "${t.title}"?`)) return;
                  await actions.deleteThought(t.id);
                  if (t.id === id) navigate("/think");
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {!thoughts.length && (
            <p className="small muted">
              <Lightbulb size={13} /> Your sessions will collect here.
            </p>
          )}
        </aside>
        <div className="think-main">{current ? <Session key={current.id} thought={current} /> : <Starter />}</div>
      </div>
    </div>
  );
}
