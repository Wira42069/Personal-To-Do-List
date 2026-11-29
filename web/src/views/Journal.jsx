import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { useKeel } from "../store.jsx";
import { dayOf, fmtMin, longDate, plural, visionOf } from "../lib.js";

const FEEL = ["", "Rough", "Choppy", "Even", "Good", "Wonderful"];

export default function Journal() {
  const { state, today } = useKeel();
  const [limit, setLimit] = useState(14);
  const ds = state.settings.dayStartsAt;

  const days = useMemo(() => {
    const keys = new Set(Object.keys(state.days));
    for (const t of state.tasks) if (t.date && t.date <= today) keys.add(t.date);
    for (const p of state.pulls) keys.add(dayOf(p.at, ds));
    return [...keys].filter((k) => k <= today).sort().reverse();
  }, [state.days, state.tasks, state.pulls, today, ds]);

  return (
    <div className="page">
      <h1 className="page-title">Journal</h1>
      <p className="page-sub">Your days, one after another. This is what steady progress toward a long-term desire looks like up close.</p>
      {!days.length && <p className="empty-note">Your journal fills in as you plan and close your days.</p>}
      {days.slice(0, limit).map((k) => {
        const day = state.days[k] || {};
        const tasks = state.tasks.filter((t) => t.date === k).sort((a, b) => a.order - b.order);
        const done = tasks.filter((t) => t.status === "done");
        const focus = state.focus.filter((f) => dayOf(f.startedAt, ds) === k).reduce((a, f) => a + (f.minutes || 0), 0);
        const pulls = state.pulls.filter((p) => dayOf(p.at, ds) === k);
        const ridden = pulls.filter((p) => p.outcome && p.outcome !== "allowed").length;
        const r = day.reflection || {};
        const stats = [
          tasks.length ? `${done.length} of ${plural(tasks.length, "task")} done` : null,
          focus ? `${fmtMin(focus)} of focus` : null,
          pulls.length ? `${ridden} of ${plural(pulls.length, "pull")} ridden out` : null,
          r.feeling ? `felt ${FEEL[r.feeling].toLowerCase()}` : null,
        ].filter(Boolean);
        return (
          <article key={k} className="journal-day">
            <h2>
              {longDate(k)}
              {k === today && <small>today</small>}
            </h2>
            {day.intention && <p className="intention-line">Wanted to feel {day.intention}.</p>}
            {stats.length > 0 && <p className="small muted" style={{ margin: "0 0 6px" }}>{stats.join(", ")}.</p>}
            {tasks.length > 0 && (
              <ul className="done-list">
                {tasks.map((t) => {
                  const v = visionOf(state.goals, t.goalId);
                  return (
                    <li key={t.id} className={t.status === "done" ? "" : "open"}>
                      {t.status === "done" ? <Check size={14} /> : <span style={{ width: 14 }} />}
                      <span className="dot" style={{ "--dot": v?.color || "var(--line)" }} title={v?.title || "Not linked"} />
                      {t.title}
                    </li>
                  );
                })}
              </ul>
            )}
            {(r.wins || r.pulls || r.tomorrow) && (
              <dl className="qa">
                {r.wins && (
                  <>
                    <dt>What went well</dt>
                    <dd>{r.wins}</dd>
                  </>
                )}
                {r.pulls && (
                  <>
                    <dt>What pulled me away</dt>
                    <dd>{r.pulls}</dd>
                  </>
                )}
                {r.tomorrow && (
                  <>
                    <dt>Next first step</dt>
                    <dd>{r.tomorrow}</dd>
                  </>
                )}
              </dl>
            )}
            {day.summary && <p className="summary">{day.summary}</p>}
          </article>
        );
      })}
      {days.length > limit && (
        <button className="btn" onClick={() => setLimit((l) => l + 14)}>
          Show earlier days
        </button>
      )}
    </div>
  );
}
