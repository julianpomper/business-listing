/**
 * GET /api/analytics/[locationId] — per-location daily analytics breakdown.
 *
 * Query params:
 *   startDate  YYYY-MM-DD (default: 30 days ago)
 *   endDate    YYYY-MM-DD (default: today)
 *   platform   optional platform filter
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireRole } from '$lib/server/api/auth.js';
import { internalError } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { getLocationAnalyticsDetail } from '$lib/server/analytics.js';
import type { Platform } from '$lib/server/adapters/types.js';

const VALID_PLATFORMS = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'];
const MAX_DATE_RANGE_DAYS = 365;

function defaultDateRange() {
	const end = new Date();
	const start = new Date(end);
	start.setDate(start.getDate() - 30);
	return {
		startDate: start.toISOString().split('T')[0],
		endDate: end.toISOString().split('T')[0]
	};
}

function isValidDate(s: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const d = new Date(s);
	return !isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

export async function GET(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin', 'editor', 'viewer');

	const rl = await checkRateLimit({
		key: `analytics:location:account:${user.accountId}`,
		limit: 60,
		windowSecs: 60
	});
	if (!rl.allowed) {
		return json(
			{ error: 'Too many requests.', retryAfter: rl.resetInSecs },
			{ status: 429, headers: { 'Retry-After': String(rl.resetInSecs) } }
		);
	}

	const { locationId } = event.params;
	const { searchParams } = event.url;

	if (!locationId) {
		return json({ error: 'locationId is required' }, { status: 400 });
	}

	const defaults = defaultDateRange();
	const startDate = searchParams.get('startDate') ?? defaults.startDate;
	const endDate = searchParams.get('endDate') ?? defaults.endDate;
	const platformParam = searchParams.get('platform');
	const platform = platformParam && VALID_PLATFORMS.includes(platformParam)
		? (platformParam as Platform)
		: undefined;

	if (!isValidDate(startDate) || !isValidDate(endDate)) {
		return json({ error: 'Invalid date format. Use YYYY-MM-DD.' }, { status: 400 });
	}

	if (startDate > endDate) {
		return json({ error: 'startDate must be before or equal to endDate.' }, { status: 400 });
	}

	const diffMs = new Date(endDate).getTime() - new Date(startDate).getTime();
	if (diffMs > MAX_DATE_RANGE_DAYS * 86_400_000) {
		return json({ error: `Date range cannot exceed ${MAX_DATE_RANGE_DAYS} days.` }, { status: 400 });
	}

	try {
		const detail = await getLocationAnalyticsDetail(
			locationId,
			user.accountId,
			startDate,
			endDate,
			platform
		);

		if (!detail.length) {
			return json({ error: 'Location not found or no analytics data available.' }, { status: 404 });
		}

		return json({ detail });
	} catch (err) {
		console.error('[api/analytics/[locationId]] GET error:', err);
		throw internalError();
	}
}
