import { useEffect, useState } from "react";
import { BookOpen, Bookmark, RefreshCw } from "lucide-react";
import { useKeel } from "../store.jsx";

export function cite(p) {
  if (!p) return "";
  const where = p.page ? `${p.unit === "section" ? "section" : "p."} ${p.page}` : "";
  const base = [p.authorShort || p.figureShort || p.figureName, p.book, where].filter(Boolean).join(", ");
  return p.character ? `${base} · featuring ${p.character}` : base;
}

/** One passage from the user's own books, with "another" and "keep". */
export function Passage({ p, onAnother, busy, compact = false, label }) {
  const { actions, toast, state } = useKeel();
  const [open, setOpen] = useState(false);
  const kept = state.sparks?.some((s) => s.passageId === p.id);
  const long = p.text.length > 520 && compact;
  const keep = async () => {
    const s = await actions.saveSpark({ passageId: p.id });
    if (s) toast("Kept. It's under Library, Kept passages.");
  };
  return (
    <figure className="passage">
      <blockquote className={long && !open ? "clamped" : undefined}>{p.text}</blockquote>
      {long && (
        <button type="button" className="link-btn small" onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : "Read all of it"}
        </button>
      )}
      <figcaption>
        <span>{label && <b className="passage-label">{label} </b>}{cite(p)}</span>
        <span className="spacer" />
        {onAnother && (
          <button type="button" className="btn small ghost" onClick={onAnother} disabled={busy}>
            <RefreshCw size={13} /> Another
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={keep} disabled={kept} title="Keep this passage">
          <Bookmark size={13} /> {kept ? "Kept" : "Keep"}
        </button>
      </figcaption>
    </figure>
  );
}

/** The passage for this moment, chosen from the user's library for the given task. */
export default function Spark({ taskId, figure, character, compact = true }) {
  const { actions, today } = useKeel();
  const [again, setAgain] = useState(0);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setBusy(true);
    const q = new URLSearchParams({ date: today, again: String(again) });
    if (taskId) q.set("taskId", taskId);
    if (figure) q.set("figure", figure);
    if (character) q.set("character", character);
    actions.api
      .get(`/api/library/spark?${q}`)
      .then((d) => live && setData(d))
      .catch(() => live && setData({ passage: null }))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [actions, today, taskId, figure, character, again]);

  if (!data) return null;
  if (!data.passage) {
    return (
      <p className="small muted">
        <BookOpen size={14} style={{ verticalAlign: "-2px" }} /> Keel can bring in passages from your own books here.{" "}
        <a href="#/library">Set up the Library</a>.
      </p>
    );
  }
  return <Passage p={data.passage} busy={busy} onAnother={() => setAgain((n) => n + 1)} compact={compact} />;
}
