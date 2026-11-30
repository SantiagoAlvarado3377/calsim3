import { describe, expect, it } from 'vitest';
import {
  calculateDifferenceMetrics,
  createMonthlyChartModel,
  formatDifferenceMetric,
} from './comparisonPresentation.js';

describe('calculateDifferenceMetrics', () => {
  it('calculates the signed arithmetic mean and maximum absolute difference', () => {
    const metrics = calculateDifferenceMetrics([
      { month: '2024-01', baselineValue: 10, alternativeValue: 15 },
      { month: '2024-02', baselineValue: 20, alternativeValue: 10 },
    ]);

    expect(metrics).toEqual({
      averageDifference: -2.5,
      maximumDifference: 10,
      validCount: 2,
    });
  });

  it('uses the magnitude of negative differences for the maximum', () => {
    const metrics = calculateDifferenceMetrics([
      { month: '2024-01', baselineValue: 10, alternativeValue: 3 },
      { month: '2024-02', baselineValue: 10, alternativeValue: 7 },
    ]);

    expect(metrics.averageDifference).toBe(-5);
    expect(metrics.maximumDifference).toBe(7);
  });

  it('keeps zero differences as numeric results', () => {
    const metrics = calculateDifferenceMetrics([
      { month: '2024-01', baselineValue: 0, alternativeValue: 0 },
      { month: '2024-02', baselineValue: -4, alternativeValue: -4 },
    ]);

    expect(metrics).toEqual({
      averageDifference: 0,
      maximumDifference: 0,
      validCount: 2,
    });
  });

  it('ignores missing and non-finite observations and returns N/A values when none remain', () => {
    const metrics = calculateDifferenceMetrics([
      { month: '2024-01', baselineValue: null, alternativeValue: 2 },
      { month: '2024-02', baselineValue: 1, alternativeValue: Number.NaN },
      { month: '2024-03', baselineValue: 1 },
    ]);

    expect(metrics).toEqual({
      averageDifference: null,
      maximumDifference: null,
      validCount: 0,
    });
    expect(formatDifferenceMetric(metrics.averageDifference, 'TAF', true)).toBe('N/A');
    expect(formatDifferenceMetric(metrics.maximumDifference, 'TAF')).toBe('N/A');
  });

  it('formats positive signed values, negative values, and zero with units', () => {
    expect(formatDifferenceMetric(4.5, 'CFS', true)).toBe('+4.5 CFS');
    expect(formatDifferenceMetric(-2.25, 'CFS', true)).toBe('-2.25 CFS');
    expect(formatDifferenceMetric(0, 'CFS', true)).toBe('0 CFS');
    expect(formatDifferenceMetric(7, 'CFS')).toBe('7 CFS');
  });

  it('preserves small nonzero differences instead of displaying them as zero', () => {
    const metrics = calculateDifferenceMetrics([
      { month: '2024-01', baselineValue: -0.001, alternativeValue: -0.002 },
    ]);

    expect(formatDifferenceMetric(metrics.averageDifference, 'CFS', true)).toBe('-0.001 CFS');
    expect(formatDifferenceMetric(metrics.maximumDifference, 'CFS')).toBe('0.001 CFS');
  });
});

describe('createMonthlyChartModel', () => {
  it('sorts observations chronologically and preserves excluded-month gaps', () => {
    const chart = createMonthlyChartModel({
      appliedRange: { start: '2024-01', end: '2024-04' },
      units: 'TAF',
      pairs: [
        { month: '2024-04', baselineValue: 40, alternativeValue: 42 },
        { month: '2024-01', baselineValue: 10, alternativeValue: 12 },
        { month: '2024-03', baselineValue: 30, alternativeValue: 32 },
      ],
    });

    expect(chart.points.map(point => point.month)).toEqual([
      '2024-01',
      '2024-03',
      '2024-04',
    ]);
    expect(chart.points[0].x).toBe(chart.plot.left);
    expect(chart.points[1].x).toBeCloseTo(
      chart.plot.left + ((chart.plot.right - chart.plot.left) * 2) / 3,
    );
    expect(chart.points[2].x).toBe(chart.plot.right);
    expect(chart.segments.map(segment => segment.map(point => point.month))).toEqual([
      ['2024-01'],
      ['2024-03', '2024-04'],
    ]);
    expect(chart.xTicks[0]).toMatchObject({ month: '2024-01', label: 'Jan 2024' });
    expect(chart.xTicks.at(-1)).toMatchObject({ month: '2024-04', label: 'Apr 2024' });
  });

  it('creates a finite padded scale for negative and constant values', () => {
    const negativeChart = createMonthlyChartModel({
      appliedRange: { start: '2024-01', end: '2024-02' },
      units: 'TAF',
      pairs: [
        { month: '2024-01', baselineValue: -10, alternativeValue: -8 },
        { month: '2024-02', baselineValue: -6, alternativeValue: -4 },
      ],
    });
    const constantChart = createMonthlyChartModel({
      appliedRange: { start: '2024-01', end: '2024-02' },
      units: 'TAF',
      pairs: [
        { month: '2024-01', baselineValue: 7, alternativeValue: 7 },
        { month: '2024-02', baselineValue: 7, alternativeValue: 7 },
      ],
    });

    expect(negativeChart.domain.min).toBeLessThan(-10);
    expect(negativeChart.domain.max).toBeGreaterThan(-4);
    expect(negativeChart.points.every(point => (
      Number.isFinite(point.baselineY) && Number.isFinite(point.alternativeY)
    ))).toBe(true);
    expect(constantChart.domain.min).toBeLessThan(7);
    expect(constantChart.domain.max).toBeGreaterThan(7);
    expect(new Set(constantChart.yTicks.map(tick => tick.y)).size).toBeGreaterThan(1);
  });

  it('centers a single-month comparison and produces a visible point', () => {
    const chart = createMonthlyChartModel({
      appliedRange: { start: '2024-05', end: '2024-05' },
      units: 'CFS',
      pairs: [
        { month: '2024-05', baselineValue: 100, alternativeValue: 105 },
      ],
    });

    expect(chart.points).toHaveLength(1);
    expect(chart.points[0].x).toBe((chart.plot.left + chart.plot.right) / 2);
    expect(chart.segments).toHaveLength(1);
    expect(chart.xTicks).toEqual([
      { month: '2024-05', label: 'May 2024', x: chart.points[0].x },
    ]);
  });

  it('renders distinct axis labels for a small negative decimal range', () => {
    const chart = createMonthlyChartModel({
      appliedRange: { start: '2024-01', end: '2024-01' },
      units: 'CFS',
      pairs: [
        { month: '2024-01', baselineValue: -0.001, alternativeValue: -0.002 },
      ],
    });

    expect(new Set(chart.yTicks.map(tick => tick.label)).size).toBe(5);
    expect(chart.yTicks.every(tick => tick.label !== '-0')).toBe(true);
  });
});
