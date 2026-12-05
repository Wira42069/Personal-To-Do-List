import { useEffect } from "react";
import { Clock, Menu as MenuIcon, Search, Waves } from "lucide-react";
import { useKeel } from "./store.jsx";
import Sidebar from "./components/Sidebar.jsx";
import Grounding from "./components/Grounding.jsx";
import Focus from "./components/Focus.jsx";
import CommandPalette from "./components/CommandPalette.jsx";
import Onboarding from "./components/Onboarding.jsx";
import { ImportDialog, Reminders, Toasts } from "./components/Overlays.jsx";
import { Logo } from "./components/ui.jsx";
import Today from "./views/Today.jsx";
import NorthStar from "./views/NorthStar.jsx";
import Tasks from "./views/Tasks.jsx";
import Journal from "./views/Journal.jsx";
import PageView from "./views/PageView.jsx";
import Connections from "./views/Connections.jsx";
import Settings from "./views/Settings.jsx";
import ThinkingCorner from "./views/ThinkingCorner.jsx";
import Inbox, { CaptureBox } from "./views/Inbox.jsx";
import Calendar from "./views/Calendar.jsx";
import Library from "./views/Library.jsx";
import WidgetWindow from "./views/WidgetWindow.jsx";
import StickyWindow from "./views/StickyWindow.jsx";
import { Modal } from "./components/ui.jsx";
import { navigate, storageGet, useNow, useRoute } from "./lib.js";

const TITLES = { today: "Today", inbox: "Inbox", calendar: "Calendar", library: "Library", think: "Thinking Corner", "north-star": "North Star", tasks: "All tasks", journal: "Journal", connections: "Connections", settings: "Settings" };

export default function App() {
  const route = useRoute();

  // Standalone desktop widget and context sticky note windows run outside the main Keel shell
  // and render immediately even if Keel's server is offline (using cached settings).
  if (route.name === "widget") return <WidgetWindow />;
  if (route.name === "sticky") return <StickyWindow initialId={route.id} />;

  return <MainApp route={route} />;
}

function MainApp({ route }) {
  const { state, loadError, connected, actions, ui, setUi, toast } = useKeel();
  useNow(60_000);

  // Palette and light/dark mode from settings (also cached for the pre-paint script in theme.js).
  useEffect(() => {
    if (!state) return undefined;
    const mode = state.settings.theme || "dark";
    const palette = state.settings.palette || "obsidian";
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = mode === "system" ? (media.matches ? "dark" : "light") : mode === "light" ? "light" : "dark";
      root.setAttribute("data-theme", resolved);
      root.setAttribute("data-palette", palette);
    };
    apply();
    try {
      localStorage.setItem("keel.theme", mode);
      localStorage.setItem("keel.palette", palette);
    } catch {
      /* private mode */
    }
    if (mode !== "system") return undefined;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [state?.settings.theme, state?.settings.palette]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resume a focus session that was running before a reload.
  useEffect(() => {
    if (!state) return;
    const f = storageGet("keel.focus", null);
    if (f?.taskId && state.tasks.some((t) => t.id === f.taskId)) setUi({ focus: { taskId: f.taskId } });
  }, [Boolean(state)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setUi((u) => ({ palette: !u.palette }));
      } else if (e.altKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        setUi({ grounding: {} });
      } else if (e.altKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setUi({ quickCapture: true });
      } else if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        navigate("/today");
        setUi({ composerOpen: Date.now() });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setUi]);

  useEffect(() => {
    const page = route.name === "page" ? state?.pages.find((p) => p.id === route.id)?.title || "Page" : TITLES[route.name] || "Today";
    document.title = `${page} · Keel`;
  }, [route.name, route.id, state?.pages]); // eslint-disable-line react-hooks/exhaustive-deps

  // Each view starts at the top, like a new page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.name, route.name === "think" ? null : route.id]);

  if (!state) {
    return (
      <div className="page" style={{ paddingTop: "18vh" }}>
        <Logo size={36} />
        {loadError ? (
          <>
            <h1 className="page-title" style={{ marginTop: 18 }}>Keel isn't answering</h1>
            <p className="page-sub">Start it with npm start (or double-click Start Keel.cmd), then refresh this page. Details: {loadError}</p>
          </>
        ) : (
          <p className="muted" style={{ marginTop: 18 }}>Opening Keel…</p>
        )}
      </div>
    );
  }

  let view;
  switch (route.name) {
    case "north-star":
      view = <NorthStar />;
      break;
    case "inbox":
      view = <Inbox />;
      break;
    case "calendar":
      view = <Calendar />;
      break;
    case "library":
      view = <Library />;
      break;
    case "think":
      view = <ThinkingCorner id={route.id} />;
      break;
    case "tasks":
      view = <Tasks />;
      break;
    case "journal":
      view = <Journal />;
      break;
    case "page":
      view = <PageView id={route.id} />;
      break;
    case "connections":
      view = <Connections />;
      break;
    case "settings":
      view = <Settings />;
      break;
    default:
      view = <Today />;
  }

  return (
    <div className="app">
      <Sidebar route={route} />
      <main className="main" id="main">
        <div className="topbar">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setUi({ sidebar: true })}>
            <MenuIcon size={18} />
          </button>
          <Logo size={20} />
          <span className="name">Keel</span>
          <span className="spacer" />
          <button
            className={`icon-btn ${state.widget?.running ? "on" : ""}`}
            aria-label="Open Clock widget"
            title={state.widget?.running ? "Clock widget is running" : "Open Clock widget"}
            onClick={async () => {
              const r = await actions.launchWidget();
              if (r?.launched) toast("Clock widget opened.");
            }}
          >
            <Clock size={18} />
          </button>
          <button className="icon-btn" aria-label="Search" onClick={() => setUi({ palette: true })}>
            <Search size={18} />
          </button>
          <button className="icon-btn" aria-label="Feeling a pull?" onClick={() => setUi({ grounding: {} })}>
            <Waves size={18} />
          </button>
        </div>
        {view}
      </main>
      {!connected && <div className="offline" role="status">Lost touch with Keel. Retrying…</div>}
      {ui.focus && <Focus key={ui.focus.taskId} />}
      {ui.grounding && <Grounding key={ui.grounding.pull?.id || "manual"} />}
      {ui.palette && <CommandPalette />}
      {ui.importOpen && <ImportDialog />}
      {ui.quickCapture && <QuickCapture onClose={() => setUi({ quickCapture: false })} />}
      {!state.settings.onboarded && <Onboarding />}
      <Reminders />
      <Toasts />
    </div>
  );
}

/** Alt+I from anywhere: catch an idea into the inbox without leaving what you're doing. */
function QuickCapture({ onClose }) {
  return (
    <Modal onClose={onClose} labelledBy="qc-title">
      <h2 id="qc-title" className="composer-label">Catch it</h2>
      <p className="small muted" style={{ marginTop: 0 }}>It goes to your inbox. Sort it later.</p>
      <CaptureBox autoFocus onDone={onClose} />
    </Modal>
  );
}
