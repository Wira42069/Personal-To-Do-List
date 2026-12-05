// Desktop Clock / Stopwatch Widget settings & live interactive preview inside Keel Settings.
import { useState } from "react";
import { Play, RotateCcw, Square } from "lucide-react";
import { useKeel } from "../store.jsx";
import { Switch } from "./ui.jsx";
import ClockWidget, { DEFAULT_WIDGET_CONFIG } from "./ClockWidget.jsx";

const COLOR_PRESETS = [
  { id: "obsidian-glass", name: "Obsidian Glass", bgColor: "#16161c", textColor: "#f2f2f7", accentColor: "#8b6cef", bgOpacity: 0.78 },
  { id: "midnight-blue", name: "Midnight Blue", bgColor: "#0f172a", textColor: "#e2e8f0", accentColor: "#60a5fa", bgOpacity: 0.82 },
  { id: "warm-ember", name: "Warm Ember", bgColor: "#231d19", textColor: "#f6efe8", accentColor: "#e07a5f", bgOpacity: 0.82 },
  { id: "paper-frost", name: "Paper Frost", bgColor: "#f8fafc", textColor: "#18181b", accentColor: "#0f766e", bgOpacity: 0.84 },
  { id: "emerald-mono", name: "Terminal", bgColor: "#0d1210", textColor: "#d1fae5", accentColor: "#10b981", bgOpacity: 0.86 },
  { id: "ghost", name: "Pure Ghost", bgColor: "#111114", textColor: "#ffffff", accentColor: "#c084fc", bgOpacity: 0.0 },
];

const BACKDROPS = [
  { id: "dark", label: "Dark desktop" },
  { id: "aurora", label: "Gradient" },
  { id: "light", label: "Light desktop" },
];

function SettingRow({ title, desc, children }) {
  return (
    <div className="setting-row">
      <div>
        <div className="title">{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

function SliderRow({ title, desc, value, min, max, step, display, onChange }) {
  return (
    <div className="setting-row">
      <div>
        <div className="title">{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      <div className="row kw-slider-wrap">
        <input
          type="range"
          className="kw-slider"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="kw-slider-val tabular">{display}</span>
      </div>
    </div>
  );
}

export function matchSettingQuery(query, ...parts) {
  const norm = (v) => String(v || "").toLowerCase().replace(/\bcolours?\b/g, "color");
  const q = norm(query).trim();
  if (!q) return true;
  const hay = parts.map(norm).join(" ");
  return q.split(/\s+/).every((word) => hay.includes(word));
}

export default function WidgetSettings({ searchQuery = "" }) {
  const { state, actions, toast } = useKeel();
  const s = state.settings;
  const w = { ...DEFAULT_WIDGET_CONFIG, ...(s.widget || {}) };
  const status = state.widget || { running: false };
  const [backdrop, setBackdrop] = useState("dark");
  const [busy, setBusy] = useState(false);

  const setW = (patch) => actions.updateSettings({ widget: patch });
  const match = (section, title, desc = "", extra = "") => matchSettingQuery(searchQuery, section, title, desc, extra);

  const handleLaunch = async () => {
    setBusy(true);
    const res = await actions.launchWidget();
    setBusy(false);
    if (res?.launched) toast("Desktop widget started.");
    else if (res?.alreadyRunning) toast("Widget is already running.");
  };

  const handleClose = async () => {
    setBusy(true);
    await actions.closeWidget();
    setBusy(false);
    toast("Desktop widget closed.");
  };

  const handleResetPos = async () => {
    await setW({ position: null });
    await actions.widgetCommand("reset-position");
    toast("Widget position reset.");
  };

  const handleResetDefaults = async () => {
    await setW({ ...DEFAULT_WIDGET_CONFIG, stickyEnabled: w.stickyEnabled });
    toast("Widget appearance reset to defaults.");
  };

  const W_SEC = "desktop clock stopwatch widget";
  const showSurface = match(W_SEC, "Surface style", "Floating text gives pure borderless numerals with a hover halo.", "pill card glass floating");
  const showSyncPalette = match(W_SEC, "Match Keel's colour palette", "Turn off to choose custom widget colours and presets.", "color theme custom background text accent");
  const showCustomColors = w.syncPalette === false && match(W_SEC, "Custom colours", "background text accent presets", "color hex picker");
  const showBgOpacity = match(W_SEC, "Background transparency", "0% is fully transparent glass; 100% is a solid surface.", "opacity alpha glass");
  const showOpacity = match(W_SEC, "Widget opacity", "Overall visibility when hovered or active.", "transparency alpha");
  const showIdleDim = match(W_SEC, "Idle dim", "Softly dims the widget when not hovered", "fade opacity transparency");
  const showSize = match(W_SEC, "Size", "Also adjustable anytime by dragging the widget's bottom-right corner.", "scale resize");
  const showRadius = match(W_SEC, "Corner roundness", "radius rounded border");
  const showTypography = match(W_SEC, "Typography", "font sans serif mono");
  const showBorder = match(W_SEC, "Hairline border", "Subtle glass edge around the widget.");
  const showFormat = match(W_SEC, "Time format", "24-hour 12-hour am pm");
  const showSeconds = match(W_SEC, "Show seconds", "clock time");
  const showDate = match(W_SEC, "Show date under clock", "day calendar");
  const showFocusTimer = match(W_SEC, "Show active Focus session", "Mirrors your Deep Focus countdown right on the floating clock.");
  const showHover = match(W_SEC, "Hide controls until hover", "Keeps the widget calm and minimal until you point at it.");
  const showOnTop = match(W_SEC, "Always on top", "pin float overlay");
  const showDefaultMode = match(W_SEC, "Default mode", "Clock Stopwatch");
  const showPreview =
    !searchQuery.trim() ||
    match(W_SEC, "Live preview launch close reset position", "widget clock stopwatch") ||
    showSurface ||
    showSyncPalette ||
    showCustomColors ||
    showBgOpacity ||
    showOpacity ||
    showIdleDim ||
    showSize ||
    showRadius ||
    showTypography ||
    showBorder;

  const hasWidgetRows =
    showPreview ||
    showSurface ||
    showSyncPalette ||
    showCustomColors ||
    showBgOpacity ||
    showOpacity ||
    showIdleDim ||
    showSize ||
    showRadius ||
    showTypography ||
    showBorder ||
    showFormat ||
    showSeconds ||
    showDate ||
    showFocusTimer ||
    showHover ||
    showOnTop ||
    showDefaultMode;

  const S_SEC = "context sticky notes flows";
  const showStickyEnable = match(S_SEC, "Activate context sticky notes", "Opt-in floating notes bound to your active apps, browser tabs, Google Docs, or threads.", "popup widget");
  const showMinimize = match(S_SEC, "When you minimize a note", "Stay minimized Re-pop on revisit", "auto-pop");
  const showSilence = match(S_SEC, "Silence during Deep Focus", "No surface sticky notes will pop up while a Keel Focus session is running.");
  const showHotkeys = match(S_SEC, "Global shortcuts", "Alt+Shift+K Alt+Shift+S Attach toggle note stopwatch hotkey keyboard");
  const hasStickyRows = showStickyEnable || showMinimize || showSilence || showHotkeys;

  if (!hasWidgetRows && !hasStickyRows) return null;

  return (
    <section className="kw-settings-section" aria-label="Desktop Clock Widget settings">
      {hasWidgetRows && (
        <>
          <div className="section-title">
            <span>Desktop clock widget</span>
            <span className={`pill ${status.running ? "ok" : ""}`} style={{ marginLeft: 4 }}>
              <span className="dot" />
              {status.running ? "Running" : "Not running"}
            </span>
          </div>

          {showPreview && (
            <div className="kw-preview-card">
              <div className="kw-preview-top">
                <div className="row" style={{ gap: 6 }}>
                  <span className="small muted">Live preview — hover or click controls to test</span>
                </div>
                <div className="segmented">
                  {BACKDROPS.map((b) => (
                    <button key={b.id} type="button" className={backdrop === b.id ? "on" : ""} onClick={() => setBackdrop(b.id)}>
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={`kw-preview-stage bg-${backdrop}`}>
                <ClockWidget
                  preview
                  config={w}
                  palette={s.palette || "obsidian"}
                  theme={s.theme || "dark"}
                  activeFocus={status.activeFocus}
                  matchedNote={w.stickyEnabled ? { id: "preview", title: "Sample Flow Note" } : null}
                  onToggleSticky={(enabled) => setW({ stickyEnabled: enabled })}
                  onOpenKeel={() => toast("Opens or focuses the main Keel desktop app window.")}
                  onClose={() => toast("Closes the standalone desktop widget app.")}
                  onScaleChange={(scale) => setW({ scale })}
                />
              </div>
              <div className="kw-preview-foot">
                <div className="row wrap">
                  {!status.running ? (
                    <button type="button" className="btn primary small" disabled={busy} onClick={handleLaunch}>
                      <Play size={13} /> Launch widget
                    </button>
                  ) : (
                    <button type="button" className="btn small" disabled={busy} onClick={handleClose}>
                      <Square size={12} /> Close widget
                    </button>
                  )}
                  <button type="button" className="btn small ghost" onClick={handleResetPos}>
                    <RotateCcw size={13} /> Reset position
                  </button>
                  <button type="button" className="btn small ghost" onClick={handleResetDefaults}>
                    Reset style
                  </button>
                </div>
                <span className="small faint">Separate desktop app · changes apply live</span>
              </div>
            </div>
          )}

          {showSurface && (
            <SettingRow title="Surface style" desc="Floating text gives pure borderless numerals with a hover halo.">
              <div className="segmented">
                {[
                  { id: "pill", label: "Frosted pill" },
                  { id: "card", label: "Minimal card" },
                  { id: "floating", label: "Floating text" },
                ].map((opt) => (
                  <button key={opt.id} type="button" className={w.style === opt.id ? "on" : ""} onClick={() => setW({ style: opt.id })}>
                    {opt.label}
                  </button>
                ))}
              </div>
            </SettingRow>
          )}

          {showSyncPalette && (
            <SettingRow title="Match Keel's colour palette" desc="Turn off to choose custom widget colours and presets.">
              <Switch checked={w.syncPalette !== false} onChange={(syncPalette) => setW({ syncPalette })} />
            </SettingRow>
          )}

          {showCustomColors && (
            <div className="setting-row" style={{ display: "block" }}>
              <div className="title" style={{ marginBottom: 8 }}>Custom colours</div>
              <div className="kw-preset-row">
                {COLOR_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="kw-preset-chip"
                    onClick={() => setW({ bgColor: p.bgColor, textColor: p.textColor, accentColor: p.accentColor, bgOpacity: p.bgOpacity })}
                  >
                    <span className="kw-preset-swatch" style={{ background: p.bgColor, borderColor: p.accentColor }}>
                      <i style={{ background: p.textColor }} />
                      <b style={{ background: p.accentColor }} />
                    </span>
                    <span>{p.name}</span>
                  </button>
                ))}
              </div>
              <div className="kw-color-grid">
                <label className="kw-color-pick">
                  <input type="color" value={w.bgColor || "#1a1a22"} onChange={(e) => setW({ bgColor: e.target.value })} />
                  <span>Background</span>
                  <code>{w.bgColor}</code>
                </label>
                <label className="kw-color-pick">
                  <input type="color" value={w.textColor || "#f2f2f6"} onChange={(e) => setW({ textColor: e.target.value })} />
                  <span>Text</span>
                  <code>{w.textColor}</code>
                </label>
                <label className="kw-color-pick">
                  <input type="color" value={w.accentColor || "#8b6cef"} onChange={(e) => setW({ accentColor: e.target.value })} />
                  <span>Accent</span>
                  <code>{w.accentColor}</code>
                </label>
              </div>
            </div>
          )}

          {showBgOpacity && (
            <SliderRow
              title="Background transparency"
              desc="0% is fully transparent glass; 100% is a solid surface."
              value={Math.round((w.bgOpacity ?? 0.78) * 100)}
              min={0}
              max={100}
              step={2}
              display={`${Math.round((w.bgOpacity ?? 0.78) * 100)}%`}
              onChange={(v) => setW({ bgOpacity: v / 100 })}
            />
          )}

          {showOpacity && (
            <SliderRow
              title="Widget opacity"
              desc="Overall visibility when hovered or active."
              value={Math.round((w.opacity ?? 0.96) * 100)}
              min={25}
              max={100}
              step={1}
              display={`${Math.round((w.opacity ?? 0.96) * 100)}%`}
              onChange={(v) => setW({ opacity: v / 100 })}
            />
          )}

          {showIdleDim && (
            <SliderRow
              title="Idle dim"
              desc="Softly dims the widget when not hovered (100% disables dimming)."
              value={Math.round((w.idleOpacity ?? 0.82) * 100)}
              min={20}
              max={100}
              step={2}
              display={`${Math.round((w.idleOpacity ?? 0.82) * 100)}%`}
              onChange={(v) => setW({ idleOpacity: v / 100 })}
            />
          )}

          {showSize && (
            <SliderRow
              title="Size"
              desc="Also adjustable anytime by dragging the widget's bottom-right corner."
              value={Math.round((w.scale ?? 1) * 100)}
              min={65}
              max={180}
              step={5}
              display={`${Math.round((w.scale ?? 1) * 100)}%`}
              onChange={(v) => setW({ scale: v / 100 })}
            />
          )}

          {showRadius && (
            <SliderRow
              title="Corner roundness"
              value={w.radius ?? 20}
              min={0}
              max={32}
              step={2}
              display={`${w.radius ?? 20}px`}
              onChange={(radius) => setW({ radius })}
            />
          )}

          {showTypography && (
            <SettingRow title="Typography">
              <div className="segmented">
                {[
                  { id: "sans", label: "Sans" },
                  { id: "serif", label: "Serif" },
                  { id: "mono", label: "Mono" },
                ].map((f) => (
                  <button key={f.id} type="button" className={w.font === f.id ? "on" : ""} onClick={() => setW({ font: f.id })}>
                    {f.label}
                  </button>
                ))}
              </div>
            </SettingRow>
          )}

          {showBorder && (
            <SettingRow title="Hairline border" desc="Subtle glass edge around the widget.">
              <Switch checked={w.border !== false} onChange={(border) => setW({ border })} />
            </SettingRow>
          )}

          {showFormat && (
            <SettingRow title="Time format">
              <div className="segmented">
                <button type="button" className={w.format24h !== false ? "on" : ""} onClick={() => setW({ format24h: true })}>24-hour</button>
                <button type="button" className={w.format24h === false ? "on" : ""} onClick={() => setW({ format24h: false })}>12-hour</button>
              </div>
            </SettingRow>
          )}

          {showSeconds && (
            <SettingRow title="Show seconds">
              <Switch checked={w.showSeconds !== false} onChange={(showSeconds) => setW({ showSeconds })} />
            </SettingRow>
          )}

          {showDate && (
            <SettingRow title="Show date under clock">
              <Switch checked={Boolean(w.showDate)} onChange={(showDate) => setW({ showDate })} />
            </SettingRow>
          )}

          {showFocusTimer && (
            <SettingRow title="Show active Focus session" desc="Mirrors your Deep Focus countdown right on the floating clock.">
              <Switch checked={w.showFocusTimer !== false} onChange={(showFocusTimer) => setW({ showFocusTimer })} />
            </SettingRow>
          )}

          {showHover && (
            <SettingRow title="Hide controls until hover" desc="Keeps the widget calm and minimal until you point at it.">
              <Switch checked={w.hoverControls !== false} onChange={(hoverControls) => setW({ hoverControls })} />
            </SettingRow>
          )}

          {showOnTop && (
            <SettingRow title="Always on top">
              <Switch checked={w.alwaysOnTop !== false} onChange={(alwaysOnTop) => setW({ alwaysOnTop })} />
            </SettingRow>
          )}

          {showDefaultMode && (
            <SettingRow title="Default mode">
              <div className="segmented">
                <button type="button" className={w.defaultMode !== "stopwatch" ? "on" : ""} onClick={() => setW({ defaultMode: "clock" })}>Clock</button>
                <button type="button" className={w.defaultMode === "stopwatch" ? "on" : ""} onClick={() => setW({ defaultMode: "stopwatch" })}>Stopwatch</button>
              </div>
            </SettingRow>
          )}
        </>
      )}

      {hasStickyRows && (
        <>
          <div className="section-title">Context sticky notes</div>
          {showStickyEnable && (
            <SettingRow
              title="Activate context sticky notes"
              desc="Opt-in floating notes bound to your active apps, browser tabs, Google Docs, or threads. Can also be toggled right on the Clock widget."
            >
              <Switch checked={Boolean(w.stickyEnabled)} onChange={(stickyEnabled) => setW({ stickyEnabled })} />
            </SettingRow>
          )}

          {showMinimize && (
            <SettingRow title="When you minimize a note" desc="Choose whether minimized notes stay tucked into the Clock widget or pop back up next time you visit that window.">
              <div className="segmented">
                <button type="button" className={!w.repopOnRevisit ? "on" : ""} onClick={() => setW({ repopOnRevisit: false })}>Stay minimized</button>
                <button type="button" className={Boolean(w.repopOnRevisit) ? "on" : ""} onClick={() => setW({ repopOnRevisit: true })}>Re-pop on revisit</button>
              </div>
            </SettingRow>
          )}

          {showSilence && (
            <SettingRow title="Silence during Deep Focus" desc="No surface sticky notes will pop up while a Keel Focus session is running.">
              <Switch checked={w.silenceInFocus !== false} onChange={(silenceInFocus) => setW({ silenceInFocus })} />
            </SettingRow>
          )}

          {showHotkeys && (
            <div className="setting-row">
              <div>
                <div className="title">Global shortcuts (while widget is running)</div>
                <div className="desc">Work from any app, browser tab, or document.</div>
              </div>
              <div className="row wrap" style={{ gap: 10 }}>
                <span className="small muted"><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>K</kbd> Attach / toggle note</span>
                <span className="small muted"><kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>S</kbd> Start / pause stopwatch</span>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
