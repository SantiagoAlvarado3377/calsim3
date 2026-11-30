// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ActiveRunContext } from '../components/ActiveRunContext.js';
import { mockSimulationRuns } from '../data/mockSimulationRuns.js';
import { compareFixtureMonthlyRuns } from '../features/comparison/fixtureComparisonProvider.js';
import CompareRuns from './CompareRuns.jsx';

afterEach(cleanup);

const dssFixtureBytes = readFileSync(
  `${import.meta.dirname}/../features/variableSearch/dss/fixtures/calsim_sample.dss`,
);
const dssReference = JSON.parse(readFileSync(
  `${import.meta.dirname}/../features/variableSearch/dss/fixtures/calsim_sample.json`,
  'utf8',
));

function renderComparison(props = {}) {
  const { initialDataSource = 'session', ...componentProps } = props;
  render(
    <CompareRuns
      runs={props.runs ?? mockSimulationRuns}
      compare={props.compare ?? compareFixtureMonthlyRuns}
      initialDataSource={initialDataSource}
      {...componentProps}
    />,
  );
}

function comparisonResult(overrides = {}) {
  return {
    baselineRunId: 'baseline-2025',
    alternativeRunId: 'alternative-operations-a',
    variableId: 'SAMPLE_SHASTA_STORAGE',
    appliedRange: { start: '2024-01', end: '2024-03' },
    units: 'TAF',
    frequency: 'monthly',
    pairs: [
      { month: '2024-01', baselineValue: 10, alternativeValue: 15 },
      { month: '2024-03', baselineValue: 20, alternativeValue: 8 },
    ],
    excludedMonths: [
      { month: '2024-02', baselineStatus: 'missing', alternativeStatus: 'available' },
    ],
    comparableMonths: 2,
    source: {
      kind: 'fixture',
      label: 'Synthetic fixture data — not imported CalSim3 results',
    },
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(resolvePromise => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('applied comparison results', () => {
  it('does not render a chart or metrics before Apply Comparison succeeds', () => {
    renderComparison();

    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.queryByText('Average difference')).toBeNull();
    expect(screen.getByText('Apply a comparison to view aligned monthly results.')).toBeTruthy();
  });

  it('renders service pairs in the chart and table with calculated metrics and source label', async () => {
    const compare = vi.fn().mockResolvedValue({ ok: true, result: comparisonResult() });
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    const chart = await screen.findByRole('img', {
      name: 'Baseline 2025 and Alternative Operations A comparison chart',
    });
    const legend = within(screen.getByLabelText('Chart legend'));
    const summary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    const table = within(screen.getByRole('table', { name: 'Aligned monthly observations' }));

    expect(screen.getByText('Synthetic fixture data — not imported CalSim3 results')).toBeTruthy();
    expect(screen.getByText('SAMPLE_SHASTA_STORAGE')).toBeTruthy();
    expect(screen.getByText('TAF', { selector: '.comparison-chart-unit' })).toBeTruthy();
    expect(legend.getByText('Baseline 2025')).toBeTruthy();
    expect(legend.getByText('Alternative Operations A')).toBeTruthy();
    expect(chart.querySelectorAll('.comparison-chart-series--baseline')).toHaveLength(0);
    expect(chart.querySelectorAll('.comparison-chart-point--baseline')).toHaveLength(2);
    expect(table.getByText('Jan 2024')).toBeTruthy();
    expect(table.getByText('Mar 2024')).toBeTruthy();
    expect(table.getByText('15')).toBeTruthy();
    expect(summary.getByText('Average difference').nextElementSibling.textContent).toBe('-3.5 TAF');
    expect(summary.getByText('Maximum difference').nextElementSibling.textContent).toBe('12 TAF');
    expect(summary.getByText('Comparable months').nextElementSibling.textContent).toBe('2');
  });

  it('renders an empty applied state and N/A metrics when a success has no valid pairs', async () => {
    const compare = vi.fn().mockResolvedValue({
      ok: true,
      result: comparisonResult({
        pairs: [],
        excludedMonths: [],
        comparableMonths: 0,
      }),
    });
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    expect(await screen.findByText('No valid paired observations are available to chart.')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    const summary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    expect(summary.getByText('Average difference').nextElementSibling.textContent).toBe('N/A');
    expect(summary.getByText('Maximum difference').nextElementSibling.textContent).toBe('N/A');
  });

  it('uses one normalized set of valid in-range pairs for chart, table, and metrics', async () => {
    const compare = vi.fn().mockResolvedValue({
      ok: true,
      result: comparisonResult({
        appliedRange: { start: '2024-01', end: '2024-01' },
        pairs: [
          { month: '2024-01', baselineValue: 1, alternativeValue: 2 },
          { month: 'invalid', baselineValue: 10, alternativeValue: 1000 },
          null,
        ],
        comparableMonths: 3,
      }),
    });
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    expect(await screen.findByRole('img', { name: /comparison chart/i })).toBeTruthy();
    const summary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    const table = within(screen.getByRole('table', { name: 'Aligned monthly observations' }));
    expect(summary.getByText('Average difference').nextElementSibling.textContent).toBe('+1 TAF');
    expect(summary.getByText('Maximum difference').nextElementSibling.textContent).toBe('1 TAF');
    expect(summary.getByText('Comparable months').nextElementSibling.textContent).toBe('1');
    expect(table.getAllByRole('row')).toHaveLength(2);
    expect(table.getByText('Jan 2024')).toBeTruthy();
  });

  it('shows loading without stale results and then renders the successful result', async () => {
    const pending = deferred();
    renderComparison({ compare: () => pending.promise });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    expect(screen.getByRole('status').textContent).toContain('Applying comparison');
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();

    await act(async () => {
      pending.resolve({ ok: true, result: comparisonResult() });
      await pending.promise;
    });

    expect(await screen.findByRole('img', { name: /comparison chart/i })).toBeTruthy();
  });

  it('shows an error state without chart or metrics', async () => {
    const compare = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'data-source-error', message: 'Comparison data could not be loaded.' },
    });
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Comparison data could not be loaded.',
    );
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.queryByText('Average difference')).toBeNull();
  });

  it('invalidates applied results when a selection changes', async () => {
    const compare = vi.fn().mockResolvedValue({ ok: true, result: comparisonResult() });
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    expect(await screen.findByRole('img', { name: /comparison chart/i })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Baseline run'), {
      target: { value: 'alternative-operations-b' },
    });

    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.getByText('Apply a comparison to view aligned monthly results.')).toBeTruthy();
  });

  it('ignores an in-flight response after a selection invalidates its request', async () => {
    const pending = deferred();
    renderComparison({ compare: () => pending.promise });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    fireEvent.change(screen.getByLabelText('Baseline run'), {
      target: { value: 'alternative-operations-b' },
    });

    await act(async () => {
      pending.resolve({ ok: true, result: comparisonResult() });
      await pending.promise;
    });

    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.getByText('Apply a comparison to view aligned monthly results.')).toBeTruthy();
  });

  it('preserves Swap Runs and applies results with swapped legend names', async () => {
    const compare = vi.fn().mockImplementation(request => Promise.resolve({
      ok: true,
      result: comparisonResult({
        baselineRunId: request.baselineRunId,
        alternativeRunId: request.alternativeRunId,
      }),
    }));
    renderComparison({ compare });

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    expect(await screen.findByRole('img', { name: /comparison chart/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Swap Runs' }));
    expect(screen.getByLabelText('Baseline run').value).toBe('alternative-operations-a');
    expect(screen.getByLabelText('Alternative run').value).toBe('baseline-2025');
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    const chart = await screen.findByRole('img', {
      name: 'Alternative Operations A and Baseline 2025 comparison chart',
    });
    expect(chart).toBeTruthy();
    expect(compare).toHaveBeenLastCalledWith(expect.objectContaining({
      baselineRunId: 'alternative-operations-a',
      alternativeRunId: 'baseline-2025',
    }));
  });
});

it('preserves the Variable Search handoff while applying a comparison', async () => {
  const compare = vi.fn().mockResolvedValue({
    ok: false,
    error: { message: 'No paired observations available.' },
  });
  const analysisSelection = {
    variable: { identifier: 'S_SHSTA', units: 'TAF', interval: '1MON' },
    run: { name: 'Imported run', file: new File([], 'imported.dss') },
  };
  renderComparison({ compare, analysisSelection });

  const receipt = within(screen.getByRole('region', { name: 'Selected analysis input' }));
  expect(receipt.getByText('S_SHSTA')).toBeTruthy();
  expect(receipt.getByText('Imported run')).toBeTruthy();
  expect(receipt.getByText('imported.dss')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
  expect(compare).toHaveBeenCalledWith({
    baselineRunId: 'baseline-2025',
    alternativeRunId: 'alternative-operations-a',
    variableId: 'SAMPLE_SHASTA_STORAGE',
    range: { start: '2020-01', end: '2025-12' },
  });
  expect((await screen.findByRole('alert')).textContent).toBe('No paired observations available.');
  expect(receipt.getByText('S_SHSTA')).toBeTruthy();
});

it('compares imported DSS monthly values using the Variable Search pathname', async () => {
  const baselineRun = {
    id: 'real-baseline',
    name: 'Real baseline',
    source: 'baseline.dss',
    file: new NodeFile([dssFixtureBytes], 'baseline.dss'),
  };
  const alternativeRun = {
    id: 'real-alternative',
    name: 'Real alternative',
    source: 'alternative.dss',
    file: new NodeFile([dssFixtureBytes], 'alternative.dss'),
  };
  const expectedSeries = dssReference.series.find(series => (
    series.b === 'S_SHSTA' && series.c === 'STORAGE'
  ));
  const analysisSelection = {
    run: baselineRun,
    variable: {
      identifier: expectedSeries.b,
      units: expectedSeries.units,
      interval: expectedSeries.e,
      dssPath: expectedSeries,
    },
  };

  render(
    <ActiveRunContext.Provider value={{
      runs: [baselineRun, alternativeRun],
      activeRunId: baselineRun.id,
      onActiveRunChange: vi.fn(),
    }}>
      <CompareRuns analysisSelection={analysisSelection} />
    </ActiveRunContext.Provider>,
  );

  expect(screen.getByLabelText('Comparison data source').value).toBe('database');
  fireEvent.change(screen.getByLabelText('Comparison data source'), {
    target: { value: 'session' },
  });
  await screen.findByRole('option', {
    name: /\/CALSIM\/S_SHSTA\/STORAGE\/\//,
  });
  expect(screen.getByLabelText('Baseline run').value).toBe(baselineRun.id);
  expect(screen.getByLabelText('Alternative run').value).toBe(alternativeRun.id);
  expect(screen.getByLabelText('Variable').value).toBe(
    JSON.stringify([
      expectedSeries.a,
      expectedSeries.b,
      expectedSeries.c,
      expectedSeries.e,
      expectedSeries.f,
    ].map(part => part.toUpperCase())),
  );

  fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

  expect(await screen.findByRole('img', {
    name: /Real baseline and Real alternative comparison chart/,
  })).toBeTruthy();
  const table = within(screen.getByRole('table', { name: 'Aligned monthly observations' }));
  const summary = within(screen.getByRole('complementary', {
    name: 'Applied comparison summary',
  }));
  const heading = screen.getByRole('heading', { level: 2, name: /comparison$/ });
  expect(heading.textContent).toBe(
    `/${expectedSeries.a}/${expectedSeries.b}/${expectedSeries.c}//${expectedSeries.e}/${expectedSeries.f}/ · ${expectedSeries.units} comparison`,
  );
  expect(heading.textContent).not.toContain('["');
  expect(table.getByText('Oct 1921')).toBeTruthy();
  const firstObservation = within(table.getAllByRole('row')[1]);
  expect(firstObservation.getAllByText(String(expectedSeries.points[0].value))).toHaveLength(2);
  expect(table.getAllByRole('row')).toHaveLength(expectedSeries.points.length + 1);
  expect(summary.getByText('Average difference').nextElementSibling.textContent).toBe('0 TAF');
  expect(summary.getByText('Maximum difference').nextElementSibling.textContent).toBe('0 TAF');
  expect(summary.getByText('Comparable months').nextElementSibling.textContent)
    .toBe(String(expectedSeries.points.length));
  expect(screen.getByText(
    'Baseline: baseline.dss; Alternative: alternative.dss',
  )).toBeTruthy();
});

it('invalidates applied DSS results when an imported file is replaced', async () => {
  const baselineRun = {
    id: 'real-baseline',
    name: 'Real baseline',
    source: 'baseline.dss',
    file: new NodeFile([dssFixtureBytes], 'baseline.dss'),
  };
  const alternativeRun = {
    id: 'real-alternative',
    name: 'Real alternative',
    source: 'alternative.dss',
    file: new NodeFile([dssFixtureBytes], 'alternative.dss'),
  };
  const analysisSelection = {
    run: baselineRun,
    variable: { dssPath: dssReference.series.find(series => series.b === 'S_SHSTA') },
  };
  const renderRuns = (runs, selection) => (
    <ActiveRunContext.Provider value={{
      runs,
      activeRunId: runs[0].id,
      onActiveRunChange: vi.fn(),
    }}>
      <CompareRuns analysisSelection={selection} initialDataSource="session" />
    </ActiveRunContext.Provider>
  );
  const rendered = render(renderRuns([baselineRun, alternativeRun], analysisSelection));

  await screen.findByRole('option', { name: /\/CALSIM\/S_SHSTA\/STORAGE/ });
  fireEvent.click(await screen.findByRole('button', { name: 'Apply Comparison' }));
  expect(await screen.findByRole('img', { name: /Real baseline and Real alternative/ }))
    .toBeTruthy();

  const replacementRun = {
    ...baselineRun,
    name: 'Replaced baseline',
    source: 'baseline-replaced.dss',
    file: new NodeFile([dssFixtureBytes], 'baseline-replaced.dss'),
  };
  rendered.rerender(renderRuns([replacementRun, alternativeRun], {
    ...analysisSelection,
    run: replacementRun,
  }));

  expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
  await screen.findByRole('option', { name: /Replaced baseline/ });
  expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
  expect(screen.queryByText(
    'Baseline: baseline.dss; Alternative: alternative.dss',
  )).toBeNull();
  await waitFor(() => {
    expect(screen.getByLabelText('Baseline run').value).toBe(replacementRun.id);
  });
  expect(screen.getByText('Apply a comparison to view aligned monthly results.'))
    .toBeTruthy();
  const applyButton = screen.getByRole('button', { name: 'Apply Comparison' });
  expect(applyButton.disabled).toBe(false);
  fireEvent.click(applyButton);
  expect(await screen.findByRole('img', {
    name: /Replaced baseline and Real alternative/,
  })).toBeTruthy();
});

function run(id, startMonth, endMonth) {
  return {
    id,
    name: id,
    startMonth,
    endMonth,
    variables: ['STORAGE'],
  };
}

function renderSummary(runs) {
  renderComparison({ runs });
  return within(screen.getByRole('complementary', {
    name: 'Comparison summary',
  }));
}

describe('comparison calendar overlap status', () => {
  it('shows the actual overlapping calendar range and its data-availability limit', () => {
    const summary = renderSummary([
      run('baseline-2025', '2020-01', '2025-12'),
      run('alternative-operations-a', '2022-03', '2026-06'),
    ]);

    fireEvent.click(screen.getByRole('button', { name: /Overlapping dates/ }));
    fireEvent.change(screen.getByLabelText('Start month'), {
      target: { value: '2023-01' },
    });

    expect(screen.getByText('Jan 2023 – Dec 2025')).toBeTruthy();
    expect(summary.getByText('Calendar overlap: Mar 2022 – Dec 2025')).toBeTruthy();
    expect(summary.getByText(
      'Calendar coverage only; paired time-series data availability is not confirmed.',
    )).toBeTruthy();
  });

  it('shows a one-month calendar overlap without widening the range', () => {
    const summary = renderSummary([
      run('baseline-2025', '2024-05', '2024-05'),
      run('alternative-operations-a', '2024-01', '2024-12'),
    ]);

    expect(summary.getByText('Calendar overlap: May 2024 – May 2024')).toBeTruthy();
  });

  it('shows a clear message when the calendar ranges do not overlap', () => {
    const summary = renderSummary([
      run('baseline-2025', '2020-01', '2020-12'),
      run('alternative-operations-a', '2021-01', '2021-12'),
    ]);

    expect(summary.getByText('No calendar date overlap')).toBeTruthy();
  });

  it('reports invalid date coverage without calling it a no-overlap result', () => {
    const summary = renderSummary([
      run('baseline-2025', '2024-13', '2024-12'),
      run('alternative-operations-a', '2024-01', '2024-12'),
    ]);

    expect(summary.getByText('Calendar overlap unavailable: invalid date coverage')).toBeTruthy();
    expect(summary.queryByText('No calendar date overlap')).toBeNull();
  });
});

it('shows an actionable error when a session DSS file is not version 7', async () => {
  const version6Bytes = new Uint8Array(dssFixtureBytes);
  version6Bytes[16] = '6'.charCodeAt(0);
  const goodRun = {
    id: 'good', name: 'Good run', source: 'good.dss',
    file: new NodeFile([dssFixtureBytes], 'good.dss'),
  };
  const oldRun = {
    id: 'old', name: 'DCR2023 run', source: 'dcr.dss',
    file: new NodeFile([version6Bytes], 'dcr.dss'),
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});

  render(
    <ActiveRunContext.Provider value={{
      runs: [goodRun, oldRun],
      activeRunId: goodRun.id,
      onActiveRunChange: vi.fn(),
    }}>
      <CompareRuns initialDataSource="session" />
    </ActiveRunContext.Provider>,
  );

  expect(await screen.findByText(
    /DCR2023 run: Only HEC-DSS version 7 files are supported\. Convert this file to DSS 7/,
  )).toBeTruthy();
  expect(screen.getByText('Two readable DSS files are required for comparison.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Apply Comparison' }).disabled).toBe(true);
});
