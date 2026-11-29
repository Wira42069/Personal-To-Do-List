// Toasts, the reminder engine, and the "paste a plan from an AI chat" dialog.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useKeel } from "../store.jsx";
import { Modal } from "./ui.jsx";
import { navigate, notify, plural, storageGet, storageSet } from "../lib.js";

export function Toasts() {
  const { toasts, dismissToast } = useKeel();
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone === "error" ? "error" : ""}`}>
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                dismissToast(t.id);
                t.action.run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

const hhmm = () => new Date().toTimeString().slice(0, 5);

/** Gentle reminders of what you really want, a welcome-back nudge, the evening prompt, and check-ins. */
export function Reminders() {
  const { state, ui, setUi, toast, today } = useKeel();
  const r = state.settings.reminders;

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        storageSet("keel.hiddenAt", Date.now());
        return;
      }
      const at = storageGet("keel.hiddenAt", 0);
      storageSet("keel.hiddenAt", 0);
      if (r.returnNudge && at && Date.now() - at > r.returnAfterMin * 60_000) {
        setUi({ welcomeBack: { awayMin: Math.round((Date.now() - at) / 60_000) } });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [r.returnNudge, r.returnAfterMin, setUi]);

  useEffect(() => {
    const check = () => {
      const k = `keel.reflectNudge.${today}`;
      if (hhmm() < state.settings.reflection.time || storageGet(k, false) || state.days[today]?.reflectedAt) return;
      storageSet(k, true);
      notify("Time to close the day", "A few lines in Keel will do.");
      toast("Time to close the day. A few lines will do.", {
        duration: 15_000,
        action: {
          label: "Reflect",
          run: () => {
            navigate("/today");
            setTimeout(() => document.getElementById("reflection")?.scrollIntoView({ behavior: "smooth" }), 150);
          },
        },
      });
    };
    check();
    const t = setInterval(check, 60_000);
    return () => clearInterval(t);
  }, [today, state.settings.reflection.time, state.days, toast]);

  useEffect(() => {
    if (!ui.checkIn) return undefined;
    const { dueAt, text, taskId } = ui.checkIn;
    const t = setTimeout(() => {
      setUi({ checkIn: null });
      notify("Keel check-in", text);
      toast(text, { duration: 30_000, action: taskId ? { label: "Back to it", run: () => setUi({ focus: { taskId } }) } : undefined });
    }, Math.max(0, dueAt - Date.now()));
    return () => clearTimeout(t);
  }, [ui.checkIn, setUi, toast]);

  return null;
}

export function ImportDialog() {
  const { actions, setUi, toast, today } = useKeel();
  const [text, setText] = useState("");
  const close = () => setUi({ importOpen: false });
  const submit = async () => {
    const tasks = await actions.importFromAi(text, today);
    if (tasks) {
      toast(`Added ${plural(tasks.length, "task")} to today.`);
      close();
    }
  };
  return (
    <Modal onClose={close} labelledBy="import-title">
      <h2 id="import-title">Paste a plan from an AI chat</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Paste the reply from Claude, ChatGPT or Gemini. Keel picks out the list items, with any lengths, times and days.
      </p>
      <textarea className="textarea" rows={9} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={"- [ ] Outline the talk 45m\n- [ ] Email Dana about Friday\n- [ ] Walk at 5pm"} />
      <div className="modal-actions">
        <button className="btn ghost" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={!text.trim()} onClick={submit}>
          Add tasks
        </button>
      </div>
    </Modal>
  );
}
