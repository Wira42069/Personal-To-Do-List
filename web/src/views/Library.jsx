import { useCallback, useEffect, useState } from "react";
import { BookOpen, Lightbulb, RefreshCw, Search, Sparkles, Trash2 } from "lucide-react";
import { useKeel } from "../store.jsx";
import Spark, { Passage, cite } from "../components/Spark.jsx";
import { Field, LazyInput } from "../components/ui.jsx";
import { cx, navigate, timeAgo } from "../lib.js";
import { GUIDE } from "./ThinkingCorner.jsx";

function useLibrary() {
  const { actions } = useKeel();
  const [lib, setLib] = useState(null);
  const load = useCallback(() => actions.api.get("/api/library").then(setLib).catch(() => {}), [actions]);
  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener("keel:library", on);
    return () => window.removeEventListener("keel:library", on);
  }, [load]);
  return [lib, load];
}

function Ask({ lib, figure, character }) {
  const { state, actions, today } = useKeel();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState(null);
  const provider = state.ai?.find((p) => p.id === state.settings.ai.provider && p.ready);
  const oneThing = state.days[today]?.oneThingId;
  const ask = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setOut(null);
    try {
      if (provider) {
        const r = await actions.api.post("/api/library/ask", { question: q, figure: figure || undefined, character: character || undefined, taskId: oneThing || undefined });
        setOut(r);
      } else {
        const p = new URLSearchParams({ q });
        if (figure) p.set("figure", figure);
        if (character) p.set("character", character);
        const r = await actions.api.get(`/api/library/related?${p}`);
        setOut({ passages: r.passages });
      }
    } catch (e) {
      setOut({ error: e.message });
    }
    setBusy(false);
  };
  const [moving, setMoving] = useState(false);
  // Carries the question, the answer and the passages into a Thinking Corner conversation.
  const continueThinking = async () => {
    if (!out || moving) return;
    setMoving(true);
    const now = new Date().toISOString();
    const m = (role, text, by) => ({ id: `m_${Math.random().toString(36).slice(2, 10)}`, role, text, by, at: now });
    const messages = [m("me", q.trim())];
    if (out.text) messages.push(m("partner", out.text, "ai"));
    else messages.push(m("partner", GUIDE[0], "guide"));
    const sources = (out.passages || []).slice(0, 8).map(({ id, figure, figureName, figureShort, author, authorShort, book, page, unit, character, text }) => ({ id, figure, figureName, figureShort, author, authorShort, book, page, unit, character, text }));
    const title = q.trim().split(/\r?\n/)[0].slice(0, 80);
    const t = await actions.createThought({ title, mode: provider ? "ai" : "guided", messages, sources, taskId: null });
    setMoving(false);
    if (t) navigate(`/think/${t.id}`);
  };
  if (!lib?.passages) return null;
  return (
    <section className="lib-ask">
      <h2>What are you facing?</h2>
      <p className="small muted">
        {provider
          ? `${provider.label} reads the most relevant passages from your books and answers from them, citing each one. It won't invent quotations.`
          : "Keel finds the passages in your books that speak to it. Connect an AI in Connections to also get an answer built from them."}
      </p>
      <div className="capture">
        <textarea
          className="textarea"
          rows={2}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={character ? `e.g. How would ${character} face a day I'm dreading?` : "e.g. I keep putting off my Operating Systems project because I'm scared it'll be bad"}
          onKeyDown={(e) => e.key === "Enter" && (e.ctrlKey || e.metaKey) && ask()}
        />
        <button className="btn primary" onClick={ask} disabled={busy || !q.trim()}>
          <Sparkles size={15} /> {busy ? "Reading…" : "Ask"}
        </button>
      </div>
      {out?.error && <p className="small err-text">{out.error}</p>}
      {out?.text && <div className="lib-answer">{out.text}</div>}
      {(out?.text || out?.passages?.length > 0) && (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={continueThinking} disabled={moving}>
            <Lightbulb size={15} /> {moving ? "Opening…" : "Continue in the Thinking Corner"}
          </button>
          <span className="small muted">Keep talking it through, with these passages along.</span>
        </div>
      )}
      {out?.passages?.length > 0 && (
        <details open={!out.text}>
          <summary className="small">{out.text ? "The passages it drew on" : `${out.passages.length} passages`}</summary>
          {out.passages.map((p) => (
            <Passage key={p.id} p={p} compact />
          ))}
        </details>
      )}
    </section>
  );
}

export default function Library() {
  const { state, actions, toast, today } = useKeel();
  const [lib, reload] = useLibrary();
  const [figure, setFigure] = useState("");
  const [character, setCharacter] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const cfg = state.settings.library || {};
  const running = lib?.job?.running;
  const oneThing = state.days[today]?.oneThingId;

  const index = async () => {
    const r = await actions.call("post", "/api/library/index", {});
    if (r) reload();
  };
  const toggleFigure = (id) => {
    const set = new Set(cfg.figures || []);
    set.has(id) ? set.delete(id) : set.add(id);
    actions.updateSettings({ library: { figures: [...set] } });
  };
  const search = async () => {
    if (!query.trim()) return setResults(null);
    const p = new URLSearchParams({ q: query });
    if (figure) p.set("figure", figure);
    const r = await actions.call("get", `/api/library/search?${p}`);
    if (r) setResults(r.passages);
  };

  return (
    <div className="page">
      <h1 className="page-title">Library</h1>
      <p className="page-sub">Passages from the books on your own computer, matched to what you're working on. Nothing here comes from the web.</p>

      {!lib ? (
        <p className="muted">Opening the library…</p>
      ) : (
        <>
          <div className="lib-status">
            <BookOpen size={16} />
            {running ? (
              <span>
                Reading your books: {lib.job.done} of {lib.job.total}
                {lib.job.book ? ` (${lib.job.book})` : ""}
                <span className="bar" aria-hidden="true">
                  <span style={{ width: `${Math.round((lib.job.done / Math.max(1, lib.job.total)) * 100)}%` }} />
                </span>
              </span>
            ) : lib.passages ? (
              <span>
                {lib.passages.toLocaleString()} passages from {lib.books.filter((b) => b.ok && b.passages).length} books
                {lib.builtAt ? <span className="faint"> · indexed {timeAgo(lib.builtAt)}</span> : null}
              </span>
            ) : (
              <span>Not indexed yet. Reading takes a few minutes the first time; after that only new books are read.</span>
            )}
            <span className="spacer" />
            <button className="btn small" onClick={index} disabled={running}>
              <RefreshCw size={13} /> {lib.passages ? "Update" : "Read my books"}
            </button>
          </div>
          {lib.job?.error && <p className="small err-text">{lib.job.error}</p>}

          <div className="fig-chips" aria-label="Figures">
            {lib.figures.map((f) => (
              <button
                key={f.id}
                type="button"
                className={cx("chip", figure === f.id && "on", !f.enabled && "off")}
                onClick={() => {
                  setFigure((x) => (x === f.id ? "" : f.id));
                  setCharacter("");
                }}
                title={f.blurb || `${f.books} books, ${f.passages} passages`}
              >
                {f.short}
                {f.passages ? <span className="faint"> {f.passages}</span> : null}
              </button>
            ))}
          </div>
          {figure === "dostoevsky" && lib.characters.length > 0 && (
            <div className="fig-chips">
              <span className="small faint">Characters:</span>
              {lib.characters
                .filter((c) => !["Zarathustra"].includes(c.name))
                .slice(0, 12)
                .map((c) => (
                  <button key={c.name} type="button" className={cx("chip", character === c.name && "on")} onClick={() => setCharacter((x) => (x === c.name ? "" : c.name))}>
                    {c.name} <span className="faint">{c.count}</span>
                  </button>
                ))}
            </div>
          )}

          {lib.passages > 0 && (
            <section className="lib-draw">
              <Spark key={`${figure}|${character}`} taskId={oneThing || undefined} figure={figure || undefined} character={character || undefined} compact={false} />
            </section>
          )}

          <Ask lib={lib} figure={figure} character={character} />

          {lib.passages > 0 && (
            <section>
              <div className="section-title">
                <span>Search your books</span>
              </div>
              <div className="inline-form">
                <input className="field" value={query} placeholder="courage, responsibility, Alyosha, play…" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
                <button className="btn" onClick={search}>
                  <Search size={14} /> Search
                </button>
              </div>
              {results && (results.length ? results.map((p) => <Passage key={p.id} p={p} compact />) : <p className="small faint">Nothing matched.</p>)}
            </section>
          )}

          {state.sparks?.length > 0 && (
            <section>
              <div className="section-title">
                <span>Kept passages</span>
                <span className="count">{state.sparks.length}</span>
              </div>
              {[...state.sparks].reverse().map((s) => (
                <figure key={s.id} className="passage">
                  <blockquote>{s.text}</blockquote>
                  <figcaption>
                    <span>{cite({ ...s, figureShort: s.figure })}</span>
                    <span className="spacer" />
                    <button className="icon-btn" aria-label="Remove" onClick={() => actions.deleteSpark(s.id)}>
                      <Trash2 size={14} />
                    </button>
                  </figcaption>
                </figure>
              ))}
            </section>
          )}

          <details className="lib-settings">
            <summary>Library settings</summary>
            <Field label="Books folder" hint="Keel reads PDF and EPUB files here (and in folders inside it).">
              <LazyInput className="field" value={cfg.folder} onSave={(folder) => actions.updateSettings({ library: { folder } })} />
            </Field>
            <Field label="Python" hint="Used to read the books. Needs the pypdf package (pip install pypdf).">
              <LazyInput className="field" value={cfg.python} onSave={(python) => actions.updateSettings({ library: { python } })} />
            </Field>
            <Field label="Figures to read" hint="Changes apply the next time you press Update.">
              <div className="fig-chips">
                {lib.figures.map((f) => (
                  <button key={f.id} type="button" className={cx("chip", f.enabled && "on")} onClick={() => toggleFigure(f.id)} title={f.blurb || f.name}>
                    {f.name}
                  </button>
                ))}
              </div>
            </Field>
            <p className="small muted">
              Scanned books without a text layer are skipped. {lib.books.filter((b) => !b.ok).length > 0 && `Skipped: ${lib.books.filter((b) => !b.ok).map((b) => b.title).join(", ")}.`}
            </p>
            <p className="small muted">The morning launch shows one passage for your one thing. Turn that off in Settings if you'd rather not see it.</p>
            <button className="btn small ghost" onClick={() => { toast("Reloading…"); reload(); }}>Reload</button>
          </details>
        </>
      )}
    </div>
  );
}
