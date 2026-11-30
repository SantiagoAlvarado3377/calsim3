import { useEffect, useRef, useState } from 'react';
import { formatMonth } from '../variableSearch/formatMonth.js';

function monthIndex(month) {
  const [year, number] = month.split('-').map(Number);
  return year * 12 + number - 1;
}

function monthAt(index) {
  return `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`;
}

export default function FlaggedMonthlyChart({ observations, findings, dateRange, units }) {
  const container = useRef(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(1, Math.floor(entry.contentRect.width)));
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const left = 58;
  const right = Math.max(left + 1, width - 26);
  const top = 32;
  const bottom = 295;
  const first = monthIndex(dateRange.startMonth);
  const last = monthIndex(dateRange.endMonth);
  const min = observations.reduce((bound, point) => Math.min(bound, point.value), Infinity);
  const max = observations.reduce((bound, point) => Math.max(bound, point.value), -Infinity);
  const padding = (max - min) * 0.08 || Math.abs(max) * 0.08 || 1;
  const x = index => first === last ? (left + right) / 2 : left + (index - first) / (last - first) * (right - left);
  const y = value => bottom - (value - min + padding) / (max - min + 2 * padding) * (bottom - top);
  const tickCount = Math.min(last - first + 1, Math.max(2, Math.floor((right - left) / 94) + 1), 6);
  const monthTicks = Array.from({ length: tickCount }, (_, index) =>
    tickCount === 1 ? first : first + Math.round((last - first) * index / (tickCount - 1)));
  const valueTicks = Array.from({ length: 5 }, (_, index) => min - padding + index * (max - min + 2 * padding) / 4);
  const segments = [];
  let previousMonth;
  for (const point of observations) {
    const index = monthIndex(point.month);
    if (index !== previousMonth + 1) segments.push([]);
    segments.at(-1).push({ ...point, x: x(index), y: y(point.value) });
    previousMonth = index;
  }

  return (
    <div ref={container} className="anomaly-monthly-chart">
      <svg viewBox={`0 0 ${width} 347`} role="img" aria-labelledby="anomaly-chart-title" aria-describedby="anomaly-chart-description">
        <desc id="anomaly-chart-description">Monthly observations. Amber markers identify flagged findings.</desc>
        <text x={left} y="16">{units ? `Observed value (${units})` : 'Observed value'}</text>
        {valueTicks.map(tick => (
          <g key={tick}>
            <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} className="anomaly-chart-gridline" />
            <text x={left - 8} y={y(tick) + 4} textAnchor="end">
              {tick.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 4 })}
            </text>
          </g>
        ))}
        <path d={`M ${left} ${top} V ${bottom} H ${right}`} className="anomaly-chart-axis" />
        {segments.map(segment => (
          segment.length === 1
            ? <circle key={segment[0].month} cx={segment[0].x} cy={segment[0].y} r="3" className="anomaly-chart-point" />
            : <polyline key={segment[0].month} points={segment.map(point => `${point.x},${point.y}`).join(' ')} className="anomaly-chart-line" />
        ))}
        {findings.map(({ month, value }) => (
          <circle key={month} cx={x(monthIndex(month))} cy={y(value)} r="6" className="anomaly-chart-marker">
            <title>{formatMonth(month)} flagged observation</title>
          </circle>
        ))}
        {monthTicks.map((index, position) => (
          <text key={index} x={x(index)} y="318" textAnchor={
            tickCount === 1 ? 'middle' : position === 0 ? 'start' : position === tickCount - 1 ? 'end' : 'middle'
          }>
            {formatMonth(monthAt(index))}
          </text>
        ))}
        <text x={(left + right) / 2} y="340" textAnchor="middle">Month</text>
      </svg>
    </div>
  );
}
