// "Sharpen my plan": turns a first-draft list into an order with the critical work first,
// clearer titles and a concrete first step for anything ambiguous. You review before anything changes.
import { useState } from "react";
import { CornerDownRight, Flag, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { addDays, cx, fmtMin, visionOf } from "../lib.js";

/** Without AI: priority first, then work that serves a long-term desire, then fixed times. */
function offlineProposal(open, goals) {
  const score = (t) => (t.priority || 0) * 100 + (visionOf(goals, t.goalId) ? 30 : 0) + (t.estimateMin >= 45 ? 5 : 0);
  const sorted = [...open].sort((a, b) => score(b) - score(a) || (a.time || "99").localeCompare(b.time || "99") || a.order - b.order);
  const top = sorted[0];
  return {
    offline: true,
    order: sorted.map((t) => t.id),
    critical: top && score(top) >= 30 ? [top.id] : [],
    tasks: [],
    note: "Sorted by priority and by what serves your long-term desires. Choose an AI in Connections for clearer titles and first steps.",
  };
}

export default function Sharpen({ date, open, onClose }) {
  const { state, actions, toast } = useKeel();
  const [proposal, setProposal] = useState(null);
  const [skip, setSkip] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const provider = state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready);

  const run = async () => {
    if (!provider) {
      setProposal(offlineProposal(open, state.goals));
      return;
    }
    setBusy(true);
    try {
      const r = await actions.api.post("/api/ai/sharpen", { date });
      setProposal(r);
      setSkip(new Set());
    } catch (e) {
      toast(`${e.message} Sorted without AI instead.`, { tone: "error" });
      setProposal(offlineProposal(open, state.goals));
    }
    setBusy(false);
  };

  const apply = async () => {
    const byId = new Map(proposal.tasks.map((t) => [t.id, t]));
    const deferred = proposal.tasks.filter((t) => t.defer && !skip.has(t.id)).map((t) => t.id);
    await actions.reorderTasks(proposal.order.filter((id) => !deferred.includes(id)));
    for (const id of proposal.order) {
      if (skip.has(id)) continue;
      const task = open.find((t) => t.id === id);
      const s = byId.get(id);
      if (!task) continue;
      const patch = {};
      if (s?.clearer && s.clearer !== task.title) patch.title = s.clearer;
      if (s?.firstStep) patch.firstStep = s.firstStep;
      if (s?.estimateMin && !task.estimateMin) patch.estimateMin = s.estimateMin;
      if (proposal.critical.includes(id) && (task.priority || 0) < 3) patch.priority = 3;
      if (s?.defer) patch.date = addDays(date, 1);
      if (Object.keys(patch).length) await actions.updateTask(id, patch);
    }
    toast(deferred.length ? `Plan sharpened. Moved ${deferred.length} to tomorrow.` : "Plan sharpened.");
    setProposal(null);
    onClose?.();
  };

  if (!proposal) {
    return (
      <div className="sharpen-intro">
        <p>
          {provider
            ? `${provider.label} will put the critical work first, rewrite vague tasks as clear outcomes and give each big one a first step you can start in five minutes. You review everything before it changes.`
            : "Keel will put your priorities and the work that serves your long-term desires first. With an AI connected, it also rewrites vague tasks and adds first steps."}
        </p>
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={run}>
            {busy ? `Asking ${provider?.label}…` : "Sharpen it"}
          </button>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const byId = new Map(proposal.tasks.map((t) => [t.id, t]));
  return (
    <section className="sharpen" aria-label="Suggested plan">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <p className="sharpen-note">{proposal.note}</p>
        <button className="icon-btn" aria-label="Close" onClick={() => { setProposal(null); onClose?.(); }}>
          <X size={16} />
        </button>
      </div>
      <ol className="sharpen-list">
        {proposal.order.map((id) => {
          const t = open.find((x) => x.id === id);
          if (!t) return null;
          const s = byId.get(id) || {};
          const off = skip.has(id);
          const v = visionOf(state.goals, t.goalId);
          return (
            <li key={id} className={cx(off && "off")}>
              <input
                type="checkbox"
                checked={!off}
                aria-label={`Apply suggestions for ${t.title}`}
                onChange={() =>
                  setSkip((sk) => {
                    const n = new Set(sk);
                    if (n.has(id)) n.delete(id);
                    else n.add(id);
                    return n;
                  })
                }
              />
              <div>
                <div className="row wrap" style={{ gap: 8 }}>
                  {proposal.critical.includes(id) && (
                    <span className="critical">
                      <Flag size={11} /> Critical
                    </span>
                  )}
                  {s.clearer && s.clearer !== t.title ? (
                    <span>
                      <s className="faint">{t.title}</s> {s.clearer}
                    </span>
                  ) : (
                    <span>{t.title}</span>
                  )}
                  {v && <span className="dot" style={{ "--dot": v.color }} title={v.title} />}
                  {(t.estimateMin || s.estimateMin) && <span className="small muted">{fmtMin(t.estimateMin || s.estimateMin)}</span>}
                  {s.defer && <span className="pill warn"><span className="dot" />Move to tomorrow</span>}
                </div>
                {s.firstStep && (
                  <div className="first-step-line">
                    <CornerDownRight size={13} />
                    <span>Start with: {s.firstStep}</span>
                  </div>
                )}
                {s.why && <div className="small faint">{s.why}</div>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="row">
        <button className="btn primary" onClick={apply}>
          Use this plan
        </button>
        <button className="btn ghost" onClick={() => { setProposal(null); onClose?.(); }}>
          Keep my list as it is
        </button>
        <span className="small muted">Unticked rows keep their wording; the new order applies to all.</span>
      </div>
    </section>
  );
}
