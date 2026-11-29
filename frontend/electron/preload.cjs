const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('calsim', Object.freeze({
  call: (command, args = {}) => ipcRenderer.invoke('calsim:command', command, args),
}));
