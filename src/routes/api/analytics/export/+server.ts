/**
 * GET /api/analytics/export — CSV export of analytics data.
 *
 * Query params:
 *   startDate   YYYY-MM-DD (default: 30 days ago)
 *   endDate     YYYY-MM-DD (default: today)
 *   platform    optional platform filter
 *   locationId  optional single location filter
 */

import type { RequestEvent } from '@sveltejs/kit';
import { requireRole } from '$lib/server/api/auth.js';
import { internalError } from '$lib/server/api/errors.js';
import { getAnalyticsForExport } from '$lib/server/analytics.js';
import type { Platform } from '$lib/server/adapters/types.js';

const VALID_PLATFORMS = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'];

function escapeCsvField(value: string | number): string {
	const str = String(value);
	// Prevent CSV formula injection: strip leading =, +, -, @ characters
	const sanitized = str.replace(/^[=+\-@\t\r]/, "'$&");
	if (sanitized.includes(',') || sanitized.includes('"') || sanitized.includes('\n')) {
		return `"${sanitized.replace(/"/g, '""')}"`;
	}
	return sanitized;
}

function defaultDateRange() {
	const end = new Date();
	const start = new Date(end);
	start.setDate(start.getDate() - 30);
	return {
		startDate: start.toISOString().split('T')[0],
		endDate: end.toISOString().split('T')[0]
	};
}

export async function GET(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin', 'editor', 'viewer');
	const { searchParams } = event.url;

	const defaults = defaultDateRange();
	const startDate = searchParams.get('startDate') ?? defaults.startDate;
	const endDate = searchParams.get('endDate') ?? defaults.endDate;
	const platformParam = searchParams.get('platform');
	const platform = platformParam && VALID_PLATFORMS.includes(platformParam)
		? (platformParam as Platform)
		: undefined;
	const locationId = searchParams.get('locationId') ?? undefined;

	if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
		return new Response('Invalid date format. Use YYYY-MM-DD.', { status: 400 });
	}

	if (startDate > endDate) {
		return new Response('startDate must be before or equal to endDate.', { status: 400 });
	}

	try {
		const rows = await getAnalyticsForExport(
			user.accountId,
			startDate,
			endDate,
			locationId,
			platform
		);

		const headers = [
			'Location',
			'Platform',
			'Date',
			'Impressions',
			'Website Clicks',
			'Call Clicks',
			'Direction Requests'
		];

		const lines = [
			headers.join(','),
			...rows.map((r) =>
				[
					escapeCsvField(r.locationName),
					escapeCsvField(r.platform),
					escapeCsvField(r.date),
					escapeCsvField(r.impressions),
					escapeCsvField(r.websiteClicks),
					escapeCsvField(r.callClicks),
					escapeCsvField(r.directionRequests)
				].join(',')
			)
		];

		const csv = lines.join('\n');
		const filename = `analytics-${startDate}-to-${endDate}.csv`;

		return new Response(csv, {
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Cache-Control': 'no-store'
			}
		});
	} catch (err) {
		console.error('[api/analytics/export] GET error:', err);
		throw internalError();
	}
}
