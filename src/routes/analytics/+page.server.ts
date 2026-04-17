import type { PageServerLoad } from './$types.js';
import { requireRole } from '$lib/server/api/auth.js';
import {
	getAccountAnalyticsSummary,
	getPerLocationAnalytics
} from '$lib/server/analytics.js';
import type { Platform } from '$lib/server/adapters/types.js';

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

export const load: PageServerLoad = async (event) => {
	const user = requireRole(event, 'owner', 'admin', 'editor', 'viewer');
	const { url } = event;

	const defaults = defaultDateRange();
	const startDate = url.searchParams.get('startDate') ?? defaults.startDate;
	const endDate = url.searchParams.get('endDate') ?? defaults.endDate;
	const platformParam = url.searchParams.get('platform');
	const platform = platformParam && VALID_PLATFORMS.includes(platformParam)
		? (platformParam as Platform)
		: undefined;

	const [summary, perLocation] = await Promise.all([
		getAccountAnalyticsSummary(user.accountId, startDate, endDate, platform),
		getPerLocationAnalytics(user.accountId, startDate, endDate, platform)
	]);

	return {
		summary,
		perLocation,
		startDate,
		endDate,
		platform: platform ?? null
	};
};
