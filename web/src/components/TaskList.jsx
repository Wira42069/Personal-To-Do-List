import { useEffect, useState } from "react";
import {
  ArrowRight, CalendarClock, Check, Clock, CornerDownRight, Flag, GripVertical, Lightbulb, ListTree, MoreHorizontal, NotebookPen, Play, Plus, Sparkles, Trash2, Undo2,
} from "lucide-react";
import { startThought } from "../views/ThinkingCorner.jsx";
import { useKeel } from "../store.jsx";
import GoalPicker from "./GoalPicker.jsx";
import { Menu, usePopover } from "./ui.jsx";
import { addDays, autosize, cx, fmtMin, plural, relDay, visionOf } from "../lib.js";

const SOURCE_LABEL = { thinking: "Thinking Corner", openrouter: "OpenRouter", mistral: "Mistral", deepseek: "DeepSeek", cloudflare: "Cloudflare", ollama: "Ollama", obsidian: "Obsidian", notion: "Notion", mcp: "Claude", cli: "terminal", claude: "Claude", openai: "ChatGPT", gemini: "Gemini", ai: "an AI chat" };

export function TaskRow({ task, showDate = false, dragProps = {}, dropBefore = false, onMove }) {
  const { state, actions, setUi, today, toast } = useKeel();
  const goals = state.goals;
  const [title, setTitle] = useState(task.title);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notes, setNotes] = useState(task.notes || "");
  const [ripple, setRipple] = useState(0);
  const menu = usePopover();
  useEffect(() => setTitle(task.title), [task.title]);
  useEffect(() => setNotes(task.notes || ""), [task.notes]);

  const done = task.status === "done";
  const vision = visionOf(goals, task.goalId);
  const aiReady = Boolean(state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready));
  const { onArm, onDisarm, ...liProps } = dragProps;

  const toggle = async () => {
    if (!done) setRipple(Date.now());
    const t = await actions.updateTask(task.id, { status: done ? "todo" : "done" });
    if (t && !done && vision) toast(`One more step toward ${vision.title}.`);
  };
  const commitTitle = () => {
    const v = title.trim();
    if (!v) setTitle(task.title);
    else if (v !== task.title) actions.updateTask(task.id, { title: v });
  };
  const breakDown = async () => {
    toast("Breaking it into steps…");
    const r = await actions.call("post", `/api/tasks/${task.id}/breakdown`);
    if (!r?.steps?.length) return;
    for (const s of r.steps) await actions.createTask({ title: s.title, estimateMin: s.estimateMin, goalId: task.goalId, date: task.date, source: r.provider });
    toast(`Added ${plural(r.steps.length, "step")} under "${task.title}".`);
  };

  const lengthPicker = () => (
    <div style={{ padding: "4px 9px 6px" }}>
      <div className="pop-label" style={{ padding: "2px 0 6px" }}>
        Length
      </div>
      <div className="row wrap">
        {[15, 30, 45, 60, 90, 120].map((m) => (
          <button
            key={m}
            type="button"
            className={cx("btn small", task.estimateMin === m && "primary")}
            onClick={() => {
              menu.close();
              actions.updateTask(task.id, { estimateMin: m });
            }}
          >
            {fmtMin(m)}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <li
      className={cx("task", done && "done", dropBefore && "drop-before", liProps["data-dragging"] && "dragging")}
      {...liProps}
    >
      <button type="button" className="grip" aria-label="Drag to reorder (or Alt+Up/Down)" onPointerEnter={onArm} onPointerDown={onArm} onPointerLeave={(e) => e.buttons === 0 && onDisarm?.()} tabIndex={-1}>
        <GripVertical size={14} />
      </button>
      <button
        type="button"
        className={cx("check", done && "on", task.status === "doing" && "doing")}
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark "${task.title}" not done` : `Complete "${task.title}"`}
        onClick={toggle}
      >
        {done && <Check size={13} strokeWidth={3} />}
      </button>
      {ripple ? <span key={ripple} className="ripple" style={{ "--rc": vision?.color }} onAnimationEnd={() => setRipple(0)} /> : null}
      <div className="task-body">
        <input
          className="plain-input task-title"
          value={title}
          aria-label="Task"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setTitle(task.title);
              e.currentTarget.blur();
            }
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && onMove) {
              e.preventDefault();
              onMove(e.key === "ArrowUp" ? -1 : 1);
            }
          }}
        />
        <div className="task-meta">
          {task.time && (
            <span className="tabular row" style={{ gap: 4 }}>
              <Clock size={12} />
              {task.time}
            </span>
          )}
          {task.goalId && <GoalPicker goals={goals} value={task.goalId} onChange={(goalId) => actions.updateTask(task.id, { goalId })} />}
          {task.estimateMin ? <span>{fmtMin(task.estimateMin)}</span> : null}
          {showDate && <span>{relDay(task.date, today)}</span>}
          {task.priority >= 3 ? (
            <span className="critical">
              <Flag size={11} /> Critical
            </span>
          ) : task.priority > 0 ? (
            <span className="prio">{"!".repeat(task.priority)}</span>
          ) : null}
          {task.suggested && <span className="via">Suggested by your planner</span>}
          {SOURCE_LABEL[task.source] && <span className="via">from {SOURCE_LABEL[task.source]}</span>}
          {task.notes && !notesOpen && (
            <button type="button" className="link-btn" onClick={() => setNotesOpen(true)}>
              Notes
            </button>
          )}
          {task.source?.startsWith("app:") && <span className="via">from {task.source.slice(4)}</span>}
        </div>
        {task.firstStep && !done && (
          <div className="first-step-line" title="The first concrete action">
            <CornerDownRight size={13} />
            <span>Start with: {task.firstStep}</span>
            <button type="button" className="icon-btn" aria-label="Clear first step" onClick={() => actions.updateTask(task.id, { firstStep: "" })}>
              ×
            </button>
          </div>
        )}
        {notesOpen && (
          <textarea
            className="plain-input task-notes"
            rows={1}
            placeholder="Notes"
            value={notes}
            ref={autosize}
            onChange={(e) => {
              setNotes(e.target.value);
              autosize(e.target);
            }}
            onBlur={() => notes !== (task.notes || "") && actions.updateTask(task.id, { notes })}
          />
        )}
      </div>
      <div className="task-actions">
        {!task.goalId && <GoalPicker variant="icon" goals={goals} value={null} onChange={(goalId) => actions.updateTask(task.id, { goalId })} />}
        {!done && (
          <button type="button" className="icon-btn" title="Focus on this" aria-label={`Focus on "${task.title}"`} onClick={() => setUi({ focus: { taskId: task.id } })}>
            <Play size={15} />
          </button>
        )}
        <button type="button" className="icon-btn" title="More" aria-label="More actions" onClick={menu.toggle}>
          <MoreHorizontal size={16} />
        </button>
      </div>
      {menu.open && (
        <Menu
          anchor={menu.anchor}
          onClose={menu.close}
          items={[
            !done && { label: "Think it through", icon: Lightbulb, onClick: () => startThought(actions, state, { task }) },
            !done && {
              label: task.priority >= 3 ? "Not critical" : "Mark as critical",
              icon: Flag,
              onClick: () => actions.updateTask(task.id, { priority: task.priority >= 3 ? 0 : 3 }),
            },
            { label: notesOpen ? "Hide notes" : "Add notes", icon: NotebookPen, onClick: () => setNotesOpen((o) => !o) },
            { render: lengthPicker },
            "sep",
            task.date !== today && { label: "Move to today", icon: ArrowRight, onClick: () => actions.updateTask(task.id, { date: today }) },
            task.date === today && { label: "Move to tomorrow", icon: CalendarClock, onClick: () => actions.updateTask(task.id, { date: addDays(today, 1) }) },
            { label: "Someday", icon: Undo2, onClick: () => actions.updateTask(task.id, { date: null }) },
            aiReady && { label: "Break into steps", icon: ListTree, sub: <Sparkles size={13} />, onClick: breakDown },
            "sep",
            { label: "Delete", icon: Trash2, danger: true, onClick: () => actions.deleteTask(task.id) },
          ]}
        />
      )}
    </li>
  );
}

/** A reorderable list of tasks (drag by the grip, or Alt+Up/Down from the title). */
export default function TaskList({ tasks, showDate = false }) {
  const { actions } = useKeel();
  const [armed, setArmed] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);

  const reorder = (ids) => actions.reorderTasks(ids);
  const move = (id, dir) => {
    const ids = tasks.map((t) => t.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  };
  const drop = (beforeId) => {
    if (!dragId || dragId === beforeId) return;
    const ids = tasks.map((t) => t.id).filter((x) => x !== dragId);
    const at = beforeId ? ids.indexOf(beforeId) : ids.length;
    ids.splice(at === -1 ? ids.length : at, 0, dragId);
    reorder(ids);
  };

  return (
    <ul className="task-list" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOverId(null)}>
      {tasks.map((t) => (
        <TaskRow
          key={t.id}
          task={t}
          showDate={showDate}
          dropBefore={overId === t.id && dragId !== t.id}
          onMove={(dir) => move(t.id, dir)}
          dragProps={{
            draggable: armed === t.id,
            "data-dragging": dragId === t.id ? "1" : undefined,
            onArm: () => setArmed(t.id),
            onDisarm: () => !dragId && setArmed(null),
            onDragStart: (e) => {
              setDragId(t.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", t.title);
            },
            onDragOver: (e) => {
              if (!dragId) return;
              e.preventDefault();
              setOverId(t.id);
            },
            onDrop: (e) => {
              e.preventDefault();
              drop(t.id);
              setOverId(null);
            },
            onDragEnd: () => {
              setDragId(null);
              setOverId(null);
              setArmed(null);
            },
          }}
        />
      ))}
    </ul>
  );
}

/** Notion-style "+ Add a task" row. Understands lengths, times, days and #tags. */
export function AddTaskRow({ date, placeholder = "Add a task" }) {
  const { actions } = useKeel();
  const [v, setV] = useState("");
  const submit = async () => {
    const text = v.trim();
    if (!text) return;
    setV("");
    await actions.capture(text, date);
  };
  return (
    <div className="add-row">
      <span />
      <Plus size={16} />
      <input
        className="plain-input"
        value={v}
        placeholder={placeholder}
        aria-label="Add a task"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") setV("");
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain");
          if (text.includes("\n")) {
            e.preventDefault();
            actions.capture(text, date);
          }
        }}
      />
    </div>
  );
}
