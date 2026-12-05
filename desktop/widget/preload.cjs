// Secure preload bridge between Electron main process and Keel's #/widget and #/sticky React routes.
const { contextBridge, ipcRenderer } = require("electron");

const initial = ipcRenderer.sendSync("keel:get-bootstrap") || {};

contextBridge.exposeInMainWorld("keelWidget", {
  serverUrl: initial.serverUrl || "http://127.0.0.1:5335",
  getCachedConfig: () => ipcRenderer.sendSync("keel:get-cached-config"),

  // Clock widget window controls
  fitBounds: (w, h) => ipcRenderer.send("keel:fit-bounds", { w, h }),
  startDrag: (screenX, screenY) => ipcRenderer.send("keel:drag-start", { screenX, screenY }),
  dragMove: (screenX, screenY) => ipcRenderer.send("keel:drag-move", { screenX, screenY }),
  endDrag: () => ipcRenderer.send("keel:drag-end"),
  openContextMenu: (info) => ipcRenderer.send("keel:context-menu", info || {}),
  reportMode: (mode) => ipcRenderer.send("keel:report-mode", mode),
  updateWidgetSettings: (patch) => ipcRenderer.send("keel:update-widget-settings", patch || {}),
  setStickyEnabled: (enabled) => ipcRenderer.send("keel:set-sticky-enabled", Boolean(enabled)),
  attachNote: () => ipcRenderer.send("keel:attach-note"),
  toggleStickyNote: (noteId) => ipcRenderer.send("keel:toggle-sticky-note", noteId || null),
  openKeel: (route = "/today") => ipcRenderer.send("keel:open-keel", route),
  closeWidget: () => ipcRenderer.send("keel:close-widget"),
  openExternal: (url) => ipcRenderer.send("keel:open-external", url),

  // Sticky note window controls
  startStickyDrag: (screenX, screenY) => ipcRenderer.send("keel:sticky-drag-start", { screenX, screenY }),
  stickyDragMove: (screenX, screenY) => ipcRenderer.send("keel:sticky-drag-move", { screenX, screenY }),
  endStickyDrag: (noteId) => ipcRenderer.send("keel:sticky-drag-end", noteId || null),
  hideSticky: (noteId, reason) => ipcRenderer.send("keel:sticky-hide", { noteId, ...(reason || {}) }),
  notifyNoteChanged: (note) => ipcRenderer.send("keel:sticky-note-changed", note || null),

  // Event listeners from host process
  onHostEvent: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("keel:host-event", listener);
    return () => ipcRenderer.removeListener("keel:host-event", listener);
  },
  onStickyEvent: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on("keel:sticky-event", listener);
    return () => ipcRenderer.removeListener("keel:sticky-event", listener);
  },
});
