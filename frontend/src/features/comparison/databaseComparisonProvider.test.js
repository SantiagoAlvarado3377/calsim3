// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { compareMonthlyRuns } from './comparisonService.js';
import {
  comparisonSeriesIdFromPathname,
  createDatabaseComparisonProvider,
  createDatabaseComparisonRuns,
} from './databaseComparisonProvider.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function run(id, name = id) {
  return {
    id,
    name,
    source: `${name}.dss`,
    status: 'ready',
  };
}

function variable(id, runId, pathname, overrides = {}) {
  return {
    id,
    runId,
    pathname,
    interval: '1MON',
    units: 'TAF',
    startMonth: '2000-01',
    endMonth: '2000-03',
    ...overrides,
  };
}

function catalog(variables) {
  return {
    runs: [run('baseline'), run('alternative')],
    variables,
  };
}

describe('database comparison provider', () => {
  it('matches canonical monthly pathnames and omits ambiguous normalized matches', () => {
    const sharedPath = '/CALSIM/S_MAIN/STORAGE//1MON/L2020/';
    const seriesId = comparisonSeriesIdFromPathname(sharedPath);
    const runs = createDatabaseComparisonRuns(catalog([
      variable(12, 'baseline', sharedPath),
      variable(13, 'baseline', '/calsim/s_main/storage//1mon/l2020/'),
      variable(21, 'alternative', '/calsim/s_main/storage//1mon/l2020/'),
      variable(14, 'baseline', '/CALSIM/S_DAILY/FLOW//1DAY/L2020/'),
      variable(22, 'alternative', '/CALSIM/S_DAILY/FLOW//1DAY/L2020/', {
        interval: '1DAY',
      }),
    ]));

    expect(runs[0].variables).not.toContain(seriesId);
    expect(runs[1].variables).toContain(seriesId);
    expect(runs[0].variables).not.toContain(
      comparisonSeriesIdFromPathname('/CALSIM/S_DAILY/FLOW//1DAY/L2020/'),
    );
    expect(comparisonSeriesIdFromPathname('/CALSIM/S_MAIN/STORAGE/01JAN2000/1MON/L2020/'))
      .toBeNull();
  });

  it('reads each run by its own numeric series id and preserves missing monthly values', async () => {
    const pathname = '/CALSIM/S_MAIN/STORAGE//1MON/L2020/';
    const variableId = comparisonSeriesIdFromPathname(pathname);
    const runs = createDatabaseComparisonRuns(catalog([
      variable(101, 'baseline', pathname),
      variable(208, 'alternative', pathname, {
        startMonth: '2000-02',
        endMonth: '2000-04',
      }),
    ]));
    const call = vi.fn(async (command, args) => ({
      ok: true,
      result: {
        variableId: args.variableId,
        units: 'TAF',
        points: args.variableId === 101
          ? [
              { date: '2000-02-29', value: 20 },
              { date: '2000-03-31', value: null },
            ]
          : [
              { date: '2000-02-29', value: 17 },
              { date: '2000-03-31', value: 30 },
            ],
      },
    }));
    vi.stubGlobal('window', { calsim: { call } });

    const result = await compareMonthlyRuns({
      baselineRunId: 'baseline',
      alternativeRunId: 'alternative',
      variableId,
      range: { start: '2000-02', end: '2000-03' },
    }, createDatabaseComparisonProvider(runs));

    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenCalledWith('read_variable_values', { variableId: 101 });
    expect(call).toHaveBeenCalledWith('read_variable_values', { variableId: 208 });
    expect(result.ok).toBe(true);
    expect(result.result.pairs).toEqual([
      { month: '2000-02', baselineValue: 20, alternativeValue: 17 },
    ]);
    expect(result.result.excludedMonths).toEqual([
      {
        month: '2000-03',
        baselineStatus: 'missing',
        alternativeStatus: 'available',
      },
    ]);
  });

  it('surfaces incompatible units and backend read failures through the comparison contract', async () => {
    const pathname = '/CALSIM/S_MAIN/STORAGE//1MON/L2020/';
    const variableId = comparisonSeriesIdFromPathname(pathname);
    const runs = createDatabaseComparisonRuns(catalog([
      variable(101, 'baseline', pathname),
      variable(208, 'alternative', pathname),
    ]));
    const request = {
      baselineRunId: 'baseline',
      alternativeRunId: 'alternative',
      variableId,
      range: { start: '2000-01', end: '2000-03' },
    };
    const call = vi.fn(async (_command, args) => ({
      ok: true,
      result: {
        variableId: args.variableId,
        units: args.variableId === 101 ? 'TAF' : 'CFS',
        points: [{ date: '2000-01-31', value: 1 }],
      },
    }));
    vi.stubGlobal('window', { calsim: { call } });

    const incompatible = await compareMonthlyRuns(
      request,
      createDatabaseComparisonProvider(runs),
    );
    expect(incompatible).toMatchObject({
      ok: false,
      error: { code: 'incompatible-units' },
    });

    call.mockRejectedValueOnce(new Error('database unavailable'));
    const failed = await compareMonthlyRuns(
      request,
      createDatabaseComparisonProvider(runs),
    );
    expect(failed).toMatchObject({
      ok: false,
      error: { code: 'data-source-error' },
    });
  });
});
