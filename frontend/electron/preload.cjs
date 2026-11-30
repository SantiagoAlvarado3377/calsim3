// Preload: the ONLY bridge between the React page and Electron (SCRUM-214 / SCRUM-222).
//
// The page runs with sandbox + contextIsolation, so it can't touch Node or Electron.
// contextBridge hands it exactly two functions on window.calsim and nothing else.
// Think of a bank teller window: the customer can pass a slip through the slot,
// but can't reach into the vault. Never expose ipcRenderer itself, or any page
// script could send any message to the main process.
//
// Sandboxed preloads can only require('electron') (and a few Node built-ins), not
// local files, so everything stays in this one small file. React code should not use
// window.calsim directly either: go through src/services/backend.js.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('calsim', Object.freeze({
  // Send one command to the Python service through Electron main (allow-listed there).
  call: (command, args = {}) => ipcRenderer.invoke('calsim:command', command, args),

  // The real disk path of a File the user picked or dropped, e.g. 'C:\\runs\\baseline.dss'.
  // Electron 32+ removed File.path, and webUtils is the replacement. Python needs a real
  // path to open a DSS file (import_run). Returns '' for a File that isn't on disk.
  getPathForFile: file => webUtils.getPathForFile(file),
}));