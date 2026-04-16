import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import {
	locations,
	platformListings,
	platformConnections,
	syncQueue
} from '$lib/server/db/schema/index.js';
import { eq, and, inArray, desc } from 'drizzle-orm';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	const allLocations = await db
		.select({ id: locations.id, name: locations.name, status: locations.status })
		.from(locations)
		.where(eq(locations.accountId, user.accountId))
		.orderBy(locations.name);

	const connections = await db
		.select({ platform: platformConnections.platform })
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, user.accountId),
				eq(platformConnections.status, 'active')
			)
		);

	const connectedPlatforms = [...new Set(connections.map((c) => c.platform))];

	const locationIds = allLocations.map((l) => l.id);

	const [listings, activeJobs] =
		locationIds.length > 0
			? await Promise.all([
					db
						.select()
						.from(platformListings)
						.where(inArray(platformListings.locationId, locationIds)),
					db
						.select({
							locationId: syncQueue.locationId,
							platform: syncQueue.platform,
							status: syncQueue.status
						})
						.from(syncQueue)
						.where(
							and(
								inArray(syncQueue.locationId, locationIds),
								inArray(syncQueue.status, ['pending', 'active'])
							)
						)
						.orderBy(desc(syncQueue.createdAt))
				])
			: [[], []];

	const listingMap = new Map<
		string,
		{
			syncStatus: string;
			lastSyncedAt: Date | null;
			lastErrorAt: Date | null;
			lastErrorMessage: string | null;
			listingUrl: string | null;
			externalId: string | null;
		}
	>();
	for (const listing of listings) {
		listingMap.set(`${listing.locationId}:${listing.platform}`, {
			syncStatus: listing.syncStatus,
			lastSyncedAt: listing.lastSyncedAt,
			lastErrorAt: listing.lastErrorAt,
			lastErrorMessage: listing.lastErrorMessage,
			listingUrl: listing.listingUrl,
			externalId: listing.externalId
		});
	}

	const activeJobSet = new Set<string>();
	for (const job of activeJobs) {
		activeJobSet.add(`${job.locationId}:${job.platform}`);
	}

	const locationRows = allLocations.map((loc) => {
		const platforms: Record<
			string,
			{
				syncStatus: string;
				lastSyncedAt: Date | null;
				lastErrorAt: Date | null;
				lastErrorMessage: string | null;
				listingUrl: string | null;
				hasPendingJob: boolean;
			}
		> = {};

		for (const platform of connectedPlatforms) {
			const key = `${loc.id}:${platform}`;
			const listing = listingMap.get(key);
			const hasPendingJob = activeJobSet.has(key);

			platforms[platform] = {
				syncStatus: hasPendingJob ? 'syncing' : (listing?.syncStatus ?? 'not_synced'),
				lastSyncedAt: listing?.lastSyncedAt ?? null,
				lastErrorAt: listing?.lastErrorAt ?? null,
				lastErrorMessage: listing?.lastErrorMessage ?? null,
				listingUrl: listing?.listingUrl?.startsWith('https://') ? listing.listingUrl : null,
				hasPendingJob
			};
		}

		return { id: loc.id, name: loc.name, status: loc.status, platforms };
	});

	// Aggregate summary
	let total = 0, synced = 0, error = 0, syncing = 0, notSynced = 0;
	for (const loc of locationRows) {
		for (const platform of connectedPlatforms) {
			total++;
			const s = loc.platforms[platform]?.syncStatus ?? 'not_synced';
			if (s === 'synced') synced++;
			else if (s === 'error') error++;
			else if (s === 'syncing') syncing++;
			else notSynced++;
		}
	}

	return {
		locationRows,
		connectedPlatforms,
		summary: { total, synced, error, syncing, notSynced },
		hasPendingJobs: activeJobs.length > 0
	};
};
