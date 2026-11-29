import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useKeel } from "../store.jsx";
import { cx, dayOf, navigate, plural, prefersReducedMotion } from "../lib.js";

const COMMON_PULLS = ["Scrolling social media", "YouTube", "Gaming", "Snacking", "News", "Checking messages", "Online shopping"];
const STRENGTH = ["", "A whisper", "Noticeable", "Strong", "Very strong", "Overwhelming"];
const BREATHS = 3;

/**
 * "Feeling a pull?": name the urge, ride one wave of breath, remember what you really want and
 * how it will feel, then choose on purpose. Logged without judgment either way.
 */
export default function Grounding() {
  const { state, ui, setUi, actions, today } = useKeel();
  const g = ui.grounding || {};
  const visions = state.goals.filter((x) => x.kind === "vision" && !x.archived);
  const [step, setStep] = useState(g.pull ? 1 : 0);
  const [what, setWhat] = useState(g.text || "");
  const [intensity, setIntensity] = useState(g.pull?.intensity || 3);
  const [pull, setPull] = useState(g.pull || null);
  const [phase, setPhase] = useState("in");
  const [breathsLeft, setBreathsLeft] = useState(BREATHS);
  const timers = useRef([]);
  const inputRef = useRef(null);

  const mapping = useMemo(() => {
    const needle = what.toLowerCase().trim();
    if (!needle) return null;
    return state.temptations.find((t) => needle.includes(t.pull.toLowerCase()) || t.pull.toLowerCase().includes(needle)) || null;
  }, [what, state.temptations]);

  const vision = useMemo(() => {
    if (mapping?.visionId) return state.goals.find((x) => x.id === mapping.visionId) || null;
    if (pull?.visionId) return state.goals.find((x) => x.id === pull.visionId) || null;
    return visions.length ? visions[Math.floor(Date.now() / 3.6e6) % visions.length] : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapping, pull?.visionId, visions.length]);

  const dayTasks = state.tasks.filter((t) => t.date === today && t.status !== "done").sort((a, b) => a.order - b.order);
  const current = dayTasks.find((t) => t.status === "doing") || dayTasks[0] || null;
  const weekPulls = state.pulls.filter((p) => dayOf(p.at, state.settings.dayStartsAt) > addDaysSafe(today, -7));
  const ridden = weekPulls.filter((p) => ["rode", "break", "redirected"].includes(p.outcome)).length;
  const chips = [...new Set([...state.temptations.map((t) => t.pull), ...state.pulls.slice(-20).map((p) => p.text), ...COMMON_PULLS])].slice(0, 9);

  const close = () => setUi({ grounding: null });

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (step === 0) inputRef.current?.focus();
  }, [step]);

  // One breath = 4s in, 6s out, matched by the tide animation.
  useEffect(() => {
    if (step !== 1) return undefined;
    const reduced = prefersReducedMotion();
    let left = BREATHS;
    const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));
    const cycle = () => {
      setPhase("in");
      later(() => {
        setPhase("out");
        later(() => {
          left -= 1;
          setBreathsLeft(left);
          if (left <= 0) setStep(2);
          else cycle();
        }, reduced ? 4000 : 6000);
      }, 4000);
    };
    cycle();
    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, [step]);

  const begin = async () => {
    if (!pull) {
      const p = await actions.logPull({ text: what.trim() || "A pull I couldn't name", intensity, visionId: vision?.id, taskId: current?.id });
      setPull(p);
    }
    setStep(1);
  };

  const choose = async (outcome, after) => {
    if (pull) await actions.updatePull(pull.id, { outcome });
    close();
    after?.();
  };

  const checkIn = (minutes, text) => setUi({ checkIn: { dueAt: Date.now() + minutes * 60_000, text, taskId: current?.id } });

  const progress = (
    <p className="ground-step" aria-label={`Step ${step + 1} of 4`}>
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className={cx(i <= step && "on")} />
      ))}
    </p>
  );

  return createPortal(
    <div className="ground" role="dialog" aria-modal="true" aria-label="Feeling a pull">
      <button className="icon-btn close" aria-label="Close" onClick={close}>
        <X size={18} />
      </button>
      <div className="ground-inner">
        {step === 0 && (
          <>
            {progress}
            <h1>What's pulling at you?</h1>
            <p>Name it. Noticing a pull is most of the work, and nothing has to happen next.</p>
            <input
              ref={inputRef}
              className="field"
              value={what}
              placeholder="One more video, a snack, checking my phone…"
              onChange={(e) => setWhat(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && begin()}
              aria-label="What's pulling at you"
            />
            <div className="chips">
              {chips.map((c) => (
                <button key={c} type="button" className={cx(what === c && "on")} onClick={() => setWhat(c)}>
                  {c}
                </button>
              ))}
            </div>
            <label className="intensity">
              <span>How strong is it?</span>
              <input type="range" min="1" max="5" value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} />
              <span>{STRENGTH[intensity]}</span>
            </label>
            <div className="actions">
              <button type="button" className="btn primary" onClick={begin}>
                Ride it out with me
              </button>
              <button type="button" className="btn ghost" onClick={close}>
                Not now
              </button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            {progress}
            {g.external && pull && <p>{pull.source && pull.source !== "api" ? `${pull.source.replace(/^app:/, "")} noticed` : "Noticed"}: {pull.text}</p>}
            <p className="breath" aria-live="polite">
              {phase === "in" ? "Breathe in" : "Breathe out"}
            </p>
            <p>Urges rise like a wave, crest, and fall away, usually within minutes. You don't have to do anything with this one. Just watch it pass.</p>
            <p className="breath-count">{plural(breathsLeft, "breath")} left</p>
            <div className="actions">
              <button type="button" className="btn ghost" onClick={() => setStep(2)}>
                Skip ahead
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {progress}
            {vision ? (
              <>
                <p>What you really want</p>
                <h1 style={{ fontSize: "clamp(24px, 3.4vw, 32px)" }}>{vision.title}</h1>
                {mapping?.instead && (
                  <p className="instead">
                    Instead of {mapping.pull.toLowerCase()}: {mapping.instead}
                  </p>
                )}
              </>
            ) : (
              <>
                <h1>What would your future self thank you for?</h1>
                <p>You haven't written down your long-term desires yet. Once you do, Keel will show them to you right here.</p>
              </>
            )}
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => setStep(3)} autoFocus>
                Continue
              </button>
              {!vision && (
                <button type="button" className="btn" onClick={() => choose("rode", () => navigate("/north-star"))}>
                  Write them now
                </button>
              )}
            </div>
          </>
        )}

        {step === 3 && (
          <>
            {progress}
            <h1>What now?</h1>
            <p>Any choice is fine when it's made on purpose.</p>
            <div className="choice">
              {current && (
                <button type="button" className="btn primary" autoFocus onClick={() => choose("rode", () => setUi({ focus: { taskId: current.id } }))}>
                  <span>
                    Back to "{current.title}"
                    <small>Start a focus session</small>
                  </span>
                </button>
              )}
              <button type="button" className="btn" onClick={() => choose("break", () => checkIn(5, current ? `Your 5 minutes are up. Ready for "${current.title}"?` : "Your 5 minutes are up."))}>
                <span>
                  Take a real 5-minute break
                  <small>Stand up, drink water, look out a window. Keel will call you back.</small>
                </span>
              </button>
              <button type="button" className="btn" onClick={() => choose("allowed", () => checkIn(10, "Ten minutes are up. How do you feel? Your plan is waiting when you're ready."))}>
                <span>
                  Have it, on purpose, for 10 minutes
                  <small>No guilt. Keel checks in when the time is up.</small>
                </span>
              </button>
            </div>
            <p style={{ marginTop: 22 }}>
              {weekPulls.length ? `You've ridden out ${ridden} of ${plural(weekPulls.length, "pull")} this week.` : "This is the first pull you've logged this week."}
            </p>
          </>
        )}
      </div>
      <div className={cx("tide", step === 1 && "breathing")} aria-hidden="true">
        {/* Each path is twice the visible width and repeats every 1200 units, so drifting by half loops seamlessly. */}
        <svg viewBox="0 0 2400 400" preserveAspectRatio="none">
          <path className="w1" d={wavePath(120, 50)} />
          <path className="w2" d={wavePath(170, 50)} />
        </svg>
      </div>
    </div>,
    document.body,
  );
}

function wavePath(mid, amp) {
  let d = `M0 ${mid} C 200 ${mid - amp}, 400 ${mid - amp}, 600 ${mid}`;
  for (let x = 600; x < 4800; x += 600) d += ` S ${x + 400} ${(x / 600) % 2 ? mid + amp : mid - amp}, ${x + 600} ${mid}`;
  return `${d} V 400 H 0 Z`;
}

function addDaysSafe(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
