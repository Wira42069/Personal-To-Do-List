// App-wide state: the data from the Keel server, optimistic actions, live updates, and UI overlays.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createApi } from "./api.js";
import { dayOf, deepMerge, notify, storageSet } from "./lib.js";

const Ctx = createContext(null);
export const useKeel = () => useContext(Ctx);

export function KeelProvider({ children }) {
  const clientId = useMemo(() => `ui:${Math.random().toString(36).slice(2, 10)}`, []);
  const api = useMemo(() => createApi(clientId), [clientId]);
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [connected, setConnected] = useState(true);
  const [ui, setUiState] = useState({ grounding: null, focus: null, palette: false, importOpen: false, welcomeBack: null, sidebar: false });
  const [toasts, setToasts] = useState([]);
  const refreshTimer = useRef(null);
  const integrationsTimer = useRef(null);
  const wasDisconnected = useRef(false);

  const setUi = useCallback((patch) => setUiState((u) => ({ ...u, ...(typeof patch === "function" ? patch(u) : patch) })), []);

  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message, opts = {}) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((t) => [...t.slice(-2), { id, message, ...opts }]);
      setTimeout(() => dismissToast(id), opts.duration || (opts.tone === "error" ? 7000 : 4200));
      return id;
    },
    [dismissToast],
  );

  const refresh = useCallback(async () => {
    const s = await api.get("/api/state");
    setState(s);
    setLoadError(null);
    storageSet("keel.lastTheme", s.settings.theme);
    return s;
  }, [api]);

  const refreshIntegrations = useCallback(async () => {
    try {
      const r = await api.get("/api/integrations");
      setState((s) => s && { ...s, integrations: r.integrations, binusmaya: r.binusmaya, integrationLog: r.log, webhookEvents: r.events });
    } catch {
      /* next event will retry */
    }
  }, [api]);

  const scheduleRefresh = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => refresh().catch(() => {}), 250);
  }, [refresh]);

  const scheduleIntegrations = useCallback(() => {
    clearTimeout(integrationsTimer.current);
    integrationsTimer.current = setTimeout(refreshIntegrations, 300);
  }, [refreshIntegrations]);

  useEffect(() => {
    refresh().catch((e) => setLoadError(e.message));
    refreshIntegrations();
    const es = new EventSource("/api/events");
    es.addEventListener("hello", () => {
      setConnected(true);
      if (wasDisconnected.current) {
        wasDisconnected.current = false;
        refresh().catch(() => {});
      }
    });
    es.addEventListener("change", (e) => {
      const d = JSON.parse(e.data);
      if (d.origin !== clientId) scheduleRefresh();
    });
    es.addEventListener("integrations", scheduleIntegrations);
    es.addEventListener("library", (e) => {
      const d = JSON.parse(e.data);
      window.dispatchEvent(new CustomEvent("keel:library", { detail: d }));
    });
    es.addEventListener("widget", (e) => {
      const d = JSON.parse(e.data);
      if (d.kind === "status" && d.status) setState((s) => s && { ...s, widget: d.status });
      if (d.kind === "focus") setState((s) => s && { ...s, widget: { ...(s.widget || {}), activeFocus: d.activeFocus } });
      if (d.kind === "context") setState((s) => s && { ...s, widget: { ...(s.widget || {}), activeContext: d.context } });
      window.dispatchEvent(new CustomEvent("keel:widget", { detail: d }));
    });
    es.addEventListener("prompt", (e) => {
      const pull = JSON.parse(e.data);
      setUi({ grounding: { pull, text: pull.text, external: true } });
      if (document.hidden) notify("A pull was noticed", `${pull.text}. Take a minute with Keel before you decide.`);
    });
    es.onerror = () => {
      setConnected(false);
      wasDisconnected.current = true;
    };
    return () => es.close();
  }, [clientId, refresh, refreshIntegrations, scheduleIntegrations, scheduleRefresh, setUi]);

  // ---------- local state helpers
  const upsert = useCallback(
    (col, item) =>
      setState((s) => s && { ...s, [col]: s[col].some((x) => x.id === item.id) ? s[col].map((x) => (x.id === item.id ? item : x)) : [...s[col], item] }),
    [],
  );
  const patchLocal = useCallback((col, id, patch) => setState((s) => s && { ...s, [col]: s[col].map((x) => (x.id === id ? { ...x, ...patch } : x)) }), []);
  const dropLocal = useCallback((col, id) => setState((s) => s && { ...s, [col]: s[col].filter((x) => x.id !== id) }), []);

  const actions = useMemo(() => {
    const safe =
      (fn) =>
      async (...args) => {
        try {
          return await fn(...args);
        } catch (e) {
          toast(e.message, { tone: "error" });
          scheduleRefresh();
          return null;
        }
      };
    const crud = (col, base) => ({
      create: safe(async (input) => {
        const item = await api.post(base, input);
        upsert(col, item);
        return item;
      }),
      update: safe(async (id, patch) => {
        patchLocal(col, id, patch);
        const item = await api.patch(`${base}/${id}`, patch);
        upsert(col, item);
        return item;
      }),
      remove: safe(async (id) => {
        dropLocal(col, id);
        await api.del(`${base}/${id}`);
        return true;
      }),
    });
    const tasks = crud("tasks", "/api/tasks");
    const goals = crud("goals", "/api/goals");
    const pages = crud("pages", "/api/pages");
    const temptations = crud("temptations", "/api/temptations");
    const thoughts = crud("thoughts", "/api/thoughts");
    const ideas = crud("ideas", "/api/ideas");
    const events = crud("events", "/api/calendar/events");
    const sparks = crud("sparks", "/api/sparks");
    const contextNotes = crud("contextNotes", "/api/context-notes");
    return {
      api,
      refresh,
      refreshIntegrations,
      createTask: tasks.create,
      updateTask: tasks.update,
      deleteTask: tasks.remove,
      reorderTasks: safe(async (ids) => {
        setState((s) => s && { ...s, tasks: s.tasks.map((t) => (ids.includes(t.id) ? { ...t, order: ids.indexOf(t.id) + 1 } : t)) });
        await api.post("/api/tasks/reorder", { ids });
      }),
      capture: safe(async (text, date) => {
        const r = await api.post("/api/capture", { text, date });
        r.tasks.forEach((t) => upsert("tasks", t));
        return r.tasks;
      }),
      plan: safe(async (body) => {
        const r = await api.post("/api/plan", body);
        await refresh();
        return r;
      }),
      importFromAi: safe(async (text, date) => {
        const r = await api.post("/api/import/ai", { text, date });
        r.tasks.forEach((t) => upsert("tasks", t));
        return r.tasks;
      }),
      saveDay: safe(async (date, patch) => {
        setState((s) => s && { ...s, days: { ...s.days, [date]: deepMerge(s.days[date] || {}, patch) } });
        const d = await api.put(`/api/days/${date}`, patch);
        setState((s) => s && { ...s, days: { ...s.days, [date]: d } });
        return d;
      }),
      createGoal: goals.create,
      updateGoal: goals.update,
      deleteGoal: safe(async (id) => {
        await api.del(`/api/goals/${id}`);
        await refresh();
        return true;
      }),
      captureIdeas: safe(async (lines, extra = {}) => {
        const r = await api.post("/api/ideas", { lines, ...extra });
        r.ideas.forEach((i) => upsert("ideas", i));
        return r.ideas;
      }),
      updateIdea: ideas.update,
      deleteIdea: ideas.remove,
      ideaToTask: safe(async (id, date) => {
        const r = await api.post(`/api/ideas/${id}/task`, { date });
        upsert("tasks", r.task);
        upsert("ideas", r.idea);
        return r;
      }),
      createEvent: events.create,
      updateEvent: events.update,
      deleteEvent: events.remove,
      saveSpark: sparks.create,
      deleteSpark: sparks.remove,
      createContextNote: contextNotes.create,
      updateContextNote: contextNotes.update,
      deleteContextNote: contextNotes.remove,
      settleContextNote: safe(async (id) => {
        const n = await api.post(`/api/context-notes/${id}/settle`, {});
        upsert("contextNotes", n);
        scheduleRefresh();
        return n;
      }),
      reopenContextNote: safe(async (id) => {
        const n = await api.post(`/api/context-notes/${id}/reopen`, {});
        upsert("contextNotes", n);
        scheduleRefresh();
        return n;
      }),
      launchWidget: safe(async () => {
        const r = await api.post("/api/widget/launch", {});
        if (r?.status) setState((s) => s && { ...s, widget: r.status });
        return r;
      }),
      closeWidget: safe(async () => {
        const r = await api.post("/api/widget/close", {});
        setState((s) => s && { ...s, widget: { ...(s.widget || {}), running: false } });
        return r;
      }),
      widgetCommand: safe(async (action, payload = {}) => api.post("/api/widget/command", { action, payload })),
      publishFocusLive: async (active) => {
        try {
          await api.post("/api/focus/live", { active });
        } catch {
          /* non-fatal */
        }
      },
      launchDay: safe(async (body) => {
        const r = await api.post("/api/morning/launch", body);
        setState((s) => s && { ...s, days: { ...s.days, [r.day.date || body.date]: r.day } });
        if (r.task) upsert("tasks", r.task);
        return r;
      }),
      createThought: thoughts.create,
      updateThought: thoughts.update,
      deleteThought: thoughts.remove,
      createTemptation: temptations.create,
      updateTemptation: temptations.update,
      deleteTemptation: temptations.remove,
      logPull: safe(async (input) => {
        const p = await api.post("/api/pulls", input);
        upsert("pulls", p);
        return p;
      }),
      updatePull: safe(async (id, patch) => {
        const p = await api.patch(`/api/pulls/${id}`, patch);
        upsert("pulls", p);
        return p;
      }),
      startFocus: safe(async (input) => {
        const f = await api.post("/api/focus", input);
        upsert("focus", f);
        return f;
      }),
      endFocus: safe(async (id, patch) => {
        const f = await api.patch(`/api/focus/${id}`, patch);
        upsert("focus", f);
        return f;
      }),
      createPage: pages.create,
      updatePage: safe(async (id, patch) => {
        const p = await api.patch(`/api/pages/${id}`, patch);
        upsert("pages", p);
        return p;
      }),
      deletePage: pages.remove,
      updateSettings: safe(async (patch) => {
        setState((s) => s && { ...s, settings: deepMerge(s.settings, patch) });
        const st = await api.patch("/api/settings", patch);
        setState((s) => s && { ...s, settings: st });
        scheduleIntegrations();
        return st;
      }),
      setSecret: safe(async (key, value) => {
        const r = await api.put(`/api/secrets/${key}`, { value });
        setState((s) => s && { ...s, secrets: r.secrets });
        refresh().catch(() => {});
        return r;
      }),
      call: safe(async (method, path, body) => api[method](path, body)),
    };
  }, [api, dropLocal, patchLocal, refresh, refreshIntegrations, scheduleIntegrations, scheduleRefresh, toast, upsert]);

  const today = state ? dayOf(new Date(), state.settings.dayStartsAt) : null;

  const value = { state, loadError, connected, actions, ui, setUi, toast, toasts, dismissToast, clientId, today };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
