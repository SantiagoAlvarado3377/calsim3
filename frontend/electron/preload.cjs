const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('calsim', Object.freeze({
  call: (command, args = {}) => ipcRenderer.invoke('calsim:command', command, args),
  // Absolute path of a File the user picked or dropped, so the Python service can open
  // it read-only. Returns '' for a File that is not on disk.
  pathForFile: file => webUtils.getPathForFile(file),
}));
