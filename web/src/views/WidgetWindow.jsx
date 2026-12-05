// Standalone transparent window host for #/widget (rendered in the independent Electron instance).
// Works completely standalone even when Keel's server is offline by falling back to cached config.
import { useCallback, useEffect, useRef, useState } from "react";
import ClockWidget, { DEFAULT_WIDGET_CONFIG } from "../components/ClockWidget.jsx";
import { deepMerge, storageGet, storageSet } from "../lib.js";

const CACHE_KEY = "keel.widget.cache";

function loadInitial() {
  const fromBridge = typeof window !== "undefined" ? window.keelWidget?.getCachedConfig?.() : null;
  const fromStorage = storageGet(CACHE_KEY, null);
  const src = fromBridge || fromStorage || {};
  return {
    theme: src.theme || "dark",
    palette: src.palette || "obsidian",
    widget: { ...DEFAULT_WIDGET_CONFIG, ...(src.widget || {}) },
  };
}

export default function WidgetWindow() {
  const [bundle, setBundle] = useState(loadInitial);
  const [activeFocus, setActiveFocus] = useState(null);
  const [matchedNote, setMatchedNote] = useState(null);
  const [hasMinimizedNote, setHasMinimizedNote] = useState(false);
  const [activeContextLabel, setActiveContextLabel] = useState("");
  const modeRef = useRef(bundle.widget.defaultMode || "clock");

  // Make the document background truly transparent for Electron per-pixel alpha
  useEffect(() => {
    document.documentElement.classList.add("is-transparent-window");
    document.body.classList.add("is-transparent-window");
    return () => {
      document.documentElement.classList.remove("is-transparent-window");
      document.body.classList.remove("is-transparent-window");
    };
  }, []);

  // Listen to Electron main-process live pushes (matched sticky note, hotkeys, updated config)
  useEffect(() => {
    const unsub = window.keelWidget?.onHostEvent?.((evt) => {
      if (!evt) return;
      if (evt.type === "config" && evt.data) {
        setBundle((prev) => {
          const next = {
            theme: evt.data.theme || prev.theme,
            palette: evt.data.palette || prev.palette,
            widget: deepMerge(prev.widget, evt.data.widget || {}),
          };
          storageSet(CACHE_KEY, next);
          return next;
        });
      } else if (evt.type === "context-match") {
        setMatchedNote(evt.primary || null);
        setHasMinimizedNote(Boolean(evt.minimized));
        setActiveContextLabel(evt.contextLabel || "");
      } else if (evt.type === "focus") {
        setActiveFocus(evt.activeFocus || null);
      } else if (evt.type === "local-action") {
        window.dispatchEvent(new CustomEvent("keel:widget-local", { detail: { action: evt.action } }));
      }
    });
    return () => unsub?.();
  }, []);

  // Also sync directly with Keel server when available (works in browser preview & Electron alike)
  const syncFromServer = useCallback(async () => {
    const base = window.keelWidget?.serverUrl || "";
    try {
      const res = await fetch(`${base}/api/state`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const next = {
        theme: data.settings?.theme || "dark",
        palette: data.settings?.palette || "obsidian",
        widget: { ...DEFAULT_WIDGET_CONFIG, ...(data.settings?.widget || {}) },
      };
      setBundle(next);
      storageSet(CACHE_KEY, next);
      setActiveFocus(data.widget?.activeFocus || null);
    } catch {
      /* offline standalone clock mode — keep using cached settings */
    }
  }, []);

  useEffect(() => {
    syncFromServer();
    const base = window.keelWidget?.serverUrl || "";
    let es;
    let retryTimer;
    const connect = () => {
      try {
        es = new EventSource(`${base}/api/events`);
        es.addEventListener("change", (e) => {
          try {
            const d = JSON.parse(e.data);
            if (d.type === "settings.updated" || d.type === "data.imported") syncFromServer();
          } catch { /* ignore */ }
        });
        es.addEventListener("widget", (e) => {
          try {
            const d = JSON.parse(e.data);
            if (d.kind === "focus") setActiveFocus(d.activeFocus || null);
          } catch { /* ignore */ }
        });
        es.onerror = () => {
          es?.close();
          clearTimeout(retryTimer);
          retryTimer = setTimeout(connect, 5000);
        };
      } catch {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, 5000);
      }
    };
    connect();
    return () => {
      clearTimeout(retryTimer);
      es?.close();
    };
  }, [syncFromServer]);

  const patchWidgetSettings = useCallback(async (patch) => {
    setBundle((prev) => {
      const next = { ...prev, widget: { ...prev.widget, ...patch } };
      storageSet(CACHE_KEY, next);
      return next;
    });
    if (window.keelWidget?.updateWidgetSettings) {
      window.keelWidget.updateWidgetSettings(patch);
      return;
    }
    const base = window.keelWidget?.serverUrl || "";
    try {
      await fetch(`${base}/api/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Keel-Client": "widget" },
        body: JSON.stringify({ widget: patch }),
      });
    } catch {
      /* offline */
    }
  }, []);

  const handleToggleSticky = useCallback(
    (enabled) => {
      patchWidgetSettings({ stickyEnabled: enabled });
      window.keelWidget?.setStickyEnabled?.(enabled);
    },
    [patchWidgetSettings],
  );

  const handleAttachNote = useCallback(() => {
    window.keelWidget?.attachNote?.();
  }, []);

  const handlePeekNote = useCallback((note) => {
    window.keelWidget?.toggleStickyNote?.(note?.id || null);
  }, []);

  const handleOpenKeel = useCallback(() => {
    if (window.keelWidget?.openKeel) {
      window.keelWidget.openKeel();
      return;
    }
    window.open("/#/today", "_blank");
  }, []);

  const handleClose = useCallback(() => {
    if (window.keelWidget?.closeWidget) {
      window.keelWidget.closeWidget();
      return;
    }
    window.close();
  }, []);

  const handleScaleChange = useCallback(
    (scale) => {
      patchWidgetSettings({ scale });
    },
    [patchWidgetSettings],
  );

  const handleModeChange = useCallback((m) => {
    modeRef.current = m;
    window.keelWidget?.reportMode?.(m);
  }, []);

  return (
    <div className="kw-window-stage">
      <ClockWidget
        config={bundle.widget}
        palette={bundle.palette}
        theme={bundle.theme}
        activeFocus={activeFocus}
        matchedNote={matchedNote}
        hasMinimizedNote={hasMinimizedNote}
        activeContextLabel={activeContextLabel}
        onToggleSticky={handleToggleSticky}
        onAttachNote={handleAttachNote}
        onPeekNote={handlePeekNote}
        onOpenKeel={handleOpenKeel}
        onClose={handleClose}
        onScaleChange={handleScaleChange}
        onModeChange={handleModeChange}
      />
    </div>
  );
}
