import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types.js';
import { requireRole } from '$lib/server/api/auth.js';
import {
	getAccountAnalyticsSummary,
	getPerLocationAnalytics
} from '$lib/server/analytics.js';
import type { Platform } from '$lib/server/adapters/types.js';

const MAX_DATE_RANGE_DAYS = 365;

const VALID_PLATFORMS = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'];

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

export const load: PageServerLoad = async (event) => {
	const user = requireRole(event, 'owner', 'admin', 'editor', 'viewer');
	const { url } = event;

	const defaults = defaultDateRange();
	const rawStart = url.searchParams.get('startDate');
	const rawEnd = url.searchParams.get('endDate');

	// Fall back to defaults for missing or invalid dates rather than crashing.
	const startDate =
		rawStart && isValidDate(rawStart) ? rawStart : defaults.startDate;
	const endDate =
		rawEnd && isValidDate(rawEnd) ? rawEnd : defaults.endDate;

	// If dates are logically reversed, swap them silently.
	const [resolvedStart, resolvedEnd] =
		startDate <= endDate ? [startDate, endDate] : [endDate, startDate];

	// Enforce maximum date range to prevent full-table scans.
	const diffMs = new Date(resolvedEnd).getTime() - new Date(resolvedStart).getTime();
	if (diffMs > MAX_DATE_RANGE_DAYS * 86_400_000) {
		throw error(400, `Date range cannot exceed ${MAX_DATE_RANGE_DAYS} days.`);
	}

	const platformParam = url.searchParams.get('platform');
	const platform = platformParam && VALID_PLATFORMS.includes(platformParam)
		? (platformParam as Platform)
		: undefined;

	const [summary, perLocation] = await Promise.all([
		getAccountAnalyticsSummary(user.accountId, resolvedStart, resolvedEnd, platform),
		getPerLocationAnalytics(user.accountId, resolvedStart, resolvedEnd, platform)
	]);

	return {
		summary,
		perLocation,
		startDate: resolvedStart,
		endDate: resolvedEnd,
		platform: platform ?? null
	};
};
