// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import VariableDetails from './VariableDetails.jsx';
import '../../pages/VariableSearch.css';

const variable = { id: 7, identifier: 'S_SHSTA', runName: 'Saved baseline', location: 'SHSTA', componentType: 'STORAGE', nodeCategory: 'Storage', units: 'TAF', interval: '1MON', startMonth: '1900-01', endMonth: '2099-12' };
const points = [{ date: '2000-01-31', value: 10 }, { date: '2000-02-29', value: -5 }, { date: '2000-04-30', value: 0 }];
const success = (values = points, units = 'TAF') => ({ ok: true, result: { variableId: 7, units, points: values } });
let call;
beforeEach(() => { call = vi.fn().mockResolvedValue(success()); window.calsim = { call }; });
afterEach(() => { cleanup(); delete window.calsim; vi.restoreAllMocks(); });
const show = (selected = variable) => render(<VariableDetails variable={selected} onBack={vi.fn()} />);

it('queries the selected database id, shows loading, and labels real dates and query units', async () => {
  let resolve;
  call.mockReturnValue(new Promise(done => { resolve = done; }));
  show();
  expect(screen.getByRole('status').textContent).toContain('Loading values from the database');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Variable details' })).toBe(document.activeElement);
  expect(call).toHaveBeenCalledWith('read_variable_values', { variableId: 7 });
  await act(async () => resolve(success(points, 'CFS')));
  const graph = screen.getByRole('img', { name: 'S_SHSTA in Saved baseline' });
  expect(graph.textContent).toContain('CFS');
  expect(graph.textContent).toContain('Jan 31, 2000');
  expect(graph.textContent).toContain('Apr 30, 2000');
  expect(graph.textContent).toContain('Date');
  expect(graph.textContent).not.toContain('1900');
  expect(graph.querySelector('polyline').getAttribute('points').split(' ')[0]).toBe('72,30');
  expect(graph.innerHTML).not.toMatch(/NaN|Infinity/);
});

it.each([{ values: [] }, { values: [{ date: '2000-01-31', value: null }] }])('shows an explicit no-values message without an empty graph', async ({ values }) => {
  call.mockResolvedValue(success(values));
  show();
  await screen.findByText('This variable has no values to chart.');
  expect(screen.queryByRole('img')).toBeNull();
});

it('shows a safe failure, retries the query and recovers', async () => {
  call.mockResolvedValueOnce({ ok: false, error: { message: 'Unable to query the database. Please try again.' } }).mockResolvedValueOnce(success());
  show();
  expect((await screen.findByRole('alert')).textContent).toContain('Unable to query');
  fireEvent.click(screen.getByRole('button', { name: 'Retry chart' }));
  await screen.findByRole('img');
  expect(call).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('ignores a slow response after selecting a different series', async () => {
  let first;
  call.mockReturnValueOnce(new Promise(resolve => { first = resolve; })).mockResolvedValueOnce(success(points, 'CFS'));
  const { rerender } = show();
  rerender(<VariableDetails variable={{ ...variable, id: 8, runName: 'Alternative' }} onBack={vi.fn()} />);
  await screen.findByRole('img', { name: 'S_SHSTA in Alternative' });
  await act(async () => first(success([], 'OLD')));
  expect(screen.getByRole('img').textContent).toContain('CFS');
  expect(screen.queryByText('This variable has no values to chart.')).toBeNull();
  expect(call).toHaveBeenLastCalledWith('read_variable_values', { variableId: 8 });
});

it.each([0, -10, 0.000001])('renders a visible singleton observation at %s with finite axes', async value => {
  call.mockResolvedValue(success([{ date: '2000-02-29', value }]));
  show();
  const graph = await screen.findByRole('img');
  expect(graph.querySelector('circle')).toBeTruthy();
  expect(graph.textContent).toContain('Feb 29, 2000');
  expect(graph.innerHTML).not.toMatch(/NaN|Infinity/);
});

it('breaks the line at missing observations instead of joining across the gap', async () => {
  call.mockResolvedValue(success([points[0], { date: '2000-02-29', value: null }, points[2]]));
  show();
  const graph = await screen.findByRole('img');
  expect(graph.querySelectorAll('circle')).toHaveLength(2);
  expect(graph.querySelector('polyline')).toBeNull();
});
