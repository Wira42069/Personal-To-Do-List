import { BookOpen, CalendarDays, Clock, Compass, FileText, Inbox, Library, Lightbulb, ListChecks, Plug, Plus, Search, Settings, Sun, Waves, X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { Logo } from "./ui.jsx";
import { cx, navigate, timeAgo } from "../lib.js";

const NAV = [
  { to: "today", label: "Today", icon: Sun },
  { to: "inbox", label: "Inbox", icon: Inbox },
  { to: "calendar", label: "Calendar", icon: CalendarDays },
  { to: "think", label: "Thinking Corner", icon: Lightbulb },
  { to: "north-star", label: "North Star", icon: Compass },
  { to: "tasks", label: "All tasks", icon: ListChecks },
  { to: "library", label: "Library", icon: Library },
  { to: "journal", label: "Journal", icon: BookOpen },
];

function PageTree({ pages, parentId, depth, route }) {
  return pages
    .filter((p) => (p.parentId || null) === parentId)
    .sort((a, b) => a.order - b.order)
    .map((p) => (
      <div key={p.id}>
        <a href={`#/page/${p.id}`} className={cx("nav-item", route.name === "page" && route.id === p.id && "on")} style={{ paddingLeft: 10 + depth * 14 }}>
          <span className="page-icon">{p.icon || <FileText size={15} />}</span>
          <span className="label">{p.title || "Untitled"}</span>
        </a>
        <PageTree pages={pages} parentId={p.id} depth={depth + 1} route={route} />
      </div>
    ));
}

export default function Sidebar({ route }) {
  const { state, actions, ui, setUi, toast } = useKeel();
  const integrations = (state.integrations || []).filter((i) => i.enabled && i.id !== "webhooks");
  const failing = integrations.filter((i) => i.lastError);
  const lastSync = integrations.map((i) => i.lastSync).filter(Boolean).sort().pop();
  const syncing = integrations.some((i) => i.running);
  const unsorted = (state.ideas || []).filter((i) => i.horizon === "inbox" && i.status === "open").length;
  const widgetRunning = Boolean(state.widget?.running);

  const openWidget = async () => {
    const res = await actions.launchWidget();
    if (res?.launched) toast("Clock widget opened.");
    setUi({ sidebar: false });
  };

  const stopWidget = async (e) => {
    e.stopPropagation();
    await actions.closeWidget();
    toast("Clock widget closed.");
  };

  const newPage = async () => {
    const p = await actions.createPage({ title: "", blocks: [{ type: "p", text: "" }] });
    if (p) {
      navigate(`/page/${p.id}`);
      setUi({ sidebar: false });
    }
  };

  return (
    <>
      {ui.sidebar && <div className="scrim" onClick={() => setUi({ sidebar: false })} />}
      <nav className={cx("sidebar", ui.sidebar && "open")} aria-label="Keel" onClick={(e) => e.target.closest("a") && setUi({ sidebar: false })}>
        <div className="brand">
          <Logo size={22} />
          <span>Keel</span>
        </div>
        <button type="button" className="nav-item" onClick={() => setUi({ palette: true })}>
          <Search size={16} />
          <span>Search</span>
          <span className="hint">
            <kbd>Ctrl</kbd> <kbd>K</kbd>
          </span>
        </button>
        {NAV.map(({ to, label, icon: Icon }) => (
          <a key={to} href={`#/${to}`} className={cx("nav-item", route.name === to && "on")} aria-current={route.name === to ? "page" : undefined}>
            <Icon size={16} />
            <span>{label}</span>
            {to === "inbox" && unsorted > 0 && <span className="hint count-badge">{unsorted}</span>}
          </a>
        ))}

        <div className="nav-group">
          <span>Pages</span>
          <button type="button" className="icon-btn" aria-label="New page" title="New page" onClick={newPage}>
            <Plus size={15} />
          </button>
        </div>
        <PageTree pages={state.pages} parentId={null} depth={0} route={route} />

        <div className="nav-group">
          <span>Keel</span>
        </div>
        <div className="nav-item-wrap">
          <button
            type="button"
            className="nav-item"
            onClick={openWidget}
            title={widgetRunning ? "Bring the floating Clock / Stopwatch widget to front" : "Open the separate floating Clock / Stopwatch widget"}
          >
            <Clock size={16} />
            <span>Clock widget</span>
            <span className="hint">
              {widgetRunning ? (
                <span className="pill ok" style={{ fontSize: 11.5 }}>
                  <span className="dot" />On
                </span>
              ) : (
                "Open"
              )}
            </span>
          </button>
          {widgetRunning && (
            <button type="button" className="icon-btn nav-item-close" title="Close Clock widget" aria-label="Close Clock widget" onClick={stopWidget}>
              <X size={13} />
            </button>
          )}
        </div>
        <a href="#/connections" className={cx("nav-item", route.name === "connections" && "on")}>
          <Plug size={16} />
          <span>Connections</span>
        </a>
        <a href="#/settings" className={cx("nav-item", route.name === "settings" && "on")}>
          <Settings size={16} />
          <span>Settings</span>
        </a>

        <div className="sidebar-foot">
          <button type="button" className="pull-cta" onClick={() => setUi({ grounding: {}, sidebar: false })}>
            <Waves size={18} />
            <span>
              Feeling a pull?
              <small>A minute to steady yourself (Alt+G)</small>
            </span>
          </button>
          {integrations.length > 0 && (
            <button type="button" className="sync-line" onClick={() => navigate("/connections")} title="Connections">
              <span className={cx("pill", failing.length ? "err" : syncing ? "warn" : "ok")}>
                <span className="dot" />
              </span>
              {failing.length
                ? `${failing.map((f) => f.label).join(", ")} needs attention`
                : syncing
                  ? "Syncing…"
                  : `Synced with ${integrations.map((i) => i.label.split(" ")[0]).join(", ")} ${lastSync ? timeAgo(lastSync) : ""}`}
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
