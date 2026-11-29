import { useEffect, useRef } from 'react';
import { formatMonth } from './formatMonth.js';
import { formatDate } from './formatDate.js';
import { useDatabaseValues } from './useDatabaseValues.js';
import VariableChart from './VariableChart.jsx';

function VariableDetails({ variable, waterYearType, waterYears, onBack }) {
  const headingRef = useRef(null);
  const values = useDatabaseValues(variable);
  const points = values.data?.points;
  const hasValues = points?.some(point => point.value !== null);
  const chartRange = points?.length ? `${formatDate(points[0].date)} – ${formatDate(points.at(-1).date)}` : '';
  const dateRange = `${formatMonth(variable.startMonth)} – ${formatMonth(variable.endMonth)}`;

  useEffect(() => {
    headingRef.current.focus();
  }, []);

  return (
    <section className="variable-details variable-search-content" aria-labelledby="variable-details-title">
      <button type="button" onClick={onBack}>Return to variable search</button>
      <h2 id="variable-details-title" ref={headingRef} tabIndex={-1}>Variable details</h2>

      <dl className="variable-details-metadata">
        <div><dt>Identifier</dt><dd>{variable.identifier}</dd></div>
        <div><dt>Mapped location</dt><dd>{variable.location || '—'}</dd></div>
        <div><dt>Run</dt><dd>{variable.runName}</dd></div>
        <div><dt>Component type</dt><dd>{variable.componentType}</dd></div>
        <div><dt>Node category</dt><dd>{variable.nodeCategory}</dd></div>
        <div><dt>Units</dt><dd>{variable.units || '—'}</dd></div>
        <div><dt>Interval</dt><dd>{variable.interval}</dd></div>
        <div><dt>Date range</dt><dd>{dateRange}</dd></div>
      </dl>

      <figure className="variable-chart-card" aria-labelledby="variable-chart-heading">
        <h3 id="variable-chart-heading">Variable chart</h3>
        {values.status === 'loading' && <p role="status"><span className="variable-search-spinner" aria-hidden="true" />Loading values from the database…</p>}
        {values.status === 'error' && <div role="alert"><p>{values.error.message}</p><button type="button" onClick={values.retry}>Retry chart</button></div>}
        {values.status === 'ready' && !hasValues && <p>This variable has no values to chart.</p>}
        {hasValues && (
          <VariableChart
            variable={{ ...variable, units: values.data.units }}
            points={points}
            dateRange={chartRange}
            waterYearType={waterYearType}
            waterYears={waterYears}
          />
        )}
        <figcaption>
          {variable.identifier} · {variable.interval} · {values.data?.units || variable.units || 'Units unavailable'}
          {waterYearType && ` · ${waterYearType} water years`}
        </figcaption>
      </figure>
    </section>
  );
}

export default VariableDetails;
