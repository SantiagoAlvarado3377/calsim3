import { comparisonSeriesId } from './dssComparisonProvider.js';
import { callDatabase } from '../variableSearch/database.js';

const MONTHLY_INTERVAL = /^1(?:MON|MONTH)$/i;

function pathnameParts(pathname) {
  if (typeof pathname !== 'string') return null;
  const parts = pathname.split('/');
  if (
    parts.length !== 8 ||
    parts[0] !== '' ||
    parts[4] !== '' ||
    parts[7] !== '' ||
    [parts[1], parts[2], parts[3], parts[5], parts[6]]
      .some(part => !part.trim())
  ) {
    return null;
  }

  return {
    a: parts[1],
    b: parts[2],
    c: parts[3],
    e: parts[5],
    f: parts[6],
  };
}

export function comparisonSeriesIdFromPathname(pathname) {
  const parts = pathnameParts(pathname);
  return parts ? comparisonSeriesId(parts) : null;
}

export function createDatabaseComparisonRuns(catalog) {
  const runs = (catalog?.runs ?? []).map(run => ({
    ...run,
    variables: [],
    comparisonSeriesById: {},
  }));
  const runsById = new Map(runs.map(run => [run.id, run]));
  const ambiguousIdsByRun = new Map();

  for (const variable of catalog?.variables ?? []) {
    const run = runsById.get(variable.runId);
    const parts = pathnameParts(variable.pathname);
    if (
      !run ||
      !Number.isSafeInteger(variable.id) ||
      variable.id <= 0 ||
      !parts ||
      !MONTHLY_INTERVAL.test(parts.e) ||
      !MONTHLY_INTERVAL.test(variable.interval ?? '')
    ) {
      continue;
    }

    const variableId = comparisonSeriesId(parts);
    let ambiguousIds = ambiguousIdsByRun.get(run.id);
    if (!ambiguousIds) {
      ambiguousIds = new Set();
      ambiguousIdsByRun.set(run.id, ambiguousIds);
    }
    if (ambiguousIds.has(variableId)) continue;

    if (Object.hasOwn(run.comparisonSeriesById, variableId)) {
      delete run.comparisonSeriesById[variableId];
      ambiguousIds.add(variableId);
      continue;
    }

    run.comparisonSeriesById[variableId] = {
      ...variable,
      ...parts,
      id: variable.id,
      startMonth: variable.startMonth,
      endMonth: variable.endMonth,
    };
  }

  return runs.map(run => ({
    ...run,
    variables: Object.keys(run.comparisonSeriesById),
  }));
}

export function createDatabaseComparisonProvider(runs) {
  const runsById = new Map(runs.map(run => [run.id, run]));

  return {
    async getMonthlySeries({ runId, variableId }) {
      const run = runsById.get(runId);
      if (!run) return { status: 'run-not-found' };

      const series = run.comparisonSeriesById?.[variableId];
      if (!series) return { status: 'variable-not-found' };

      const data = await callDatabase('read_variable_values', {
        variableId: series.id,
      });
      if (
        data?.variableId !== series.id ||
        !Array.isArray(data.points) ||
        typeof data.units !== 'string'
      ) {
        throw new Error('The saved comparison series response is invalid.');
      }

      return {
        status: 'ok',
        series: {
          runId,
          variableId,
          startMonth: series.startMonth,
          endMonth: series.endMonth,
          units: data.units,
          frequency: 'monthly',
          observations: data.points.map(point => {
            if (typeof point.date !== 'string' || point.date.length < 7) {
              throw new Error('The saved comparison series contains an invalid date.');
            }
            return { month: point.date.slice(0, 7), value: point.value };
          }),
          source: {
            kind: 'database',
            label: run.source || run.name,
          },
        },
      };
    },
  };
}
