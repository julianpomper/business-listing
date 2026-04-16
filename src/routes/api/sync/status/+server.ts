/**
 * GET  /api/sync/status  — account-wide sync status matrix (all locations × all platforms)
 * POST /api/sync/status  — trigger full account re-sync (all locations × all connected platforms)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locations,
	platformListings,
	platformConnections,
	syncQueue
} from '$lib/server/db/schema/index.js';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { internalError, forbidden } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		// Load all locations for the account
		const allLocations = await db
			.select({ id: locations.id, name: locations.name, status: locations.status })
			.from(locations)
			.where(eq(locations.accountId, user.accountId))
			.orderBy(locations.name);

		if (allLocations.length === 0) {
			return json({ data: { locations: [], connectedPlatforms: [], summary: zeroSummary() } });
		}

		// Load all active platform connections for the account (tells us which platforms are connected)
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

		// Load all platform_listings for this account's locations
		const locationIds = allLocations.map((l) => l.id);
		const listings =
			locationIds.length > 0
				? await db
						.select()
						.from(platformListings)
						.where(inArray(platformListings.locationId, locationIds))
				: [];

		// Load most recent pending/active sync jobs per location+platform (for "pending" indicator)
		const activeJobs =
			locationIds.length > 0
				? await db
						.select({
							locationId: syncQueue.locationId,
							platform: syncQueue.platform,
							status: syncQueue.status,
							createdAt: syncQueue.createdAt
						})
						.from(syncQueue)
						.where(
							and(
								inArray(syncQueue.locationId, locationIds),
								inArray(syncQueue.status, ['pending', 'active'])
							)
						)
						.orderBy(desc(syncQueue.createdAt))
				: [];

		// Index listings by locationId+platform
		const listingMap = new Map<string, (typeof listings)[0]>();
		for (const listing of listings) {
			listingMap.set(`${listing.locationId}:${listing.platform}`, listing);
		}

		// Index active jobs by locationId+platform (keep the most recent)
		const activeJobMap = new Map<string, (typeof activeJobs)[0]>();
		for (const job of activeJobs) {
			const key = `${job.locationId}:${job.platform}`;
			if (!activeJobMap.has(key)) {
				activeJobMap.set(key, job);
			}
		}

		// Build the response matrix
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
				const activeJob = activeJobMap.get(key);

				platforms[platform] = {
					syncStatus: activeJob
						? 'syncing'
						: (listing?.syncStatus ?? 'not_synced'),
					lastSyncedAt: listing?.lastSyncedAt ?? null,
					lastErrorAt: listing?.lastErrorAt ?? null,
					lastErrorMessage: listing?.lastErrorMessage ?? null,
					listingUrl: listing?.listingUrl?.startsWith('https://') ? listing.listingUrl : null,
					hasPendingJob: !!activeJob
				};
			}

			return {
				id: loc.id,
				name: loc.name,
				status: loc.status,
				platforms
			};
		});

		// Compute summary counters
		const summary = computeSummary(locationRows, connectedPlatforms);

		return json({
			data: {
				locations: locationRows,
				connectedPlatforms,
				summary
			}
		});
	} catch (err) {
		console.error('[GET /api/sync/status]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);

	if (user.role === 'viewer') throw forbidden();

	const rl = await checkRateLimit({
		key: `sync:account:${user.accountId}`,
		limit: 3,
		windowSecs: 300
	});
	if (!rl.allowed) {
		return new Response(
			JSON.stringify({ error: 'Too many sync requests.', retryAfter: rl.resetInSecs }),
			{
				status: 429,
				headers: { 'Content-Type': 'application/json', 'Retry-After': String(rl.resetInSecs) }
			}
		);
	}

	try {
		// Load all locations for the account
		const allLocations = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.accountId, user.accountId), eq(locations.status, 'active' as const)));

		if (allLocations.length === 0) {
			return json({ data: { queued: 0, message: 'No active locations to sync' } }, { status: 202 });
		}

		// Load active platform connections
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

		if (connectedPlatforms.length === 0) {
			return json(
				{ data: { queued: 0, message: 'No connected platforms' } },
				{ status: 202 }
			);
		}

		// Enqueue full_sync jobs for every location × every connected platform
		const jobValues: (typeof syncQueue.$inferInsert)[] = [];
		for (const loc of allLocations) {
			for (const platform of connectedPlatforms) {
				jobValues.push({
					locationId: loc.id,
					platform: platform as (typeof syncQueue.$inferInsert)['platform'],
					jobType: 'full_sync',
					status: 'pending',
					payload: JSON.stringify({ locationId: loc.id, platform }),
					maxAttempts: 3
				});
			}
		}

		const created = await db.insert(syncQueue).values(jobValues).returning({ id: syncQueue.id });

		return json(
			{
				data: {
					queued: created.length,
					locations: allLocations.length,
					platforms: connectedPlatforms.length
				}
			},
			{ status: 202 }
		);
	} catch (err) {
		console.error('[POST /api/sync/status]', err);
		throw internalError();
	}
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function zeroSummary() {
	return { total: 0, synced: 0, error: 0, syncing: 0, notSynced: 0 };
}

function computeSummary(
	locationRows: { platforms: Record<string, { syncStatus: string }> }[],
	connectedPlatforms: string[]
) {
	let total = 0, synced = 0, error = 0, syncing = 0, notSynced = 0;
	for (const loc of locationRows) {
		for (const platform of connectedPlatforms) {
			total++;
			const status = loc.platforms[platform]?.syncStatus ?? 'not_synced';
			if (status === 'synced') synced++;
			else if (status === 'error') error++;
			else if (status === 'syncing') syncing++;
			else notSynced++;
		}
	}
	return { total, synced, error, syncing, notSynced };
}
