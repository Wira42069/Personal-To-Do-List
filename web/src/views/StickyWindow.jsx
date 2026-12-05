// Standalone floating sticky note window (#/sticky), hosted by the independent desktop widget process.
import { useCallback, useEffect, useState } from "react";
import StickyNote from "../components/StickyNote.jsx";

export default function StickyWindow({ initialId = null }) {
  const [note, setNote] = useState(null);
  const [layeredNotes, setLayeredNotes] = useState([]);
  const [settledToast, setSettledToast] = useState(false);

  const base = (typeof window !== "undefined" && window.keelWidget?.serverUrl) || "";

  useEffect(() => {
    document.documentElement.classList.add("is-transparent-window");
    document.body.classList.add("is-transparent-window");
    return () => {
      document.documentElement.classList.remove("is-transparent-window");
      document.body.classList.remove("is-transparent-window");
    };
  }, []);

  const applyPalette = useCallback((theme, palette) => {
    const mode =
      theme === "system"
        ? window.matchMedia?.("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark"
        : theme === "light"
          ? "light"
          : "dark";
    document.documentElement.setAttribute("data-theme", mode);
    document.documentElement.setAttribute("data-palette", palette || "obsidian");
  }, []);

  // Load initial note if ID passed in route or via Electron host push
  const fetchNote = useCallback(
    async (id) => {
      if (!id) return;
      try {
        const res = await fetch(`${base}/api/context-notes/${id}`, { cache: "no-store" });
        if (res.ok) setNote(await res.json());
      } catch { /* ignore */ }
    },
    [base],
  );

  useEffect(() => {
    if (initialId) fetchNote(initialId);
    // Sync Keel palette
    fetch(`${base}/api/state`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.settings) applyPalette(d.settings.theme, d.settings.palette);
      })
      .catch(() => {});
  }, [initialId, base, fetchNote, applyPalette]);

  useEffect(() => {
    const unsub = window.keelWidget?.onStickyEvent?.((evt) => {
      if (!evt) return;
      if (evt.type === "show-note") {
        setSettledToast(false);
        setNote(evt.note || null);
        setLayeredNotes(Array.isArray(evt.matches) ? evt.matches : evt.note ? [evt.note] : []);
      } else if (evt.type === "theme") {
        applyPalette(evt.theme, evt.palette);
      }
    });
    return () => unsub?.();
  }, [applyPalette]);

  // Keep in sync with edits done in Keel's Today page over SSE
  useEffect(() => {
    let es;
    try {
      es = new EventSource(`${base}/api/events`);
      es.addEventListener("change", (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d.origin === "sticky") return;
          if (d.type === "settings.updated") {
            fetch(`${base}/api/state`, { cache: "no-store" })
              .then((r) => (r.ok ? r.json() : null))
              .then((s) => s?.settings && applyPalette(s.settings.theme, s.settings.palette))
              .catch(() => {});
          } else if (d.type === "contextNote.updated" && note?.id && d.id === note.id) {
            fetchNote(note.id);
          }
        } catch { /* ignore */ }
      });
    } catch { /* ignore */ }
    return () => es?.close();
  }, [base, note?.id, fetchNote, applyPalette]);

  const handleSave = useCallback(
    async (id, patch) => {
      try {
        const res = await fetch(`${base}/api/context-notes/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "X-Keel-Client": "sticky" },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const updated = await res.json();
          setNote(updated);
          setLayeredNotes((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          window.keelWidget?.notifyNoteChanged?.(updated);
        }
      } catch { /* ignore */ }
    },
    [base],
  );

  const handleMinimize = useCallback(
    async (id) => {
      await handleSave(id, { minimized: true });
      window.keelWidget?.hideSticky?.(id, { minimized: true });
    },
    [handleSave],
  );

  const handleSettle = useCallback(
    async (id) => {
      try {
        await fetch(`${base}/api/context-notes/${id}/settle`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Keel-Client": "sticky" },
          body: "{}",
        });
      } catch { /* ignore */ }
      setSettledToast(true);
      setTimeout(() => {
        setSettledToast(false);
        window.keelWidget?.hideSticky?.(id, { settled: true });
      }, 650);
    },
    [base],
  );

  const handleDelete = useCallback(
    async (id) => {
      try {
        await fetch(`${base}/api/context-notes/${id}`, {
          method: "DELETE",
          headers: { "X-Keel-Client": "sticky" },
        });
      } catch { /* ignore */ }
      window.keelWidget?.hideSticky?.(id, { deleted: true });
    },
    [base],
  );

  return (
    <div className="sn-window-stage">
      {settledToast ? (
        <div className="sn-settled-flash">
          <span>Flow settled · +1 momentum</span>
        </div>
      ) : (
        <StickyNote
          note={note}
          layeredNotes={layeredNotes}
          standalone
          onSelectNote={(ln) => setNote(ln)}
          onSave={handleSave}
          onMinimize={handleMinimize}
          onSettle={handleSettle}
          onDelete={handleDelete}
        />
      )}
    </div>
  );
}
