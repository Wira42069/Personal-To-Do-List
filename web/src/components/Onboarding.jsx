import { useState } from "react";
import { createPortal } from "react-dom";
import { useKeel } from "../store.jsx";
import { cx } from "../lib.js";

const PULLS = ["Scrolling social media", "YouTube", "Gaming", "Snacking", "News", "Checking messages", "Online shopping", "Staying up late"];
const EXAMPLES = [
  { title: "Become a writer who finishes things", feeling: "The quiet pride of holding a finished manuscript" },
  { title: "A strong, rested body", feeling: "Waking up light, steady and ready for the day" },
  { title: "Be close to the people I love", feeling: "Long dinners with no phone on the table" },
];

/** First run: name what you're steering toward and what usually pulls you off course. */
export default function Onboarding() {
  const { state, actions } = useKeel();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(state.settings.name || "");
  const [desires, setDesires] = useState([{ title: "", feeling: "" }, { title: "", feeling: "" }, { title: "", feeling: "" }]);
  const [pulls, setPulls] = useState([]);
  const [custom, setCustom] = useState("");
  const [saving, setSaving] = useState(false);

  const setDesire = (i, patch) => setDesires((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const togglePull = (p) => setPulls((ps) => (ps.includes(p) ? ps.filter((x) => x !== p) : [...ps, p]));

  const finish = async () => {
    setSaving(true);
    const created = [];
    for (const d of desires.filter((x) => x.title.trim())) {
      const g = await actions.createGoal({ kind: "vision", title: d.title.trim(), feeling: d.feeling.trim() });
      if (g) created.push(g);
    }
    const allPulls = [...pulls, ...custom.split(",").map((s) => s.trim()).filter(Boolean)];
    for (const p of allPulls) await actions.createTemptation({ pull: p, visionId: created[0]?.id || null });
    await actions.updateSettings({ name: name.trim(), onboarded: true });
    setSaving(false);
  };
  const skip = () => actions.updateSettings({ onboarded: true });

  return createPortal(
    <div className="onboard" role="dialog" aria-modal="true" aria-label="Welcome to Keel">
      <div className="onboard-inner">
        {step === 0 && (
          <>
            <h1>A keel keeps a boat on course when the wind gusts.</h1>
            <p className="lede">
              Keel is your to-do list with your long-term desires built in. Each day you write what you'll do; Keel ties it to what you really want and keeps that in view when
              short-term pulls get loud.
            </p>
            <label className="field-label" htmlFor="ob-name">
              What should Keel call you?
            </label>
            <input id="ob-name" className="field" style={{ maxWidth: 320 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your first name (optional)" autoFocus />
            <div className="row" style={{ marginTop: 26 }}>
              <button className="btn primary" onClick={() => setStep(1)}>
                Continue
              </button>
              <button className="btn ghost" onClick={skip}>
                Skip setup
              </button>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <h1>What do you want your life to feel like in a few years?</h1>
            <p className="lede">Write up to three long-term desires, and how it will feel when you get there. Keel shows these words back to you when it matters.</p>
            {desires.map((d, i) => (
              <div className="desire" key={i}>
                <input className="plain-input title" value={d.title} placeholder={EXAMPLES[i].title} onChange={(e) => setDesire(i, { title: e.target.value })} aria-label={`Long-term desire ${i + 1}`} />
                <input className="plain-input feeling" value={d.feeling} placeholder={`How it will feel: ${EXAMPLES[i].feeling.toLowerCase()}`} onChange={(e) => setDesire(i, { feeling: e.target.value })} aria-label={`How desire ${i + 1} will feel`} />
              </div>
            ))}
            <div className="row" style={{ marginTop: 22 }}>
              <button className="btn primary" onClick={() => setStep(2)}>
                Continue
              </button>
              <button className="btn ghost" onClick={() => setStep(0)}>
                Back
              </button>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h1>What usually pulls you off course?</h1>
            <p className="lede">Pick any that fit. When one shows up, press Feeling a pull and Keel walks you through a minute of steadying, no judgment.</p>
            <div className="pull-chips">
              {PULLS.map((p) => (
                <button key={p} type="button" className={cx(pulls.includes(p) && "on")} aria-pressed={pulls.includes(p)} onClick={() => togglePull(p)}>
                  {p}
                </button>
              ))}
            </div>
            <label className="field-label" htmlFor="ob-custom">
              Anything else? Separate with commas.
            </label>
            <input id="ob-custom" className="field" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Reddit, one more episode" />
            <div className="row" style={{ marginTop: 26 }}>
              <button className="btn primary" disabled={saving} onClick={finish}>
                {saving ? "Setting up…" : "Start my first day"}
              </button>
              <button className="btn ghost" onClick={() => setStep(1)}>
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
