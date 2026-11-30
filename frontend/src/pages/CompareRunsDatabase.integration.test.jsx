// @vitest-environment jsdom

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import CompareRuns from './CompareRuns.jsx';
import { comparisonSeriesIdFromPathname } from '../features/comparison/databaseComparisonProvider.js';

const { pythonCommand } = createRequire(import.meta.url)('../../electron/backend.cjs');
const python = pythonCommand();
const repoRoot = resolve(import.meta.dirname, '../../..');
const servicePath = join(repoRoot, 'backend/service.py');
const tempDirectories = new Set();
let activeService;

function createDataDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'calsim-compare-runs-'));
  tempDirectories.add(directory);
  return directory;
}

function seedDatabase(dataDirectory) {
  const seedScript = `
import sys
from pathlib import Path
sys.path.insert(0, str(Path.cwd() / "backend"))
import database

connection = database.connect(Path(sys.argv[1]) / database.DB_FILE_NAME)

def add_run(run_id, name, source, imported_at):
    connection.execute(
        "INSERT INTO runs (id, name, source_file_name, imported_at, status) "
        "VALUES (?, ?, ?, ?, 'ready')",
        (run_id, name, source, imported_at),
    )

def add_series(run_id, pathname, units, points):
    parts = pathname.split("/")
    connection.execute(
        "INSERT INTO series "
        "(run_id, pathname, part_a, part_b, part_c, part_e, part_f, units, "
        "start_date, end_date, value_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (run_id, pathname, parts[1], parts[2], parts[3], parts[5], parts[6],
         units, points[0][0], points[-1][0], len(points)),
    )
    series_id = connection.execute("SELECT last_insert_rowid()").fetchone()[0]
    connection.executemany(
        "INSERT INTO series_values (series_id, date, value) VALUES (?, ?, ?)",
        [(series_id, date, value) for date, value in points],
    )

add_run("baseline", "Baseline", "baseline.dss", "2020-01-01T00:00:00.000Z")
add_run("alternative", "Alternative", "alternative.dss", "2020-02-01T00:00:00.000Z")
add_run("copy", "Baseline copy", "baseline.dss", "2020-03-01T00:00:00.000Z")

main_path = "/CALSIM/S_MAIN/STORAGE//1MON/L2020/"
zero_path = "/CALSIM/S_ZERO/STORAGE//1MON/L2020/"
bad_path = "/CALSIM/S_BAD/STORAGE//1MON/L2020/"
disjoint_path = "/CALSIM/S_DISJOINT/STORAGE//1MON/L2020/"

base_main = [
    ("2020-01-31", 10.0), ("2020-02-29", 20.0),
    ("2020-03-31", None), ("2020-04-30", 40.0),
]
alternative_main = [
    ("2020-02-29", 17.0), ("2020-03-31", 30.0),
    ("2020-04-30", 50.0), ("2020-05-31", 60.0),
]
zero_points = [
    ("2020-01-31", 5.0), ("2020-02-29", 8.0), ("2020-03-31", 13.0),
]

add_series("baseline", main_path, "TAF", base_main)
add_series("baseline", zero_path, "TAF", zero_points)
add_series("baseline", bad_path, "TAF", [("2020-01-31", 1.0)])
add_series("baseline", disjoint_path, "TAF", [("2000-01-31", 1.0)])

add_series("alternative", main_path, "TAF", alternative_main)
add_series("alternative", zero_path, "TAF", zero_points)
add_series("alternative", bad_path, "CFS", [("2020-01-31", 2.0)])
add_series("alternative", disjoint_path, "TAF", [("2001-01-31", 1.0)])

add_series("copy", main_path, "TAF", base_main)
add_series("copy", zero_path, "TAF", zero_points)
connection.commit()
connection.close()
`;
  execFileSync(python.command, [...python.args, '-c', seedScript, dataDirectory], {
    cwd: repoRoot,
    stdio: 'pipe',
  });
}

async function startService(dataDirectory) {
  const child = spawn(python.command, [...python.args, servicePath, '--data-dir', dataDirectory], {
    cwd: repoRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  let requestId = 0;
  child.stderr.on('data', () => {});

  lines.on('line', line => {
    const reply = JSON.parse(line);
    const resolveRequest = pending.get(reply.id);
    if (resolveRequest) {
      pending.delete(reply.id);
      resolveRequest(reply);
    }
  });
  child.on('exit', code => {
    for (const [id, resolveRequest] of pending) {
      pending.delete(id);
      resolveRequest({
        id,
        ok: false,
        error: { code: 'backend_unavailable', message: `Service exited (${code}).` },
      });
    }
  });

  const callReply = (command, args = {}) => new Promise((resolveRequest, rejectRequest) => {
    const id = ++requestId;
    pending.set(id, resolveRequest);
    child.stdin.write(`${JSON.stringify({ id, command, args })}\n`, error => {
      if (error) {
        pending.delete(id);
        rejectRequest(error);
      }
    });
  });
  const call = async (command, args) => {
    const reply = await callReply(command, args);
    if (!reply.ok) {
      throw new Error(reply.error?.message ?? 'Database command failed.');
    }
    return reply.result;
  };

  const service = {
    child,
    call,
    callReply,
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        child.stdin.end();
        await once(child, 'exit');
      }
      lines.close();
    },
  };
  await call('ping');
  return service;
}

function renderCompareRuns(analysisSelection) {
  render(<CompareRuns analysisSelection={analysisSelection} />);
}

beforeAll(async () => {
  const dataDirectory = createDataDirectory();
  seedDatabase(dataDirectory);
  activeService = await startService(dataDirectory);
  window.calsim = { call: activeService.callReply };
}, 30000);

afterEach(cleanup);

afterAll(async () => {
  delete window.calsim;
  if (activeService) await activeService.close();
  for (const directory of tempDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);

describe('Compare Runs database integration', () => {
  it('uses the Python service for handoff, monthly alignment, metrics, swapping, zero results, and errors', async () => {
    const mainPath = '/CALSIM/S_MAIN/STORAGE//1MON/L2020/';
    const zeroPath = '/CALSIM/S_ZERO/STORAGE//1MON/L2020/';
    const badPath = '/CALSIM/S_BAD/STORAGE//1MON/L2020/';
    const disjointPath = '/CALSIM/S_DISJOINT/STORAGE//1MON/L2020/';
    const catalog = await activeService.call('list_variables');
    const mainRows = catalog.variables.filter(row => row.pathname === mainPath);
    expect(mainRows.map(row => row.runId).sort()).toEqual([
      'alternative',
      'baseline',
      'copy',
    ]);
    expect(new Set(mainRows.map(row => row.id)).size).toBe(3);

    const baselineSeriesId = mainRows.find(row => row.runId === 'baseline').id;
    const alternativeSeriesId = mainRows.find(row => row.runId === 'alternative').id;
    const selection = {
      run: { id: 'baseline', name: 'Baseline', source: 'baseline.dss' },
      variable: {
        pathname: mainPath,
        identifier: 'S_MAIN',
        units: 'TAF',
        interval: '1MON',
      },
    };
    renderCompareRuns(selection);

    await screen.findByRole('option', { name: 'Baseline' });
    expect(screen.getByLabelText('Comparison data source').value).toBe('database');
    expect(screen.getByLabelText('Baseline run').value).toBe('baseline');
    expect(screen.getByLabelText('Variable').value)
      .toBe(comparisonSeriesIdFromPathname(mainPath));

    fireEvent.change(screen.getByLabelText('Alternative run'), {
      target: { value: 'alternative' },
    });
    expect(screen.getByLabelText('Overlapping dates').textContent)
      .toContain('Feb 2020 – Apr 2020');
    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));

    const chart = await screen.findByRole('img', {
      name: 'Baseline and Alternative comparison chart',
    });
    expect(chart).toBeTruthy();
    const heading = screen.getByRole('heading', { level: 2, name: /comparison$/ });
    expect(heading.textContent).toBe(`${mainPath} · TAF comparison`);
    expect(heading.textContent).not.toContain('["');
    const table = within(screen.getByRole('table', { name: 'Aligned monthly observations' }));
    expect(table.getByText('Feb 2020')).toBeTruthy();
    expect(table.getByText('Apr 2020')).toBeTruthy();
    expect(table.queryByText('Mar 2020')).toBeNull();
    const summary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    expect(summary.getByText('Average difference').nextElementSibling.textContent)
      .toBe('+3.5 TAF');
    expect(summary.getByText('Maximum difference').nextElementSibling.textContent)
      .toBe('10 TAF');
    expect(summary.getByText('Comparable months').nextElementSibling.textContent).toBe('2');
    expect(screen.getByText('Baseline: baseline.dss; Alternative: alternative.dss')).toBeTruthy();

    const baseValues = await activeService.call('read_variable_values', {
      variableId: baselineSeriesId,
    });
    const alternativeValues = await activeService.call('read_variable_values', {
      variableId: alternativeSeriesId,
    });
    expect(baseValues.points).toEqual(expect.arrayContaining([
      { date: '2020-03-31', value: null },
    ]));
    expect(alternativeValues.points).toEqual(expect.arrayContaining([
      { date: '2020-04-30', value: 50 },
    ]));
    const baselineByMonth = new Map(baseValues.points.map(point => [
      point.date.slice(0, 7),
      point.value,
    ]));
    const alternativeByMonth = new Map(alternativeValues.points.map(point => [
      point.date.slice(0, 7),
      point.value,
    ]));
    const independentDifferences = [...alternativeByMonth]
      .filter(([month, value]) => (
        month >= '2020-02' &&
        month <= '2020-04' &&
        value !== null &&
        baselineByMonth.get(month) !== null &&
        baselineByMonth.has(month)
      ))
      .map(([month, value]) => value - baselineByMonth.get(month));
    const independentAverage = independentDifferences.reduce(
      (total, difference) => total + difference,
      0,
    ) / independentDifferences.length;
    const independentMaximum = Math.max(...independentDifferences.map(Math.abs));
    const independentAverageLabel = independentAverage > 0
      ? `+${independentAverage}`
      : String(independentAverage);
    expect(summary.getByText('Average difference').nextElementSibling.textContent)
      .toBe(`${independentAverageLabel} TAF`);
    expect(summary.getByText('Maximum difference').nextElementSibling.textContent)
      .toBe(`${independentMaximum} TAF`);

    fireEvent.click(screen.getByRole('button', { name: 'Swap Runs' }));
    expect(screen.getByLabelText('Baseline run').value).toBe('alternative');
    expect(screen.getByLabelText('Alternative run').value).toBe('baseline');
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    await screen.findByRole('img', {
      name: 'Alternative and Baseline comparison chart',
    });
    const swappedSummary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    const swappedAverage = -independentAverage;
    expect(swappedSummary.getByText('Average difference').nextElementSibling.textContent)
      .toBe(`${swappedAverage} TAF`);
    expect(swappedSummary.getByText('Maximum difference').nextElementSibling.textContent)
      .toBe(`${independentMaximum} TAF`);

    fireEvent.change(screen.getByLabelText('Alternative run'), {
      target: { value: 'copy' },
    });
    fireEvent.change(screen.getByLabelText('Baseline run'), {
      target: { value: 'baseline' },
    });
    fireEvent.change(screen.getByLabelText('Variable'), {
      target: { value: comparisonSeriesIdFromPathname(zeroPath) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    await screen.findByRole('img', { name: 'Baseline and Baseline copy comparison chart' });
    const zeroSummary = within(screen.getByRole('complementary', {
      name: 'Applied comparison summary',
    }));
    expect(zeroSummary.getByText('Average difference').nextElementSibling.textContent)
      .toBe('0 TAF');
    expect(zeroSummary.getByText('Maximum difference').nextElementSibling.textContent)
      .toBe('0 TAF');

    fireEvent.change(screen.getByLabelText('Alternative run'), {
      target: { value: 'alternative' },
    });
    fireEvent.change(screen.getByLabelText('Variable'), {
      target: { value: comparisonSeriesIdFromPathname(badPath) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'incompatible units',
    );
    expect(screen.queryByRole('img', { name: /comparison chart/i })).toBeNull();

    fireEvent.change(screen.getByLabelText('Variable'), {
      target: { value: comparisonSeriesIdFromPathname(disjointPath) },
    });
    expect(screen.getByText('The selected monthly series do not have overlapping dates.'))
      .toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apply Comparison' }).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Variable'), {
      target: { value: comparisonSeriesIdFromPathname(mainPath) },
    });
    execFileSync(python.command, [...python.args, '-c', `
import sqlite3, sys
connection = sqlite3.connect(sys.argv[1])
connection.execute("DROP TABLE series_values")
connection.commit()
connection.close()
`, join(tempDirectories.values().next().value, 'calsim.db')], {
      cwd: repoRoot,
      stdio: 'pipe',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Comparison' }));
    expect((await screen.findByRole('alert')).textContent)
      .toContain('Comparison data could not be loaded');
  }, 30000);

  it('shows an explicit empty state for a working service with no imported runs', async () => {
    const emptyDirectory = createDataDirectory();
    const emptyService = await startService(emptyDirectory);
    window.calsim = { call: emptyService.callReply };

    try {
      render(<CompareRuns />);
      expect(await screen.findByText('No saved simulation runs are ready to compare.'))
        .toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Apply Comparison' }).disabled).toBe(true);
    } finally {
      cleanup();
      await emptyService.close();
      window.calsim = { call: activeService.callReply };
    }
  }, 30000);
});
