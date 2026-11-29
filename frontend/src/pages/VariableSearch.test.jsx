// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import VariableSearch from './VariableSearch.jsx';

const runs = [{ id: 'run-a', name: 'Saved baseline' }, { id: 'run-b', name: 'Saved alternative' }];
const variables = Array.from({ length: 61 }, (_, index) => ({
  id: index + 1, runId: index % 2 ? 'run-b' : 'run-a', runName: runs[index % 2].name,
  identifier: `S_NODE${String(index).padStart(3, '0')}`, description: index === 30 ? 'Reservoir conservation' : `Storage ${index}`,
  location: `NODE${String(index).padStart(3, '0')}`, componentType: index % 2 ? 'FLOW' : 'STORAGE',
  nodeCategory: 'Storage', units: index % 2 ? 'CFS' : 'TAF', interval: '1Month',
  startMonth: '2000-01', endMonth: '2001-12', source: 'database',
}));
const data = { runs, variables, waterYearTypes: {} };
const success = result => ({ ok: true, result });
let call;
beforeEach(() => {
  call = vi.fn().mockResolvedValue(success(data));
  window.calsim = { call };
});
afterEach(() => { cleanup(); delete window.calsim; vi.restoreAllMocks(); });
async function open(onNavigate = vi.fn()) {
  render(<VariableSearch onNavigate={onNavigate} />);
  await screen.findByRole('table');
}
const identifiers = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)
  .map(row => within(row).getByRole('rowheader').firstChild.textContent);

describe('database Variable Search (SCRUM-212)', () => {
  it('loads only backend results, with no sample/import/file controls', async () => {
    let resolve;
    call.mockReturnValue(new Promise(done => { resolve = done; }));
    render(<VariableSearch />);
    expect(screen.getByRole('status').textContent).toContain('Loading variables from the database');
    await act(async () => resolve(success(data)));
    expect(call).toHaveBeenCalledWith('list_variables', {});
    expect(screen.getByText('61 matching variables')).toBeTruthy();
    expect(screen.queryByText(/sample data/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /import/i })).toBeNull();
    expect(document.querySelector('input[type=file]')).toBeNull();
    const row = screen.getByRole('row', { name: /S_NODE000/ });
    for (const text of ['Storage 0', 'NODE000', 'STORAGE', 'TAF', '1Month', 'Jan 2000 – Dec 2001']) {
      expect(within(row).getByText(text)).toBeTruthy();
    }
    expect(screen.getByRole('combobox', { name: 'Water Year Type' }).disabled).toBe(true);
  });

  it.each(['  s_node030  ', 'reservoir conservation', 'node030'])('searches metadata with %s only on submission', async keyword => {
    await open();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: keyword } });
    expect(screen.getByText('61 matching variables')).toBeTruthy();
    fireEvent.submit(screen.getByRole('search'));
    expect(identifiers()).toEqual(['S_NODE030']);
    expect(screen.getByText('1 matching variable')).toBeTruthy();
  });

  it.each([['Run', 'run-b'], ['Component Type', 'FLOW'], ['Units', 'CFS']])('filters saved metadata by %s', async (name, value) => {
    await open();
    fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
    expect(screen.getByText('30 matching variables')).toBeTruthy();
    expect(identifiers().every(id => Number(id.slice(-3)) % 2 === 1)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(screen.getByText('61 matching variables')).toBeTruthy();
  });

  it('sorts the complete result before pagination and resets the page after filtering', async () => {
    await open();
    expect(identifiers()[0]).toBe('S_NODE000');
    fireEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
    expect(identifiers()[0]).toBe('S_NODE025');
    fireEvent.click(screen.getByRole('button', { name: 'Identifier: sort descending' }));
    expect(identifiers()[0]).toBe('S_NODE060');
    fireEvent.change(screen.getByRole('combobox', { name: 'Rows per page' }), { target: { value: '50' } });
    expect(identifiers()).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
    expect(identifiers()).toHaveLength(11);
    fireEvent.change(screen.getByRole('combobox', { name: 'Units' }), { target: { value: 'TAF' } });
    expect(screen.getByText('Page 1 of 1')).toBeTruthy();
    expect(identifiers()).toHaveLength(31);
  });

  it('sorts descriptions and retains database run/variable identity for analysis', async () => {
    const navigate = vi.fn();
    await open(navigate);
    fireEvent.click(screen.getByRole('button', { name: 'Description: sort ascending' }));
    expect(identifiers()[0]).toBe('S_NODE030');
    fireEvent.click(screen.getByRole('radio', { name: 'Select S_NODE030 in Saved baseline for analysis' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare Runs' }));
    expect(navigate).toHaveBeenCalledWith('compare-runs', { variable: variables[30], run: runs[0] });
  });

  it('distinguishes an empty catalog from no matching results and resets search', async () => {
    await open();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(screen.getByText('No variables match your search.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset Search' }));
    expect(screen.getByText('61 matching variables')).toBeTruthy();
    cleanup();
    call.mockResolvedValue(success({ runs: [], variables: [], waterYearTypes: {} }));
    render(<VariableSearch />);
    expect(await screen.findByText(/No variables are stored in the database/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows database errors and retries without an import prompt', async () => {
    call.mockResolvedValueOnce({ ok: false, error: { code: 'database_unavailable', message: 'Unable to query the database. Please try again.' } });
    render(<VariableSearch />);
    expect((await screen.findByRole('alert')).textContent).toContain('Unable to query the database');
    fireEvent.click(screen.getByRole('button', { name: 'Retry Search' }));
    await screen.findByRole('table');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('explains missing desktop access instead of silently using placeholders', async () => {
    delete window.calsim;
    render(<VariableSearch />);
    expect((await screen.findByRole('alert')).textContent).toContain('Database access is available in the desktop app');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('ignores a late catalog response after leaving the page', async () => {
    let resolve;
    call.mockReturnValue(new Promise(done => { resolve = done; }));
    const view = render(<VariableSearch />);
    view.unmount();
    await act(async () => resolve(success(data)));
    expect(screen.queryByRole('table')).toBeNull();
  });
});

it('opens the selected database chart and restores search controls and keyboard focus on return', async () => {
  call.mockImplementation(command => Promise.resolve(success(command === 'list_variables' ? data : {
    variableId: 31, units: 'TAF', points: [{ date: '2001-01-31', value: 123 }],
  })));
  await open();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'NODE030' } });
  fireEvent.submit(screen.getByRole('search'));
  const button = screen.getByRole('button', { name: 'View Chart for S_NODE030 in Saved baseline' });
  fireEvent.click(button);
  expect(call).toHaveBeenCalledWith('read_variable_values', { variableId: 31 });
  await screen.findByRole('img', { name: 'S_NODE030 in Saved baseline' });
  fireEvent.click(screen.getByRole('button', { name: 'Return to variable search' }));
  expect(screen.getByRole('searchbox').value).toBe('NODE030');
  expect(identifiers()).toEqual(['S_NODE030']);
  expect(document.activeElement).toBe(button);
});
