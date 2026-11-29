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
import { useComparisonCatalog } from '../features/comparison/useComparisonCatalog.js';
import { DssFormatError } from '../features/variableSearch/dss/readDssCatalog.js';
import './CompareRuns.css';
import AnalysisInput from '../components/AnalysisInput.jsx';

const idleRequest = { status: 'idle', result: null, error: null };

function CompareRuns({ runs: suppliedRuns, compare, analysisSelection }) {
  const { runs: importedRuns } = useContext(ActiveRunContext);
  const sourceRuns = suppliedRuns ?? importedRuns;
  const usesDssProvider = typeof compare !== 'function';
  const catalog = useComparisonCatalog(sourceRuns, usesDssProvider);
  const comparisonRuns = usesDssProvider ? catalog.comparisonRuns : sourceRuns;
  const preferredRunId = analysisSelection?.run?.id;
  const preferredVariableId = analysisSelection?.variable?.dssPath
    ? comparisonSeriesId(analysisSelection.variable.dssPath)
    : null;
  const preferredSelection = useMemo(() => ({
    baselineRunId: preferredRunId,
    variableId: preferredVariableId,
  }), [preferredRunId, preferredVariableId]);
  const dssProvider = useMemo(
    () => createDssComparisonProvider(comparisonRuns),
    [comparisonRuns],
  );
  const compareRuns = compare ?? (request => compareMonthlyRuns(request, dssProvider));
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
  const catalogErrors = catalog.errors.map(({ run, error }) => ({
    runName: run.name,
    message: error instanceof DssFormatError
      ? error.message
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
        <ComparisonControls
          runs={comparisonRuns}
          baselineRunId={state.baselineRunId}
          alternativeRunId={state.alternativeRunId}
          variables={variableOptions}
          variable={state.variable}
          range={state.dateRange}
          overlap={view.overlap}
          dateExpanded={dateExpanded}
          loading={catalog.loading}
          onBaselineChange={runId => selectRun('baseline', runId)}
          onAlternativeChange={runId => selectRun('alternative', runId)}
          onVariableChange={selectVariable}
          onDateToggle={() => setDateExpanded(isExpanded => !isExpanded)}
          onStartChange={start => updateDateRange({ start, end: state.dateRange.end })}
          onEndChange={end => updateDateRange({ start: state.dateRange.start, end })}
        />

        <div className="comparison-feedback" aria-live="polite">
          {catalog.loading && <p role="status">Reading imported DSS catalogs…</p>}
          {!catalog.loading && sourceRuns.length === 0 && (
            <p>Import two DSS runs to compare their monthly series.</p>
          )}
          {!catalog.loading && sourceRuns.length > 0 && comparisonRuns.length < 2 && (
            <p>Two readable DSS files are required for comparison.</p>
          )}
          {catalogErrors.map(({ runName, message }) => (
            <p key={runName}>{runName}: {message}</p>
          ))}
          {view.messages.map(message => <p key={message}>{message}</p>)}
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
