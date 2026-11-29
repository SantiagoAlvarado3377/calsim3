// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import CompareRuns from './CompareRuns.jsx';

afterEach(cleanup);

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
    render(<CompareRuns />);

    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.queryByText('Average difference')).toBeNull();
    expect(screen.getByText('Apply a comparison to view aligned monthly results.')).toBeTruthy();
  });

  it('renders service pairs in the chart and table with calculated metrics and source label', async () => {
    const compare = vi.fn().mockResolvedValue({ ok: true, result: comparisonResult() });
    render(<CompareRuns compare={compare} />);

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
    render(<CompareRuns compare={compare} />);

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
    render(<CompareRuns compare={compare} />);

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
    render(<CompareRuns compare={() => pending.promise} />);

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
    render(<CompareRuns compare={compare} />);

    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Comparison data could not be loaded.',
    );
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    expect(screen.queryByText('Average difference')).toBeNull();
  });

  it('invalidates applied results when a selection changes', async () => {
    const compare = vi.fn().mockResolvedValue({ ok: true, result: comparisonResult() });
    render(<CompareRuns compare={compare} />);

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
    render(<CompareRuns compare={() => pending.promise} />);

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
    render(<CompareRuns compare={compare} />);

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
  render(<CompareRuns compare={compare} analysisSelection={analysisSelection} />);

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
  render(<CompareRuns runs={runs} />);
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
