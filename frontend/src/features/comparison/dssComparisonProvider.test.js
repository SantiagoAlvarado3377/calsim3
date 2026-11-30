import { File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareMonthlyRuns } from './comparisonService.js';
import {
  comparisonSeriesId,
  createDssComparisonProvider,
  createDssComparisonRun,
} from './dssComparisonProvider.js';
import { readDssCatalog } from '../variableSearch/dss/readDssCatalog.js';

const fixtureBytes = readFileSync(new URL(
  '../variableSearch/dss/fixtures/calsim_sample.dss',
  import.meta.url,
));
// This reference was independently read from the binary by HEC's hecdss library.
const reference = JSON.parse(readFileSync(new URL(
  '../variableSearch/dss/fixtures/calsim_sample.json',
  import.meta.url,
), 'utf8'));

function importedRun(id, name) {
  return {
    id,
    name,
    source: `${name}.dss`,
    file: new File([fixtureBytes], `${name}.dss`),
  };
}

async function comparisonRun(run) {
  return createDssComparisonRun(run, await readDssCatalog(run.file));
}

describe('DSS comparison provider', () => {
  it('exposes unambiguous one-month series and excludes unsupported intervals', async () => {
    const run = await comparisonRun(importedRun('run-a', 'Baseline'));
    const storage = reference.series.find(series => (
      series.b === 'S_SHSTA' && series.c === 'STORAGE'
    ));
    const storageId = comparisonSeriesId(storage);

    expect(run.variables).toContain(storageId);
    expect(run.comparisonSeriesById[storageId]).toMatchObject({
      a: storage.a,
      b: storage.b,
      c: storage.c,
      e: storage.e,
      f: storage.f,
      units: 'TAF',
      startMonth: '1921-10',
      endMonth: '1951-09',
    });
    expect(run.variables).not.toContain(
      comparisonSeriesId(reference.series.find(series => series.b === 'I_SHSTA')),
    );
    expect(run.variables).not.toContain(
      comparisonSeriesId(reference.series.find(series => series.b === 'GAGE_KESWICK')),
    );
  });

  it('returns actual DSS points and compares them against independently verified values', async () => {
    const baseline = await comparisonRun(importedRun('run-a', 'Baseline'));
    const alternative = await comparisonRun(importedRun('run-b', 'Alternative'));
    const provider = createDssComparisonProvider([baseline, alternative]);
    const expected = reference.series.find(series => (
      series.b === 'DEL_SAC_NOD' && series.c === 'DELIVERY-SHORTAGE'
    ));
    const variableId = comparisonSeriesId(expected);
    const expectedObservations = expected.points.map(point => ({
      month: point.date.slice(0, 7),
      value: point.value,
    }));

    const response = await provider.getMonthlySeries({
      runId: baseline.id,
      variableId,
    });
    expect(response).toMatchObject({
      status: 'ok',
      series: {
        runId: baseline.id,
        variableId,
        units: 'TAF',
        frequency: 'monthly',
        source: { kind: 'dss', label: 'Baseline.dss' },
        observations: expectedObservations,
      },
    });

    const comparison = await compareMonthlyRuns({
      baselineRunId: baseline.id,
      alternativeRunId: alternative.id,
      variableId,
      range: {
        start: expected.startMonth,
        end: expected.endMonth,
      },
    }, provider);

    expect(comparison).toMatchObject({
      ok: true,
      result: {
        appliedRange: { start: expected.startMonth, end: expected.endMonth },
        units: 'TAF',
        comparableMonths: expected.points.length,
        pairs: expectedObservations.map(({ month, value }) => ({
          month,
          baselineValue: value,
          alternativeValue: value,
        })),
      },
    });
    expect(comparison.result.excludedMonths).toHaveLength(3);
    expect(comparison.result.excludedMonths.map(({ month }) => month)).toEqual([
      '1922-07',
      '1922-11',
      '1923-03',
    ]);
  });

  it('reports missing imported runs and unshared series through the provider contract', async () => {
    const run = await comparisonRun(importedRun('run-a', 'Baseline'));
    const provider = createDssComparisonProvider([run]);

    await expect(provider.getMonthlySeries({
      runId: 'missing-run',
      variableId: 'series',
    })).resolves.toEqual({ status: 'run-not-found' });
    await expect(provider.getMonthlySeries({
      runId: run.id,
      variableId: 'unshared-series',
    })).resolves.toEqual({ status: 'variable-not-found' });
  });
});
