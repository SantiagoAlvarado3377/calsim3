import { useEffect, useMemo, useState } from 'react';
import { readSessionDssCatalog } from './sessionDssReader.js';
import { createDssComparisonRun } from './dssComparisonProvider.js';

const EMPTY_RECORDS = [];

export function useComparisonCatalog(runs, enabled = true) {
  const [snapshot, setSnapshot] = useState(null);

  useEffect(() => {
    let active = true;

    if (!enabled) {
      return () => {
        active = false;
      };
    }

    Promise.all(runs.map(async run => {
      if (!run.file) {
        return { run, error: new Error('DSS file is unavailable in this session.') };
      }

      try {
        const { catalog, ...reader } = await readSessionDssCatalog(run);
        return { run, catalog, reader };
      } catch (error) {
        console.error('[comparison]', error);
        return { run, error };
      }
    })).then(records => {
      if (active) setSnapshot({ runs, enabled, records });
    });

    return () => {
      active = false;
    };
  }, [runs, enabled]);

  const isCurrent = snapshot?.runs === runs && snapshot.enabled === enabled;
  const records = enabled && isCurrent ? snapshot.records : EMPTY_RECORDS;
  const comparisonRuns = useMemo(
    () => records
      .filter(record => record.catalog)
      .map(record => createDssComparisonRun(record.run, record.catalog, record.reader)),
    [records],
  );
  const errors = useMemo(() => records.filter(record => record.error), [records]);
  const warnings = records.filter(record => record.reader?.skippedBlocks > 0);

  return {
    loading: enabled && !isCurrent && runs.length > 0,
    comparisonRuns,
    errors,
    warnings,
  };
}
