import { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronRight, CornerDownLeft, MoreHorizontal, Trash2 } from "lucide-react";
import { useKeel } from "../store.jsx";
import { Menu, usePopover } from "../components/ui.jsx";
import { addDays, autosize, cx, daysBetween, plural } from "../lib.js";

export const HORIZONS = [
  { id: "today", label: "Today", hint: "Worth doing today" },
  { id: "week", label: "This week", hint: "Three or four things that would make this week" },
  { id: "month", label: "This month", hint: "Pursuits for the next few weeks" },
  { id: "someday", label: "Someday", hint: "Kept, not forgotten" },
];
const KIND_LABEL = { idea: "Idea", interest: "Interest", pursuit: "Pursuit", errand: "Errand", question: "Question", resource: "To read/watch" };
const STALE_DAYS = { today: 2, week: 10, month: 40 };

export function areaOf(state, key) {
  return (state.settings.areas || []).find((a) => a.key === key) || null;
}

/** The capture box: one idea per line. Used on the Inbox page and in the Alt+I quick capture. */
export function CaptureBox({ autoFocus = false, onDone, horizon }) {
  const { actions, toast } = useKeel();
  const [text, setText] = useState("");
  const ref = useRef(null);
  const submit = async () => {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    const made = await actions.captureIdeas(lines, horizon ? { horizon } : {});
    if (made) {
      setText("");
      if (ref.current) autosize(ref.current);
      toast(made.length === 1 ? "In your inbox." : `${made.length} ideas in your inbox.`);
      onDone?.(made);
    }
  };
  return (
    <div className="capture">
      <textarea
        ref={ref}
        className="textarea capture-input"
        rows={1}
        autoFocus={autoFocus}
        value={text}
        placeholder="Catch it before it slips: an idea, a thing to try, a book, a someday… (one per line)"
        onChange={(e) => {
          setText(e.target.value);
          autosize(e.target);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        aria-label="Capture an idea"
      />
      <button className="btn primary" onClick={submit} disabled={!text.trim()} title="Add (Enter). Shift+Enter for a new line.">
        <CornerDownLeft size={15} /> Add
      </button>
    </div>
  );
}

function IdeaMenu({ idea, anchor, onClose }) {
  const { actions, toast, today } = useKeel();
  const toTask = async (date) => {
    const r = await actions.ideaToTask(idea.id, date);
    if (r) toast(date === today ? "Added to today's list." : date ? "Scheduled for tomorrow." : "Added to your someday tasks.");
  };
  return (
    <Menu
      anchor={anchor}
      onClose={onClose}
      items={[
        { label: "Make it a task for today", onClick: () => toTask(today) },
        { label: "Make it a task for tomorrow", onClick: () => toTask(addDays(today, 1)) },
        "sep",
        ...HORIZONS.filter((h) => h.id !== idea.horizon).map((h) => ({ label: `Move to ${h.label}`, onClick: () => actions.updateIdea(idea.id, { horizon: h.id }) })),
        idea.horizon !== "inbox" && { label: "Back to the inbox", onClick: () => actions.updateIdea(idea.id, { horizon: "inbox" }) },
        "sep",
        { label: "Done", onClick: () => actions.updateIdea(idea.id, { status: "done" }) },
        { label: "Let it go", onClick: () => actions.updateIdea(idea.id, { status: "dropped" }) },
        { label: "Delete", danger: true, onClick: () => actions.deleteIdea(idea.id) },
      ].filter(Boolean)}
    />
  );
}

function IdeaRow({ idea, triage }) {
  const { state, actions } = useKeel();
  const menu = usePopover();
  const area = areaOf(state, idea.area);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(idea.text);
  const age = daysBetween(idea.placedAt?.slice(0, 10) || idea.createdAt.slice(0, 10), new Date().toISOString().slice(0, 10));
  const stale = STALE_DAYS[idea.horizon] && age > STALE_DAYS[idea.horizon];
  const task = idea.taskId ? state.tasks.find((t) => t.id === idea.taskId) : null;
  return (
    <div className={cx("idea", triage && "triage")}>
      <button className="check" aria-label="Mark done" title="Done" onClick={() => actions.updateIdea(idea.id, { status: "done" })}>
        <Check size={12} />
      </button>
      <div className="idea-body">
        {editing ? (
          <input
            className="plain-input"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              setEditing(false);
              if (text.trim() && text !== idea.text) actions.updateIdea(idea.id, { text });
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        ) : (
          <span className="idea-text" onDoubleClick={() => setEditing(true)} title="Double-click to edit">
            {idea.text}
          </span>
        )}
        <span className="idea-meta">
          <select
            className="area-select"
            value={idea.area || ""}
            onChange={(e) => actions.updateIdea(idea.id, { area: e.target.value || null })}
            style={{ "--dot": area?.color || "var(--line)" }}
            aria-label="Area"
          >
            <option value="">No area</option>
            {(state.settings.areas || []).map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
          <span className="faint">{KIND_LABEL[idea.kind] || "Idea"}</span>
          {task && <span className="faint">→ task{task.status === "done" ? " (done)" : task.date ? ` on ${task.date.slice(5)}` : ""}</span>}
          {stale && <span className="stale" title="Still useful? Move it, do it, or let it go.">waiting {age} days</span>}
        </span>
      </div>
      {triage && (
        <span className="triage-btns">
          {HORIZONS.map((h) => (
            <button key={h.id} type="button" className="btn small ghost" onClick={() => actions.updateIdea(idea.id, { horizon: h.id })} title={h.hint}>
              {h.label}
            </button>
          ))}
        </span>
      )}
      <button className="icon-btn" aria-label="More" onClick={menu.toggle}>
        <MoreHorizontal size={16} />
      </button>
      {menu.open && <IdeaMenu idea={idea} anchor={menu.anchor} onClose={menu.close} />}
    </div>
  );
}

export default function Inbox() {
  const { state } = useKeel();
  const [area, setArea] = useState("all");
  const [closedOpen, setClosedOpen] = useState(false);
  const ideas = state.ideas || [];
  const live = useMemo(() => ideas.filter((i) => i.status === "open" || i.status === "doing"), [ideas]);
  const shown = live.filter((i) => area === "all" || (area === "none" ? !i.area : i.area === area));
  const unsorted = shown.filter((i) => i.horizon === "inbox").sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const closed = ideas.filter((i) => i.status === "done" || i.status === "dropped").sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const counts = (key) => live.filter((i) => (key === "none" ? !i.area : i.area === key)).length;

  return (
    <div className="page wide">
      <h1 className="page-title">Inbox</h1>
      <p className="page-sub">Everything that crosses your mind lands here first, so you can stop holding it. When you have a minute, give each thing a horizon.</p>

      <CaptureBox autoFocus={!live.length} />

      <div className="area-filter" role="tablist" aria-label="Filter by area">
        <button className={cx("chip", area === "all" && "on")} onClick={() => setArea("all")}>
          All <span className="faint">{live.length}</span>
        </button>
        {(state.settings.areas || []).map((a) =>
          counts(a.key) ? (
            <button key={a.key} className={cx("chip", area === a.key && "on")} onClick={() => setArea(a.key)}>
              <span className="dot" style={{ "--dot": a.color }} /> {a.label} <span className="faint">{counts(a.key)}</span>
            </button>
          ) : null,
        )}
        {counts("none") > 0 && (
          <button className={cx("chip", area === "none" && "on")} onClick={() => setArea("none")}>
            No area <span className="faint">{counts("none")}</span>
          </button>
        )}
      </div>

      <div className="section-title">
        <span>To sort</span>
        <span className="count">{unsorted.length ? plural(unsorted.length, "thing") : "all sorted"}</span>
      </div>
      {unsorted.length ? (
        unsorted.map((i) => <IdeaRow key={i.id} idea={i} triage />)
      ) : (
        <p className="empty-note">Nothing waiting. Capture anything with Alt+I from anywhere in Keel.</p>
      )}

      <div className="section-title">
        <span>Arranged</span>
        <ArrowRight size={14} />
        <span className="count">today, this week, this month, someday</span>
      </div>
      <div className="horizon-board">
        {HORIZONS.map((h) => {
          const items = shown.filter((i) => i.horizon === h.id).sort((a, b) => (a.area || "").localeCompare(b.area || "") || a.order - b.order);
          return (
            <section key={h.id} className="horizon-col" aria-label={h.label}>
              <h3>
                {h.label} <span className="faint">{items.length || ""}</span>
              </h3>
              <p className="small faint">{h.hint}</p>
              {items.map((i) => (
                <IdeaRow key={i.id} idea={i} />
              ))}
              {h.id === "week" && items.length > 5 && <p className="small warn-text">That's a lot for one week. Which three matter most?</p>}
            </section>
          );
        })}
      </div>

      {closed.length > 0 && (
        <>
          <button className="group-toggle" style={{ marginTop: 22 }} onClick={() => setClosedOpen((o) => !o)} aria-expanded={closedOpen}>
            {closedOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            Done and let go ({closed.length})
          </button>
          {closedOpen &&
            closed.slice(0, 80).map((i) => (
              <ClosedRow key={i.id} idea={i} />
            ))}
        </>
      )}
    </div>
  );
}

function ClosedRow({ idea }) {
  const { actions } = useKeel();
  return (
    <div className="idea closed">
      <span className="idea-text">{idea.text}</span>
      <span className="faint small">{idea.status === "done" ? "done" : "let go"}</span>
      <button className="btn small ghost" onClick={() => actions.updateIdea(idea.id, { status: "open" })}>
        Bring back
      </button>
      <button className="icon-btn" aria-label="Delete" onClick={() => actions.deleteIdea(idea.id)}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}
