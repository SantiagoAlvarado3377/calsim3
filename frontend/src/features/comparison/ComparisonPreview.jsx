import { formatMonth, formatMonthRange } from './comparisonModel.js';
import {
  calculateDifferenceMetrics,
  createMonthlyChartModel,
  formatDifferenceMetric,
} from './comparisonPresentation.js';

function PrototypeAction({
  children,
  disabled = true,
  onClick,
  showPrototypeLabel = true,
}) {
  return (
    <button
      className="comparison-prototype-action"
      type="button"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      {showPrototypeLabel ? <span>Prototype only</span> : null}
    </button>
  );
}

function overlapContent(overlap, overlapStatus) {
  if (overlapStatus === 'overlap') {
    return {
      message: `Calendar overlap: ${formatMonthRange(overlap)}`,
      isValid: true,
    };
  }
  if (overlapStatus === 'none') {
    return { message: 'No calendar date overlap', isValid: false };
  }
  if (overlapStatus === 'invalid') {
    return {
      message: 'Calendar overlap unavailable: invalid date coverage',
      isValid: false,
    };
  }
  return { message: 'Calendar overlap unavailable', isValid: false };
}

function OverlapStatus({ overlap, overlapStatus, applied = false }) {
  const { message, isValid } = overlapContent(overlap, overlapStatus);
  return (
    <>
      <p className={isValid
        ? 'comparison-overlap-status'
        : 'comparison-overlap-status comparison-overlap-status--invalid'}>
        <span className="comparison-overlap-icon" aria-hidden="true">
          {isValid ? '✓' : '!'}
        </span>
        <span>{message}</span>
      </p>
      <p className="comparison-overlap-note">
        {applied
          ? 'Comparable months count only usable paired observations in the applied range.'
          : 'Calendar coverage only; paired time-series data availability is not confirmed.'}
      </p>
    </>
  );
}

function ComparisonSetupSummary({ dateRange, overlap, overlapStatus }) {
  return (
    <aside className="comparison-summary-card" aria-label="Comparison summary">
      <p className="comparison-applied-label">Comparison setup</p>
      <dl>
        <div>
          <dt>Results</dt>
          <dd className="comparison-summary-text">
            {dateRange ? 'Not applied' : 'Unavailable'}
          </dd>
        </div>
      </dl>
      <OverlapStatus overlap={overlap} overlapStatus={overlapStatus} />
    </aside>
  );
}

function ComparisonState({ status, error }) {
  if (status === 'loading') {
    return (
      <div className="comparison-state-message" role="status">
        <h2>Applying comparison…</h2>
        <p>Aligning valid monthly observations for the selected runs.</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="comparison-state-message comparison-state-message--error">
        <h2>Comparison unavailable</h2>
        <p role="alert">
          {error?.message ?? 'Comparison data could not be loaded. Please try again.'}
        </p>
      </div>
    );
  }

  return (
    <div className="comparison-state-message">
      <h2>Comparison results</h2>
      <p>Apply a comparison to view aligned monthly results.</p>
    </div>
  );
}

function ResultChart({ result, baselineName, alternativeName, chart }) {
  if (chart.points.length === 0) {
    return (
      <p className="comparison-empty-message">
        No valid paired observations are available to chart.
      </p>
    );
  }

  const baselineLabel = baselineName ?? 'Baseline';
  const alternativeLabel = alternativeName ?? 'Alternative';
  const chartName = `${baselineLabel} and ${alternativeLabel} comparison chart`;

  return (
    <>
      <div className="comparison-legend" aria-label="Chart legend">
        <span>
          <i className="comparison-legend-line comparison-legend-line--baseline" />
          {baselineLabel}
        </span>
        <span>
          <i className="comparison-legend-line comparison-legend-line--alternative" />
          {alternativeLabel}
        </span>
      </div>
      <div className="comparison-chart">
        <span className="comparison-chart-unit">{result.units}</span>
        <svg viewBox="0 0 950 390" role="img" aria-label={chartName}>
          <title>{chartName}</title>
          <desc>
            {`${chart.points.length} valid paired monthly observations. Gaps indicate excluded months.`}
          </desc>
          <g className="comparison-chart-grid">
            {chart.yTicks.map(tick => (
              <line
                key={tick.value}
                x1={chart.plot.left}
                y1={tick.y}
                x2={chart.plot.right}
                y2={tick.y}
              />
            ))}
          </g>
          <g className="comparison-chart-y-labels">
            {chart.yTicks.map(tick => (
              <text key={tick.value} x={chart.plot.left - 12} y={tick.y + 4} textAnchor="end">
                {tick.label}
              </text>
            ))}
          </g>
          <line
            className="comparison-chart-axis"
            x1={chart.plot.left}
            y1={chart.plot.top}
            x2={chart.plot.left}
            y2={chart.plot.bottom}
          />
          <line
            className="comparison-chart-axis"
            x1={chart.plot.left}
            y1={chart.plot.bottom}
            x2={chart.plot.right}
            y2={chart.plot.bottom}
          />
          {chart.segments.map(segment => segment.length > 1 ? (
            <g key={segment[0].month}>
              <polyline
                className="comparison-chart-series comparison-chart-series--baseline"
                points={segment.map(point => `${point.x},${point.baselineY}`).join(' ')}
              />
              <polyline
                className="comparison-chart-series comparison-chart-series--alternative"
                points={segment.map(point => `${point.x},${point.alternativeY}`).join(' ')}
              />
            </g>
          ) : null)}
          {chart.points.map(point => (
            <g key={point.month}>
              <circle
                className="comparison-chart-point comparison-chart-point--baseline"
                cx={point.x}
                cy={point.baselineY}
                r="4"
              />
              <circle
                className="comparison-chart-point comparison-chart-point--alternative"
                cx={point.x}
                cy={point.alternativeY}
                r="4"
              />
            </g>
          ))}
          <g className="comparison-chart-x-labels">
            {chart.xTicks.map(tick => (
              <text key={tick.month} x={tick.x} y="368" textAnchor="middle">
                {tick.label}
              </text>
            ))}
          </g>
        </svg>
      </div>
      <p className="comparison-chart-caption">
        {baselineLabel} vs. {alternativeLabel} · {formatMonthRange(result.appliedRange)}
      </p>
    </>
  );
}

function ObservationsTable({ pairs, baselineName, alternativeName }) {
  return (
    <div className="comparison-table-wrap">
      <h3>Aligned monthly observations</h3>
      <table aria-label="Aligned monthly observations">
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">{baselineName ?? 'Baseline'}</th>
            <th scope="col">{alternativeName ?? 'Alternative'}</th>
          </tr>
        </thead>
        <tbody>
          {pairs.length > 0 ? pairs.map(pair => (
            <tr key={pair.month}>
              <th scope="row">{formatMonth(pair.month)}</th>
              <td>{pair.baselineValue}</td>
              <td>{pair.alternativeValue}</td>
            </tr>
          )) : (
            <tr>
              <td className="comparison-table-empty" colSpan="3">No paired observations</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function AppliedSummary({ result, metrics, overlap, overlapStatus }) {
  return (
    <aside className="comparison-summary-card" aria-label="Applied comparison summary">
      <p className="comparison-applied-label">Applied comparison</p>
      <dl>
        <div>
          <dt>Average difference</dt>
          <dd>{formatDifferenceMetric(metrics.averageDifference, result.units, true)}</dd>
        </div>
        <div>
          <dt>Maximum difference</dt>
          <dd>{formatDifferenceMetric(metrics.maximumDifference, result.units)}</dd>
        </div>
        <div>
          <dt>Comparable months</dt>
          <dd>{metrics.validCount}</dd>
        </div>
        <div>
          <dt>Applied range</dt>
          <dd className="comparison-summary-text">{formatMonthRange(result.appliedRange)}</dd>
        </div>
        <div>
          <dt>Frequency / units</dt>
          <dd className="comparison-summary-text">Monthly / {result.units}</dd>
        </div>
      </dl>
      <OverlapStatus overlap={overlap} overlapStatus={overlapStatus} applied />
    </aside>
  );
}

export function ComparisonPreview({
  baselineName,
  alternativeName,
  variableLabel,
  dateRange,
  overlap,
  overlapStatus,
  requestState,
}) {
  const status = requestState?.status ?? 'idle';
  const result = status === 'success' ? requestState.result : null;

  if (result) {
    const chart = createMonthlyChartModel(result);
    const normalizedPairs = chart.points.map(point => ({
      month: point.month,
      baselineValue: point.baselineValue,
      alternativeValue: point.alternativeValue,
    }));
    const metrics = calculateDifferenceMetrics(normalizedPairs);
    return (
      <section className="comparison-applied-results" aria-label="Applied comparison results">
        <article className="comparison-applied-card">
          <div className="comparison-card-heading comparison-applied-heading">
            <div>
              <h2>{variableLabel || 'Selected variable'} comparison</h2>
              <p className="comparison-source-notice">
                {result.source?.label ?? 'Comparison data source unavailable'}
              </p>
            </div>
            <p className="comparison-applied-variable">Monthly comparison</p>
          </div>
          {result.skippedDssBlocks > 0 && (
            <p className="comparison-source-notice">
              Some DSS records in the selected series could not be read. The chart and metrics use the readable paired months.
            </p>
          )}
          <ResultChart
            result={result}
            baselineName={baselineName}
            alternativeName={alternativeName}
            chart={chart}
          />
          <ObservationsTable
            pairs={normalizedPairs}
            baselineName={baselineName}
            alternativeName={alternativeName}
          />
        </article>
        <AppliedSummary
          result={result}
          metrics={metrics}
          overlap={overlap}
          overlapStatus={overlapStatus}
        />
      </section>
    );
  }

  return (
    <section className="comparison-results" aria-label="Comparison results">
      <article className="comparison-chart-card comparison-state-card">
        <ComparisonState status={status} error={requestState?.error} />
      </article>
      <ComparisonSetupSummary
        dateRange={dateRange}
        overlap={overlap}
        overlapStatus={overlapStatus}
      />
    </section>
  );
}

export { PrototypeAction };
