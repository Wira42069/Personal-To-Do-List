// Floating Clock / Stopwatch desktop widget — rendered both inside the standalone Electron
// window (#/widget) and as a live interactive preview inside Keel Settings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock, Compass, Pause, Play, Plus, RotateCcw, StickyNote, Timer, X } from "lucide-react";

export const DEFAULT_WIDGET_CONFIG = {
  style: "pill", // "pill" | "card" | "floating"
  syncPalette: true,
  bgColor: "#1a1a22",
  textColor: "#f2f2f6",
  accentColor: "#8b6cef",
  bgOpacity: 0.78,
  opacity: 0.96,
  idleOpacity: 0.82,
  border: true,
  radius: 20,
  blur: true,
  scale: 1.0,
  font: "sans", // "sans" | "serif" | "mono"
  format24h: true,
  showSeconds: true,
  showDate: false,
  showFocusTimer: true,
  defaultMode: "clock",
  alwaysOnTop: true,
  hoverControls: true,
  position: null,
  stickyEnabled: false,
  repopOnRevisit: false,
  silenceInFocus: true,
  hotkeyAttach: "Alt+Shift+K",
  hotkeyStopwatch: "Alt+Shift+S",
};

const PALETTE_TOKENS = {
  obsidian: {
    dark: { bg: "#1b1b20", text: "#ebebef", accent: "#8b6cef" },
    light: { bg: "#ffffff", text: "#1e1e24", accent: "#7852ee" },
  },
  gemini: {
    dark: { bg: "#17191d", text: "#e6eaf2", accent: "#a8c7fa" },
    light: { bg: "#ffffff", text: "#1f1f1f", accent: "#0b57d0" },
  },
  claude: {
    dark: { bg: "#242320", text: "#f5f4ef", accent: "#d97757" },
    light: { bg: "#faf9f5", text: "#1a1918", accent: "#c96442" },
  },
  chatgpt: {
    dark: { bg: "#1c1c1c", text: "#ececec", accent: "#10a37f" },
    light: { bg: "#ffffff", text: "#0d0d0d", accent: "#10a37f" },
  },
  sea: {
    dark: { bg: "#112026", text: "#dce6e8", accent: "#6fb8c4" },
    light: { bg: "#f6f7f5", text: "#1c2830", accent: "#0e4a57" },
  },
};

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return { r: 26, g: 26, b: 34 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function isLightHex(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, Number(alpha) || 0));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function resolveThemeMode(mode) {
  if (mode === "light") return "light";
  if (mode === "system" && typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) return "light";
  return "dark";
}

function pad2(n) {
  return String(Math.floor(Math.max(0, n))).padStart(2, "0");
}

function formatClock(date, { format24h, showSeconds }) {
  let h = date.getHours();
  const suffix = format24h ? "" : h >= 12 ? "PM" : "AM";
  if (!format24h) h = h % 12 || 12;
  const main = `${format24h ? pad2(h) : h}:${pad2(date.getMinutes())}`;
  const sec = showSeconds ? `:${pad2(date.getSeconds())}` : "";
  return { main, sec, suffix };
}

function formatStopwatch(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const tenth = Math.floor((ms % 1000) / 100);
  if (h > 0) return { main: `${pad2(h)}:${pad2(m)}:${pad2(s)}`, sec: "", suffix: "" };
  return { main: `${pad2(m)}:${pad2(s)}`, sec: `.${tenth}`, suffix: "" };
}

function formatFocusRemaining(focus, nowMs) {
  if (!focus?.startedAt) return "";
  const ref = focus.pausedAt ? new Date(focus.pausedAt).getTime() : nowMs;
  const elapsed = Math.max(0, (ref - new Date(focus.startedAt).getTime() - (focus.pausedMs || 0)) / 1000);
  const target = Number(focus.targetSec) || 1500;
  const rem = target - elapsed;
  const abs = Math.abs(Math.floor(rem));
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return rem >= 0 ? `${pad2(m)}:${pad2(s)}` : `+${pad2(m)}:${pad2(s)}`;
}

export default function ClockWidget({
  config: rawConfig,
  palette = "obsidian",
  theme = "dark",
  preview = false,
  activeFocus = null,
  matchedNote = null,
  hasMinimizedNote = false,
  activeContextLabel = "",
  onToggleSticky,
  onAttachNote,
  onPeekNote,
  onOpenKeel,
  onClose,
  onScaleChange,
  onModeChange,
}) {
  const cfg = useMemo(() => ({ ...DEFAULT_WIDGET_CONFIG, ...(rawConfig || {}) }), [rawConfig]);
  const [mode, setMode] = useState(cfg.defaultMode === "stopwatch" ? "stopwatch" : "clock");
  const [hovered, setHovered] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // Stopwatch state
  const [swRunning, setSwRunning] = useState(false);
  const [swElapsed, setSwElapsed] = useState(0);
  const swBaseRef = useRef(0);
  const swStartRef = useRef(0);

  // Drag & resize refs (for standalone Electron mode)
  const shellRef = useRef(null);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const [liveScale, setLiveScale] = useState(null);

  // Keep default mode synced when changed in Settings if stopwatch isn't actively running
  useEffect(() => {
    if (!swRunning && swElapsed === 0 && cfg.defaultMode) {
      setMode(cfg.defaultMode === "stopwatch" ? "stopwatch" : "clock");
    }
  }, [cfg.defaultMode, swRunning, swElapsed]);

  // Clock / focus tick
  useEffect(() => {
    if (mode !== "clock" && !activeFocus) return undefined;
    const ms = cfg.showSeconds || activeFocus ? 250 : 1000;
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [mode, cfg.showSeconds, activeFocus]);

  // Stopwatch smooth tick
  useEffect(() => {
    if (!swRunning) return undefined;
    const id = setInterval(() => {
      setSwElapsed(swBaseRef.current + (Date.now() - swStartRef.current));
    }, 50);
    return () => clearInterval(id);
  }, [swRunning]);

  const toggleStopwatch = useCallback(() => {
    if (swRunning) {
      const total = swBaseRef.current + (Date.now() - swStartRef.current);
      swBaseRef.current = total;
      setSwElapsed(total);
      setSwRunning(false);
    } else {
      swStartRef.current = Date.now();
      setSwRunning(true);
    }
  }, [swRunning]);

  const resetStopwatch = useCallback(() => {
    setSwRunning(false);
    swBaseRef.current = 0;
    setSwElapsed(0);
  }, []);

  const switchMode = useCallback(() => {
    const next = mode === "clock" ? "stopwatch" : "clock";
    setMode(next);
    onModeChange?.(next);
  }, [mode, onModeChange]);

  // Listen for Electron global stopwatch toggle hotkey (Alt+Shift+S)
  useEffect(() => {
    if (preview) return undefined;
    const handler = (e) => {
      const action = e.detail?.action;
      if (action === "toggle-stopwatch") {
        setMode("stopwatch");
        toggleStopwatch();
      } else if (action === "switch-mode") {
        switchMode();
      }
    };
    window.addEventListener("keel:widget-local", handler);
    return () => window.removeEventListener("keel:widget-local", handler);
  }, [preview, toggleStopwatch, switchMode]);

  // Fit standalone Electron window cleanly to rendered widget bounds (including shadow gutter)
  useEffect(() => {
    if (preview || !window.keelWidget?.fitBounds || !shellRef.current) return undefined;
    let raf = 0;
    const report = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!shellRef.current) return;
        const rect = shellRef.current.getBoundingClientRect();
        window.keelWidget.fitBounds(Math.ceil(rect.width) + 28, Math.ceil(rect.height) + 28);
      });
    };
    const ro = new ResizeObserver(report);
    ro.observe(shellRef.current);
    report();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [preview, mode, cfg.style, cfg.scale, cfg.showDate, cfg.showSeconds, cfg.font, cfg.radius, activeFocus, liveScale, cfg.stickyEnabled]);

  // Native smooth dragging in Electron (preserves CSS :hover and right-click menus!)
  const onPointerDownSurface = (e) => {
    if (preview || e.button !== 0) return;
    if (e.target.closest("button, a, input, [data-no-drag='true']")) return;
    if (!window.keelWidget?.startDrag) return;
    e.preventDefault();
    dragRef.current = { x: e.screenX, y: e.screenY };
    window.keelWidget.startDrag(e.screenX, e.screenY);
    const onMove = (ev) => {
      if (!dragRef.current) return;
      window.keelWidget.dragMove(ev.screenX, ev.screenY);
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.keelWidget.endDrag();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Drag corner handle to scale widget smoothly
  const onStartResize = (e) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startScale = liveScale ?? cfg.scale ?? 1;
    resizeRef.current = { startX, startScale, current: startScale };
    const onMove = (ev) => {
      if (!resizeRef.current) return;
      const dx = ev.clientX - resizeRef.current.startX;
      const next = Math.round(Math.max(0.65, Math.min(1.8, resizeRef.current.startScale + dx / 180)) * 20) / 20;
      resizeRef.current.current = next;
      setLiveScale(next);
    };
    const onUp = () => {
      const finalScale = resizeRef.current?.current;
      resizeRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setLiveScale(null);
      if (finalScale !== undefined && finalScale !== cfg.scale) onScaleChange?.(finalScale);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Resolve active visual palette
  const resolvedMode = resolveThemeMode(theme);
  const pal = PALETTE_TOKENS[palette]?.[resolvedMode] || PALETTE_TOKENS.obsidian.dark;
  const bgHex = cfg.syncPalette ? pal.bg : cfg.bgColor || "#1a1a22";
  const textHex = cfg.syncPalette ? pal.text : cfg.textColor || "#f2f2f6";
  const accentHex = cfg.syncPalette ? pal.accent : cfg.accentColor || "#8b6cef";
  const lightSurface = isLightHex(bgHex);

  const isFloating = cfg.style === "floating";
  const effectiveScale = liveScale ?? cfg.scale ?? 1;
  const effectiveBgAlpha = isFloating ? (hovered ? Math.max(0.28, cfg.bgOpacity * 0.45) : 0) : cfg.bgOpacity;
  const effectiveOpacity = hovered ? cfg.opacity : Math.min(cfg.opacity, cfg.idleOpacity ?? cfg.opacity);
  const controlsVisible = !cfg.hoverControls || hovered || swRunning || Boolean(resizeRef.current);

  const fontStack =
    cfg.font === "serif"
      ? '"Newsreader Variable", Georgia, serif'
      : cfg.font === "mono"
        ? 'ui-monospace, "Cascadia Code", "JetBrains Mono", Consolas, monospace'
        : '"Instrument Sans Variable", "Segoe UI", system-ui, sans-serif';

  const display = mode === "clock" ? formatClock(now, cfg) : formatStopwatch(swElapsed);
  const dateLabel = useMemo(
    () => now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [now.toDateString()],
  );
  const focusRem = cfg.showFocusTimer && activeFocus ? formatFocusRemaining(activeFocus, now.getTime()) : "";

  const borderColor = lightSurface ? "rgba(0, 0, 0, 0.11)" : "rgba(255, 255, 255, 0.13)";
  const chipBg = lightSurface ? "rgba(0, 0, 0, 0.065)" : "rgba(255, 255, 255, 0.09)";
  const chipHover = lightSurface ? "rgba(0, 0, 0, 0.12)" : "rgba(255, 255, 255, 0.16)";
  const shadow =
    isFloating && !hovered
      ? "none"
      : lightSurface
        ? "0 6px 24px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.08)"
        : "0 10px 30px rgba(0, 0, 0, 0.42), 0 1px 2px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.09)";

  const shellStyle = {
    "--kw-bg": rgba(bgHex, effectiveBgAlpha),
    "--kw-text": textHex,
    "--kw-muted": rgba(textHex, 0.62),
    "--kw-accent": accentHex,
    "--kw-accent-soft": rgba(accentHex, 0.2),
    "--kw-border": cfg.border && (!isFloating || hovered) ? borderColor : "transparent",
    "--kw-chip": chipBg,
    "--kw-chip-hover": chipHover,
    "--kw-radius": `${cfg.style === "pill" ? Math.max(16, cfg.radius) : cfg.radius}px`,
    "--kw-font": fontStack,
    "--kw-scale": effectiveScale,
    "--kw-opacity": effectiveOpacity,
    "--kw-shadow": shadow,
    "--kw-text-shadow": isFloating ? (lightSurface ? "0 1px 10px rgba(255,255,255,0.65)" : "0 2px 14px rgba(0,0,0,0.65)") : "none",
  };

  return (
    <div
      ref={shellRef}
      className={`kw-shell kw-style-${cfg.style} ${hovered ? "is-hovered" : ""} ${controlsVisible ? "controls-on" : ""} ${cfg.blur && !isFloating ? "is-blur" : ""}`}
      style={shellStyle}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onMouseDown={onPointerDownSurface}
      onContextMenu={(e) => {
        if (!preview && window.keelWidget?.openContextMenu) {
          e.preventDefault();
          window.keelWidget.openContextMenu({ mode, stickyEnabled: cfg.stickyEnabled, hasNote: Boolean(matchedNote) });
        }
      }}
    >
      {/* Top hover chrome bar */}
      <div className="kw-bar" data-no-drag="true">
        <button
          type="button"
          className="kw-icon-btn"
          title={mode === "clock" ? "Switch to Stopwatch" : "Switch to Clock"}
          aria-label={mode === "clock" ? "Switch to Stopwatch" : "Switch to Clock"}
          onClick={switchMode}
        >
          {mode === "clock" ? <Timer size={12} /> : <Clock size={12} />}
          <span className="kw-btn-label">{mode === "clock" ? "Stopwatch" : "Clock"}</span>
        </button>

        <span className="kw-bar-spacer" />

        <button
          type="button"
          className={`kw-icon-btn ${cfg.stickyEnabled ? "is-active" : ""}`}
          title={
            cfg.stickyEnabled
              ? matchedNote
                ? `Sticky notes on — click to ${hasMinimizedNote ? "show" : "toggle"} "${matchedNote.title}"`
                : "Sticky notes active — click to turn off"
              : "Activate context sticky notes"
          }
          aria-label="Sticky notes"
          onClick={() => {
            if (cfg.stickyEnabled && matchedNote && onPeekNote) onPeekNote(matchedNote);
            else onToggleSticky?.(!cfg.stickyEnabled);
          }}
        >
          <StickyNote size={12} />
          {cfg.stickyEnabled && (matchedNote || hasMinimizedNote) && <span className="kw-note-dot" />}
        </button>

        {cfg.stickyEnabled && (
          <button
            type="button"
            className="kw-icon-btn"
            title={activeContextLabel ? `Attach sticky note to ${activeContextLabel} (${cfg.hotkeyAttach || "Alt+Shift+K"})` : "Attach sticky note here"}
            aria-label="Attach sticky note"
            onClick={() => onAttachNote?.()}
          >
            <Plus size={12} />
          </button>
        )}

        <button
          type="button"
          className="kw-icon-btn"
          title="Open Keel desktop app"
          aria-label="Open Keel"
          onClick={() => onOpenKeel?.()}
        >
          <Compass size={12} />
          <span className="kw-btn-label">Keel</span>
        </button>

        <button
          type="button"
          className="kw-icon-btn kw-close"
          title="Close widget"
          aria-label="Close widget"
          onClick={() => onClose?.()}
        >
          <X size={12} />
        </button>
      </div>

      {/* Main timepiece face */}
      <div className="kw-face">
        <div className="kw-time-row">
          {mode === "stopwatch" && swRunning && <span className="kw-pulse-dot" aria-hidden="true" />}
          {mode === "clock" && cfg.stickyEnabled && (matchedNote || hasMinimizedNote) && !hovered && (
            <button
              type="button"
              className="kw-idle-note-dot"
              data-no-drag="true"
              title={`Note ready: ${matchedNote?.title || "Sticky note"}`}
              onClick={() => onPeekNote?.(matchedNote)}
            />
          )}
          <span className="kw-digits">{display.main}</span>
          {display.sec && <span className="kw-sec">{display.sec}</span>}
          {display.suffix && <span className="kw-ampm">{display.suffix}</span>}
        </div>

        {mode === "clock" && cfg.showDate && <div className="kw-date">{dateLabel}</div>}

        {focusRem && (
          <div className="kw-focus-pill" title={`Deep Focus: ${activeFocus.title}`}>
            <span className="kw-focus-dot" style={{ background: activeFocus.visionColor || accentHex }} />
            <span className="kw-focus-title">{activeFocus.title}</span>
            <span className="kw-focus-time">{focusRem}</span>
          </div>
        )}

        {/* Stopwatch tactile controls */}
        {mode === "stopwatch" && (
          <div className="kw-sw-controls" data-no-drag="true">
            <button type="button" className={`kw-sw-btn ${swRunning ? "is-running" : "is-primary"}`} onClick={toggleStopwatch}>
              {swRunning ? <Pause size={11} /> : <Play size={11} />}
              <span>{swRunning ? "Pause" : swElapsed > 0 ? "Resume" : "Start"}</span>
            </button>
            <button type="button" className="kw-sw-btn" onClick={resetStopwatch} disabled={!swRunning && swElapsed === 0} aria-label="Reset stopwatch">
              <RotateCcw size={11} />
              <span>Reset</span>
            </button>
          </div>
        )}
      </div>

      {/* Subtle corner scale handle (visible on hover) */}
      <div
        className="kw-resize-grip"
        data-no-drag="true"
        title="Drag horizontally to resize"
        onMouseDown={onStartResize}
      />
    </div>
  );
}
