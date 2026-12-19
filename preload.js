const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desk", {
  run: (op, arg) => ipcRenderer.invoke("action", op, arg),
  listen: (fn) => ipcRenderer.on("state", (_, s) => fn(s)),
});
