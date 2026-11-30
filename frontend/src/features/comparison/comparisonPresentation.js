const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const PLOT = {
  left: 68,
  right: 920,
  top: 40,
  bottom: 330,
};

function monthIndex(month) {
  const match = typeof month === 'string' ? MONTH_PATTERN.exec(month) : null;
  if (!match) return null;

  const year = Number(match[1]);
  const monthValue = Number(match[2]);
  if (monthValue < 1 || monthValue > 12) return null;
  return year * 12 + monthValue - 1;
}

function monthFromIndex(index) {
  const year = Math.floor(index / 12);
  const monthValue = index % 12 + 1;
  return `${String(year).padStart(4, '0')}-${String(monthValue).padStart(2, '0')}`;
}

function formatMonthLabel(month) {
  const index = monthIndex(month);
  if (index === null) return '';
  return `${MONTH_NAMES[index % 12]} ${Math.floor(index / 12)}`;
}

function formatNumber(value) {
  const normalized = Object.is(value, -0) ? 0 : value;
  const absoluteValue = Math.abs(normalized);
  if (absoluteValue > 0 && absoluteValue < 1e-9) {
    return normalized.toExponential(3).replace(/\.0+e/, 'e');
  }
  const maximumFractionDigits = absoluteValue > 0 && absoluteValue < 1
    ? Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(absoluteValue))))
    : 2;
  return normalized.toLocaleString('en-US', {
    maximumFractionDigits,
    useGrouping: true,
  });
}

function isFinitePair(pair) {
  return Boolean(
    pair &&
      Number.isFinite(pair.baselineValue) &&
      Number.isFinite(pair.alternativeValue),
  );
}

export function calculateDifferenceMetrics(pairs) {
  const differences = Array.isArray(pairs)
    ? pairs
        .filter(isFinitePair)
        .map(pair => pair.alternativeValue - pair.baselineValue)
    : [];

  if (differences.length === 0) {
    return {
      averageDifference: null,
      maximumDifference: null,
      validCount: 0,
    };
  }

  return {
    averageDifference: differences.reduce((total, difference) => total + difference, 0) /
      differences.length,
    maximumDifference: Math.max(...differences.map(Math.abs)),
    validCount: differences.length,
  };
}

export function formatDifferenceMetric(value, units, signed = false) {
  if (!Number.isFinite(value)) return 'N/A';

  const sign = signed && value > 0 ? '+' : '';
  const unitSuffix = typeof units === 'string' && units.trim() ? ` ${units.trim()}` : '';
  return `${sign}${formatNumber(value)}${unitSuffix}`;
}

function normalizedChartPoints(result) {
  if (!Array.isArray(result?.pairs)) return [];

  const byMonth = new Map();
  for (const pair of result.pairs) {
    const index = monthIndex(pair?.month);
    if (index !== null && isFinitePair(pair)) {
      byMonth.set(pair.month, { ...pair, monthIndex: index });
    }
  }

  return [...byMonth.values()].sort((left, right) => left.monthIndex - right.monthIndex);
}

function chartRange(result, points) {
  const requestedStart = monthIndex(result?.appliedRange?.start);
  const requestedEnd = monthIndex(result?.appliedRange?.end);
  if (requestedStart !== null && requestedEnd !== null && requestedStart <= requestedEnd) {
    return { start: requestedStart, end: requestedEnd };
  }
  if (points.length === 0) return null;
  return {
    start: points[0].monthIndex,
    end: points.at(-1).monthIndex,
  };
}

function chartDomain(points) {
  const values = points.flatMap(point => [point.baselineValue, point.alternativeValue]);
  if (values.length === 0) return null;

  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding = minimum === maximum
    ? Math.max(Math.abs(minimum) * 0.1, 1)
    : (maximum - minimum) * 0.1;

  return {
    min: minimum - padding,
    max: maximum + padding,
  };
}

function xForMonth(index, range) {
  if (range.start === range.end) return (PLOT.left + PLOT.right) / 2;
  return PLOT.left + ((index - range.start) / (range.end - range.start)) *
    (PLOT.right - PLOT.left);
}

function yForValue(value, domain) {
  return PLOT.bottom - ((value - domain.min) / (domain.max - domain.min)) *
    (PLOT.bottom - PLOT.top);
}

function createXTicks(range) {
  if (range.start === range.end) {
    const month = monthFromIndex(range.start);
    return [{ month, label: formatMonthLabel(month), x: xForMonth(range.start, range) }];
  }

  const monthSpan = range.end - range.start;
  const tickCount = Math.min(6, monthSpan + 1);
  const tickIndices = new Set();
  for (let tick = 0; tick < tickCount; tick += 1) {
    tickIndices.add(range.start + Math.round((monthSpan * tick) / (tickCount - 1)));
  }

  return [...tickIndices].map(index => {
    const month = monthFromIndex(index);
    return {
      month,
      label: formatMonthLabel(month),
      x: xForMonth(index, range),
    };
  });
}

function createYTicks(domain) {
  return Array.from({ length: 5 }, (_, index) => {
    const ratio = index / 4;
    const value = domain.max - (domain.max - domain.min) * ratio;
    return {
      value,
      label: formatNumber(value),
      y: PLOT.top + (PLOT.bottom - PLOT.top) * ratio,
    };
  });
}

function splitSegments(points) {
  return points.reduce((segments, point) => {
    const current = segments.at(-1);
    const previous = current?.at(-1);
    if (!previous || point.monthIndex !== previous.monthIndex + 1) {
      segments.push([point]);
    } else {
      current.push(point);
    }
    return segments;
  }, []);
}

export function createMonthlyChartModel(result) {
  const normalizedPoints = normalizedChartPoints(result);
  const range = chartRange(result, normalizedPoints);
  const pointsInRange = range
    ? normalizedPoints.filter(point => (
        point.monthIndex >= range.start && point.monthIndex <= range.end
      ))
    : [];
  const domain = chartDomain(pointsInRange);

  if (!range || !domain || pointsInRange.length === 0) {
    return {
      plot: { ...PLOT },
      domain: null,
      points: [],
      segments: [],
      xTicks: [],
      yTicks: [],
    };
  }

  const points = pointsInRange.map(point => ({
    ...point,
    x: xForMonth(point.monthIndex, range),
    baselineY: yForValue(point.baselineValue, domain),
    alternativeY: yForValue(point.alternativeValue, domain),
  }));

  return {
    plot: { ...PLOT },
    domain,
    points,
    segments: splitSegments(points),
    xTicks: createXTicks(range),
    yTicks: createYTicks(domain),
  };
}
