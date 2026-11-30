// @vitest-environment jsdom
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readDssCatalog, readDssSeries } from '../variableSearch/dss/readDssCatalog.js';
import {
  DesktopDssError,
  desktopDssPath,
  readSessionDssCatalog,
  readSessionDssSeries,
} from './sessionDssReader.js';

vi.mock('../variableSearch/dss/readDssCatalog.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    readDssCatalog: vi.fn(actual.readDssCatalog),
    readDssSeries: vi.fn(actual.readDssSeries),
  };
});

const fixtureBytes = readFileSync(`${import.meta.dirname}/../variableSearch/dss/fixtures/calsim_sample.dss`);
const parts = { a: 'CALSIM', b: 'S_SHSTA', c: 'STORAGE', e: '1MON', f: 'L2020A' };

function sessionRun(name = 'baseline.dss') {
  return { id: name, name, file: new NodeFile([fixtureBytes], name) };
}

function installBridge(call, pathForFile = file => `/runs/${file.name}`) {
  window.calsim = { call: vi.fn(call), pathForFile: vi.fn(pathForFile) };
  return window.calsim;
}

afterEach(() => {
  delete window.calsim;
  vi.clearAllMocks();
});

describe('session DSS reader selection', () => {
  it('uses the JavaScript DSS 7 reader in a browser without the desktop bridge', async () => {
    const run = sessionRun();
    const result = await readSessionDssCatalog(run);

    expect(result.reader).toBe('browser');
    expect(result.dssPath).toBeUndefined();
    expect(result.catalog.length).toBeGreaterThan(0);
    expect(readDssCatalog).toHaveBeenCalledWith(run.file);
  });

  it('uses the JavaScript reader when the desktop app has the older bridge without pathForFile', async () => {
    window.calsim = { call: vi.fn() };
    expect((await readSessionDssCatalog(sessionRun())).reader).toBe('browser');
    expect(window.calsim.call).not.toHaveBeenCalled();
  });

  it('uses the JavaScript reader for a file that is not on disk', async () => {
    const bridge = installBridge(vi.fn(), () => '');
    expect((await readSessionDssCatalog(sessionRun())).reader).toBe('browser');
    expect(bridge.call).not.toHaveBeenCalled();
  });

  it('reads the catalog and series through the Python service in the desktop app', async () => {
    const series = [{ ...parts, units: 'TAF', dataType: 'PER-AVER', startMonth: '1921-10', endMonth: '1921-11' }];
    const points = [{ date: '1921-10-31', value: 1 }, { date: '1921-11-30', value: null }];
    const bridge = installBridge(async command => ({
      ok: true,
      result: command === 'dss_catalog' ? { version: 6, series, skippedBlocks: 2 } : { points, skippedBlocks: 1 },
    }));
    const run = sessionRun('dcr2023.dss');

    const catalog = await readSessionDssCatalog(run);
    expect(catalog).toEqual({ reader: 'python', dssPath: '/runs/dcr2023.dss', catalog: series, skippedBlocks: 2 });
    expect(bridge.pathForFile).toHaveBeenCalledWith(run.file);
    expect(bridge.call).toHaveBeenCalledWith('dss_catalog', { path: '/runs/dcr2023.dss' });

    const read = await readSessionDssSeries({ ...run, dssReader: 'python', dssPath: catalog.dssPath }, parts);
    expect(read).toEqual({ points, skippedBlocks: 1 });
    expect(bridge.call).toHaveBeenLastCalledWith('dss_read_series', { path: '/runs/dcr2023.dss', ...parts });
    expect(readDssCatalog).not.toHaveBeenCalled();
    expect(readDssSeries).not.toHaveBeenCalled();
  });

  it('keeps the service error code and message', async () => {
    installBridge(async () => ({
      ok: false,
      error: { code: 'dss6_unsupported_platform', message: 'This computer cannot read DSS 6 files.' },
    }));
    const error = await readSessionDssCatalog(sessionRun()).catch(caught => caught);

    expect(error).toBeInstanceOf(DesktopDssError);
    expect(error).toMatchObject({ code: 'dss6_unsupported_platform', message: 'This computer cannot read DSS 6 files.' });
    expect(readDssCatalog).not.toHaveBeenCalled();
  });

  it('reports an unreachable service and malformed replies as DesktopDssError', async () => {
    installBridge(async () => { throw new Error('ipc closed'); });
    await expect(readSessionDssCatalog(sessionRun())).rejects.toMatchObject({ code: 'backend_unavailable' });

    installBridge(async () => ({ ok: true, result: {} }));
    await expect(readSessionDssCatalog(sessionRun())).rejects.toMatchObject({ code: 'dss_read_failed' });
    await expect(readSessionDssSeries({ dssReader: 'python', dssPath: '/runs/x.dss' }, parts))
      .rejects.toMatchObject({ code: 'dss_read_failed' });
  });

  it('never resolves a path when pathForFile throws', () => {
    expect(desktopDssPath(sessionRun().file, { call() {}, pathForFile() { throw new Error('no'); } })).toBeNull();
    expect(desktopDssPath(null, { call() {}, pathForFile: () => '/x.dss' })).toBeNull();
  });

  it('reads browser-catalogued series with the JavaScript reader', async () => {
    const run = sessionRun();
    const { points } = await readSessionDssSeries({ ...run, dssReader: 'browser' }, parts);
    expect(readDssSeries).toHaveBeenCalledWith(run.file, parts);
    expect(Array.isArray(points)).toBe(true);
  });
});
