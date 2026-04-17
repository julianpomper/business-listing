/**
 * Analytics service — query helpers for the location_analytics time-series table.
 *
 * All functions are account-scoped for proper multi-tenant isolation.
 */

import { db } from './db.js';
import { locationAnalytics } from './db/schema/location_analytics.js';
import { locations } from './db/schema/locations.js';
import { platformConnections } from './db/schema/platform_connections.js';
import { eq, and, gte, lte, sql, sum, inArray } from 'drizzle-orm';
import type { Platform } from './adapters/types.js';
import { enqueueAnalyticsJob } from './queue/queues.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AnalyticsSummary {
	totalImpressions: number;
	totalWebsiteClicks: number;
	totalCallClicks: number;
	totalDirectionRequests: number;
	/** Date range actually covered in the result set */
	startDate: string;
	endDate: string;
}

export interface LocationAnalyticsSummary extends AnalyticsSummary {
	locationId: string;
	locationName: string;
	/** Daily time series for sparklines */
	dailyImpressions: number[];
}

export interface DailyAnalyticsRow {
	date: string;
	impressions: number;
	websiteClicks: number;
	callClicks: number;
	directionRequests: number;
}

export interface LocationAnalyticsDetail {
	locationId: string;
	locationName: string;
	platform: Platform;
	rows: DailyAnalyticsRow[];
}

// ─── Query helpers ────────────────────────────────────────────────────────────

/**
 * Account-level aggregated totals across all locations and platforms.
 * Used for the top-level summary cards on the analytics dashboard.
 */
export async function getAccountAnalyticsSummary(
	accountId: string,
	startDate: string,
	endDate: string,
	platform?: Platform
): Promise<AnalyticsSummary> {
	// Get all location IDs belonging to this account
	const accountLocations = await db
		.select({ id: locations.id })
		.from(locations)
		.where(eq(locations.accountId, accountId));

	if (!accountLocations.length) {
		return {
			totalImpressions: 0,
			totalWebsiteClicks: 0,
			totalCallClicks: 0,
			totalDirectionRequests: 0,
			startDate,
			endDate
		};
	}

	const locationIds = accountLocations.map((l) => l.id);

	const conditions = [
		inArray(locationAnalytics.locationId, locationIds),
		gte(locationAnalytics.date, startDate),
		lte(locationAnalytics.date, endDate)
	];

	if (platform) {
		conditions.push(eq(locationAnalytics.platform, platform));
	}

	const [result] = await db
		.select({
			totalImpressions: sql<number>`COALESCE(${sum(locationAnalytics.impressions)}, 0)::int`,
			totalWebsiteClicks: sql<number>`COALESCE(${sum(locationAnalytics.websiteClicks)}, 0)::int`,
			totalCallClicks: sql<number>`COALESCE(${sum(locationAnalytics.callClicks)}, 0)::int`,
			totalDirectionRequests: sql<number>`COALESCE(${sum(locationAnalytics.directionRequests)}, 0)::int`
		})
		.from(locationAnalytics)
		.where(and(...conditions));

	return {
		totalImpressions: result?.totalImpressions ?? 0,
		totalWebsiteClicks: result?.totalWebsiteClicks ?? 0,
		totalCallClicks: result?.totalCallClicks ?? 0,
		totalDirectionRequests: result?.totalDirectionRequests ?? 0,
		startDate,
		endDate
	};
}

/**
 * Per-location analytics summary — aggregated totals + daily sparkline data.
 * Returns all locations for the account, ordered by total impressions descending.
 */
export async function getPerLocationAnalytics(
	accountId: string,
	startDate: string,
	endDate: string,
	platform?: Platform
): Promise<LocationAnalyticsSummary[]> {
	const accountLocations = await db
		.select({ id: locations.id, name: locations.name })
		.from(locations)
		.where(eq(locations.accountId, accountId));

	if (!accountLocations.length) return [];

	const locationIds = accountLocations.map((l) => l.id);
	const locationMap = new Map(accountLocations.map((l) => [l.id, l.name]));

	const conditions = [
		inArray(locationAnalytics.locationId, locationIds),
		gte(locationAnalytics.date, startDate),
		lte(locationAnalytics.date, endDate)
	];

	if (platform) {
		conditions.push(eq(locationAnalytics.platform, platform));
	}

	// Aggregate totals per location
	const totals = await db
		.select({
			locationId: locationAnalytics.locationId,
			totalImpressions: sql<number>`COALESCE(${sum(locationAnalytics.impressions)}, 0)::int`,
			totalWebsiteClicks: sql<number>`COALESCE(${sum(locationAnalytics.websiteClicks)}, 0)::int`,
			totalCallClicks: sql<number>`COALESCE(${sum(locationAnalytics.callClicks)}, 0)::int`,
			totalDirectionRequests: sql<number>`COALESCE(${sum(locationAnalytics.directionRequests)}, 0)::int`
		})
		.from(locationAnalytics)
		.where(and(...conditions))
		.groupBy(locationAnalytics.locationId);

	// For sparklines: daily impressions per location
	const daily = await db
		.select({
			locationId: locationAnalytics.locationId,
			date: locationAnalytics.date,
			impressions: sql<number>`${sum(locationAnalytics.impressions)}::int`
		})
		.from(locationAnalytics)
		.where(and(...conditions))
		.groupBy(locationAnalytics.locationId, locationAnalytics.date)
		.orderBy(locationAnalytics.date);

	// Build sparkline map
	const sparklineMap = new Map<string, number[]>();
	for (const row of daily) {
		if (!sparklineMap.has(row.locationId)) sparklineMap.set(row.locationId, []);
		sparklineMap.get(row.locationId)!.push(row.impressions ?? 0);
	}

	const results: LocationAnalyticsSummary[] = totals.map((t) => ({
		locationId: t.locationId,
		locationName: locationMap.get(t.locationId) ?? 'Unknown',
		totalImpressions: t.totalImpressions,
		totalWebsiteClicks: t.totalWebsiteClicks,
		totalCallClicks: t.totalCallClicks,
		totalDirectionRequests: t.totalDirectionRequests,
		startDate,
		endDate,
		dailyImpressions: sparklineMap.get(t.locationId) ?? []
	}));

	// Sort by total impressions descending
	results.sort((a, b) => b.totalImpressions - a.totalImpressions);

	return results;
}

/**
 * Detailed daily breakdown for a single location.
 * Used by the location analytics tab.
 */
export async function getLocationAnalyticsDetail(
	locationId: string,
	accountId: string,
	startDate: string,
	endDate: string,
	platform?: Platform
): Promise<LocationAnalyticsDetail[]> {
	// Verify the location belongs to this account
	const [loc] = await db
		.select({ id: locations.id, name: locations.name })
		.from(locations)
		.where(and(eq(locations.id, locationId), eq(locations.accountId, accountId)))
		.limit(1);

	if (!loc) return [];

	const conditions = [
		eq(locationAnalytics.locationId, locationId),
		gte(locationAnalytics.date, startDate),
		lte(locationAnalytics.date, endDate)
	];

	if (platform) {
		conditions.push(eq(locationAnalytics.platform, platform));
	}

	const rows = await db
		.select()
		.from(locationAnalytics)
		.where(and(...conditions))
		.orderBy(locationAnalytics.date);

	// Group by platform
	const byPlatform = new Map<Platform, DailyAnalyticsRow[]>();
	for (const row of rows) {
		const p = row.platform as Platform;
		if (!byPlatform.has(p)) byPlatform.set(p, []);
		byPlatform.get(p)!.push({
			date: row.date,
			impressions: row.impressions,
			websiteClicks: row.websiteClicks,
			callClicks: row.callClicks,
			directionRequests: row.directionRequests
		});
	}

	return Array.from(byPlatform.entries()).map(([p, platformRows]) => ({
		locationId: loc.id,
		locationName: loc.name,
		platform: p,
		rows: platformRows
	}));
}

/**
 * Raw daily rows for a single location — used by the CSV export.
 */
export async function getAnalyticsForExport(
	accountId: string,
	startDate: string,
	endDate: string,
	locationId?: string,
	platform?: Platform
): Promise<Array<{ locationName: string; platform: string; date: string; impressions: number; websiteClicks: number; callClicks: number; directionRequests: number }>> {
	const accountLocations = await db
		.select({ id: locations.id, name: locations.name })
		.from(locations)
		.where(
			locationId
				? and(eq(locations.accountId, accountId), eq(locations.id, locationId))
				: eq(locations.accountId, accountId)
		);

	if (!accountLocations.length) return [];

	const locationIds = accountLocations.map((l) => l.id);
	const locationMap = new Map(accountLocations.map((l) => [l.id, l.name]));

	const conditions = [
		inArray(locationAnalytics.locationId, locationIds),
		gte(locationAnalytics.date, startDate),
		lte(locationAnalytics.date, endDate)
	];

	if (platform) {
		conditions.push(eq(locationAnalytics.platform, platform));
	}

	const rows = await db
		.select()
		.from(locationAnalytics)
		.where(and(...conditions))
		.orderBy(locationAnalytics.date, locationAnalytics.locationId);

	return rows.map((r) => ({
		locationName: locationMap.get(r.locationId) ?? 'Unknown',
		platform: r.platform,
		date: r.date,
		impressions: r.impressions,
		websiteClicks: r.websiteClicks,
		callClicks: r.callClicks,
		directionRequests: r.directionRequests
	}));
}

/**
 * Enqueue analytics fetch jobs for all active Google connections in an account.
 * Called from the admin UI or the scheduled analytics worker.
 *
 * @param accountId  Account to fetch analytics for
 * @param days       How many days back to fetch (default 30)
 */
export async function scheduleAnalyticsSync(accountId: string, days = 30): Promise<number> {
	const endDate = new Date();
	const startDate = new Date(endDate);
	startDate.setDate(startDate.getDate() - days);

	const startStr = startDate.toISOString().split('T')[0];
	const endStr = endDate.toISOString().split('T')[0];

	const connections = await db
		.select({ id: platformConnections.id })
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.platform, 'google'),
				eq(platformConnections.status, 'active')
			)
		);

	for (const conn of connections) {
		await enqueueAnalyticsJob({
			connectionId: conn.id,
			accountId,
			startDate: startStr,
			endDate: endStr
		});
	}

	return connections.length;
}
