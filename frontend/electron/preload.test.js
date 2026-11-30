// @vitest-environment node
// Tests for electron/preload.cjs (SCRUM-222).
//
// The real preload only runs inside Electron. Here we run the same file in a small
// sandbox (node:vm) and hand it a FAKE `electron` module, then check exactly what it
// put on window.calsim. Like testing a vending machine's slot with a dummy coin:
// we don't need the whole machine, just proof the slot takes the right thing.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';

function loadPreload() {
  const exposed = {};
  const electron = {
    contextBridge: { exposeInMainWorld: (key, api) => { exposed[key] = api; } },
    ipcRenderer: { invoke: vi.fn().mockResolvedValue({ ok: true, result: 'pong' }) },
    webUtils: { getPathForFile: vi.fn().mockReturnValue('C:\\runs\\baseline.dss') },
  };
  const source = readFileSync(path.join(import.meta.dirname, 'preload.cjs'), 'utf8');
  vm.runInNewContext(source, {
    require: name => {
      if (name !== 'electron') throw new Error(`preload must only require electron, got ${name}`);
      return electron;
    },
  });
  return { api: exposed.calsim, electron };
}

it('exposes exactly call and getPathForFile, frozen, and never ipcRenderer', () => {
  const { api } = loadPreload();
  expect(Object.keys(api).sort()).toEqual(['call', 'getPathForFile']);
  expect(Object.isFrozen(api)).toBe(true); // page scripts can't swap the functions
  expect('ipcRenderer' in api).toBe(false);
});

it('forwards call() to the calsim:command channel', async () => {
  const { api, electron } = loadPreload();
  expect(await api.call('read_catalog', { path: 'a.dss' })).toEqual({ ok: true, result: 'pong' });
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith('calsim:command', 'read_catalog', { path: 'a.dss' });
  await api.call('ping');
  expect(electron.ipcRenderer.invoke).toHaveBeenLastCalledWith('calsim:command', 'ping', {});
});

it('gets file paths from webUtils (File.path is gone in Electron 32+)', () => {
  const { api, electron } = loadPreload();
  const file = { name: 'baseline.dss' };
  expect(api.getPathForFile(file)).toBe('C:\\runs\\baseline.dss');
  expect(electron.webUtils.getPathForFile).toHaveBeenCalledWith(file);
});