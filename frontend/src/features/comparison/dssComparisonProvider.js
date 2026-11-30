import { readSessionDssSeries } from './sessionDssReader.js';

const MONTHLY_INTERVAL = /^1(?:MON|MONTH)$/i;

export function comparisonSeriesId({ a, b, c, e, f }) {
  return JSON.stringify([a, b, c, e, f].map(part => part.toUpperCase()));
}

function isSupportedMonthlySeries(series) {
  return Boolean(
    series &&
      typeof series.a === 'string' &&
      typeof series.b === 'string' &&
      typeof series.c === 'string' &&
      typeof series.e === 'string' &&
      typeof series.f === 'string' &&
      MONTHLY_INTERVAL.test(series.e),
  );
}

// `reader` says which reader produced `catalog` ({ reader: 'python', dssPath } in the
// desktop app); series are read back through the same one. Omitted: the browser reader.
export function createDssComparisonRun(run, catalog, reader = { reader: 'browser' }) {
  const comparisonSeriesById = {};
  const ambiguousSeriesIds = new Set();

  for (const series of catalog) {
    if (!isSupportedMonthlySeries(series)) continue;
    const id = comparisonSeriesId(series);
    if (Object.hasOwn(comparisonSeriesById, id)) {
      delete comparisonSeriesById[id];
      ambiguousSeriesIds.add(id);
      continue;
    }
    if (ambiguousSeriesIds.has(id)) continue;
    comparisonSeriesById[id] = series;
  }

  return {
    ...run,
    dssReader: reader.reader,
    ...(reader.reader === 'python' ? { dssPath: reader.dssPath } : {}),
    variables: Object.keys(comparisonSeriesById),
    comparisonSeriesById,
  };
}

export function formatComparisonSeriesLabel(seriesId, baselineRun, alternativeRun) {
  const series = baselineRun?.comparisonSeriesById?.[seriesId];
  if (!series) return seriesId;

  const alternativeSeries = alternativeRun?.comparisonSeriesById?.[seriesId];
  const baselineUnits = series.units?.trim() || 'units unavailable';
  const alternativeUnits = alternativeSeries?.units?.trim() || 'units unavailable';
  const units = baselineUnits === alternativeUnits
    ? baselineUnits
    : `${baselineUnits} / ${alternativeUnits}`;
  const pathname = `/${series.a}/${series.b}/${series.c}//${series.e}/${series.f}/`;
  return `${pathname} · ${units}`;
}

export function createDssComparisonProvider(runs) {
  const runsById = new Map(runs.map(run => [run.id, run]));

  return {
    async getMonthlySeries({ runId, variableId }) {
      const run = runsById.get(runId);
      if (!run) return { status: 'run-not-found' };

      const series = run.comparisonSeriesById?.[variableId];
      if (!series) return { status: 'variable-not-found' };
      const { points, skippedBlocks } = await readSessionDssSeries(run, series);
      return {
        status: 'ok',
        series: {
          runId,
          variableId,
          startMonth: series.startMonth,
          endMonth: series.endMonth,
          units: series.units,
          frequency: 'monthly',
          skippedBlocks,
          observations: points.map(({ date, value }) => ({
            month: date.slice(0, 7),
            value,
          })),
          source: {
            kind: 'dss',
            label: run.file?.name ?? run.name,
          },
        },
      };
    },
  };
}
