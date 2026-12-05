// Lightweight Notepad + Markdown + Clickable Checkboxes sticky note.
// Works both in the standalone non-focus-stealing Electron sticky window (#/sticky)
// and inside Keel's Today -> Active Flows drawer/modal.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, ExternalLink, Eye, Globe, Minus, Pencil, Pin, PinOff, Plus, Trash2, AppWindow, FileText } from "lucide-react";

const SCOPE_META = {
  exact: { label: "This doc / thread", short: "Exact", icon: FileText },
  site: { label: "Whole site", short: "Site", icon: Globe },
  app: { label: "Whole app", short: "App", icon: AppWindow },
};

/** Toggle the nth checkbox line inside raw Markdown text. */
export function toggleMarkdownCheckbox(content, lineIndex) {
  const lines = String(content || "").split(/\r?\n/);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  const line = lines[lineIndex];
  if (/^\s*[-*+]\s+\[\s\]/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[\s\]/, "$1[x]");
  } else if (/^\s*[-*+]\s+\[[xX]\]/.test(line)) {
    lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[[xX]\]/, "$1[ ]");
  }
  return lines.join("\n");
}

/** Render inline markdown (**bold**, *italic*, `code`, and clickable URLs) as safe React nodes. */
function renderInline(text) {
  const tokens = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|https?:\/\/[^\s<)]+)/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) tokens.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) tokens.push(<strong key={k++}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("*")) tokens.push(<em key={k++}>{tok.slice(1, -1)}</em>);
    else if (tok.startsWith("`")) tokens.push(<code key={k++}>{tok.slice(1, -1)}</code>);
    else if (/^https?:\/\//i.test(tok)) {
      tokens.push(
        <a
          key={k++}
          href={tok}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => {
            if (window.keelWidget?.openExternal) {
              e.preventDefault();
              window.keelWidget.openExternal(tok);
            }
          }}
        >
          {tok.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 44)}
        </a>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) tokens.push(text.slice(last));
  return tokens;
}

function MarkdownPreview({ content, onToggleLine, onEditClick }) {
  const lines = useMemo(() => String(content || "").split(/\r?\n/), [content]);
  if (!String(content || "").trim()) {
    return (
      <div className="sn-empty" onClick={onEditClick}>
        Click to jot a note or checklist…
        <span>Tip: type <code>- [ ]</code> for clickable checkboxes</span>
      </div>
    );
  }
  return (
    <div className="sn-rendered">
      {lines.map((line, idx) => {
        const todo = /^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(line);
        if (todo) {
          const checked = todo[2].toLowerCase() === "x";
          const indent = Math.min(3, Math.floor((todo[1] || "").length / 2));
          return (
            <label key={idx} className={`sn-todo ${checked ? "is-done" : ""}`} style={{ paddingLeft: indent * 14 }}>
              <input type="checkbox" checked={checked} onChange={() => onToggleLine(idx)} />
              <span className="sn-box" aria-hidden="true">{checked && <Check size={11} strokeWidth={2.8} />}</span>
              <span className="sn-todo-text">{renderInline(todo[3])}</span>
            </label>
          );
        }
        const h = /^(#{1,3})\s+(.*)$/.exec(line);
        if (h) {
          const level = h[1].length;
          return (
            <div key={idx} className={`sn-h sn-h${level}`} onDoubleClick={onEditClick}>
              {renderInline(h[2])}
            </div>
          );
        }
        const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
        if (bullet) {
          const indent = Math.min(3, Math.floor((bullet[1] || "").length / 2));
          return (
            <div key={idx} className="sn-bullet" style={{ paddingLeft: indent * 14 + 12 }} onDoubleClick={onEditClick}>
              <span className="sn-bullet-dot">•</span>
              <span>{renderInline(bullet[2])}</span>
            </div>
          );
        }
        if (!line.trim()) return <div key={idx} className="sn-spacer" />;
        return (
          <p key={idx} className="sn-p" onDoubleClick={onEditClick}>
            {renderInline(line)}
          </p>
        );
      })}
    </div>
  );
}

export default function StickyNote({
  note,
  layeredNotes = [],
  standalone = false,
  onSelectNote,
  onSave,
  onMinimize,
  onSettle,
  onDelete,
  onClose,
}) {
  const [title, setTitle] = useState(note?.title || "");
  const [content, setContent] = useState(note?.content || "");
  const [viewMode, setViewMode] = useState(() => (note?.content?.trim() ? "preview" : "edit"));
  const [saveState, setSaveState] = useState("saved");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saveTimer = useRef(null);
  const taRef = useRef(null);
  const dragRef = useRef(null);

  // Sync when switching notes (e.g., context switched to another doc/app)
  useEffect(() => {
    setTitle(note?.title || "");
    setContent(note?.content || "");
    setViewMode(note?.content?.trim() ? "preview" : "edit");
    setSaveState("saved");
    setConfirmDelete(false);
  }, [note?.id]);

  // Also sync external edits (e.g., edited in Keel Today while sticky is open)
  useEffect(() => {
    if (saveState === "saved" && note) {
      if (note.title !== title) setTitle(note.title || "");
      if (note.content !== content) setContent(note.content || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.updatedAt]);

  useEffect(() => {
    if (viewMode === "edit" && taRef.current) {
      taRef.current.focus();
      const len = taRef.current.value.length;
      taRef.current.setSelectionRange(len, len);
    }
  }, [viewMode, note?.id]);

  const queueSave = (patch) => {
    if (!note) return;
    setSaveState("saving");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await onSave?.(note.id, patch);
      setSaveState("saved");
    }, 320);
  };

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  if (!note) return null;

  const availableScopes = note.matcher?.host ? ["exact", "site", "app"] : ["exact", "app"];
  const ScopeIcon = SCOPE_META[note.scope]?.icon || FileText;
  const scopeLabel =
    note.scope === "site"
      ? note.matcher?.host || "This site"
      : note.scope === "app"
        ? note.matcher?.appLabel || note.matcher?.process || "This app"
        : note.matcher?.docId
          ? "This document"
          : note.matcher?.host
            ? "This tab"
            : "This thread";

  const cycleScope = () => {
    const idx = availableScopes.indexOf(note.scope);
    const next = availableScopes[(idx + 1) % availableScopes.length];
    onSave?.(note.id, { scope: next });
  };

  const handleToggleLine = async (lineIdx) => {
    const nextContent = toggleMarkdownCheckbox(content, lineIdx);
    setContent(nextContent);
    setSaveState("saving");
    clearTimeout(saveTimer.current);
    await onSave?.(note.id, { content: nextContent });
    setSaveState("saved");
  };

  const addChecklistItem = () => {
    const prefix = content && !content.endsWith("\n") ? "\n" : "";
    const next = `${content}${prefix}- [ ] `;
    setContent(next);
    setViewMode("edit");
    queueSave({ content: next });
  };

  const onEditorKeyDown = (e) => {
    // Ctrl+Enter toggles checkbox on the current line
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      const el = e.currentTarget;
      const pos = el.selectionStart;
      const lineIdx = content.slice(0, pos).split("\n").length - 1;
      const lines = content.split("\n");
      const cur = lines[lineIdx] || "";
      if (/^\s*[-*+]\s+\[[ xX]\]/.test(cur)) {
        lines[lineIdx] = toggleMarkdownCheckbox(cur, 0);
      } else {
        lines[lineIdx] = `- [ ] ${cur.replace(/^\s*[-*+]\s+/, "")}`;
      }
      const next = lines.join("\n");
      setContent(next);
      queueSave({ content: next });
    } else if (e.key === "Enter" && !e.shiftKey) {
      // Smart continue `- [ ] ` or `- ` bullets
      const el = e.currentTarget;
      const pos = el.selectionStart;
      if (pos !== el.selectionEnd) return;
      const lineStart = content.lastIndexOf("\n", pos - 1) + 1;
      const curLine = content.slice(lineStart, pos);
      const todoMatch = /^(\s*[-*+]\s+)\[[ xX]\]\s+(.+)$/.exec(curLine);
      const emptyTodo = /^(\s*[-*+]\s+)\[[ xX]\]\s*$/.exec(curLine);
      if (todoMatch) {
        e.preventDefault();
        const ins = `\n${todoMatch[1]}[ ] `;
        const next = content.slice(0, pos) + ins + content.slice(pos);
        setContent(next);
        queueSave({ content: next });
        requestAnimationFrame(() => el.setSelectionRange(pos + ins.length, pos + ins.length));
      } else if (emptyTodo) {
        e.preventDefault();
        const next = content.slice(0, lineStart) + content.slice(pos);
        setContent(next);
        queueSave({ content: next });
        requestAnimationFrame(() => el.setSelectionRange(lineStart, lineStart));
      }
    }
  };

  const onHeaderMouseDown = (e) => {
    if (!standalone || e.button !== 0) return;
    if (e.target.closest("button, input, a")) return;
    if (!window.keelWidget?.startStickyDrag) return;
    e.preventDefault();
    dragRef.current = true;
    window.keelWidget.startStickyDrag(e.screenX, e.screenY);
    const onMove = (ev) => window.keelWidget.stickyDragMove(ev.screenX, ev.screenY);
    const onUp = () => {
      dragRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.keelWidget.endStickyDrag(note.id);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const openCount = (content.match(/^\s*[-*+]\s+\[\s\]/gm) || []).length;
  const doneCount = (content.match(/^\s*[-*+]\s+\[[xX]\]/gm) || []).length;
  const totalChecks = openCount + doneCount;

  return (
    <div className={`sn-card ${standalone ? "is-standalone" : ""}`}>
      {/* Slim draggable header */}
      <div className="sn-head" onMouseDown={onHeaderMouseDown}>
        <input
          className="sn-title"
          value={title}
          placeholder="Flow title…"
          onChange={(e) => {
            setTitle(e.target.value);
            queueSave({ title: e.target.value });
          }}
        />
        <div className="sn-actions">
          <button
            type="button"
            className={`sn-btn ${viewMode === "edit" ? "is-on" : ""}`}
            title={viewMode === "edit" ? "Formatted view (click checkboxes)" : "Edit Markdown"}
            onClick={() => setViewMode((m) => (m === "edit" ? "preview" : "edit"))}
          >
            {viewMode === "edit" ? <Eye size={13} /> : <Pencil size={13} />}
          </button>
          <button
            type="button"
            className={`sn-btn ${note.autoPop === false ? "is-muted" : "is-on"}`}
            title={note.autoPop === false ? "Auto-pop paused — click to enable" : "Auto-pops when you return here — click to pause"}
            onClick={() => onSave?.(note.id, { autoPop: note.autoPop === false })}
          >
            {note.autoPop === false ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
          <button
            type="button"
            className="sn-btn sn-settle"
            title="Settle flow (done — stops popping up & adds to Momentum)"
            onClick={() => onSettle?.(note.id)}
          >
            <CheckCircle2 size={13} />
          </button>
          {onMinimize && (
            <button type="button" className="sn-btn" title="Minimize to Clock widget" onClick={() => onMinimize(note.id)}>
              <Minus size={13} />
            </button>
          )}
          {onClose && !onMinimize && (
            <button type="button" className="sn-btn" title="Close" onClick={onClose}>
              <Minus size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Context scope pill + layered notes switcher */}
      <div className="sn-meta">
        <button type="button" className="sn-scope-pill" onClick={cycleScope} title="Click to change match scope (doc/thread · site · app)">
          <ScopeIcon size={11} />
          <span>{scopeLabel}</span>
        </button>
        {note.matcher?.url && (
          <a
            className="sn-url-link"
            href={note.matcher.url}
            target="_blank"
            rel="noreferrer"
            title={note.matcher.url}
            onClick={(e) => {
              if (window.keelWidget?.openExternal) {
                e.preventDefault();
                window.keelWidget.openExternal(note.matcher.url);
              }
            }}
          >
            <ExternalLink size={11} />
          </a>
        )}
        {layeredNotes.length > 1 && (
          <div className="sn-layers">
            {layeredNotes.map((ln) => (
              <button
                key={ln.id}
                type="button"
                className={`sn-layer-chip ${ln.id === note.id ? "is-on" : ""}`}
                onClick={() => onSelectNote?.(ln)}
              >
                {SCOPE_META[ln.scope]?.short || ln.scope}: {ln.title}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Body: instant Notepad editor OR clickable Markdown view */}
      <div className="sn-body">
        {viewMode === "edit" ? (
          <textarea
            ref={taRef}
            className="sn-editor"
            value={content}
            placeholder={"Jot reminders, links, or next steps…\n- [ ] Check off items for morning momentum"}
            onChange={(e) => {
              setContent(e.target.value);
              queueSave({ content: e.target.value });
            }}
            onKeyDown={onEditorKeyDown}
          />
        ) : (
          <MarkdownPreview content={content} onToggleLine={handleToggleLine} onEditClick={() => setViewMode("edit")} />
        )}
      </div>

      {/* Footer */}
      <div className="sn-foot">
        <button type="button" className="sn-foot-btn" onClick={addChecklistItem}>
          <Plus size={12} /> Task
        </button>
        {totalChecks > 0 && (
          <span className="sn-progress">
            {doneCount}/{totalChecks} done
          </span>
        )}
        <span className="sn-spacer" />
        <span className="sn-save-state">{saveState === "saving" ? "Saving…" : "Saved"}</span>
        {onDelete && (
          confirmDelete ? (
            <button type="button" className="sn-foot-btn is-danger" onClick={() => onDelete(note.id)}>
              Delete?
            </button>
          ) : (
            <button type="button" className="sn-foot-btn" title="Delete note" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={12} />
            </button>
          )
        )}
      </div>
    </div>
  );
}
