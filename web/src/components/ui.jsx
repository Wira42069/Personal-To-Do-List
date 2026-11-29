// Small shared building blocks: popover, menu, switch, modal, logo, goal picker.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { cx } from "../lib.js";

export function usePopover() {
  const [anchor, setAnchor] = useState(null);
  const toggle = useCallback((e) => {
    const el = e.currentTarget;
    setAnchor((a) => (a ? null : el));
  }, []);
  const close = useCallback(() => setAnchor(null), []);
  return { anchor, open: Boolean(anchor), toggle, close };
}

export function Popover({ anchor, onClose, children, align = "start", className, focusFirst = true }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor.getBoundingClientRect();
    const el = ref.current;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    setPos({ top, left });
    if (focusFirst) el.querySelector("button, input, [tabindex]")?.focus();
  }, [anchor, align, focusFirst]);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchor?.contains(e.target)) return;
      onClose();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchor?.focus?.();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...(ref.current?.querySelectorAll(".pop-item") || [])];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement);
        const next = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        items[next].focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={ref} className={cx("pop", className)} style={pos} role="menu">
      {children}
    </div>,
    document.body,
  );
}

/** items: [{ label, icon: Icon, onClick, danger, sub }, "sep", { heading }] */
export function Menu({ anchor, onClose, items, align = "end" }) {
  return (
    <Popover anchor={anchor} onClose={onClose} align={align}>
      {items.filter(Boolean).map((it, i) => {
        if (it === "sep") return <div key={i} className="pop-sep" />;
        if (it.heading) return <div key={i} className="pop-label">{it.heading}</div>;
        if (it.render) return <div key={i}>{it.render()}</div>;
        const Icon = it.icon;
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={cx("pop-item", it.danger && "danger", it.active && "active")}
            onClick={() => {
              onClose();
              it.onClick?.();
            }}
          >
            {Icon && <Icon size={15} />}
            <span>{it.label}</span>
            {it.sub && <span className="sub">{it.sub}</span>}
            {it.checked && <Check size={14} className="sub" />}
          </button>
        );
      })}
    </Popover>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden="true" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Modal({ onClose, children, labelledBy }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Logo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" style={{ fill: "var(--logo-bg, #0E4A57)" }} />
      <path d="M10 41h44" stroke="#DCEAEC" strokeWidth="2.5" strokeLinecap="round" opacity=".85" />
      <path d="M32 11l3.2 10.3L45 24.5l-9.8 3.2L32 38l-3.2-10.3L19 24.5l9.8-3.2z" style={{ fill: "var(--logo-star, #E36BA6)" }} />
      <path d="M22 47c3 2.6 6.4 4 10 4s7-1.4 10-4" stroke="#DCEAEC" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity=".6" />
    </svg>
  );
}

/** A 4-point chart star, centred on 0,0. */
export function starPath(r) {
  const k = r * 0.3;
  return `M0,${-r} L${k},${-k} L${r},0 L${k},${k} L0,${r} L${-k},${k} L${-r},0 L${-k},${-k} Z`;
}

export function Field({ label, hint, children }) {
  return (
    <div>
      {label && <label className="field-label">{label}</label>}
      {children}
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}

/** An input that saves on blur or Enter instead of on every keystroke. */
export function LazyInput({ value, onSave, className = "field", multiline = false, ...rest }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  const commit = () => {
    if ((v ?? "") !== (value ?? "")) onSave(v);
  };
  const Tag = multiline ? "textarea" : "input";
  return (
    <Tag
      {...rest}
      className={className}
      value={v}
      onChange={(e) => {
        setV(e.target.value);
        if (multiline) {
          e.target.style.height = "auto";
          e.target.style.height = `${e.target.scrollHeight}px`;
        }
      }}
      ref={(el) => {
        if (el && multiline) {
          el.style.height = "auto";
          el.style.height = `${el.scrollHeight}px`;
        }
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !multiline) e.currentTarget.blur();
        if (e.key === "Escape") {
          setV(value ?? "");
          e.currentTarget.blur();
        }
        rest.onKeyDown?.(e);
      }}
    />
  );
}
