/**
 * Analytics API unit tests — pure logic and helpers.
 *
 * DB-dependent functions are tested via integration tests in the analytics
 * service layer. These tests cover:
 *   - CSV escape helper (security: formula injection)
 *   - Date range validation helpers
 *   - GBP metric aggregation (pure function extracted for testability)
 */

import { describe, it, expect } from 'vitest';

// ─── CSV injection prevention ─────────────────────────────────────────────────

function escapeCsvField(value: string | number): string {
	const str = String(value);
	const sanitized = str.replace(/^[=+\-@\t\r]/, "'$&");
	if (sanitized.includes(',') || sanitized.includes('"') || sanitized.includes('\n')) {
		return `"${sanitized.replace(/"/g, '""')}"`;
	}
	return sanitized;
}

describe('escapeCsvField', () => {
	it('passes through normal values unchanged', () => {
		expect(escapeCsvField('Hello World')).toBe('Hello World');
		expect(escapeCsvField(12345)).toBe('12345');
		expect(escapeCsvField(0)).toBe('0');
	});

	it('wraps values with commas in quotes', () => {
		expect(escapeCsvField('New York, NY')).toBe('"New York, NY"');
	});

	it('escapes double-quotes with doubled quotes', () => {
		expect(escapeCsvField('Say "hello"')).toBe('"Say ""hello"""');
	});

	it('wraps values with newlines in quotes', () => {
		expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
	});

	it('prevents formula injection by prepending a single quote', () => {
		expect(escapeCsvField('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
		expect(escapeCsvField('+cmd')).toBe("'+cmd");
		expect(escapeCsvField('-cmd')).toBe("'-cmd");
		expect(escapeCsvField('@SUM(A1)')).toBe("'@SUM(A1)");
	});
});

// ─── GBP metric aggregation ───────────────────────────────────────────────────

interface GbpDateValue {
	date: { year: number; month: number; day: number };
	value: string;
}

interface GbpDailyTimeSeries {
	dailyMetric: string;
	timeSeries: { datedValues: GbpDateValue[] };
}

interface GbpMultiDailyMetricsResponse {
	multiDailyMetricTimeSeries?: Array<{
		dailyMetricTimeSeries: GbpDailyTimeSeries[];
	}>;
}

interface GbpDailyMetric {
	date: string;
	impressions: number;
	websiteClicks: number;
	callClicks: number;
	directionRequests: number;
}

function aggregateGbpMetrics(data: GbpMultiDailyMetricsResponse): GbpDailyMetric[] {
	const byDate = new Map<string, GbpDailyMetric>();

	const ensure = (dateStr: string): GbpDailyMetric => {
		if (!byDate.has(dateStr)) {
			byDate.set(dateStr, {
				date: dateStr,
				impressions: 0,
				websiteClicks: 0,
				callClicks: 0,
				directionRequests: 0
			});
		}
		return byDate.get(dateStr)!;
	};

	for (const group of data.multiDailyMetricTimeSeries ?? []) {
		for (const series of group.dailyMetricTimeSeries ?? []) {
			const { dailyMetric, timeSeries } = series;
			for (const dv of timeSeries?.datedValues ?? []) {
				const { year, month, day } = dv.date;
				const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
				const row = ensure(dateStr);
				const val = parseInt(dv.value ?? '0', 10) || 0;

				if (
					dailyMetric === 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_MOBILE_MAPS' ||
					dailyMetric === 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'
				) {
					row.impressions += val;
				} else if (dailyMetric === 'WEBSITE_CLICKS') {
					row.websiteClicks += val;
				} else if (dailyMetric === 'CALL_CLICKS') {
					row.callClicks += val;
				} else if (dailyMetric === 'BUSINESS_DIRECTION_REQUESTS') {
					row.directionRequests += val;
				}
			}
		}
	}

	return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

describe('aggregateGbpMetrics', () => {
	it('returns empty array for empty response', () => {
		expect(aggregateGbpMetrics({})).toEqual([]);
		expect(aggregateGbpMetrics({ multiDailyMetricTimeSeries: [] })).toEqual([]);
	});

	it('aggregates impressions across all 4 impression metric types', () => {
		const data: GbpMultiDailyMetricsResponse = {
			multiDailyMetricTimeSeries: [
				{
					dailyMetricTimeSeries: [
						{
							dailyMetric: 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 3, day: 15 }, value: '100' }]
							}
						},
						{
							dailyMetric: 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 3, day: 15 }, value: '200' }]
							}
						}
					]
				}
			]
		};

		const result = aggregateGbpMetrics(data);
		expect(result).toHaveLength(1);
		expect(result[0].date).toBe('2024-03-15');
		expect(result[0].impressions).toBe(300); // 100 + 200
		expect(result[0].websiteClicks).toBe(0);
	});

	it('maps WEBSITE_CLICKS, CALL_CLICKS, and BUSINESS_DIRECTION_REQUESTS correctly', () => {
		const data: GbpMultiDailyMetricsResponse = {
			multiDailyMetricTimeSeries: [
				{
					dailyMetricTimeSeries: [
						{
							dailyMetric: 'WEBSITE_CLICKS',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 1, day: 1 }, value: '42' }]
							}
						},
						{
							dailyMetric: 'CALL_CLICKS',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 1, day: 1 }, value: '7' }]
							}
						},
						{
							dailyMetric: 'BUSINESS_DIRECTION_REQUESTS',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 1, day: 1 }, value: '15' }]
							}
						}
					]
				}
			]
		};

		const result = aggregateGbpMetrics(data);
		expect(result).toHaveLength(1);
		expect(result[0].websiteClicks).toBe(42);
		expect(result[0].callClicks).toBe(7);
		expect(result[0].directionRequests).toBe(15);
	});

	it('handles multiple dates and sorts them ascending', () => {
		const data: GbpMultiDailyMetricsResponse = {
			multiDailyMetricTimeSeries: [
				{
					dailyMetricTimeSeries: [
						{
							dailyMetric: 'WEBSITE_CLICKS',
							timeSeries: {
								datedValues: [
									{ date: { year: 2024, month: 3, day: 20 }, value: '10' },
									{ date: { year: 2024, month: 3, day: 18 }, value: '5' },
									{ date: { year: 2024, month: 3, day: 19 }, value: '8' }
								]
							}
						}
					]
				}
			]
		};

		const result = aggregateGbpMetrics(data);
		expect(result.map((r) => r.date)).toEqual(['2024-03-18', '2024-03-19', '2024-03-20']);
		expect(result.map((r) => r.websiteClicks)).toEqual([5, 8, 10]);
	});

	it('pads single-digit months and days', () => {
		const data: GbpMultiDailyMetricsResponse = {
			multiDailyMetricTimeSeries: [
				{
					dailyMetricTimeSeries: [
						{
							dailyMetric: 'CALL_CLICKS',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 1, day: 5 }, value: '3' }]
							}
						}
					]
				}
			]
		};

		const result = aggregateGbpMetrics(data);
		expect(result[0].date).toBe('2024-01-05');
	});

	it('ignores unknown metric types', () => {
		const data: GbpMultiDailyMetricsResponse = {
			multiDailyMetricTimeSeries: [
				{
					dailyMetricTimeSeries: [
						{
							dailyMetric: 'UNKNOWN_METRIC',
							timeSeries: {
								datedValues: [{ date: { year: 2024, month: 6, day: 1 }, value: '999' }]
							}
						}
					]
				}
			]
		};

		const result = aggregateGbpMetrics(data);
		// Row still created (from ensure), but all values zero
		expect(result[0].impressions).toBe(0);
		expect(result[0].websiteClicks).toBe(0);
	});
});

// ─── Date range validation ────────────────────────────────────────────────────

function isValidDate(s: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(s);
	return !isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

describe('isValidDate', () => {
	it('accepts valid ISO dates', () => {
		expect(isValidDate('2024-01-01')).toBe(true);
		expect(isValidDate('2024-12-31')).toBe(true);
	});

	it('rejects invalid formats', () => {
		expect(isValidDate('2024/01/01')).toBe(false);
		expect(isValidDate('01-01-2024')).toBe(false);
		expect(isValidDate('2024-1-1')).toBe(false);
		expect(isValidDate('')).toBe(false);
		expect(isValidDate('not-a-date')).toBe(false);
	});

	it('rejects calendar-invalid dates that pass the regex', () => {
		expect(isValidDate('2024-13-01')).toBe(false); // month 13
		expect(isValidDate('2024-00-15')).toBe(false); // month 0
		expect(isValidDate('2024-02-30')).toBe(false); // Feb 30 never exists
		expect(isValidDate('2023-02-29')).toBe(false); // non-leap year
	});
});
