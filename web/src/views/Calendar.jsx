import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, GraduationCap, Plus, Repeat, Trash2, Upload } from "lucide-react";
import { useKeel } from "../store.jsx";
import TaskList, { AddTaskRow } from "../components/TaskList.jsx";
import { DayShape } from "../components/Morning.jsx";
import { addDays, cx, dateKey, EVENT_KINDS, longDate, occurrences, parseKey, timeAgo, upcomingDue } from "../lib.js";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthGrid(anchor) {
  const first = parseKey(`${anchor.slice(0, 7)}-01`);
  const offset = (first.getDay() + 6) % 7; // Monday first
  const start = addDays(dateKey(first), -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

function EventForm({ date, onDone }) {
  const { actions, state, toast } = useKeel();
  const [f, setF] = useState({ title: "", kind: "deadline", date, start: "", end: "", location: "", repeat: false, until: "", goalId: "" });
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const goals = state.goals.filter((g) => !g.archived);
  const save = async () => {
    if (!f.title.trim()) return;
    const e = await actions.createEvent({
      title: f.title,
      kind: f.kind,
      date: f.date,
      start: f.start || null,
      end: f.end || null,
      location: f.location,
      repeat: f.repeat ? "weekly" : "none",
      until: f.repeat && f.until ? f.until : null,
      goalId: f.goalId || null,
    });
    if (e) {
      toast(`Added to ${f.date === date ? "this day" : f.date}.`);
      onDone?.();
    }
  };
  return (
    <div className="event-form">
      <input className="field" autoFocus placeholder="What is it? e.g. NLP final project due" value={f.title} onChange={(e) => set({ title: e.target.value })} onKeyDown={(e) => e.key === "Enter" && save()} aria-label="Title" />
      <div className="row wrap">
        <div className="segmented" role="radiogroup" aria-label="Kind">
          {EVENT_KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={f.kind === k.id} className={cx(f.kind === k.id && "on")} onClick={() => set({ kind: k.id })}>
              {k.label}
            </button>
          ))}
        </div>
        <input className="field small-field" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} aria-label="Date" />
        <input className="field small-field" type="time" value={f.start} onChange={(e) => set({ start: e.target.value })} aria-label="Start time" />
        <span className="faint">to</span>
        <input className="field small-field" type="time" value={f.end} onChange={(e) => set({ end: e.target.value })} aria-label="End time" />
      </div>
      <div className="row wrap">
        <input className="field" style={{ flex: 1, minWidth: 160 }} placeholder="Room or place (optional)" value={f.location} onChange={(e) => set({ location: e.target.value })} aria-label="Location" />
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.repeat} onChange={(e) => set({ repeat: e.target.checked })} /> Every week
        </label>
        {f.repeat && <input className="field small-field" type="date" value={f.until} onChange={(e) => set({ until: e.target.value })} aria-label="Repeat until" title="Until" />}
        {goals.length > 0 && (
          <select className="field small-field" value={f.goalId} onChange={(e) => set({ goalId: e.target.value })} aria-label="Serves goal">
            <option value="">Not linked to a goal</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="row">
        <button className="btn primary" onClick={save} disabled={!f.title.trim()}>
          Add
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function EventRow({ e }) {
  const { actions } = useKeel();
  const remove = () => {
    if (e.repeat === "weekly" && !window.confirm(`Delete every week of "${e.title}"?`)) return;
    actions.deleteEvent(e.id);
  };
  return (
    <div className={cx("event-row", `k-${e.kind}`, e.done && "done")}>
      <span className="ev-time">{e.start ? `${e.start}${e.end ? `–${e.end}` : ""}` : "all day"}</span>
      <span className="ev-title">
        {e.title}
        <span className="faint small">
          {" "}
          {EVENT_KINDS.find((k) => k.id === e.kind)?.label}
          {e.location ? ` · ${e.location}` : ""}
          {e.repeat === "weekly" ? " · weekly" : ""}
          {e.source === "binusmaya" ? " · BinusMaya" : ""}
        </span>
      </span>
      {(e.kind === "deadline" || e.kind === "exam") && (
        <button className="btn small ghost" onClick={() => actions.updateEvent(e.id, { done: !e.done })}>
          {e.done ? "Not done" : "Done"}
        </button>
      )}
      {e.repeat === "weekly" && <Repeat size={13} className="faint" />}
      <button className="icon-btn" aria-label="Delete" onClick={remove}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

export default function Calendar() {
  const { state, actions, toast, today } = useKeel();
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [adding, setAdding] = useState(false);
  const fileRef = useRef(null);
  const days = useMemo(() => monthGrid(anchor), [anchor]);
  const occ = useMemo(() => occurrences(state.events || [], days[0], days[41]), [state.events, days]);
  const byDay = useMemo(() => {
    const m = new Map();
    for (const e of occ) m.set(e.occurrence, [...(m.get(e.occurrence) || []), { type: "event", ...e }]);
    for (const t of state.tasks) if (t.date && t.date >= days[0] && t.date <= days[41]) m.set(t.date, [...(m.get(t.date) || []), { type: "task", ...t }]);
    for (const g of state.goals) if (g.targetDate && !g.archived && g.targetDate >= days[0] && g.targetDate <= days[41]) m.set(g.targetDate, [...(m.get(g.targetDate) || []), { type: "goal", ...g }]);
    return m;
  }, [occ, state.tasks, state.goals, days]);
  const month = parseKey(anchor).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const upcoming = useMemo(() => upcomingDue(state.events || [], state.goals, today, 45), [state.events, state.goals, today]);
  const dayEvents = occ.filter((e) => e.occurrence === selected);
  const dayTasks = state.tasks.filter((t) => t.date === selected).sort((a, b) => a.order - b.order);
  const bm = state.binusmaya;

  const shift = (n) => {
    const d = parseKey(anchor);
    d.setMonth(d.getMonth() + n, 1);
    setAnchor(dateKey(d));
  };

  const importIcs = async (file) => {
    if (!file) return;
    const text = await file.text();
    const r = await actions.call("post", "/api/calendar/import", { text, source: "ics" });
    if (r) {
      toast(`Imported ${r.found} events (${r.added} new, ${r.updated} updated).`);
      actions.refresh();
    }
  };

  const refreshBinus = async () => {
    const r = await actions.call("post", "/api/binusmaya/fetch", {});
    if (r) {
      toast(r.message);
      actions.refresh();
    }
  };

  return (
    <div className="page wide">
      <div className="day-head">
        <h1 className="page-title">Calendar</h1>
        <span className="spacer" />
        {bm?.configured ? (
          <button className="btn small ghost" onClick={refreshBinus} disabled={Boolean(bm.running)} title={bm.lastFetch ? `Last read ${timeAgo(bm.lastFetch)}` : ""}>
            <GraduationCap size={14} /> {bm.running ? "Reading BinusMaya…" : "Refresh from BinusMaya"}
          </button>
        ) : (
          <a className="btn small ghost" href="#/connections">
            <GraduationCap size={14} /> Link BinusMaya
          </a>
        )}
        <button className="btn small ghost" onClick={() => fileRef.current?.click()} title="Import an .ics calendar file">
          <Upload size={14} /> Import .ics
        </button>
        <input ref={fileRef} type="file" accept=".ics,text/calendar" hidden onChange={(e) => importIcs(e.target.files?.[0])} />
        <a className="btn small ghost" href="/api/calendar.ics" download="keel.ics" title="Download your events and dated tasks as an .ics file">
          <Download size={14} /> .ics
        </a>
      </div>

      <DayShape schedule={[]} upcoming={upcoming} />

      <div className="cal-layout">
        <section className="cal-month" aria-label={month}>
          <div className="cal-head">
            <button className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}>
              <ChevronLeft size={18} />
            </button>
            <h2>{month}</h2>
            <button className="icon-btn" aria-label="Next month" onClick={() => shift(1)}>
              <ChevronRight size={18} />
            </button>
            <button
              className="btn small ghost"
              onClick={() => {
                setAnchor(today);
                setSelected(today);
              }}
            >
              Today
            </button>
          </div>
          <div className="cal-grid">
            {WEEKDAYS.map((w) => (
              <div key={w} className="cal-dow">
                {w}
              </div>
            ))}
            {days.map((d) => {
              const items = byDay.get(d) || [];
              const inMonth = d.slice(0, 7) === anchor.slice(0, 7);
              return (
                <button
                  key={d}
                  type="button"
                  className={cx("cal-cell", !inMonth && "out", d === today && "today", d === selected && "sel")}
                  onClick={() => setSelected(d)}
                  aria-label={`${longDate(d)}, ${items.length} items`}
                >
                  <span className="cal-num">{Number(d.slice(8))}</span>
                  {items.slice(0, 3).map((it) => (
                    <span key={`${it.type}-${it.id}`} className={cx("cal-item", it.type === "event" ? `k-${it.kind}` : `t-${it.type}`, it.status === "done" && "done")}>
                      {it.type === "event" && it.start ? `${it.start} ` : ""}
                      {it.title}
                    </span>
                  ))}
                  {items.length > 3 && <span className="cal-more">+{items.length - 3} more</span>}
                </button>
              );
            })}
          </div>
        </section>

        <aside className="cal-day" aria-label={longDate(selected)}>
          <div className="row">
            <h2 className="cal-day-title">{longDate(selected)}</h2>
            <span className="spacer" />
            <button className="btn small" onClick={() => setAdding((a) => !a)}>
              <Plus size={14} /> Event
            </button>
          </div>
          {adding && <EventForm key={selected} date={selected} onDone={() => setAdding(false)} />}
          {dayEvents.length > 0 ? dayEvents.map((e) => <EventRow key={`${e.id}-${e.occurrence}`} e={e} />) : !adding && <p className="small faint">No classes or events.</p>}
          {state.goals
            .filter((g) => g.targetDate === selected && !g.archived)
            .map((g) => (
              <div key={g.id} className="event-row t-goal">
                <span className="ev-time">target</span>
                <span className="ev-title">{g.title}</span>
              </div>
            ))}
          <div className="section-title" style={{ marginTop: 18 }}>
            <span>Tasks</span>
            <span className="count">{dayTasks.length || ""}</span>
          </div>
          <TaskList tasks={dayTasks} />
          <AddTaskRow date={selected} />
        </aside>
      </div>
    </div>
  );
}
