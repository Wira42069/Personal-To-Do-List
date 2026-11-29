import { useMemo } from "react";
import { Archive, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { LazyInput, Menu, usePopover } from "../components/ui.jsx";
import { addDays, dayOf, fmtMin, plural } from "../lib.js";

const COLORS = ["#0E6E7A", "#7A4FA3", "#2F7D4F", "#B4622A", "#3D5FA8", "#A63D5B", "#6B7A1F", "#5A6470"];

function useWeeks(goalIds) {
  const { state, today } = useKeel();
  return useMemo(() => {
    const ds = state.settings.dayStartsAt;
    const weeks = Array.from({ length: 8 }, (_, i) => ({ from: addDays(today, -7 * (8 - i) + 1), to: addDays(today, -7 * (7 - i)), tasks: 0, min: 0 }));
    for (const t of state.tasks) {
      if (t.status !== "done" || !goalIds.has(t.goalId) || !t.completedAt) continue;
      const k = dayOf(t.completedAt, ds);
      const w = weeks.find((x) => k >= x.from && k <= x.to);
      if (w) w.tasks += 1;
    }
    for (const f of state.focus) {
      if (!goalIds.has(f.goalId)) continue;
      const k = dayOf(f.startedAt, ds);
      const w = weeks.find((x) => k >= x.from && k <= x.to);
      if (w) w.min += f.minutes || 0;
    }
    return weeks;
  }, [state.tasks, state.focus, state.settings.dayStartsAt, goalIds, today]);
}

function Vision({ v }) {
  const { state, actions } = useKeel();
  const menu = usePopover();
  const goals = state.goals.filter((g) => g.kind === "goal" && g.parentId === v.id && !g.archived).sort((a, b) => a.order - b.order);
  const ids = useMemo(() => new Set([v.id, ...goals.map((g) => g.id)]), [v.id, goals]);
  const weeks = useWeeks(ids);
  const last = weeks[weeks.length - 1];
  const max = Math.max(1, ...weeks.map((w) => w.tasks + w.min / 30));
  const save = (patch) => actions.updateGoal(v.id, patch);

  return (
    <section className="vision" style={{ "--vc": v.color }} aria-label={v.title}>
      <div className="vision-head">
        <LazyInput className="plain-input vision-title" value={v.title} onSave={(title) => title.trim() && save({ title })} aria-label="Long-term desire" />
        <button className="icon-btn" aria-label="More" onClick={menu.toggle}>
          <MoreHorizontal size={17} />
        </button>
        {menu.open && (
          <Menu
            anchor={menu.anchor}
            onClose={menu.close}
            items={[
              {
                render: () => (
                  <div style={{ padding: "6px 9px" }}>
                    <div className="pop-label" style={{ padding: "0 0 6px" }}>
                      Colour
                    </div>
                    <div className="swatches">
                      {COLORS.map((c) => (
                        <button key={c} type="button" aria-label={`Use colour ${c}`} className={c === v.color ? "on" : ""} style={{ background: c }} onClick={() => save({ color: c })} />
                      ))}
                    </div>
                  </div>
                ),
              },
              "sep",
              { label: "Archive", icon: Archive, onClick: () => save({ archived: true }) },
              { label: "Delete", icon: Trash2, danger: true, onClick: () => window.confirm(`Delete "${v.title}"? Tasks stay, but lose this link.`) && actions.deleteGoal(v.id) },
            ]}
          />
        )}
      </div>

      <label className="field-label">How it will feel when you get there</label>
      <LazyInput multiline className="plain-input vision-feeling" rows={1} value={v.feeling} placeholder="Describe the feeling in your own words. Keel shows it back to you when short-term pulls get loud." onSave={(feeling) => save({ feeling })} />

      <label className="field-label">Why it matters</label>
      <LazyInput multiline className="plain-input" rows={1} value={v.why} placeholder="What changes in your life when this is true?" onSave={(why) => save({ why })} />

      <label className="field-label">How the work feels at its best</label>
      <LazyInput multiline className="plain-input" rows={1} value={v.processFeeling} placeholder="Absorbed, quiet, a little brave" onSave={(processFeeling) => save({ processFeeling })} />

      <label className="field-label">Words that mark related tasks</label>
      <LazyInput
        className="plain-input"
        value={(v.keywords || []).join(", ")}
        placeholder="write, chapter, draft"
        onSave={(s) => save({ keywords: s.split(",").map((x) => x.trim()).filter(Boolean) })}
      />
      <div className="field-hint row wrap" style={{ gap: 4 }}>
        <span>Tasks containing these words link here automatically, or type</span>
        <span className="row" style={{ gap: 0 }}>
          #
          <LazyInput
            className="plain-input"
            style={{ width: `${Math.max(4, (v.tag || "").length + 1)}ch`, color: "var(--ink-2)", fontWeight: 600 }}
            value={v.tag}
            aria-label="Tag"
            onSave={(tag) => tag.trim() && save({ tag: tag.trim().replace(/^#/, "") })}
          />
        </span>
        <span>in a task.</span>
      </div>

      <label className="field-label">Goals on the way</label>
      {goals.map((g) => (
        <div key={g.id} className="goal-row">
          <span className="dot" />
          <LazyInput className="plain-input" value={g.title} onSave={(title) => title.trim() && actions.updateGoal(g.id, { title })} aria-label="Goal" />
          <input
            className="field goal-date"
            type="date"
            value={g.targetDate || ""}
            aria-label="Target date"
            onChange={(e) => actions.updateGoal(g.id, { targetDate: e.target.value || null })}
            style={{ padding: "3px 6px", fontSize: 13 }}
          />
          <button className="icon-btn" aria-label={`Remove goal ${g.title}`} onClick={() => actions.deleteGoal(g.id)}>
            <X size={15} />
          </button>
        </div>
      ))}
      <button className="btn small ghost" style={{ marginTop: 4 }} onClick={() => actions.createGoal({ kind: "goal", parentId: v.id, title: "A milestone on the way" })}>
        <Plus size={14} /> Add a goal
      </button>

      <div className="vision-stats">
        <div className="spark" title="Last 8 weeks" aria-label="Activity over the last 8 weeks">
          {weeks.map((w, i) => (
            <span key={i} style={{ height: `${Math.max(6, ((w.tasks + w.min / 30) / max) * 100)}%`, opacity: w.tasks || w.min ? 1 : 0.35 }} title={`${w.from}: ${plural(w.tasks, "task")}, ${fmtMin(w.min) || "0m"}`} />
          ))}
        </div>
        <span>
          This week: {plural(last.tasks, "task")} done{last.min ? `, ${fmtMin(last.min)} of focus` : ""}.
        </span>
      </div>
    </section>
  );
}

function Pulls() {
  const { state, actions, today } = useKeel();
  const visions = state.goals.filter((g) => g.kind === "vision" && !g.archived);
  const since = addDays(today, -6);
  const week = state.pulls.filter((p) => dayOf(p.at, state.settings.dayStartsAt) >= since);
  const ridden = week.filter((p) => ["rode", "break", "redirected"].includes(p.outcome)).length;
  const counts = week.reduce((acc, p) => ((acc[p.text] = (acc[p.text] || 0) + 1), acc), {});
  const common = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return (
    <section>
      <h2 className="section-title" style={{ fontSize: 20, fontFamily: "var(--font-serif)", fontWeight: 500, color: "var(--ink)" }}>
        Short-term pulls
      </h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Name what tends to pull you off course and what you'd rather have. Keel uses this when you press Feeling a pull.
      </p>
      <div className="table-wrap">
        <table className="pull-table">
          <thead>
            <tr>
              <th>The pull</th>
              <th>What I really want instead</th>
              <th>A better alternative</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {state.temptations.map((t) => (
              <tr key={t.id}>
                <td>
                  <LazyInput value={t.pull} onSave={(pull) => actions.updateTemptation(t.id, { pull })} aria-label="The pull" />
                </td>
                <td>
                  <select className="select" value={t.visionId || ""} onChange={(e) => actions.updateTemptation(t.id, { visionId: e.target.value || null })} aria-label="What I want instead">
                    <option value="">Choose a desire</option>
                    {visions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <LazyInput value={t.instead} placeholder="Read 10 pages" onSave={(instead) => actions.updateTemptation(t.id, { instead })} aria-label="Better alternative" />
                </td>
                <td>
                  <button className="icon-btn" aria-label={`Remove ${t.pull}`} onClick={() => actions.deleteTemptation(t.id)}>
                    <X size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => actions.createTemptation({ pull: "Something that pulls me", visionId: visions[0]?.id })}>
        <Plus size={14} /> Add a pull
      </button>
      <p className="small muted" style={{ marginTop: 16 }}>
        {week.length
          ? `This week: ${plural(week.length, "pull")} noticed, ${ridden} ridden out.${common.length ? ` Most often: ${common.map(([t, n]) => `${t} (${n})`).join(", ")}.` : ""}`
          : "No pulls logged this week."}
      </p>
    </section>
  );
}

export default function NorthStar() {
  const { state, actions } = useKeel();
  const visions = state.goals.filter((g) => g.kind === "vision" && !g.archived).sort((a, b) => a.order - b.order);
  const archived = state.goals.filter((g) => g.kind === "vision" && g.archived);
  return (
    <div className="page">
      <h1 className="page-title">North Star</h1>
      <p className="page-sub">What you really want from your life. Come back here when the small, loud pulls of the moment start to win.</p>
      {visions.map((v) => (
        <Vision key={v.id} v={v} />
      ))}
      {!visions.length && <p className="empty-note">Start with one thing you want your life to hold in a few years, and how it will feel when it does.</p>}
      <button className="btn" onClick={() => actions.createGoal({ kind: "vision", title: "A long-term desire" })}>
        <Plus size={15} /> Add a long-term desire
      </button>
      {archived.length > 0 && (
        <p className="small muted" style={{ marginTop: 14 }}>
          Archived:{" "}
          {archived.map((v, i) => (
            <span key={v.id}>
              {i ? ", " : ""}
              <button className="btn small ghost" onClick={() => actions.updateGoal(v.id, { archived: false })}>
                {v.title}
              </button>
            </span>
          ))}
        </p>
      )}
      <div style={{ height: 30 }} />
      <Pulls />
    </div>
  );
}
