// @vitest-environment jsdom
// Compare Runs session files in the desktop app: the Python service (pydsstools) reads
// them through window.calsim; the JavaScript DSS 7 reader must not be used.
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ActiveRunContext } from '../components/ActiveRunContext.js';
import { readDssCatalog, readDssSeries } from '../features/variableSearch/dss/readDssCatalog.js';
import CompareRuns from './CompareRuns.jsx';

vi.mock('../features/variableSearch/dss/readDssCatalog.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, readDssCatalog: vi.fn(actual.readDssCatalog), readDssSeries: vi.fn(actual.readDssSeries) };
});

const reference = JSON.parse(readFileSync(
  `${import.meta.dirname}/../features/variableSearch/dss/fixtures/calsim_sample.json`,
  'utf8',
)).series;
const monthly = reference.filter(series => series.regular && /^1MON/i.test(series.e));
const storage = monthly.find(series => series.b === 'S_SHSTA' && series.c === 'STORAGE');
// The bytes are never parsed in this test: the fake service answers from the reference.
const placeholder = new Uint8Array([0x5a, 0x44, 0x53, 0x53]);

afterEach(() => {
  cleanup();
  delete window.calsim;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

// Answers like backend/service.py: catalog entries and month-end points with null gaps.
function fakePythonService({ offsetByPath = {}, errorsByPath = {}, skippedByPath = {} } = {}) {
  return vi.fn(async (command, { path, ...parts }) => {
    if (errorsByPath[path]) return { ok: false, error: errorsByPath[path] };
    if (command === 'dss_catalog') {
      return {
        ok: true,
        result: {
          version: path.includes('dss6') ? 6 : 7,
          skippedBlocks: skippedByPath[path],
          series: monthly.map(({ a, b, c, e, f, units, dataType, startMonth, endMonth }) => (
            { a, b, c, e, f, units, dataType, startMonth, endMonth })),
        },
      };
    }
    if (command === 'dss_read_series') {
      const series = monthly.find(candidate => ['a', 'b', 'c', 'e', 'f'].every(
        key => candidate[key].toUpperCase() === parts[key].toUpperCase()));
      const offset = offsetByPath[path] ?? 0;
      const points = (series?.points ?? []).map(({ date, value }) => ({ date, value: value + offset }));
      // A missing observation inside the series arrives as null.
      if (points.length > 2) points[1] = { ...points[1], value: null };
      return { ok: true, result: { points, skippedBlocks: skippedByPath[path] } };
    }
    return { ok: false, error: { code: 'unknown_command', message: 'That operation is unavailable.' } };
  });
}

function renderSession(runs) {
  render(
    <ActiveRunContext.Provider value={{ runs, activeRunId: runs[0].id, onActiveRunChange: vi.fn() }}>
      <CompareRuns initialDataSource="session" />
    </ActiveRunContext.Provider>,
  );
}

function run(id, name, fileName) {
  return { id, name, source: fileName, file: new NodeFile([placeholder], fileName) };
}

it('compares a DSS 6 and a DSS 7 session file through the Python service', async () => {
  const alternativePath = 'C:\\runs\\alternative_dss6.dss';
  const call = fakePythonService({ offsetByPath: { [alternativePath]: 1 }, skippedByPath: { [alternativePath]: 1 } });
  window.calsim = { call, pathForFile: vi.fn(file => `C:\\runs\\${file.name}`) };
  renderSession([
    run('baseline', 'Baseline', 'baseline_dss7.dss'),
    run('alternative', 'DCR2023 alternative', 'alternative_dss6.dss'),
  ]);

  await screen.findByRole('option', { name: /\/CALSIM\/S_SHSTA\/STORAGE\/\// });
  expect(screen.getByText(/DCR2023 alternative: 1 unreadable DSS record was skipped/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Variable'), {
    target: { value: JSON.stringify([storage.a, storage.b, storage.c, storage.e, storage.f].map(p => p.toUpperCase())) },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

  expect(await screen.findByRole('img', { name: /Baseline and DCR2023 alternative comparison chart/ })).toBeTruthy();
  expect(screen.getByText(/Some DSS records in the selected series could not be read/)).toBeTruthy();
  const summary = within(screen.getByRole('complementary', { name: 'Applied comparison summary' }));
  expect(summary.getByText('Average difference').nextElementSibling.textContent).toMatch(/^\+1(\.0+)? TAF$/);
  // The null month is excluded, every other reference month pairs up.
  expect(summary.getByText('Comparable months').nextElementSibling.textContent)
    .toBe(String(storage.points.length - 1));
  expect(screen.getByText('Baseline: baseline_dss7.dss; Alternative: alternative_dss6.dss')).toBeTruthy();

  expect(call).toHaveBeenCalledWith('dss_catalog', { path: 'C:\\runs\\baseline_dss7.dss' });
  expect(call).toHaveBeenCalledWith('dss_catalog', { path: 'C:\\runs\\alternative_dss6.dss' });
  expect(call).toHaveBeenCalledWith('dss_read_series', {
    path: 'C:\\runs\\alternative_dss6.dss', a: storage.a, b: storage.b, c: storage.c, e: storage.e, f: storage.f,
  });
  expect(readDssCatalog).not.toHaveBeenCalled();
  expect(readDssSeries).not.toHaveBeenCalled();
});

it('shows the Python reader message when it cannot read a session file', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.calsim = {
    call: fakePythonService({
      errorsByPath: {
        '/runs/dcr_dss6.dss': {
          code: 'dss6_unsupported_platform',
          message: 'This computer cannot read DSS 6 files. Open them on Windows, or convert the file to DSS 7 (for example with HEC-DSSVue) and select it again.',
        },
      },
    }),
    pathForFile: file => `/runs/${file.name}`,
  };
  renderSession([run('good', 'Good run', 'good.dss'), run('old', 'DCR2023 run', 'dcr_dss6.dss')]);

  expect(await screen.findByText(/^DCR2023 run: This computer cannot read DSS 6 files\. Open them on Windows/)).toBeTruthy();
  expect(screen.getByText('Two readable DSS files are required for comparison.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Apply Comparison' }).disabled).toBe(true);
  expect(readDssCatalog).not.toHaveBeenCalled();
});
