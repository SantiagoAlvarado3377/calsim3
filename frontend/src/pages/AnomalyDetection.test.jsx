// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../App.jsx';
import { getVariableSearchData } from '../data/variableSearch.js';
import AnalysisResults from '../features/anomalyDetection/AnalysisResults.jsx';
import AnomalyDetection from './AnomalyDetection.jsx';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const runSelect = () => screen.getByRole('combobox', { name: 'Simulation run' });
const variableSelect = () => screen.getByRole('combobox', { name: 'Supported monthly variable' });
const rangeSelect = () => screen.getByRole('combobox', { name: 'Date range' });
const analyze = () => screen.getByRole('button', { name: 'Analyze', exact: true });
const advanceAnalysis = () => act(() => { vi.advanceTimersByTime(1200); });

function inspectFinding(button) {
  // jsdom does not implement native modal opening.
  const prototype = window.HTMLDialogElement.prototype;
  if (prototype.showModal) {
    fireEvent.click(button);
    return;
  }
  prototype.showModal = function () { this.open = true; };
  try {
    fireEvent.click(button);
  } finally {
    delete prototype.showModal;
  }
}

it('opens from Dashboard and keeps dependent controls disabled with no imported runs', () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Detect anomalies' }));

  expect(screen.getByRole('heading', { name: 'Anomaly Detection', level: 1 })).toBeTruthy();
  expect(within(runSelect()).getByRole('option', { name: 'No imported runs' })).toBeTruthy();
  expect([runSelect(), variableSelect(), rangeSelect(), analyze()].every(control => control.disabled)).toBe(true);
  expect(screen.getByText(/Review potential anomalies with an engineer/)).toBeTruthy();
});

it('keeps valid selections when switching sample runs and clears selections that become invalid', () => {
  render(<AnomalyDetection />);
  fireEvent.click(screen.getByRole('button', { name: 'Explore sample data' }));

  fireEvent.change(runSelect(), { target: { value: 'alternative-operations-a' } });
  expect(variableSelect().value).toBe('SAMPLE_SHASTA_STORAGE');
  expect(rangeSelect().value).toBe('2020-01/2025-12');

  fireEvent.change(runSelect(), { target: { value: 'alternative-operations-b' } });
  expect(variableSelect().value).toBe('SAMPLE_SHASTA_STORAGE');
  expect(rangeSelect().value).toBe('');
  expect(analyze().disabled).toBe(true);

  fireEvent.change(runSelect(), { target: { value: 'climate-stress-c' } });
  expect(variableSelect().value).toBe('');
  expect(rangeSelect().disabled).toBe(true);
  expect(within(variableSelect()).queryByRole('option', { name: 'SACRAMENTO_FLOW' })).toBeNull();
  const list = screen.getByRole('list', { name: 'Supported monthly variables' });
  expect(within(list).getAllByRole('listitem').map(item => item.textContent)).toEqual(['SAMPLE_FOLSOM_STORAGE']);
});

it('submits the selected run, variable, covered dates, and current sensitivity', () => {
  const onAnalyze = vi.fn();
  render(<AnomalyDetection onAnalyze={onAnalyze} />);
  fireEvent.click(screen.getByRole('button', { name: 'Explore sample data' }));
  fireEvent.change(rangeSelect(), { target: { value: '2025-01/2025-12' } });
  const slider = screen.getByRole('slider', { name: 'Sensitivity' });
  expect(slider.value).toBe('65');
  fireEvent.change(slider, { target: { value: '82' } });
  expect(screen.getByText('82%')).toBeTruthy();
  fireEvent.click(analyze());

  expect(onAnalyze).toHaveBeenCalledExactlyOnceWith({
    run: expect.objectContaining({ id: 'baseline-2025' }),
    variable: expect.objectContaining({ identifier: 'SAMPLE_SHASTA_STORAGE' }),
    dateRange: { startMonth: '2025-01', endMonth: '2025-12' },
    sensitivity: 82,
  });
});

it('shows each processing status and automatically opens results for the submitted selection', () => {
  vi.useFakeTimers();
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Detect anomalies' }));
  fireEvent.click(screen.getByRole('button', { name: 'Explore sample data' }));
  fireEvent.click(analyze());

  const heading = screen.getByRole('heading', { name: 'Analyzing monthly time-series data.' });
  expect(document.activeElement).toBe(heading);
  expect(screen.getByText('Baseline 2025 / SAMPLE_SHASTA_STORAGE')).toBeTruthy();
  const steps = within(screen.getByRole('list', { name: 'Analysis steps' })).getAllByRole('listitem');
  expect(steps.map(step => step.firstElementChild.textContent)).toEqual([
    'Preparing selected observations', 'Evaluating unusual patterns', 'Generating findings for review',
  ]);
  const statuses = () => steps.map(step => step.lastElementChild.textContent);
  expect(statuses()).toEqual(['In progress', 'Waiting', 'Waiting']);
  advanceAnalysis();
  expect(statuses()).toEqual(['Complete', 'In progress', 'Waiting']);
  advanceAnalysis();
  expect(statuses()).toEqual(['Complete', 'Complete', 'In progress']);
  advanceAnalysis();

  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '2 findings require review' }));
  act(() => { vi.advanceTimersByTime(6000); });
  expect(screen.getByRole('heading', { name: '2 findings require review' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Analyzing monthly time-series data.' })).toBeNull();
  const findings = screen.getByRole('region', { name: 'Flagged findings' });
  expect(within(findings).getByText('2 findings')).toBeTruthy();
  expect(within(findings).getByText('Sep 2022')).toBeTruthy();
  expect(within(findings).getByText('May 2024')).toBeTruthy();
  const chart = screen.getByRole('img', { name: 'Flagged Monthly Periods' });
  expect(Array.from(chart.querySelectorAll('circle title'), title => title.textContent))
    .toEqual(['Sep 2022 flagged observation', 'May 2024 flagged observation']);
  expect(within(chart).getByText('Observed value (TAF)')).toBeTruthy();
  const inspect = within(findings).getByRole('button', { name: 'Inspect Finding for May 2024' });
  inspectFinding(inspect);
  const details = screen.getByRole('dialog', { name: 'May 2024 finding' });
  expect(within(details).getByText('Severity: High')).toBeTruthy();
  expect(within(details).getByText('Observed: 3,680 TAF')).toBeTruthy();
  expect(within(details).getByRole('heading', { name: 'Sample explanation' })).toBeTruthy();
  expect(within(details).getByText(/spring refill/)).toBeTruthy();
  expect(within(details).getByRole('button', { name: 'Close finding details' })).toBeTruthy();
  fireEvent(details, new Event('close'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(inspect);
  expect(screen.queryByRole('button', { name: 'Cancel Analysis' })).toBeNull();
});

it('reviews one finding, reviews the rest in bulk, and starts the next analysis with fresh statuses', () => {
  vi.useFakeTimers();
  render(<AnomalyDetection />);
  fireEvent.click(screen.getByRole('button', { name: 'Explore sample data' }));
  fireEvent.click(analyze());
  for (let step = 0; step < 3; step++) advanceAnalysis();

  const panel = screen.getByRole('region', { name: 'Flagged findings' });
  const [september, may] = within(panel).getAllByRole('listitem');
  const inspectMay = within(may).getByRole('button', { name: 'Inspect Finding for May 2024' });
  inspectFinding(inspectMay);
  let dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as Reviewed' }));
  expect(within(dialog).getByRole('status').textContent).toBe('Reviewed');
  expect(within(dialog).getByRole('button', { name: 'Reviewed' }).disabled).toBe(true);
  expect(within(may).getByText('Reviewed')).toBeTruthy();
  expect(within(september).getByText('Pending review')).toBeTruthy();
  fireEvent(dialog, new Event('close'));

  inspectFinding(inspectMay);
  dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Reviewed' }).disabled).toBe(true);
  fireEvent(dialog, new Event('close'));

  fireEvent.click(within(panel).getByRole('button', { name: 'Mark as Reviewed' }));
  expect(within(panel).getByRole('button', { name: 'Reviewed' }).disabled).toBe(true);
  expect(within(september).getByText('Reviewed')).toBeTruthy();
  inspectFinding(within(september).getByRole('button', { name: 'Inspect Finding for Sep 2022' }));
  dialog = screen.getByRole('dialog', { name: 'Sep 2022 finding' });
  expect(within(dialog).getByRole('button', { name: 'Reviewed' }).disabled).toBe(true);
  fireEvent(dialog, new Event('close'));

  fireEvent.click(screen.getByRole('button', { name: 'Run Another Analysis' }));
  fireEvent.click(analyze());
  for (let step = 0; step < 3; step++) advanceAnalysis();
  expect(screen.getByRole('heading', { name: '2 findings require review' })).toBeTruthy();
  expect(screen.getAllByText('Pending review')).toHaveLength(2);
});

it('cancels an active preview, preserves the configuration, and can rerun with zero sample findings', () => {
  vi.useFakeTimers();
  render(<AnomalyDetection />);
  fireEvent.click(screen.getByRole('button', { name: 'Explore sample data' }));
  const selection = [runSelect().value, variableSelect().value];
  fireEvent.change(rangeSelect(), { target: { value: '2025-01/2025-12' } });
  fireEvent.change(screen.getByRole('slider', { name: 'Sensitivity' }), { target: { value: '82' } });
  fireEvent.click(analyze());
  advanceAnalysis();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel Analysis' }));
  act(() => { vi.runAllTimers(); });

  expect(screen.queryByRole('heading', { name: 'Flagged Monthly Periods' })).toBeNull();
  expect(document.activeElement).toBe(analyze());
  expect([runSelect().value, variableSelect().value]).toEqual(selection);
  expect(rangeSelect().value).toBe('2025-01/2025-12');
  expect(screen.getByRole('slider', { name: 'Sensitivity' }).value).toBe('82');

  fireEvent.click(analyze());
  for (let step = 0; step < 3; step++) advanceAnalysis();
  expect(screen.getByRole('heading', { name: '0 findings require review' })).toBeTruthy();
  expect(screen.getByText('No flagged findings in the selected date range.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark as Reviewed' }).disabled).toBe(true);
  expect(screen.getByRole('img', { name: 'Flagged Monthly Periods' }).querySelectorAll('circle title')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Run Another Analysis' }));
  expect([runSelect().value, variableSelect().value]).toEqual(selection);
  expect(rangeSelect().value).toBe('2025-01/2025-12');
  expect(screen.getByRole('slider', { name: 'Sensitivity' }).value).toBe('82');
});

it('uses the existing imported DSS catalog and only offers eligible monthly series', async () => {
  const fixture = `${import.meta.dirname}/../features/variableSearch/dss/fixtures/calsim_sample.dss`;
  const file = new File([readFileSync(fixture)], 'calsim_sample.dss');
  render(<App importedRuns={[{ id: 'test-run', name: 'Imported test run', file }]} />);
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Anomaly Detection' }));

  expect(runSelect().value).toBe('test-run');
  const storage = await within(variableSelect()).findByRole('option', { name: 'S_SHSTA' });
  expect(Array.from(variableSelect().options).slice(1).map(option => option.textContent)).toEqual(['C_DUMMY', 'C_SAC000', 'S_SHSTA']);
  fireEvent.change(variableSelect(), { target: { value: storage.value } });
  expect([...rangeSelect().options].slice(1).map(option => option.value)).toEqual([
    '1921-10/1951-09', '1941-10/1951-09', '1946-10/1951-09', '1950-10/1951-09',
  ]);
  fireEvent.change(rangeSelect(), { target: { value: '1950-10/1951-09' } });
  expect(analyze().disabled).toBe(false);

  const channel = within(variableSelect()).getByRole('option', { name: 'C_SAC000' });
  fireEvent.change(variableSelect(), { target: { value: channel.value } });
  expect(rangeSelect().value).toBe('');
  expect(analyze().disabled).toBe(true);

  vi.useFakeTimers();
  fireEvent.change(rangeSelect(), { target: { value: '1921-10/1931-09' } });
  fireEvent.click(analyze());
  expect(screen.getByText('Imported test run / C_SAC000')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Active run:' }).disabled).toBe(true);
  for (let step = 0; step < 3; step++) advanceAnalysis();
  expect(screen.getByRole('heading', { name: 'Analysis results' })).toBeTruthy();
  expect(screen.getByText(/Findings for this imported run will be available/)).toBeTruthy();
  vi.useRealTimers();
  const chart = await screen.findByRole('img', { name: 'Flagged Monthly Periods' });
  expect(within(chart).getByText('Observed value (CFS)')).toBeTruthy();
  expect(within(chart).getByText('Oct 1921')).toBeTruthy();
  expect(within(chart).getByText('Sep 1931')).toBeTruthy();
  expect(chart.querySelectorAll('circle title')).toHaveLength(0);
});

it('shows the singular finding count when the selected range contains one finding', () => {
  const { runs, variables } = getVariableSearchData();
  const run = runs.find(item => item.id === 'baseline-2025');
  const variable = variables.find(item => item.runId === run.id && item.identifier === 'SAMPLE_SHASTA_STORAGE');
  render(<AnalysisResults
    configuration={{ run, variable, dateRange: { startMonth: '2024-01', endMonth: '2024-12' } }}
    selection={`${run.name} / ${variable.identifier}`}
    sample
  />);

  expect(screen.getByRole('heading', { name: '1 finding requires review' })).toBeTruthy();
  const findings = screen.getByRole('region', { name: 'Flagged findings' });
  expect(within(findings).getByText('1 finding')).toBeTruthy();
  expect(within(findings).getAllByRole('button', { name: /Inspect Finding/ })).toHaveLength(1);
  const chart = screen.getByRole('img', { name: 'Flagged Monthly Periods' });
  expect(Array.from(chart.querySelectorAll('circle title'), title => title.textContent))
    .toEqual(['May 2024 flagged observation']);
});
