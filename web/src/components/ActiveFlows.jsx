// Zero-entry Surface Workflows strip + Morning Momentum counter for Today.jsx.
// Mirrors every open context sticky note so you never have to enter surface work twice.
import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Flame, Plus, RotateCcw, StickyNote } from "lucide-react";
import { useKeel } from "../store.jsx";
import { Modal } from "./ui.jsx";
import StickyNoteView from "./StickyNote.jsx";
import { dayOf, plural } from "../lib.js";

export default function ActiveFlows({ date, deepTask }) {
  const { state, actions, setUi, toast } = useKeel();
  const notes = state.contextNotes || [];
  const active = useMemo(() => notes.filter((n) => n.status !== "settled").sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "")), [notes]);
  const settledToday = useMemo(
    () => notes.filter((n) => n.status === "settled" && n.settledAt && dayOf(n.settledAt, state.settings.dayStartsAt) === date),
    [notes, date, state.settings.dayStartsAt],
  );
  const momentumWins = state.days[date]?.momentumWins || 0;
  const [editingId, setEditingId] = useState(null);
  const [settledOpen, setSettledOpen] = useState(false);

  const editingNote = editingId ? notes.find((n) => n.id === editingId) : null;

  const createManualFlow = async () => {
    const n = await actions.createContextNote({
      title: "New flow note",
      scope: "exact",
      content: "- [ ] ",
      autoPop: true,
    });
    if (n) setEditingId(n.id);
  };

  const handleSettle = async (id) => {
    await actions.settleContextNote(id);
    if (editingId === id) setEditingId(null);
    toast("Flow settled · +1 momentum");
  };

  const startDeep = () => {
    if (!deepTask) return;
    setUi({ focus: { taskId: deepTask.id, minutes: state.settings.morning?.deepWorkMinutes || 50 } });
  };

  // Stay completely quiet when unused unless sticky notes are enabled or momentum/flows exist
  if (!active.length && !settledToday.length && !momentumWins && !state.settings.widget?.stickyEnabled) {
    return null;
  }

  return (
    <section className="flows-strip" aria-label="Active surface flows">
      <div className="flows-head">
        <div className="row" style={{ gap: 8 }}>
          <StickyNote size={14} className="muted" />
          <span className="flows-title">Active flows</span>
          {active.length > 0 && <span className="small faint">{active.length} open</span>}
          {momentumWins > 0 && (
            <span className="momentum-pill" title="Checkboxes ticked in sticky notes and flows settled today">
              <Flame size={12} />
              {plural(momentumWins, "quick win")} today
            </span>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn small ghost" onClick={createManualFlow}>
            <Plus size={13} /> Flow note
          </button>
          {deepTask && (momentumWins > 0 || active.length > 0) && (
            <button type="button" className="btn small primary" onClick={startDeep} title={`Start a Deep Focus session on "${deepTask.title}"`}>
              Deep work <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {active.length > 0 ? (
        <div className="flows-grid">
          {active.map((n) => {
            const ctxBadge = n.matcher?.host || n.matcher?.appLabel || n.matcher?.process || "Note";
            return (
              <div key={n.id} className="flow-card">
                <button type="button" className="flow-card-main" onClick={() => setEditingId(n.id)}>
                  <div className="flow-card-title">{n.title}</div>
                  <div className="flow-card-meta">
                    <span className="flow-ctx">{ctxBadge}</span>
                    {n.openCount > 0 && <span className="flow-open">{n.openCount} left</span>}
                    {n.openCount === 0 && n.checkedCount > 0 && <span className="flow-done">{n.checkedCount} done</span>}
                  </div>
                </button>
                <div className="flow-card-actions">
                  {n.matcher?.url && (
                    <a className="icon-btn" href={n.matcher.url} target="_blank" rel="noreferrer" title={`Open ${n.matcher.url}`}>
                      <ExternalLink size={13} />
                    </a>
                  )}
                  <button type="button" className="icon-btn" title="Settle flow (+1 momentum)" onClick={() => handleSettle(n.id)}>
                    <CheckCircle2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="small muted" style={{ margin: "6px 0 0" }}>
          No open context notes yet. Press <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>K</kbd> in any app, doc, or tab to attach one.
        </p>
      )}

      {settledToday.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button type="button" className="group-toggle" style={{ fontSize: 12.5 }} onClick={() => setSettledOpen((o) => !o)}>
            {settledOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            Settled today ({settledToday.length})
          </button>
          {settledOpen && (
            <div className="flows-settled-list">
              {settledToday.map((n) => (
                <div key={n.id} className="flow-settled-row">
                  <span className="title">{n.title}</span>
                  <button type="button" className="btn small ghost" onClick={() => actions.reopenContextNote(n.id)}>
                    <RotateCcw size={12} /> Reopen
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {editingNote && (
        <Modal onClose={() => setEditingId(null)} labelledBy="sn-modal-title">
          <div id="sn-modal-title" className="sr-only">{editingNote.title}</div>
          <StickyNoteView
            note={editingNote}
            onSave={(id, patch) => actions.updateContextNote(id, patch)}
            onSettle={handleSettle}
            onDelete={async (id) => {
              await actions.deleteContextNote(id);
              setEditingId(null);
            }}
            onClose={() => setEditingId(null)}
          />
        </Modal>
      )}
    </section>
  );
}
