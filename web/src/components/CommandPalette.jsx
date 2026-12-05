import { useMemo, useRef, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen, CalendarDays, Clock, Inbox, Library, ClipboardCopy, ClipboardPaste, Compass, FileText, ListChecks, Moon, PenLine, Play, Plug, RefreshCw, Settings, StickyNote, Sun, Waves, FilePlus,
} from "lucide-react";
import { useKeel } from "../store.jsx";
import { copyText, cx, navigate } from "../lib.js";

export default function CommandPalette() {
  const { state, actions, setUi, toast, today } = useKeel();
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef(null);
  const close = () => setUi({ palette: false });

  const items = useMemo(() => {
    const next = state.tasks.filter((t) => t.date === today && t.status !== "done").sort((a, b) => a.order - b.order)[0];
    const dark = document.documentElement.getAttribute("data-theme") === "dark" || (!document.documentElement.getAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const base = [
      { group: "Do", label: "Write my day", icon: PenLine, run: () => { navigate("/today"); setUi({ composerOpen: Date.now() }); } },
      { group: "Do", label: "Catch an idea", icon: Inbox, hint: "Alt I", run: () => setUi({ quickCapture: true }) },
      { group: "Do", label: "Feeling a pull?", icon: Waves, hint: "Alt G", run: () => setUi({ grounding: {} }) },
      {
        group: "Do",
        label: state.widget?.running ? "Close desktop clock widget" : "Open desktop clock widget",
        icon: Clock,
        run: async () => {
          if (state.widget?.running) {
            await actions.closeWidget();
            toast("Clock widget closed.");
          } else {
            const r = await actions.launchWidget();
            if (r?.launched) toast("Clock widget opened.");
          }
        },
      },
      {
        group: "Do",
        label: state.settings.widget?.stickyEnabled ? "Turn off context sticky notes" : "Turn on context sticky notes",
        icon: StickyNote,
        run: () => actions.updateSettings({ widget: { stickyEnabled: !state.settings.widget?.stickyEnabled } }),
      },
      next && { group: "Do", label: `Focus on "${next.title}"`, icon: Play, run: () => setUi({ focus: { taskId: next.id } }) },
      { group: "Do", label: "New page", icon: FilePlus, run: async () => { const p = await actions.createPage({ title: "" }); if (p) navigate(`/page/${p.id}`); } },
      { group: "Do", label: "Copy my context for an AI chat", icon: ClipboardCopy, run: async () => { const t = await actions.call("get", `/api/context?date=${today}`); if (t && (await copyText(t))) toast("Copied. Paste it into Claude, ChatGPT or Gemini."); } },
      { group: "Do", label: "Paste a plan from an AI chat", icon: ClipboardPaste, run: () => setUi({ importOpen: true }) },
      { group: "Do", label: "Sync everything now", icon: RefreshCw, run: async () => { const r = await actions.call("post", "/api/sync"); if (r) toast("Synced."); } },
      { group: "Do", label: dark ? "Use light theme" : "Use dark theme", icon: dark ? Sun : Moon, run: () => actions.updateSettings({ theme: dark ? "light" : "dark" }) },
      { group: "Go to", label: "Today", icon: Sun, run: () => navigate("/today") },
      { group: "Go to", label: "Inbox", icon: Inbox, run: () => navigate("/inbox") },
      { group: "Go to", label: "Calendar", icon: CalendarDays, run: () => navigate("/calendar") },
      { group: "Go to", label: "Library", icon: Library, run: () => navigate("/library") },
      { group: "Go to", label: "North Star", icon: Compass, run: () => navigate("/north-star") },
      { group: "Go to", label: "All tasks", icon: ListChecks, run: () => navigate("/tasks") },
      { group: "Go to", label: "Journal", icon: BookOpen, run: () => navigate("/journal") },
      { group: "Go to", label: "Connections", icon: Plug, run: () => navigate("/connections") },
      { group: "Go to", label: "Settings", icon: Settings, run: () => navigate("/settings") },
      ...state.pages.map((p) => ({ group: "Pages", label: p.title || "Untitled", emoji: p.icon, icon: FileText, run: () => navigate(`/page/${p.id}`) })),
      ...state.goals.filter((g) => !g.archived).map((g) => ({ group: "North Star", label: g.title, color: g.color, run: () => navigate("/north-star") })),
    ].filter(Boolean);
    const needle = q.toLowerCase().trim();
    if (!needle) return base.filter((i) => i.group !== "North Star");
    const score = (label) => {
      const l = label.toLowerCase();
      if (l.startsWith(needle)) return 3;
      if (l.includes(needle)) return 2;
      let j = 0;
      for (const ch of l) if (ch === needle[j]) j += 1;
      return j === needle.length ? 1 : 0;
    };
    const tasks = state.tasks
      .filter((t) => t.title.toLowerCase().includes(needle))
      .slice(-8)
      .reverse()
      .map((t) => ({ group: "Tasks", label: t.title, icon: ListChecks, sub: t.date || "Someday", run: () => navigate(t.date === today ? "/today" : "/tasks") }));
    return [...base.map((i) => ({ ...i, s: score(i.label) })).filter((i) => i.s > 0).sort((a, b) => b.s - a.s), ...tasks];
  }, [q, state, actions, setUi, toast, today]);

  useEffect(() => setIndex(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(".pop-item.active")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const run = (item) => {
    close();
    item?.run();
  };

  let lastGroup = null;
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands">
        <input
          autoFocus
          value={q}
          placeholder="Search or type a command"
          aria-label="Search or type a command"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(items.length - 1, i + 1));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            }
            if (e.key === "Enter") run(items[index]);
          }}
        />
        <div className="palette-list" ref={listRef} role="listbox">
          {items.map((it, i) => {
            const heading = it.group !== lastGroup ? <div className="pop-label">{it.group}</div> : null;
            lastGroup = it.group;
            const Icon = it.icon;
            return (
              <div key={`${it.group}-${it.label}-${i}`}>
                {heading}
                <button type="button" role="option" aria-selected={i === index} className={cx("pop-item", i === index && "active")} onMouseMove={() => setIndex(i)} onClick={() => run(it)}>
                  {it.color ? <span className="dot" style={{ "--dot": it.color }} /> : it.emoji ? <span>{it.emoji}</span> : Icon ? <Icon size={15} /> : null}
                  <span>{it.label}</span>
                  {(it.hint || it.sub) && <span className="sub">{it.hint || it.sub}</span>}
                </button>
              </div>
            );
          })}
          {!items.length && <div className="pop-label">Nothing matches "{q}".</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
