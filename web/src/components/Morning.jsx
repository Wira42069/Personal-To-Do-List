import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Flame, Inbox, Play, Rocket, Timer, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import Spark from "./Spark.jsx";
import { cx, fmtMin, visionOf } from "../lib.js";

const KIND_LABEL = { class: "Class", exam: "Exam", deadline: "Due", event: "", reminder: "" };

export function daysLeftText(n) {
  if (n <= 0) return "today";
  if (n === 1) return "tomorrow";
  return `${n} days`;
}

/** Today's classes and the nearest deadlines, as one compact strip. */
export function DayShape({ schedule, upcoming, compact = false }) {
  if (!schedule?.length && !upcoming?.length) return null;
  return (
    <div className={cx("day-shape", compact && "compact")}>
      {schedule?.length > 0 && (
        <div className="shape-row">
          <CalendarClock size={15} />
          <div className="shape-items">
            {schedule.map((e) => (
              <span key={`${e.id}-${e.start}`} className={cx("sched-item", `k-${e.kind}`)}>
                {e.start && <b>{e.start}</b>} {e.title}
                {e.location ? <span className="faint"> · {e.location}</span> : null}
              </span>
            ))}
          </div>
        </div>
      )}
      {upcoming?.length > 0 && (
        <div className="shape-row">
          <Flame size={15} />
          <div className="shape-items">
            {upcoming.slice(0, compact ? 3 : 5).map((u) => (
              <a key={`${u.type}-${u.id}-${u.date}`} href="#/calendar" className={cx("due-item", u.daysLeft <= 3 && "soon", u.daysLeft <= 10 && "near")}>
                {KIND_LABEL[u.kind] ? `${KIND_LABEL[u.kind]}: ` : ""}
                {u.title} <span className="left">{daysLeftText(u.daysLeft)}</span>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The morning launch: what today holds, the one thing to start with, its first two minutes,
 * a passage from the user's books, and a button that starts the work.
 */
export default function MorningLaunch({ date, onPlanFirst, onClose }) {
  const { state, actions, setUi, toast } = useKeel();
  const [brief, setBrief] = useState(null);
  const [pick, setPick] = useState(null);
  const [custom, setCustom] = useState("");
  const [firstStep, setFirstStep] = useState("");
  const m = state.settings.morning || {};

  useEffect(() => {
    actions.api.get(`/api/morning?date=${date}`).then(setBrief).catch(() => setBrief(null));
  }, [actions, date, state.tasks.length, state.events?.length]);

  const candidates = brief?.candidates || [];
  useEffect(() => {
    if (pick || !candidates.length) return;
    setPick(candidates[0].id);
  }, [candidates, pick]);

  const chosen = useMemo(() => state.tasks.find((t) => t.id === pick), [state.tasks, pick]);
  useEffect(() => {
    setFirstStep(chosen?.firstStep || "");
  }, [chosen?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!brief) return null;
  const vision = chosen ? visionOf(state.goals, chosen.goalId) : null;

  const launch = async (minutes) => {
    let taskId = pick;
    if (pick === "custom" || !candidates.length) {
      if (!custom.trim()) {
        toast("Name the one thing first.");
        return;
      }
      const t = await actions.createTask({ title: custom.trim(), date, priority: 3, firstStep: firstStep.trim() });
      if (!t) return;
      taskId = t.id;
    }
    const r = await actions.launchDay({ date, taskId, firstStep: firstStep.trim() });
    if (!r) return;
    if (minutes) setUi({ focus: { taskId, minutes } });
    onClose?.();
  };

  const skip = async () => {
    await actions.launchDay({ date, taskId: null });
    onClose?.();
  };

  return (
    <section className="launch" aria-label="Morning launch">
      <button className="icon-btn launch-close" aria-label="Close the morning launch" title="Not now" onClick={onClose}>
        <X size={16} />
      </button>
      <p className="launch-kicker">
        <Rocket size={14} /> Morning launch
        {brief.launchStreak > 1 && <span className="faint"> · {brief.launchStreak} mornings in a row</span>}
        {brief.deepWorkWeekMin > 0 && <span className="faint"> · {fmtMin(brief.deepWorkWeekMin)} of deep work this week</span>}
      </p>

      <DayShape schedule={brief.schedule} upcoming={brief.upcoming} />

      {brief.yesterdaysNote && (
        <p className="launch-note">
          Last night you said today starts with: <em>{brief.yesterdaysNote}</em>
        </p>
      )}

      <h2 className="launch-q">What's the one thing that would make today count?</h2>
      <div className="one-list" role="radiogroup" aria-label="Your one thing">
        {candidates.slice(0, 4).map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={pick === c.id} className={cx("one-opt", pick === c.id && "on")} onClick={() => setPick(c.id)}>
            <span className="one-title">{c.title}</span>
            <span className="one-meta">
              {c.priority === 3 && <span className="tag crit">Critical</span>}
              {c.daysLeft !== null && c.daysLeft !== undefined && <span className="tag">deadline in {daysLeftText(c.daysLeft)}</span>}
              {c.estimateMin ? <span>{fmtMin(c.estimateMin)}</span> : null}
              {c.date < date && <span className="faint">from {c.date.slice(5)}</span>}
            </span>
          </button>
        ))}
        <div className={cx("one-opt custom", (pick === "custom" || !candidates.length) && "on")} onClick={() => setPick("custom")}>
          <input
            className="plain-input"
            value={custom}
            placeholder={candidates.length ? "Something else…" : "Name the one thing, e.g. Data Mining: clean the dataset"}
            onChange={(e) => {
              setCustom(e.target.value);
              setPick("custom");
            }}
            aria-label="Something else"
          />
        </div>
      </div>

      <label className="field-label" htmlFor="first-step">The first two minutes (make it physical and tiny)</label>
      <input
        id="first-step"
        className="field"
        value={firstStep}
        onChange={(e) => setFirstStep(e.target.value)}
        placeholder="Open the project folder and run it once"
        onKeyDown={(e) => e.key === "Enter" && launch(m.deepWorkMinutes || 50)}
      />
      {vision && (
        <p className="small muted" style={{ marginTop: 6 }}>
          <span className="dot" style={{ "--dot": vision.color }} /> This serves {vision.title}
          {vision.feeling ? `: ${vision.feeling}` : "."}
        </p>
      )}

      {m.spark !== false && (
        <div className="launch-spark">
          <Spark taskId={pick && pick !== "custom" ? pick : undefined} />
        </div>
      )}

      <div className="launch-actions">
        <button className="btn primary big" onClick={() => launch(m.deepWorkMinutes || 50)}>
          <Play size={16} /> Start {m.deepWorkMinutes || 50} minutes of deep work
        </button>
        <button className="btn" onClick={() => launch(m.startMinutes || 2)} title="Lower the bar: just begin. Keep going if it flows.">
          <Timer size={15} /> Just {m.startMinutes || 2} minutes
        </button>
        <button className="btn ghost" onClick={onPlanFirst}>Plan the day first</button>
        <span className="spacer" />
        {brief.inbox.unsorted > 0 && (
          <a className="btn ghost small" href="#/inbox">
            <Inbox size={14} /> {brief.inbox.unsorted} in inbox
          </a>
        )}
        <button className="btn ghost small" onClick={skip}>Skip today</button>
      </div>
      {brief.inbox.today.length > 0 && (
        <p className="small muted" style={{ marginTop: 10 }}>
          Ideas you marked for today: {brief.inbox.today.map((i) => i.text).join(" · ")}
        </p>
      )}
    </section>
  );
}

/** After launch: the one thing stays at the top of Today with its first step and a Start button. */
export function OneThingBar({ date }) {
  const { state, setUi, actions } = useKeel();
  const day = state.days[date] || {};
  const t = state.tasks.find((x) => x.id === day.oneThingId);
  if (!t || t.status === "done") return null;
  const minutes = state.settings.morning?.deepWorkMinutes || 50;
  return (
    <div className="one-bar">
      <div className="one-bar-text">
        <span className="small faint">Today's one thing</span>
        <strong>{t.title}</strong>
        {t.firstStep && <span className="small muted">Start with: {t.firstStep}</span>}
      </div>
      <button className="btn primary" onClick={() => setUi({ focus: { taskId: t.id, minutes } })}>
        <Play size={15} /> Start {minutes}m
      </button>
      <button className="icon-btn" title="Choose a different one thing" aria-label="Clear today's one thing" onClick={() => actions.saveDay(date, { oneThingId: null })}>
        <X size={15} />
      </button>
    </div>
  );
}
