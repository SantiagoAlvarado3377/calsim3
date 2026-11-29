import { waterYearOf } from './searchVariables.js';
import { formatDate } from './formatDate.js';

// Round away from zero to one significant digit (3,994 -> 4,000; 0.83 -> 0.9).
function niceBound(value) {
  if (value <= 0) return 0;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

export default function VariableChart({ variable, points, dateRange, waterYearType, waterYears }) {
  // leave room for axis labels inside the SVG.
  const top = niceBound(points.reduce((max, point) => Math.max(max, point.value ?? 0), 0));
  const bottom = -niceBound(-points.reduce((min, point) => Math.min(min, point.value ?? 0), 0));
  const upper = top === bottom ? top + 1 : top;
  const span = upper - bottom;
  // keep spacing proportional to the observation dates.
  const times = points.map(point => Date.parse(point.date));
  const firstTime = times[0];
  const timeSpan = times.at(-1) - firstTime;
  const x = index => 72 + (timeSpan > 0 ? (times[index] - firstTime) / timeSpan : 0.5) * 700;
  const y = value => 270 - ((value - bottom) / span) * 240;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(fraction => bottom + fraction * span);

  // With a water year type chosen, draw only those years; each gap starts a new line.
  const shownYears = waterYearType ? new Set(waterYears) : null;
  const lines = [[]];
  points.forEach((point, index) => {
    if (point.value !== null && (!shownYears || shownYears.has(waterYearOf(point.date)))) lines.at(-1).push(`${x(index)},${y(point.value)}`);
    else if (lines.at(-1).length > 0) lines.push([]);
  });

  return (
    <div className="variable-chart-scroll" role="region" aria-label="Variable chart" tabIndex={0}>
      <svg viewBox="0 0 800 345" role="img" aria-labelledby="variable-chart-title" aria-describedby="variable-chart-description">
        <title id="variable-chart-title">{variable.identifier} in {variable.runName}</title>
        <desc id="variable-chart-description">
          {variable.location}, {variable.componentType}. Values in {variable.units} at {variable.interval} intervals, {dateRange}.
          {waterYearType && ` Showing ${waterYearType} water years only.`}
        </desc>
        <text x="72" y="18" className="variable-chart-label">{variable.units || 'Value (units unavailable)'}</text>
        {ticks.map(tick => (
          <g key={tick}>
            <line x1="72" x2="772" y1={y(tick)} y2={y(tick)} className="variable-chart-grid" />
            <text x="60" y={y(tick) + 5} textAnchor="end" className="variable-chart-label">
              {tick.toLocaleString('en-US', { maximumSignificantDigits: 4 })}
            </text>
          </g>
        ))}
        <line x1="72" x2="72" y1="30" y2="270" className="variable-chart-axis" />
        <line x1="72" x2="772" y1="270" y2="270" className="variable-chart-axis" />
        {lines.filter(line => line.length > 0).map((line, index) => (
          line.length === 1
            ? <circle key={index} cx={line[0].split(',')[0]} cy={line[0].split(',')[1]} r="4" className="variable-chart-point" />
            : <polyline key={index} points={line.join(' ')} className="variable-chart-line" />
        ))}
        {timeSpan > 0 ? <>
          <text x="72" y="300" className="variable-chart-label">{formatDate(points[0].date)}</text>
          <text x="772" y="300" textAnchor="end" className="variable-chart-label">{formatDate(points.at(-1).date)}</text>
        </> : <text x="422" y="300" textAnchor="middle" className="variable-chart-label">{formatDate(points[0].date)}</text>}
        <text x="422" y="330" textAnchor="middle" className="variable-chart-label">Date</text>
      </svg>
    </div>
  );
}
