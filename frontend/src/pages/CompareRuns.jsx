import { useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import PageHeader from '../components/PageHeader.jsx';
import { ActiveRunContext } from '../components/ActiveRunContext.js';
import { ComparisonControls } from '../features/comparison/ComparisonControls.jsx';
import { ComparisonPreview, PrototypeAction } from '../features/comparison/ComparisonPreview.jsx';
import {
  createComparisonState,
  deriveComparisonView,
  transitionComparison,
} from '../features/comparison/comparisonModel.js';
import { compareMonthlyRuns } from '../features/comparison/comparisonService.js';
import {
  comparisonSeriesId,
  createDssComparisonProvider,
  formatComparisonSeriesLabel,
} from '../features/comparison/dssComparisonProvider.js';
import {
  comparisonSeriesIdFromPathname,
  createDatabaseComparisonProvider,
  createDatabaseComparisonRuns,
} from '../features/comparison/databaseComparisonProvider.js';
import { useComparisonCatalog } from '../features/comparison/useComparisonCatalog.js';
import { useDatabaseCatalog } from '../features/variableSearch/useDatabaseCatalog.js';
import { DssFormatError } from '../features/variableSearch/dss/readDssCatalog.js';
import { DesktopDssError } from '../features/comparison/sessionDssReader.js';
import './CompareRuns.css';
import AnalysisInput from '../components/AnalysisInput.jsx';

const idleRequest = { status: 'idle', result: null, error: null };

function CompareRuns({
  runs: suppliedRuns,
  compare,
  analysisSelection,
  initialDataSource = 'database',
}) {
  const [dataSource, setDataSource] = useState(initialDataSource);
  const { runs: importedRuns } = useContext(ActiveRunContext);
  const sourceRuns = suppliedRuns ?? importedRuns;
  const databaseCatalog = useDatabaseCatalog();
  const usesDssProvider = dataSource === 'session' && typeof compare !== 'function';
  const sessionCatalog = useComparisonCatalog(sourceRuns, usesDssProvider);
  const databaseRuns = useMemo(
    () => createDatabaseComparisonRuns(databaseCatalog.data),
    [databaseCatalog.data],
  );
  const comparisonRuns = dataSource === 'database'
    ? databaseRuns
    : (usesDssProvider ? sessionCatalog.comparisonRuns : sourceRuns);
  const catalogLoading = dataSource === 'database'
    ? databaseCatalog.status === 'loading'
    : sessionCatalog.loading;
  const preferredRunId = analysisSelection?.run?.id;
  const selectedPath = analysisSelection?.variable?.pathname ??
    analysisSelection?.variable?.dssPath;
  const preferredVariableId = typeof selectedPath === 'string'
    ? comparisonSeriesIdFromPathname(selectedPath)
    : (selectedPath ? comparisonSeriesId(selectedPath) : null);
  const preferredSelection = useMemo(() => ({
    baselineRunId: preferredRunId,
    variableId: preferredVariableId,
  }), [preferredRunId, preferredVariableId]);
  const dssProvider = useMemo(
    () => createDssComparisonProvider(comparisonRuns),
    [comparisonRuns],
  );
  const databaseProvider = useMemo(
    () => createDatabaseComparisonProvider(comparisonRuns),
    [comparisonRuns],
  );
  const compareRuns = compare ?? (request => compareMonthlyRuns(
    request,
    dataSource === 'database' ? databaseProvider : dssProvider,
  ));
  const [state, dispatch] = useReducer(
    (currentState, action) => transitionComparison(
      currentState,
      action,
      action.type === 'sync-runs' ? action.runs : comparisonRuns,
    ),
    { runs: comparisonRuns, preferred: preferredSelection },
    initial => createComparisonState(initial.runs, initial.preferred),
  );
  const [dateExpanded, setDateExpanded] = useState(false);
  const [requestState, setRequestState] = useState(idleRequest);
  const requestVersion = useRef(0);
  const view = deriveComparisonView(state, comparisonRuns);
  const requestContext = useMemo(() => ({
    runs: comparisonRuns,
    baselineRunId: state.baselineRunId,
    alternativeRunId: state.alternativeRunId,
    variable: state.variable,
    start: state.dateRange?.start,
    end: state.dateRange?.end,
  }), [
    comparisonRuns,
    state.baselineRunId,
    state.alternativeRunId,
    state.variable,
    state.dateRange?.start,
    state.dateRange?.end,
  ]);
  const currentRequestState = requestState.context === requestContext
    ? requestState
    : idleRequest;
  const canSwapRuns = Boolean(
    view.baselineRun &&
      view.alternativeRun &&
      view.baselineRun.id !== view.alternativeRun.id,
  );

  useEffect(() => {
    requestVersion.current += 1;
    dispatch({
      type: 'sync-runs',
      runs: comparisonRuns,
      preferred: preferredSelection,
    });
  }, [comparisonRuns, preferredSelection]);

  const invalidateComparison = () => {
    requestVersion.current += 1;
    setRequestState(idleRequest);
  };

  const selectRun = (role, runId) => {
    invalidateComparison();
    dispatch({ type: 'select-run', role, runId });
    setDateExpanded(false);
  };

  const updateDateRange = range => {
    invalidateComparison();
    dispatch({ type: 'select-date-range', range });
  };

  const selectVariable = variable => {
    invalidateComparison();
    dispatch({ type: 'select-variable', variable });
  };

  const handleSwapRuns = () => {
    invalidateComparison();
    dispatch({ type: 'swap-runs' });
    setDateExpanded(false);
  };

  const selectDataSource = event => {
    invalidateComparison();
    setDataSource(event.target.value);
    setDateExpanded(false);
  };

  const handleApplyComparison = async () => {
    if (!view.isValid || currentRequestState.status === 'loading') return;

    const currentRequestVersion = requestVersion.current + 1;
    requestVersion.current = currentRequestVersion;
    setRequestState({
      status: 'loading',
      result: null,
      error: null,
      context: requestContext,
    });
    let response;
    try {
      response = await compareRuns({
        baselineRunId: state.baselineRunId,
        alternativeRunId: state.alternativeRunId,
        variableId: state.variable,
        range: { ...state.dateRange },
      });
    } catch {
      response = {
        ok: false,
        error: {
          code: 'data-source-error',
          message: 'Comparison data could not be loaded. Please try again.',
        },
      };
    }

    if (requestVersion.current === currentRequestVersion) {
      setRequestState(response.ok
        ? { status: 'success', result: response.result, error: null, context: requestContext }
        : { status: 'error', result: null, error: response.error, context: requestContext });
    }
  };

  const variableOptions = view.sharedVariables.map(variableId => (
    view.baselineRun?.comparisonSeriesById
      ? {
          id: variableId,
          label: formatComparisonSeriesLabel(
            variableId,
            view.baselineRun,
            view.alternativeRun,
          ),
        }
      : variableId
  ));
  const appliedVariableId = currentRequestState.result?.variableId;
  const appliedVariableOption = variableOptions.find(option => (
    (typeof option === 'string' ? option : option.id) === appliedVariableId
  ));
  const appliedVariableLabel = typeof appliedVariableOption === 'string'
    ? appliedVariableOption
    : appliedVariableOption?.label;
  const catalogErrors = sessionCatalog.errors.map(({ run, error }) => ({
    runName: run.name,
    // Desktop (pydsstools) messages are already actionable, e.g. DSS 6 off Windows.
    message: error instanceof DesktopDssError ? error.message : error instanceof DssFormatError
      ? (error.code === 'unsupported-version'
        ? `${error.message} Convert this file to DSS 7 (for example with HEC-DSSVue) and import it again.`
        : error.message)
      : 'Unable to read this DSS file. Re-import the file and try again.',
  }));

  return (
    <main className="comparison-page" aria-labelledby="comparison-title">
      <PageHeader id="comparison-title" title="Compare Simulation Runs" />

      <div className="comparison-workspace">
        <AnalysisInput selection={analysisSelection} />
        {analysisSelection && (
          <p>
            The Variable Search selection is retained. Its run and monthly series are
            preselected when another imported run contains the same DSS pathname.
          </p>
        )}
        <div className="comparison-source-select">
          <label htmlFor="comparison-data-source">Comparison data source</label>
          <select
            id="comparison-data-source"
            value={dataSource}
            onChange={selectDataSource}
          >
            <option value="database">Saved database</option>
            <option value="session">Session DSS files</option>
          </select>
        </div>
        <ComparisonControls
          runs={comparisonRuns}
          baselineRunId={state.baselineRunId}
          alternativeRunId={state.alternativeRunId}
          variables={variableOptions}
          variable={state.variable}
          range={state.dateRange}
          overlap={view.overlap}
          dateExpanded={dateExpanded}
          loading={catalogLoading}
          loadingLabel={dataSource === 'database'
            ? 'Loading saved runs…'
            : 'Loading DSS catalogs…'}
          onBaselineChange={runId => selectRun('baseline', runId)}
          onAlternativeChange={runId => selectRun('alternative', runId)}
          onVariableChange={selectVariable}
          onDateToggle={() => setDateExpanded(isExpanded => !isExpanded)}
          onStartChange={start => updateDateRange({ start, end: state.dateRange.end })}
          onEndChange={end => updateDateRange({ start: state.dateRange.start, end })}
        />

        <div className="comparison-feedback" aria-live="polite">
          {catalogLoading && (
            <p role="status">{dataSource === 'database'
              ? 'Loading saved runs and variables…'
              : 'Reading imported DSS catalogs…'}</p>
          )}
          {dataSource === 'database' && databaseCatalog.status === 'error' && (
            <p role="alert">
              {databaseCatalog.error?.message ?? 'Saved comparison data could not be loaded.'}{' '}
              <button type="button" onClick={databaseCatalog.retry}>Retry</button>
            </p>
          )}
          {dataSource === 'database' &&
            databaseCatalog.status === 'ready' &&
            comparisonRuns.length === 0 && (
              <p>No saved simulation runs are ready to compare.</p>
          )}
          {dataSource === 'database' &&
            databaseCatalog.status === 'ready' &&
            comparisonRuns.length === 1 && (
              <p>At least two saved simulation runs are required for comparison.</p>
          )}
          {dataSource === 'session' && !catalogLoading && sourceRuns.length === 0 && (
            <p>Import two DSS runs to compare their monthly series.</p>
          )}
          {dataSource === 'session' &&
            !catalogLoading &&
            sourceRuns.length > 0 &&
            comparisonRuns.length < 2 && (
              <p>Two readable DSS files are required for comparison.</p>
          )}
          {catalogErrors.map(({ runName, message }) => (
            <p key={runName}>{runName}: {message}</p>
          ))}
          {sessionCatalog.warnings.map(({ run, reader }) => (
            <p key={run.id}>
              {run.name}: {reader.skippedBlocks} unreadable DSS {reader.skippedBlocks === 1 ? 'record was' : 'records were'} skipped while loading monthly series.
            </p>
          ))}
          {comparisonRuns.length >= 2 &&
            view.messages.map(message => <p key={message}>{message}</p>)}
        </div>

        <div className="comparison-actions">
          <PrototypeAction
            disabled={!canSwapRuns}
            onClick={handleSwapRuns}
            showPrototypeLabel={false}
          >
            Swap Runs
          </PrototypeAction>
          <PrototypeAction
            disabled={!view.isValid || currentRequestState.status === 'loading'}
            onClick={handleApplyComparison}
            showPrototypeLabel={false}
          >
            {currentRequestState.status === 'loading' ? 'Applying…' : 'Apply Comparison'}
          </PrototypeAction>
        </div>

        <ComparisonPreview
          baselineName={view.baselineRun?.name}
          alternativeName={view.alternativeRun?.name}
          variableLabel={appliedVariableLabel}
          dateRange={state.dateRange}
          overlap={view.overlap}
          overlapStatus={view.overlapStatus}
          requestState={currentRequestState}
        />
      </div>
    </main>
  );
}

export default CompareRuns;
