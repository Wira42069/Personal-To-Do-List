import { useMemo, useState } from "react";
import { Check, GripVertical, Plus, Trash2 } from "lucide-react";
import { useKeel } from "../store.jsx";
import GoalPicker from "../components/GoalPicker.jsx";
import { LazyInput } from "../components/ui.jsx";
import { addDays, cx, fmtMin, relDay, storageGet, storageSet } from "../lib.js";

const SCOPES = [
  ["open", "Open"],
  ["today", "Today"],
  ["upcoming", "Upcoming"],
  ["overdue", "Overdue"],
  ["someday", "Someday"],
  ["done", "Done"],
  ["all", "All"],
];
const COLUMNS = [
  ["todo", "To do"],
  ["doing", "Doing"],
  ["done", "Done"],
];
const SOURCES = {
  keel: "Keel", obsidian: "Obsidian", notion: "Notion", mcp: "Claude (MCP)", cli: "Terminal", claude: "Claude", openai: "ChatGPT", gemini: "Gemini",
  openrouter: "OpenRouter", mistral: "Mistral", deepseek: "DeepSeek", cloudflare: "Cloudflare", ollama: "Ollama", thinking: "Thinking Corner", ai: "AI chat", api: "API",
};

export default function Tasks() {
  const { state, actions, today } = useKeel();
  const [view, setView] = useState(() => storageGet("keel.tasksView", "table"));
  const [scope, setScope] = useState(() => storageGet("keel.tasksScope", "open"));
  const [goal, setGoal] = useState("");
  const [q, setQ] = useState("");
  const [overCol, setOverCol] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [armed, setArmed] = useState(null);
  const [overRow, setOverRow] = useState(null);

  /** Drop a row before another: it joins that row's day (if different) at that position. */
  const dropRow = async (targetId) => {
    const dragged = state.tasks.find((x) => x.id === dragId);
    const target = state.tasks.find((x) => x.id === targetId);
    setDragId(null);
    setOverRow(null);
    setArmed(null);
    if (!dragged || !target || dragged.id === target.id) return;
    const day = target.date ?? null;
    const group = state.tasks.filter((x) => (x.date ?? null) === day && x.id !== dragged.id).sort((a, b) => a.order - b.order);
    group.splice(group.findIndex((x) => x.id === target.id), 0, dragged);
    if ((dragged.date ?? null) !== day) await actions.updateTask(dragged.id, { date: day });
    await actions.reorderTasks(group.map((x) => x.id));
  };

  const goalIds = useMemo(() => {
    if (!goal) return null;
    return new Set([goal, ...state.goals.filter((g) => g.parentId === goal).map((g) => g.id)]);
  }, [goal, state.goals]);

  const tasks = useMemo(() => {
    const needle = q.toLowerCase().trim();
    return state.tasks
      .filter((t) => {
        if (scope === "open" && t.status === "done") return false;
        if (scope === "today" && t.date !== today) return false;
        if (scope === "upcoming" && !(t.date && t.date > today && t.status !== "done")) return false;
        if (scope === "overdue" && !(t.date && t.date < today && t.status !== "done")) return false;
        if (scope === "someday" && (t.date || t.status === "done")) return false;
        if (scope === "done" && t.status !== "done") return false;
        if (goalIds && !goalIds.has(t.goalId)) return false;
        if (needle && !`${t.title} ${t.notes}`.toLowerCase().includes(needle)) return false;
        return true;
      })
      .sort((a, b) => {
        if (scope === "done") return String(b.completedAt).localeCompare(String(a.completedAt));
        const da = a.date || "9999";
        const db = b.date || "9999";
        return da === db ? a.order - b.order : da < db ? -1 : 1;
      });
  }, [state.tasks, scope, today, goalIds, q]);

  const setScopeSaved = (s) => {
    setScope(s);
    storageSet("keel.tasksScope", s);
  };
  const setViewSaved = (v) => {
    setView(v);
    storageSet("keel.tasksView", v);
  };
  const visions = state.goals.filter((g) => g.kind === "vision" && !g.archived);

  return (
    <div className="page wide">
      <h1 className="page-title">All tasks</h1>
      <p className="page-sub">Every task across every day, wherever it came from.</p>
      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="View">
          {["table", "board"].map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={cx(view === v && "on")} onClick={() => setViewSaved(v)}>
              {v === "table" ? "Table" : "Board"}
            </button>
          ))}
        </div>
        <div className="segmented" aria-label="Which tasks">
          {SCOPES.map(([k, label]) => (
            <button key={k} aria-pressed={scope === k} className={cx(scope === k && "on")} onClick={() => setScopeSaved(k)}>
              {label}
            </button>
          ))}
        </div>
        <select className="select" style={{ width: "auto" }} value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="Filter by long-term desire">
          <option value="">Every desire</option>
          {visions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
        <input className="field" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" />
      </div>

      {view === "table" ? (
        <div className="table-wrap">
          <table className="db-table">
            <thead>
              <tr>
                {scope !== "done" && <th aria-label="Drag to reorder" style={{ width: 22, padding: 0 }} />}
                <th aria-label="Done" />
                <th>Task</th>
                <th>Day</th>
                <th>Serves</th>
                <th>Length</th>
                <th>Status</th>
                <th className="col-from">From</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr
                  key={t.id}
                  className={cx(t.status === "done" && "done", dragId === t.id && "dragging", overRow === t.id && dragId !== t.id && "drop-before")}
                  draggable={scope !== "done" && armed === t.id}
                  onDragStart={(e) => {
                    setDragId(t.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", t.title);
                  }}
                  onDragOver={(e) => {
                    if (!dragId) return;
                    e.preventDefault();
                    setOverRow(t.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    dropRow(t.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverRow(null);
                    setArmed(null);
                  }}
                >
                  {scope !== "done" && (
                    <td style={{ width: 22, padding: 0 }}>
                      <button type="button" className="grip" style={{ opacity: undefined }} aria-label={`Drag "${t.title}" to reorder`} onPointerEnter={() => setArmed(t.id)} onPointerDown={() => setArmed(t.id)} onPointerLeave={(e) => e.buttons === 0 && !dragId && setArmed(null)} tabIndex={-1}>
                        <GripVertical size={14} />
                      </button>
                    </td>
                  )}
                  <td style={{ width: 34 }}>
                    <button
                      className={cx("check", t.status === "done" && "on", t.status === "doing" && "doing")}
                      style={{ marginTop: 0 }}
                      role="checkbox"
                      aria-checked={t.status === "done"}
                      aria-label={`Complete ${t.title}`}
                      onClick={() => actions.updateTask(t.id, { status: t.status === "done" ? "todo" : "done" })}
                    >
                      {t.status === "done" && <Check size={13} strokeWidth={3} />}
                    </button>
                  </td>
                  <td className="title-cell">
                    <LazyInput className="plain-input" value={t.title} onSave={(title) => title.trim() && actions.updateTask(t.id, { title })} aria-label="Task" />
                  </td>
                  <td>
                    <input
                      className="field"
                      type="date"
                      value={t.date || ""}
                      title={relDay(t.date, today)}
                      aria-label="Day"
                      onChange={(e) => actions.updateTask(t.id, { date: e.target.value || null })}
                    />
                  </td>
                  <td>
                    <GoalPicker goals={state.goals} value={t.goalId} onChange={(goalId) => actions.updateTask(t.id, { goalId })} placeholder="None" />
                  </td>
                  <td style={{ width: 90 }}>
                    <LazyInput
                      className="field tabular"
                      value={t.estimateMin ? String(t.estimateMin) : ""}
                      placeholder="min"
                      inputMode="numeric"
                      aria-label="Length in minutes"
                      onSave={(v) => actions.updateTask(t.id, { estimateMin: v ? Number(v) || null : null })}
                    />
                  </td>
                  <td>
                    <select className="select" value={t.status} aria-label="Status" onChange={(e) => actions.updateTask(t.id, { status: e.target.value })}>
                      {COLUMNS.map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="small muted nowrap col-from">{SOURCES[t.source] || t.source?.replace(/^app:/, "") || "Keel"}</td>
                  <td>
                    <button className="icon-btn" aria-label={`Delete ${t.title}`} onClick={() => actions.deleteTask(t.id)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!tasks.length && <p className="empty-note">No tasks here. Try another filter, or add one below.</p>}
        </div>
      ) : (
        <div className="board">
          {COLUMNS.map(([status, label]) => {
            const col = tasks.filter((t) => t.status === status);
            return (
              <div
                key={status}
                className={cx("board-col", overCol === status && "over")}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverCol(status);
                }}
                onDragLeave={() => setOverCol(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOverCol(null);
                  if (dragId) actions.updateTask(dragId, { status });
                  setDragId(null);
                }}
              >
                <h3>
                  {label} <span className="faint">{col.length}</span>
                </h3>
                {col.map((t) => {
                  const g = state.goals.find((x) => x.id === t.goalId);
                  const color = g?.kind === "vision" ? g.color : state.goals.find((x) => x.id === g?.parentId)?.color || g?.color;
                  return (
                    <div key={t.id} className="card" draggable onDragStart={() => setDragId(t.id)} onDragEnd={() => setDragId(null)}>
                      <div>{t.title}</div>
                      <div className="task-meta">
                        {g && (
                          <span className="chip">
                            <span className="dot" style={{ "--dot": color }} />
                            <span>{g.title}</span>
                          </span>
                        )}
                        <span>{relDay(t.date, today)}</span>
                        {t.estimateMin ? <span>{fmtMin(t.estimateMin)}</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      <NewTask defaultDate={scope === "someday" ? null : scope === "upcoming" ? addDays(today, 1) : today} />
    </div>
  );
}

function NewTask({ defaultDate }) {
  const { actions } = useKeel();
  const [v, setV] = useState("");
  return (
    <div className="add-row" style={{ marginTop: 10 }}>
      <span />
      <Plus size={16} />
      <input
        className="plain-input"
        placeholder="New task (lengths, times, days and #tags work here too)"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key !== "Enter" || !v.trim()) return;
          const text = v;
          setV("");
          const created = await actions.capture(text, defaultDate || undefined);
          if (created && defaultDate === null) for (const t of created) actions.updateTask(t.id, { date: null });
        }}
        aria-label="New task"
      />
    </div>
  );
}
