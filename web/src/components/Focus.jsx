import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Pause, Play, Waves, X } from "lucide-react";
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
  const { state, ui, setUi, actions, today } = useKeel();
  const task = state.tasks.find((t) => t.id === ui.focus?.taskId);
  const vision = visionOf(state.goals, task?.goalId);
  const [session, setSession] = useState(() => {
    const s = storageGet(KEY, null);
    return s && s.taskId === ui.focus?.taskId ? s : null;
  });
  // A length chosen at launch (a 50-minute deep-work block, or "just 2 minutes") beats the task's estimate.
  const targetSec = (session?.minutes || ui.focus?.minutes || task?.estimateMin || state.settings.focus.defaultMinutes || 25) * 60;
  const [reward, setReward] = useState(null);
  const started = useRef(false);
  const chimed = useRef(false);
  const now = useNow(1000);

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

  const finish = async (completed) => {
    const minutes = Math.round(elapsed / 60);
    storageSet(KEY, null);
    if (session?.sessionId) await actions.endFocus(session.sessionId, { endedAt: new Date().toISOString(), minutes, completedTask: completed });
    if (completed) await actions.updateTask(task.id, { status: "done" });
    else if (task.status === "doing") await actions.updateTask(task.id, { status: "todo" });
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
      <button className="icon-btn close" aria-label="End session" title="End session" onClick={() => (reward ? close() : finish(false))}>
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
            {task.firstStep && <p className="focus-first">Start with: {task.firstStep}</p>}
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
              <button className="btn ghost" onClick={() => setUi({ grounding: {} })}>
                <Waves size={16} /> Feeling a pull?
              </button>
            </div>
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
