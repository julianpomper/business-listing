/**
 * Analytics queue processor — fetches GBP Performance API metrics for all
 * active Google listings in the given account, then upserts into
 * location_analytics.
 */

import type { Job } from 'bullmq';
import type { AnalyticsJobData } from './queues.js';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/platform_connections.js';
import { platformListings } from '$lib/server/db/schema/platform_listings.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { locationAnalytics } from '$lib/server/db/schema/location_analytics.js';
import { eq, and, isNotNull, sql } from 'drizzle-orm';
import { decryptToken, encryptToken } from '$lib/server/crypto.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';

export async function processAnalyticsJob(job: Job<AnalyticsJobData>): Promise<void> {
	const { connectionId, accountId, startDate, endDate } = job.data;

	// Load the platform connection
	const [conn] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.id, connectionId),
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.status, 'active')
			)
		)
		.limit(1);

	if (!conn) {
		console.warn(`[analytics-processor] connection ${connectionId} not found or inactive`);
		return;
	}

	if (conn.platform !== 'google') {
		// Only Google supports Performance API today
		console.info(`[analytics-processor] platform ${conn.platform} not yet supported for analytics`);
		return;
	}

	// Decrypt credentials
	const accessToken = conn.accessTokenEncrypted
		? await decryptToken(conn.accessTokenEncrypted)
		: undefined;
	const refreshToken = conn.refreshTokenEncrypted
		? await decryptToken(conn.refreshTokenEncrypted)
		: undefined;

	if (!accessToken) {
		console.warn(`[analytics-processor] no access token for connection ${connectionId}`);
		return;
	}

	const adapter = getGoogleAdapter();

	// Refresh token if expired
	let currentAccessToken = accessToken;
	if (conn.tokenExpiresAt && conn.tokenExpiresAt < new Date() && refreshToken) {
		try {
			const refreshed = await adapter.refreshAccessToken(refreshToken);
			currentAccessToken = refreshed.accessToken;

			await db
				.update(platformConnections)
				.set({
					accessTokenEncrypted: await encryptToken(refreshed.accessToken),
					tokenExpiresAt: refreshed.expiresAt,
					lastRefreshedAt: new Date()
				})
				.where(eq(platformConnections.id, connectionId));
		} catch (err) {
			console.error('[analytics-processor] token refresh failed:', err);
		}
	}

	const credentials = {
		accessToken: currentAccessToken,
		refreshToken,
		externalAccountId: conn.externalAccountId
	};

	// Find all synced Google listings for this account (join via locations)
	const listings = await db
		.select({
			locationId: platformListings.locationId,
			externalId: platformListings.externalId
		})
		.from(platformListings)
		.innerJoin(locations, eq(locations.id, platformListings.locationId))
		.where(
			and(
				eq(platformListings.platform, 'google'),
				eq(platformListings.syncStatus, 'synced'),
				eq(locations.accountId, accountId),
				isNotNull(platformListings.externalId)
			)
		);

	console.info(
		`[analytics-processor] fetching insights for ${listings.length} Google listings, ${startDate}..${endDate}`
	);

	let totalRows = 0;

	for (const listing of listings) {
		if (!listing.externalId) continue;

		try {
			const metrics = await adapter.fetchInsights(
				listing.externalId,
				credentials,
				startDate,
				endDate
			);

			if (!metrics.length) continue;

			const rows = metrics.map((m) => ({
				locationId: listing.locationId,
				platform: 'google' as const,
				date: m.date,
				impressions: m.impressions,
				websiteClicks: m.websiteClicks,
				callClicks: m.callClicks,
				directionRequests: m.directionRequests
			}));

			await db
				.insert(locationAnalytics)
				.values(rows)
				.onConflictDoUpdate({
					target: [locationAnalytics.locationId, locationAnalytics.platform, locationAnalytics.date],
					set: {
						impressions: sql`excluded.impressions`,
						websiteClicks: sql`excluded.website_clicks`,
						callClicks: sql`excluded.call_clicks`,
						directionRequests: sql`excluded.direction_requests`,
						updatedAt: sql`now()`
					}
				});

			totalRows += rows.length;
		} catch (err) {
			console.error(
				`[analytics-processor] failed for listing ${listing.externalId}:`,
				err
			);
		}
	}

	console.info(`[analytics-processor] upserted ${totalRows} analytics rows`);
}
