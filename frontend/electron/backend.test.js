// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { createBackend, pythonCommand } = createRequire(import.meta.url)('./backend.cjs');
const directories = [];
const services = [];
function setup(resourceRoot = path.resolve(import.meta.dirname, '../..'), timeout) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'calsim-bridge-'));
  directories.push(dataDir);
  const backend = createBackend({ resourceRoot, dataDir, timeout });
  services.push(backend);
  return backend;
}
afterEach(async () => {
  await Promise.all(services.splice(0).map(service => service.stop()));
  directories.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }));
});
it('correlates concurrent requests through a real Python process and restarts after stop', async () => {
  const backend = setup();
  const [ping, catalog] = await Promise.all([backend.call('ping'), backend.call('list_variables')]);
  expect(ping.ok).toBe(true);
  expect(catalog).toMatchObject({ ok: true, result: { runs: [], variables: [] } });
  expect((await backend.call('read_variable_values', { variableId: 1 })).error.code).toBe('variable_not_found');
  backend.stop();
  expect((await backend.call('ping')).ok).toBe(true);
});
it('rejects commands and malformed arguments at the desktop boundary', async () => {
  const backend = setup();
  expect((await backend.call('arbitrary_shell')).error.code).toBe('unknown_command');
  expect((await backend.call('ping', [])).error.code).toBe('invalid_request');
});
it('settles startup failures and permits a later retry', async () => {
  const backend = setup('/missing-calsim-resource-root');
  expect((await backend.call('ping')).error.code).toBe('backend_unavailable');
  expect((await backend.call('ping')).error.code).toBe('backend_unavailable');
});
it('terminates a stalled service without letting its exit cancel a restarted request', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'calsim-stalled-'));
  directories.push(root);
  mkdirSync(path.join(root, 'backend'));
  const script = path.join(root, 'backend/service.py');
  writeFileSync(script, 'import time\ntime.sleep(30)\n');
  const backend = setup(root, 1000);
  expect((await backend.call('ping')).error.message).toContain('timed out');
  writeFileSync(script, 'import sys, json\nfor line in sys.stdin:\n r=json.loads(line)\n print(json.dumps({"id":r["id"],"ok":True,"result":"restarted"}), flush=True)\n');
  expect((await backend.call('ping')).result).toBe('restarted');
});
it('selects the Python interpreter per platform and honours CALSIM_PYTHON', () => {
  expect(pythonCommand({ platform: 'win32', env: {} })).toEqual({ command: 'py', args: ['-3'] });
  expect(pythonCommand({ platform: 'darwin', env: {} })).toEqual({ command: 'python3', args: [] });
  expect(pythonCommand({ platform: 'linux', env: {} })).toEqual({ command: 'python3', args: [] });
  expect(pythonCommand({ platform: 'win32', env: { CALSIM_PYTHON: 'C:\\Python\\python.exe' } }))
    .toEqual({ command: 'C:\\Python\\python.exe', args: [] });
  expect(pythonCommand({ platform: 'linux', env: { CALSIM_PYTHON: '/opt/py/bin/python' } }))
    .toEqual({ command: '/opt/py/bin/python', args: [] });
});
it('uses the Mac DSS virtual environment in the app data folder when configured', () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'calsim-dss-mac-'));
  directories.push(dataDir);
  const pythonDir = path.join(dataDir, 'dss-runtime', 'venv', 'bin');
  mkdirSync(pythonDir, { recursive: true });
  const python = path.join(pythonDir, 'python3');
  writeFileSync(python, '');
  expect(pythonCommand({ platform: 'darwin', env: {}, dataDir })).toEqual({ command: python, args: [] });
  expect(pythonCommand({ platform: 'darwin', env: { CALSIM_PYTHON: '/custom/python' }, dataDir }))
    .toEqual({ command: '/custom/python', args: [] });
});
it('passes DSS reads and imports to the Python service and returns its errors', async () => {
  const backend = setup();
  const dataDir = directories.at(-1);
  const notDss = path.join(dataDir, 'notes.dss');
  writeFileSync(notDss, 'not a dss file');
  expect((await backend.call('dss_catalog', { path: notDss })).error.code).toBe('not_dss');
  expect((await backend.call('dss_catalog', { path: 'relative.dss' })).error.code).toBe('invalid_args');
  expect((await backend.call('dss_read_series', { path: notDss, a: 'A' })).error.code).toBe('invalid_args');
  expect((await backend.call('dss_import_run', { path: notDss, name: 'Invalid run' })).error.code).toBe('not_dss');
  expect((await backend.call('list_runs')).result).toEqual([]);
});
it('gives DSS reads their own timeout', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'calsim-dss-stalled-'));
  directories.push(root);
  mkdirSync(path.join(root, 'backend'));
  writeFileSync(path.join(root, 'backend/service.py'), 'import time\ntime.sleep(30)\n');
  const backend = createBackend({ resourceRoot: root, dataDir: root, timeout: 60000, commandTimeouts: { dss_catalog: 300 } });
  services.push(backend);
  expect((await backend.call('dss_catalog', { path: '/x.dss' })).error.message).toBe('Reading the DSS file timed out. Please try again.');
});
