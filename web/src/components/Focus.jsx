import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Check, ChevronDown, ChevronRight, Inbox, Pause, Play, Waves, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { addDays, chime, dayOf, fmtMin, notify, storageGet, storageSet, useNow, visionOf } from "../lib.js";

const KEY = "keel.focus";

function mmss(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** Full-screen focus on one task, with what it serves kept in view. Survives reloads. */
export default function Focus() {
  const { state, ui, setUi, actions, toast, today } = useKeel();
  const task = state.tasks.find((t) => t.id === ui.focus?.taskId);
  const vision = visionOf(state.goals, task?.goalId);
  const [session, setSession] = useState(() => {
    const s = storageGet(KEY, null);
    return s && s.taskId === ui.focus?.taskId ? s : null;
  });
  // A length chosen at launch (a 50-minute deep-work block, or "just 2 minutes") beats the task's estimate.
  const targetSec = (session?.minutes || ui.focus?.minutes || task?.estimateMin || state.settings.focus.defaultMinutes || 25) * 60;
  const [reward, setReward] = useState(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [parkOpen, setParkOpen] = useState(false);
  const [parkText, setParkText] = useState("");
  const [parkTarget, setParkTarget] = useState("inbox");
  const [breadcrumb, setBreadcrumb] = useState(task?.breadcrumb || "");
  const [exitPrompt, setExitPrompt] = useState(false);
  const started = useRef(false);
  const chimed = useRef(false);
  const now = useNow(1000);
  const activeFlows = (state.contextNotes || []).filter((n) => n.status !== "settled");

  // Broadcast live Deep Focus state so the desktop widget silences sticky notes & mirrors the timer.
  useEffect(() => {
    if (!session || !task || reward) {
      actions.publishFocusLive(null);
      return undefined;
    }
    actions.publishFocusLive({
      taskId: task.id,
      title: task.title,
      visionTitle: vision?.title || "",
      visionColor: vision?.color || "",
      startedAt: session.startedAt,
      targetSec,
      pausedAt: session.pausedAt,
      pausedMs: session.pausedMs || 0,
    });
    return () => {
      actions.publishFocusLive(null);
    };
  }, [session?.startedAt, session?.pausedAt, session?.pausedMs, task?.id, task?.title, vision?.title, vision?.color, targetSec, reward, actions]);

  // Shortcut: press P during deep focus to park a stray surface thought without leaving.
  useEffect(() => {
    if (reward) return undefined;
    const onKey = (e) => {
      if (e.target.closest("input, textarea, select")) return;
      if (e.key.toLowerCase() === "p" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setParkOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reward]);

  useEffect(() => {
    if (session || started.current || !task) return;
    started.current = true;
    (async () => {
      const startedAt = new Date().toISOString();
      const f = await actions.startFocus({ taskId: task.id, goalId: task.goalId, startedAt });
      if (task.status === "todo") actions.updateTask(task.id, { status: "doing" });
      const s = { taskId: task.id, sessionId: f?.id || null, startedAt, pausedAt: null, pausedMs: 0, minutes: ui.focus?.minutes || null };
      storageSet(KEY, s);
      setSession(s);
    })();
  }, [session, task, actions, ui.focus?.minutes]);

  const elapsed = session ? Math.max(0, ((session.pausedAt ? new Date(session.pausedAt).getTime() : now) - new Date(session.startedAt).getTime() - session.pausedMs) / 1000) : 0;

  useEffect(() => {
    if (!session || chimed.current || elapsed < targetSec) return;
    chimed.current = true;
    if (state.settings.focus.chime) chime();
    if (document.hidden) notify("Time's up", `${task?.title || "Your session"}: ${fmtMin(Math.round(targetSec / 60))} done. Keep going or wrap up.`);
  }, [elapsed, targetSec, session, state.settings.focus.chime, task?.title]);

  const close = () => setUi({ focus: null });

  if (!task) {
    storageSet(KEY, null);
    return null;
  }

  const togglePause = () => {
    const s = session.pausedAt
      ? { ...session, pausedMs: session.pausedMs + (Date.now() - new Date(session.pausedAt).getTime()), pausedAt: null }
      : { ...session, pausedAt: new Date().toISOString() };
    storageSet(KEY, s);
    setSession(s);
  };

  const parkThought = async (e) => {
    e.preventDefault();
    const text = parkText.trim();
    if (!text) return;
    if (parkTarget === "inbox") {
      await actions.captureIdeas([text]);
      toast("Parked in Inbox.");
    } else {
      const targetNote = activeFlows.find((n) => n.id === parkTarget);
      if (targetNote) {
        const prefix = targetNote.content && !targetNote.content.endsWith("\n") ? "\n" : "";
        await actions.updateContextNote(targetNote.id, { content: `${targetNote.content || ""}${prefix}- [ ] ${text}` });
        toast(`Parked in "${targetNote.title}".`);
      }
    }
    setParkText("");
    setParkOpen(false);
  };

  const finish = async (completed, savedBreadcrumb = breadcrumb) => {
    const minutes = Math.round(elapsed / 60);
    const crumb = String(savedBreadcrumb || "").trim();
    storageSet(KEY, null);
    actions.publishFocusLive(null);
    if (session?.sessionId) {
      await actions.endFocus(session.sessionId, { endedAt: new Date().toISOString(), minutes, completedTask: completed, ...(crumb ? { breadcrumb: crumb } : {}) });
    }
    if (completed) await actions.updateTask(task.id, { status: "done", breadcrumb: "" });
    else if (task.status === "doing" || crumb !== (task.breadcrumb || "")) {
      await actions.updateTask(task.id, { ...(task.status === "doing" ? { status: "todo" } : {}), ...(crumb ? { breadcrumb: crumb } : {}) });
    }
    if (!completed && minutes < 1) {
      close();
      return;
    }
    // Reward: show how today's work adds up toward the long-term desire.
    const weekStart = addDays(today, -6);
    const ids = new Set(vision ? [vision.id, ...state.goals.filter((g) => g.parentId === vision.id).map((g) => g.id)] : []);
    const weekMin =
      minutes +
      state.focus
        .filter((f) => f.id !== session?.sessionId && ids.has(f.goalId) && dayOf(f.startedAt, state.settings.dayStartsAt) >= weekStart)
        .reduce((a, f) => a + (f.minutes || 0), 0);
    const next = state.tasks
      .filter((t) => t.date === today && t.status !== "done" && t.id !== task.id)
      .sort((a, b) => a.order - b.order)[0];
    setReward({ minutes, completed, weekMin, next });
  };

  const pct = Math.min(1, elapsed / targetSec);
  const R = 100;
  const C = 2 * Math.PI * R;

  return createPortal(
    <div className="focus" role="dialog" aria-modal="true" aria-label={`Focus: ${task.title}`}>
      <button className="icon-btn close" aria-label="End session" title="End session" onClick={() => (reward ? close() : elapsed >= 60 ? setExitPrompt(true) : finish(false))}>
        <X size={18} />
      </button>
      <div className="focus-inner">
        {!reward ? (
          <>
            <p className="focus-serves">
              {vision ? (
                <>
                  <span className="dot" style={{ "--dot": vision.color }} />
                  Serving {vision.title}
                </>
              ) : (
                "Focus"
              )}
            </p>
            <h1 className="focus-title">{task.title}</h1>
            {task.breadcrumb && (
              <p className="focus-breadcrumb">
                <Bookmark size={13} /> Where you left off: {task.breadcrumb}
              </p>
            )}
            {task.firstStep && <p className="focus-first">Start with: {task.firstStep}</p>}
            {task.notes && (
              <div className="focus-notes-wrap">
                <button type="button" className="group-toggle" style={{ justifyContent: "center", fontSize: 13 }} onClick={() => setNotesOpen((o) => !o)}>
                  {notesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  Task notes
                </button>
                {notesOpen && <p className="focus-notes-body">{task.notes}</p>}
              </div>
            )}
            <div className="ring" style={{ "--rc": vision?.color }}>
              <svg viewBox="0 0 220 220" aria-hidden="true">
                <circle className="track" cx="110" cy="110" r={R} fill="none" strokeWidth="6" />
                <circle className="fill" cx="110" cy="110" r={R} fill="none" strokeWidth="6" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} />
              </svg>
              <div className="time" role="timer" aria-live="off">
                <div>
                  {mmss(elapsed)}
                  <small>{elapsed < targetSec ? `of ${fmtMin(Math.round(targetSec / 60))}` : session?.pausedAt ? "paused" : "past your plan, still flowing"}</small>
                </div>
              </div>
            </div>
            <div className="focus-actions">
              <button className="btn primary" onClick={() => finish(true)}>
                <Check size={16} /> Mark done
              </button>
              <button className="btn" onClick={togglePause} disabled={!session}>
                {session?.pausedAt ? <Play size={16} /> : <Pause size={16} />}
                {session?.pausedAt ? "Resume" : "Pause"}
              </button>
              <button className="btn ghost" onClick={() => setParkOpen((o) => !o)} title="Park a stray thought without leaving focus (P)">
                <Inbox size={16} /> Park thought
              </button>
              <button className="btn ghost" onClick={() => setUi({ grounding: {} })}>
                <Waves size={16} /> Feeling a pull?
              </button>
            </div>

            {state.settings.widget?.stickyEnabled && state.settings.widget?.silenceInFocus !== false && (
              <p className="small faint" style={{ marginTop: 14 }}>Surface sticky notes are silenced while you focus.</p>
            )}

            {parkOpen && (
              <form className="focus-park" onSubmit={parkThought}>
                <input
                  className="field"
                  autoFocus
                  value={parkText}
                  onChange={(e) => setParkText(e.target.value)}
                  placeholder="Park a stray surface thought and get right back…"
                />
                <div className="row" style={{ marginTop: 8, justifyContent: "space-between" }}>
                  <select className="select" style={{ width: "auto" }} value={parkTarget} onChange={(e) => setParkTarget(e.target.value)}>
                    <option value="inbox">Into Keel Inbox</option>
                    {activeFlows.map((n) => (
                      <option key={n.id} value={n.id}>Into note: {n.title}</option>
                    ))}
                  </select>
                  <div className="row">
                    <button type="button" className="btn small ghost" onClick={() => setParkOpen(false)}>Cancel</button>
                    <button type="submit" className="btn small primary">Park</button>
                  </div>
                </div>
              </form>
            )}

            {exitPrompt && (
              <form
                className="focus-park"
                onSubmit={(e) => {
                  e.preventDefault();
                  setExitPrompt(false);
                  finish(false, breadcrumb);
                }}
              >
                <label className="small muted" style={{ display: "block", marginBottom: 6, textAlign: "left" }}>
                  Where did you leave off? (optional 1-line breadcrumb for next time)
                </label>
                <input
                  className="field"
                  autoFocus
                  value={breadcrumb}
                  onChange={(e) => setBreadcrumb(e.target.value)}
                  placeholder="e.g. Finished section 2, next verify figures in table 3"
                />
                <div className="row" style={{ marginTop: 8, justifyContent: "flex-end" }}>
                  <button type="button" className="btn small ghost" onClick={() => setExitPrompt(false)}>Keep focusing</button>
                  <button type="submit" className="btn small primary">Save & exit</button>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="reward">
            <p className="focus-serves">{reward.completed ? "Done" : "Session saved"}</p>
            <p className="big">
              {reward.minutes
                ? `${fmtMin(reward.minutes)} ${vision ? `toward ${vision.title}.` : "of focused work."}`
                : vision
                  ? `One more step toward ${vision.title}.`
                  : "Finished."}
            </p>
            {vision && reward.weekMin > reward.minutes && <p className="muted">That makes {fmtMin(reward.weekMin)} this week. This is what it looks like to become it.</p>}
            <div className="focus-actions">
              {reward.next && (
                <button
                  className="btn primary"
                  onClick={() => {
                    setReward(null);
                    setSession(null);
                    started.current = false;
                    chimed.current = false;
                    setUi({ focus: { taskId: reward.next.id } });
                  }}
                >
                  Start "{reward.next.title}"
                </button>
              )}
              <button className="btn" onClick={close}>
                Back to today
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
