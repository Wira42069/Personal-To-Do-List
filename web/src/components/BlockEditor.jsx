// A small Notion-style block editor: Enter splits, Backspace merges, "/" opens a menu,
// Markdown shortcuts (#, -, [], >, 1., ---) convert blocks, Tab indents lists.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckSquare, Heading1, Heading2, Heading3, Lightbulb, List, ListOrdered, Minus, Quote, Sun, Type } from "lucide-react";
import { Check } from "lucide-react";
import { cx, useDebounced } from "../lib.js";

const TYPES = [
  { type: "p", label: "Text", icon: Type, keys: "text paragraph" },
  { type: "h1", label: "Heading 1", icon: Heading1, keys: "heading title h1" },
  { type: "h2", label: "Heading 2", icon: Heading2, keys: "heading subtitle h2" },
  { type: "h3", label: "Heading 3", icon: Heading3, keys: "heading h3" },
  { type: "todo", label: "To-do", icon: CheckSquare, keys: "todo checkbox task" },
  { type: "bullet", label: "Bulleted list", icon: List, keys: "bullet list unordered" },
  { type: "number", label: "Numbered list", icon: ListOrdered, keys: "number ordered list" },
  { type: "quote", label: "Quote", icon: Quote, keys: "quote" },
  { type: "callout", label: "Callout", icon: Lightbulb, keys: "callout note" },
  { type: "divider", label: "Divider", icon: Minus, keys: "divider line rule" },
  { type: "today", label: "Add to Today", icon: Sun, keys: "today task keel plan" },
];
const LISTS = new Set(["todo", "bullet", "number"]);
const SHORTCUTS = [["### ", "h3"], ["## ", "h2"], ["# ", "h1"], ["[] ", "todo"], ["[ ] ", "todo"], ["- ", "bullet"], ["* ", "bullet"], ["1. ", "number"], ["> ", "quote"], ["! ", "callout"]];
const PLACEHOLDER = { p: "Type '/' for commands", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", todo: "To-do", bullet: "List", number: "List", quote: "Quote", callout: "Write a note" };

const newId = () => `b_${Math.random().toString(36).slice(2, 12)}`;

function caretOffset(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return 0;
  const r = sel.getRangeAt(0);
  const pre = r.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function selectionCollapsed() {
  const sel = window.getSelection();
  return !sel.rangeCount || sel.getRangeAt(0).collapsed;
}
function placeCaret(el, offset) {
  el.focus();
  el.normalize();
  const node = el.firstChild;
  const range = document.createRange();
  if (!node || node.nodeType !== Node.TEXT_NODE) range.setStart(el, 0);
  else range.setStart(node, offset === "end" ? node.length : Math.min(offset, node.length));
  range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}
const textOf = (el) => (el?.textContent || "").replace(/ /g, " ");

function Block({ block, number, register, onKeyDown, onInput, onPaste, onToggle }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    register(block.id, ref.current);
    if (ref.current && block.type !== "divider") ref.current.textContent = block.text;
    return () => register(block.id, null);
    // Text is uncontrolled after mount so the caret never jumps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.id, block.type === "divider"]);

  if (block.type === "divider") {
    return (
      <div ref={ref} className="block b-divider" tabIndex={0} role="separator" onKeyDown={(e) => onKeyDown(e, block)}>
        <hr />
      </div>
    );
  }
  return (
    <div className={cx("block", `b-${block.type}`, block.checked && "checked")} style={{ "--indent": block.indent || 0 }}>
      {block.type === "todo" ? (
        <button type="button" className={cx("check bcheck", block.checked && "on")} role="checkbox" aria-checked={Boolean(block.checked)} aria-label="Done" onClick={() => onToggle(block)}>
          {block.checked && <Check size={13} strokeWidth={3} />}
        </button>
      ) : null}
      {block.type === "bullet" ? <span className="marker">•</span> : null}
      {block.type === "number" ? <span className="marker">{number}.</span> : null}
      <div
        ref={ref}
        className="block-text"
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={PLACEHOLDER[block.type] || "Text"}
        data-placeholder={PLACEHOLDER[block.type] || ""}
        spellCheck
        onKeyDown={(e) => onKeyDown(e, block)}
        onInput={(e) => onInput(e, block)}
        onPaste={(e) => onPaste(e, block)}
      />
    </div>
  );
}

export default function BlockEditor({ page, onSave, onAddToToday }) {
  const [blocks, setBlocks] = useState(page.blocks?.length ? page.blocks : [{ id: newId(), type: "p", text: "" }]);
  const els = useRef(new Map());
  const pending = useRef(null);
  const blocksRef = useRef(blocks);
  const [slash, setSlash] = useState(null); // { id, query, index, top, left }
  const save = useDebounced((next) => onSave(next), 600);
  blocksRef.current = blocks;

  useEffect(() => {
    setBlocks(page.blocks?.length ? page.blocks : [{ id: newId(), type: "p", text: "" }]);
    // Only reset when a different page is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  useEffect(() => () => save.flush?.(blocksRef.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const el = els.current.get(p.id);
    if (!el) return;
    if (el.classList.contains("b-divider")) el.focus();
    else placeCaret(el, p.offset);
  });

  const register = (id, el) => (el ? els.current.set(id, el) : els.current.delete(id));
  const commit = (next, focus) => {
    if (focus) pending.current = focus;
    setBlocks(next);
    save(next);
  };
  const patch = (id, changes, focus) => commit(blocksRef.current.map((b) => (b.id === id ? { ...b, ...changes } : b)), focus);
  const indexOf = (id) => blocksRef.current.findIndex((b) => b.id === id);

  const applyType = (block, type) => {
    const el = els.current.get(block.id);
    const text = textOf(el).replace(/^\/\S*\s?/, "");
    setSlash(null);
    if (type === "today") {
      if (text.trim()) onAddToToday?.(text.trim());
      if (el) {
        el.textContent = text;
        placeCaret(el, "end");
      }
      patch(block.id, { type: "todo", text, checked: false });
      return;
    }
    if (type === "divider") {
      const i = indexOf(block.id);
      const after = { id: newId(), type: "p", text };
      const next = [...blocksRef.current];
      next.splice(i, 1, { id: block.id, type: "divider", text: "" }, after);
      commit(next, { id: after.id, offset: 0 });
      return;
    }
    if (el) {
      el.textContent = text;
      placeCaret(el, "end");
    }
    patch(block.id, { type, text, ...(type === "todo" ? { checked: false } : {}) });
  };

  const slashItems = slash
    ? TYPES.filter((t) => !slash.query || t.label.toLowerCase().includes(slash.query.toLowerCase()) || t.keys.includes(slash.query.toLowerCase()))
    : [];

  const onKeyDown = (e, block) => {
    const el = els.current.get(block.id);
    const i = indexOf(block.id);
    const list = blocksRef.current;

    if (slash && slash.id === block.id && slashItems.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setSlash((s) => ({ ...s, index: (s.index + d + slashItems.length) % slashItems.length }));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        applyType(block, slashItems[Math.min(slash.index, slashItems.length - 1)].type);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlash(null);
        return;
      }
    }

    if (block.type === "divider") {
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        const next = list.filter((b) => b.id !== block.id);
        const target = list[i - 1] || list[i + 1];
        commit(next.length ? next : [{ id: newId(), type: "p", text: "" }], target ? { id: target.id, offset: "end" } : null);
      } else if (e.key === "ArrowUp" && list[i - 1]) {
        e.preventDefault();
        pending.current = { id: list[i - 1].id, offset: "end" };
        setBlocks([...list]);
      } else if ((e.key === "ArrowDown" || e.key === "Enter") && list[i + 1]) {
        e.preventDefault();
        pending.current = { id: list[i + 1].id, offset: 0 };
        setBlocks([...list]);
      }
      return;
    }

    if (e.nativeEvent.isComposing) return;
    const text = textOf(el);
    const off = caretOffset(el);

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (LISTS.has(block.type) && !text) {
        patch(block.id, { type: "p", indent: 0 }, { id: block.id, offset: 0 });
        return;
      }
      const before = text.slice(0, off);
      const after = text.slice(off);
      el.textContent = before;
      const nb = { id: newId(), type: LISTS.has(block.type) ? block.type : "p", text: after, ...(block.indent ? { indent: block.indent } : {}), ...(block.type === "todo" ? { checked: false } : {}) };
      const next = list.map((b) => (b.id === block.id ? { ...b, text: before } : b));
      next.splice(i + 1, 0, nb);
      commit(next, { id: nb.id, offset: 0 });
      return;
    }

    if (e.key === "Backspace" && off === 0 && selectionCollapsed()) {
      if (block.type !== "p") {
        e.preventDefault();
        patch(block.id, { type: "p" }, { id: block.id, offset: 0 });
        return;
      }
      if (block.indent) {
        e.preventDefault();
        patch(block.id, { indent: block.indent - 1 }, { id: block.id, offset: 0 });
        return;
      }
      if (i > 0) {
        e.preventDefault();
        const prev = list[i - 1];
        if (prev.type === "divider") {
          commit(list.filter((b) => b.id !== prev.id), { id: block.id, offset: 0 });
          return;
        }
        const prevEl = els.current.get(prev.id);
        const joinAt = textOf(prevEl).length;
        const merged = textOf(prevEl) + text;
        if (prevEl) prevEl.textContent = merged;
        commit(list.filter((b) => b.id !== block.id).map((b) => (b.id === prev.id ? { ...b, text: merged } : b)), { id: prev.id, offset: joinAt });
      }
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      if (block.type.startsWith("h") || block.type === "callout" || block.type === "quote") return;
      const indent = Math.max(0, Math.min(6, (block.indent || 0) + (e.shiftKey ? -1 : 1)));
      patch(block.id, { indent }, { id: block.id, offset: off });
      return;
    }

    if (e.key === "ArrowUp" && off === 0 && i > 0) {
      e.preventDefault();
      pending.current = { id: list[i - 1].id, offset: "end" };
      setBlocks([...list]);
      return;
    }
    if (e.key === "ArrowDown" && off === text.length && i < list.length - 1) {
      e.preventDefault();
      pending.current = { id: list[i + 1].id, offset: 0 };
      setBlocks([...list]);
    }
  };

  const onInput = (e, block) => {
    const el = e.currentTarget;
    let text = textOf(el);
    if (block.type === "p") {
      if (text === "---") {
        el.textContent = "";
        applyType({ ...block }, "divider");
        return;
      }
      const hit = SHORTCUTS.find(([prefix]) => text.startsWith(prefix));
      if (hit) {
        // Keep the caret where the person was typing (a paste can bring the whole line at once).
        const caret = Math.max(0, caretOffset(el) - hit[0].length);
        text = text.slice(hit[0].length);
        el.textContent = text;
        placeCaret(el, caret);
        setSlash(null);
        patch(block.id, { type: hit[1], text, ...(hit[1] === "todo" ? { checked: false } : {}) });
        return;
      }
    }
    if (text.startsWith("/") && !text.includes(" ")) {
      const r = el.getBoundingClientRect();
      setSlash({ id: block.id, query: text.slice(1), index: 0, above: r.top, below: r.bottom, left: r.left });
    } else if (slash?.id === block.id) {
      setSlash(null);
    }
    commit(blocksRef.current.map((b) => (b.id === block.id ? { ...b, text } : b)));
  };

  const onPaste = (e, block) => {
    const pasted = e.clipboardData.getData("text/plain");
    if (!pasted.includes("\n")) return;
    e.preventDefault();
    const el = els.current.get(block.id);
    const text = textOf(el);
    const off = caretOffset(el);
    const lines = pasted.replace(/\r/g, "").split("\n");
    const first = text.slice(0, off) + lines[0];
    const tail = text.slice(off);
    el.textContent = first;
    const created = lines.slice(1).map((line, k) => {
      let type = "p";
      let t = line;
      const m = line.match(/^\s*(- \[( |x)\] |[-*] |\d+\. |#{1,3} |> )/i);
      if (m) {
        const token = m[1].trim();
        type = token.startsWith("- [") ? "todo" : token === "-" || token === "*" ? "bullet" : /^\d+\.$/.test(token) ? "number" : token === ">" ? "quote" : `h${token.length}`;
        t = line.slice(m[0].length);
      }
      return { id: newId(), type, text: k === lines.length - 2 ? t + tail : t, ...(type === "todo" ? { checked: /\[x\]/i.test(m?.[1] || "") } : {}) };
    });
    const i = indexOf(block.id);
    const next = blocksRef.current.map((b) => (b.id === block.id ? { ...b, text: first } : b));
    next.splice(i + 1, 0, ...created);
    const last = created[created.length - 1];
    commit(next, last ? { id: last.id, offset: last.text.length - tail.length } : null);
  };

  const onToggle = (block) => patch(block.id, { checked: !block.checked });

  // Running numbers for numbered lists.
  let n = 0;
  const numbers = blocks.map((b, i) => {
    if (b.type !== "number") {
      n = 0;
      return 0;
    }
    n = blocks[i - 1]?.type === "number" ? n + 1 : 1;
    return n;
  });

  return (
    <div className="blocks" onClick={(e) => {
      if (e.target === e.currentTarget) {
        const last = blocksRef.current[blocksRef.current.length - 1];
        if (last && last.type === "p" && !last.text) placeCaret(els.current.get(last.id), "end");
        else {
          const nb = { id: newId(), type: "p", text: "" };
          commit([...blocksRef.current, nb], { id: nb.id, offset: 0 });
        }
      }
    }}>
      {blocks.map((b, i) => (
        <Block key={b.id} block={b} number={numbers[i]} register={register} onKeyDown={onKeyDown} onInput={onInput} onPaste={onPaste} onToggle={onToggle} />
      ))}
      {slash && slashItems.length > 0 &&
        createPortal(
          <div
            className="pop slash"
            style={{
              top: slash.below + 4 + (36 + slashItems.length * 34) > window.innerHeight ? Math.max(8, slash.above - (36 + slashItems.length * 34) - 4) : slash.below + 4,
              left: Math.min(slash.left, window.innerWidth - 260),
            }}
            role="listbox"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="pop-label">Turn into</div>
            {slashItems.map((t, i) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.type}
                  type="button"
                  className={cx("pop-item", i === slash.index && "active")}
                  onMouseEnter={() => setSlash((s) => ({ ...s, index: i }))}
                  onClick={() => {
                    const block = blocksRef.current.find((b) => b.id === slash.id);
                    if (block) applyType(block, t.type);
                  }}
                >
                  <Icon size={15} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
