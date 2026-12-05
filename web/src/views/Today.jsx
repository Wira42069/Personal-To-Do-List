import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ClipboardCopy, Compass, Lightbulb, ListOrdered, PenLine, Sparkles } from "lucide-react";
import Sharpen from "../components/Sharpen.jsx";
import MorningLaunch, { DayShape, OneThingBar } from "../components/Morning.jsx";
import ActiveFlows from "../components/ActiveFlows.jsx";
import { startThought } from "./ThinkingCorner.jsx";
import { useKeel } from "../store.jsx";
import Bearing from "../components/Bearing.jsx";
import Composer from "../components/Composer.jsx";
import TaskList, { AddTaskRow } from "../components/TaskList.jsx";
import { LazyInput } from "../components/ui.jsx";
import { copyText, cx, dayOf, fmtMin, longDate, occurrences, plural, relDay, storageGet, storageSet, upcomingDue, useNow, visionOf } from "../lib.js";

const FEELINGS = ["steady", "focused", "unhurried", "brave", "light", "kind to myself"];
const WAVES = ["Rough", "Choppy", "Even", "Good", "Wonderful"];

function greeting(name) {
  const h = new Date().getHours();
  const part = h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

function Alignment({ tasks, goals }) {
  if (!tasks.length) return null;
  const groups = new Map();
  for (const t of tasks) {
    const v = visionOf(goals, t.goalId);
    const key = v?.id || "none";
    const g = groups.get(key) || { vision: v, count: 0, minutes: 0 };
    g.count += 1;
    g.minutes += t.estimateMin || 0;
    groups.set(key, g);
  }
  const linked = tasks.filter((t) => visionOf(goals, t.goalId)).length;
  const rows = [...groups.values()].sort((a, b) => (a.vision ? 0 : 1) - (b.vision ? 0 : 1) || b.count - a.count);
  return (
    <section className="alignment" aria-label="What today serves">
      <div className="small muted">
        {linked === tasks.length
          ? "Everything on today's list serves a long-term desire."
          : `${linked} of ${plural(tasks.length, "task")} serve a long-term desire.`}
      </div>
      <div className="align-bar" aria-hidden="true">
        {rows.map((r) => (
          <span key={r.vision?.id || "none"} style={{ flex: r.count, background: r.vision?.color || "var(--line)" }} />
        ))}
      </div>
      <div className="align-legend">
        {rows.map((r) => (
          <span key={r.vision?.id || "none"}>
            <span className="dot" style={{ "--dot": r.vision?.color || "var(--line)" }} />
            {r.vision ? r.vision.title : "Everything else"} ({r.count}
            {r.minutes ? `, ${fmtMin(r.minutes)}` : ""})
          </span>
        ))}
      </div>
    </section>
  );
}

function Carryover({ tasks, today }) {
  const { actions } = useKeel();
  const [open, setOpen] = useState(false);
  if (!tasks.length) return null;
  return (
    <section>
      <button className="group-toggle" style={{ marginTop: 18 }} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        Still open from earlier ({tasks.length})
      </button>
      {open && (
        <div>
          {tasks.map((t) => (
            <div key={t.id} className="carry-row">
              <span className="title">{t.title}</span>
              <span className="small faint nowrap">{relDay(t.date, today)}</span>
              <button className="btn small" onClick={() => actions.updateTask(t.id, { date: today })}>
                Bring to today
              </button>
              <button className="btn small ghost" onClick={() => actions.updateTask(t.id, { date: null })}>
                Someday
              </button>
            </div>
          ))}
          <button className="btn small ghost" style={{ marginTop: 6 }} onClick={() => tasks.forEach((t) => actions.updateTask(t.id, { date: today }))}>
            Bring all {tasks.length} to today
          </button>
        </div>
      )}
    </section>
  );
}

function Reflection({ date, day, tasks }) {
  const { state, actions, toast } = useKeel();
  const r = day.reflection || {};
  const [busy, setBusy] = useState(false);
  const provider = state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready);
  const save = (patch) => actions.saveDay(date, { reflection: { ...r, ...patch } });
  const summarize = async () => {
    setBusy(true);
    const out = await actions.call("post", "/api/ai/reflect", { date });
    setBusy(false);
    if (out) {
      await actions.refresh();
      toast("Summary added to your journal.");
    }
  };
  const done = tasks.filter((t) => t.status === "done").length;
  return (
    <section className="reflect" id="reflection" aria-label="Evening reflection">
      <h2>Close the day</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {tasks.length ? `${done} of ${plural(tasks.length, "task")} done. ` : ""}A few honest lines are enough. They go to your journal and your daily note.
      </p>
      <div className="grid-2">
        <div>
          <label className="field-label">What went well?</label>
          <LazyInput multiline className="textarea" value={r.wins} onSave={(wins) => save({ wins })} placeholder="Finished the outline before lunch" />
        </div>
        <div>
          <label className="field-label">What pulled you away?</label>
          <LazyInput multiline className="textarea" value={r.pulls} onSave={(pulls) => save({ pulls })} placeholder="Phone after dinner" />
        </div>
      </div>
      <label className="field-label">Tomorrow's first step</label>
      <LazyInput className="field" value={r.tomorrow} onSave={(tomorrow) => save({ tomorrow })} placeholder="Open the draft and write one paragraph" />
      <label className="field-label">How did today feel?</label>
      <div className="waves" role="radiogroup" aria-label="How did today feel">
        {WAVES.map((w, i) => (
          <button key={w} type="button" role="radio" aria-checked={r.feeling === i + 1} className={cx(r.feeling === i + 1 && "on")} onClick={() => save({ feeling: i + 1 })}>
            {w}
          </button>
        ))}
      </div>
      {provider && (
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn" disabled={busy} onClick={summarize}>
            <Sparkles size={15} />
            {busy ? `Asking ${provider.label}…` : `Write my day's note with ${provider.label}`}
          </button>
        </div>
      )}
      {day.summary && <p className="summary">{day.summary}</p>}
    </section>
  );
}

export default function Today() {
  const { state, actions, ui, setUi, toast, today } = useKeel();
  useNow(60_000);
  const [composerOpen, setComposerOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [sharpenOpen, setSharpenOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [reflectOpen, setReflectOpen] = useState(false);
  const [launchHidden, setLaunchHidden] = useState(() => storageGet("keel.launchHidden", null));
  const date = today;
  const day = state.days[date] || { reflection: {} };
  const tasks = useMemo(() => state.tasks.filter((t) => t.date === date).sort((a, b) => a.order - b.order), [state.tasks, date]);
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done");
  const carry = useMemo(
    () => state.tasks.filter((t) => t.status !== "done" && t.date && t.date < date && t.date >= addDaysLocal(date, -14)).sort((a, b) => (a.date < b.date ? 1 : -1)),
    [state.tasks, date],
  );
  const focusMin = state.focus.filter((f) => dayOf(f.startedAt, state.settings.dayStartsAt) === date).reduce((a, f) => a + (f.minutes || 0), 0);
  const nowHm = new Date().toTimeString().slice(0, 5);
  const showReflection = reflectOpen || day.reflectedAt || nowHm >= state.settings.reflection.time || (tasks.length > 0 && !open.length);
  const m = state.settings.morning || {};
  const morningNow = nowHm < (m.until || "13:00");
  const [launchForced, setLaunchForced] = useState(false);
  const showLaunch = m.enabled !== false && ((!day.launchedAt && morningNow && launchHidden !== date) || launchForced);
  const hideLaunch = () => {
    storageSet("keel.launchHidden", date);
    setLaunchHidden(date);
    setLaunchForced(false);
  };
  const schedule = useMemo(() => occurrences(state.events || [], date, date), [state.events, date]);
  const upcoming = useMemo(() => upcomingDue(state.events || [], state.goals, date, 30), [state.events, state.goals, date]);
  const showComposer = !showLaunch && (composerOpen || !tasks.length);

  useEffect(() => {
    if (ui.composerOpen) setComposerOpen(true);
  }, [ui.composerOpen]);

  const current = open.find((t) => t.status === "doing") || open[0];
  const aiProvider = state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready);
  const currentVision = current ? visionOf(state.goals, current.goalId) : null;

  const copyContext = async () => {
    const text = await actions.call("get", `/api/context?date=${date}`);
    if (text && (await copyText(text))) toast("Copied. Paste it into Claude, ChatGPT or Gemini.");
  };

  return (
    <div className="page">
      <p className="day-kicker">{greeting(state.settings.name)}</p>
      <div className="day-head">
        <h1 className="page-title">{longDate(date)}</h1>
        <button className="icon-btn" title="Copy today and your North Star for an AI chat" aria-label="Copy context for an AI chat" onClick={copyContext}>
          <ClipboardCopy size={17} />
        </button>
      </div>

      {showLaunch ? (
        <MorningLaunch
          date={date}
          onClose={hideLaunch}
          onPlanFirst={() => {
            hideLaunch();
            setComposerOpen(true);
            setFocusTick((t) => t + 1);
          }}
        />
      ) : (
        <>
          <OneThingBar date={date} />
          <DayShape schedule={schedule} upcoming={upcoming} compact />
          {m.enabled !== false && !day.launchedAt && (
            <button className="link-btn small" style={{ marginBottom: 10 }} onClick={() => setLaunchForced(true)}>
              Open the morning launch
            </button>
          )}
        </>
      )}

      <Bearing tasks={tasks} goals={state.goals} focusMin={focusMin} />

      <ActiveFlows date={date} deepTask={current} />

      <div className="intention">
        <span>Today I want to feel</span>
        <LazyInput className="plain-input" value={day.intention} placeholder="steady" aria-label="How you want to feel today" onSave={(intention) => actions.saveDay(date, { intention })} />
        {!day.intention && (
          <span className="suggest">
            {FEELINGS.map((f) => (
              <button key={f} type="button" onClick={() => actions.saveDay(date, { intention: f })}>
                {f}
              </button>
            ))}
          </span>
        )}
      </div>

      {ui.welcomeBack && current && (
        <div className="banner" role="status">
          <Compass size={18} />
          <p>
            Welcome back. You were on "{current.title}"{currentVision ? `, which moves you toward ${currentVision.title}` : ""}.
          </p>
          <button className="btn small primary" onClick={() => setUi({ welcomeBack: null, focus: { taskId: current.id } })}>
            Pick it back up
          </button>
          <button className="btn small ghost" onClick={() => setUi({ welcomeBack: null })}>
            Dismiss
          </button>
        </div>
      )}

      {showComposer && (
        <Composer
          date={date}
          focusSignal={ui.composerOpen || focusTick || (!tasks.length ? 1 : 0)}
          onPlanned={() => {
            setComposerOpen(false);
            setUi({ composerOpen: null });
          }}
        />
      )}

      {day.anchor && (
        <div className="anchor">
          <Compass size={16} />
          <p>
            {day.anchor}
            {day.firstStep && <span className="first-step">First step: {day.firstStep}</span>}
          </p>
        </div>
      )}

      {tasks.length > 0 && (
        <>
          <div className="section-title">
            <span>Plan</span>
            <span className="count">{open.length ? `${open.length} open` : "all done"}</span>
            <span className="spacer" />
            {open.length > 1 && !sharpenOpen && (
              <button className="btn small ghost" onClick={() => setSharpenOpen(true)} title="Put the critical work first and make vague tasks concrete">
                {aiProvider ? <Sparkles size={14} /> : <ListOrdered size={14} />}
                Sharpen my plan
              </button>
            )}
            {!showComposer && (
              <button
                className="btn small ghost"
                onClick={() => {
                  setComposerOpen(true);
                  setFocusTick((t) => t + 1);
                }}
              >
                <PenLine size={14} />
                Write more
              </button>
            )}
          </div>
          {sharpenOpen && <Sharpen date={date} open={open} onClose={() => setSharpenOpen(false)} />}
          <TaskList tasks={open} />
          <AddTaskRow date={date} />
          {open.length > 0 && (
            <div className="think-prompt">
              <Lightbulb size={15} />
              <span>Not sure how to start one of these? Think it through:</span>
              {[...open]
                .sort((a, b) => (b.priority || 0) - (a.priority || 0) || (a.firstStep ? 1 : 0) - (b.firstStep ? 1 : 0) || a.order - b.order)
                .slice(0, 4)
                .map((t) => (
                  <button key={t.id} type="button" className="chip" onClick={() => startThought(actions, state, { task: t })}>
                    <span>{t.title}</span>
                  </button>
                ))}
            </div>
          )}
          {done.length > 0 && (
            <>
              <button className="group-toggle" style={{ marginTop: 10 }} onClick={() => setDoneOpen((o) => !o)} aria-expanded={doneOpen}>
                {doneOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                Done ({done.length})
              </button>
              {doneOpen && <TaskList tasks={done} />}
            </>
          )}
        </>
      )}

      <Carryover tasks={carry} today={date} />
      <Alignment tasks={tasks} goals={state.goals} />

      {showReflection ? (
        <Reflection date={date} day={day} tasks={tasks} />
      ) : (
        <button className="group-toggle" style={{ marginTop: 26 }} onClick={() => setReflectOpen(true)}>
          <ChevronRight size={15} />
          Close the day early
        </button>
      )}
    </div>
  );
}

function addDaysLocal(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
