import { useEffect, useRef, useState } from 'react';
import { getVariableChartData } from '../../data/variableSearch.js';
import { formatMonth } from '../variableSearch/formatMonth.js';
import { loadVariableSeries } from '../variableSearch/loadDssVariables.js';
import FlaggedMonthlyChart from './FlaggedMonthlyChart.jsx';

const sampleSeverities = { '2022-09': 'Medium', '2024-05': 'High' };

function observationsInRange(points, { startMonth, endMonth }) {
  return points.map(({ date, value }) => ({ month: date.slice(0, 7), value }))
    .filter(({ month, value }) => month >= startMonth && month <= endMonth && Number.isFinite(value));
}

function observedValue({ value, units }) {
  return [value.toLocaleString('en-US', { maximumSignificantDigits: 12 }), units].filter(Boolean).join(' ');
}

function FindingDetails({ finding, selection, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="anomaly-finding-dialog" aria-labelledby="anomaly-finding-title" onClose={onClose}>
      <h3 id="anomaly-finding-title">{formatMonth(finding.month)} finding</h3>
      <p>{selection}</p>
      <p>Observed: {observedValue(finding)}</p>
      <p>Severity: {finding.severity}</p>
      <p className="anomaly-results-note">Sample finding for engineering review.</p>
      <form method="dialog">
        <button className="anomaly-run-button" type="submit">Close</button>
      </form>
    </dialog>
  );
}

export default function AnalysisResults({ configuration, selection, sample, onReturn }) {
  const { run, variable, dateRange } = configuration;
  const [importedSeries, setImportedSeries] = useState({ status: 'loading', observations: [] });
  const [selectedFinding, setSelectedFinding] = useState(null);
  const heading = useRef(null);
  const inspectButton = useRef(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (sample) return;
    let active = true;
    loadVariableSeries(variable, run.file).then(
      points => {
        if (active) setImportedSeries({ status: 'ready', observations: observationsInRange(points, dateRange) });
      },
      () => {
        if (active) setImportedSeries({ status: 'error', observations: [] });
      },
    );
    return () => { active = false; };
  }, [sample, run.file, variable, dateRange]);

  const observations = sample
    ? observationsInRange(getVariableChartData(variable), dateRange)
    : importedSeries.observations;
  const findings = sample && run.id === 'baseline-2025' && variable.identifier === 'SAMPLE_SHASTA_STORAGE'
    ? observations.filter(({ month }) => Object.hasOwn(sampleSeverities, month))
      .map(point => ({ ...point, units: variable.units, severity: sampleSeverities[point.month] }))
    : [];
  const count = findings.length;
  const countLabel = `${count} ${count === 1 ? 'finding' : 'findings'}`;

  function closeDetails() {
    setSelectedFinding(null);
    inspectButton.current?.focus();
  }

  return (
    <section className="anomaly-run anomaly-results" aria-labelledby="anomaly-run-title">
      <div className="anomaly-outcome-heading">
        <h2 id="anomaly-run-title" ref={heading} tabIndex={-1}>
          {sample ? `${countLabel} ${count === 1 ? 'requires' : 'require'} review` : 'Analysis results'}
        </h2>
        <button className="anomaly-run-button" type="button" onClick={onReturn}>Run Another Analysis</button>
      </div>
      <div className="anomaly-results-grid">
        <section className="anomaly-run-panel" aria-labelledby="anomaly-chart-title">
          <h3 id="anomaly-chart-title">Flagged Monthly Periods</h3>
          <p className="anomaly-results-note">{selection}</p>
          {observations.length > 0 ? (
            <FlaggedMonthlyChart observations={observations} findings={findings} dateRange={dateRange} units={variable.units} />
          ) : !sample && importedSeries.status === 'loading' ? (
            <p role="status">Loading monthly observations…</p>
          ) : !sample && importedSeries.status === 'error' ? (
            <p role="alert">Unable to read monthly observations. Re-import the DSS file and try again.</p>
          ) : <p>No monthly observations in the selected date range.</p>}
          <p className="anomaly-results-note">
            {sample && 'Sample observations · '}
            {formatMonth(dateRange.startMonth)} to {formatMonth(dateRange.endMonth)}
          </p>
        </section>
        <section className="anomaly-run-panel" aria-labelledby="anomaly-findings-title">
          <h3 id="anomaly-findings-title">Flagged findings</h3>
          {sample ? (
            <>
              <p className="anomaly-finding-badge">{countLabel}</p>
              {count === 0 ? <p>No flagged findings in the selected date range.</p> : (
                <ul className="anomaly-findings-list">
                  {findings.map(finding => (
                    <li key={finding.month}>
                      <div className="anomaly-finding-heading">
                        <h4>{formatMonth(finding.month)}</h4>
                        <span className="anomaly-finding-badge">{finding.severity}</span>
                      </div>
                      <p>Observed: {observedValue(finding)}</p>
                      <button
                        className="anomaly-inspect"
                        type="button"
                        aria-label={`Inspect Finding for ${formatMonth(finding.month)}`}
                        onClick={event => {
                          inspectButton.current = event.currentTarget;
                          setSelectedFinding(finding);
                        }}
                      >
                        Inspect Finding
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="anomaly-results-note">Sample findings require engineering review.</p>
            </>
          ) : <p>Findings for this imported run will be available when the detection engine is connected.</p>}
        </section>
      </div>
      {selectedFinding && <FindingDetails finding={selectedFinding} selection={selection} onClose={closeDetails} />}
    </section>
  );
}
