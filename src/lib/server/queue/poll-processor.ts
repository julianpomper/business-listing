/**
 * BullMQ processor for the poll-queue.
 *
 * For each job the processor:
 *  1. Loads the platform_listing row (needs externalId + lastSyncedPayload)
 *  2. Loads the matching platform connection and decrypts credentials
 *  3. Calls adapter.fetchListing() to get the current platform state
 *  4. Diffs the result against lastSyncedPayload field-by-field
 *  5. If changes found:
 *     - Inserts a listing_change_events row
 *     - If autoRevertEnabled: enqueues a full_sync job to push data back
 *  6. Updates last_polled_at on the platform_listing
 *  7. Schedules the next poll job with the configured interval
 */

import type { Job } from 'bullmq';
import type { PollJobData } from './queues.js';
import { db } from '$lib/server/db.js';
import { platformListings } from '$lib/server/db/schema/platform_listings.js';
import { platformConnections } from '$lib/server/db/schema/platform_connections.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { listingChangeEvents } from '$lib/server/db/schema/listing_change_events.js';
import { syncQueue as syncQueueTable } from '$lib/server/db/schema/sync_queue.js';
import { eq, and } from 'drizzle-orm';
import { getAdapter } from '$lib/server/adapters/registry.js';
import { decryptToken } from '$lib/server/crypto.js';
import { enqueueSyncJob, enqueuePollJob } from './queues.js';
import type { AdapterCredentials, AdapterLocation, Platform } from '$lib/server/adapters/types.js';
import type { FieldDiff } from '$lib/server/db/schema/listing_change_events.js';

// ─── Field-level diff ─────────────────────────────────────────────────────────

/**
 * Fields to compare when detecting external changes.
 * We only diff the fields that operators control — platform-managed fields
 * like rating or review counts are excluded.
 */
const DIFFABLE_FIELDS: (keyof AdapterLocation)[] = [
	'name',
	'description',
	'streetAddress',
	'addressLine2',
	'city',
	'state',
	'postalCode',
	'countryCode',
	'phone',
	'website',
	'email',
	'isServiceAreaBusiness',
	'serviceAreaDescription',
	'latitude',
	'longitude'
];

/**
 * Compare two AdapterLocation snapshots and return a list of changed fields.
 * Returns an empty array when the snapshots are equivalent.
 */
export function diffSnapshots(
	before: AdapterLocation,
	after: AdapterLocation
): FieldDiff[] {
	const diffs: FieldDiff[] = [];
	for (const field of DIFFABLE_FIELDS) {
		const bVal = before[field] ?? null;
		const aVal = after[field] ?? null;
		// Normalise strings: trim + lower for case/whitespace insensitive comparison
		const norm = (v: unknown) =>
			typeof v === 'string' ? v.trim().toLowerCase() : v;
		if (JSON.stringify(norm(bVal)) !== JSON.stringify(norm(aVal))) {
			diffs.push({ field, before: bVal, after: aVal });
		}
	}

	// Also diff opening hours if present in both snapshots
	const bHours = before.openingHours ?? [];
	const aHours = after.openingHours ?? [];
	if (JSON.stringify(bHours) !== JSON.stringify(aHours)) {
		diffs.push({ field: 'openingHours', before: bHours, after: aHours });
	}

	return diffs;
}

// ─── Credential helper (mirrors processor.ts) ─────────────────────────────────

async function buildCredentials(
	connection: typeof platformConnections.$inferSelect
): Promise<AdapterCredentials> {
	if (!process.env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY env var not set');

	const credentials: AdapterCredentials = {
		externalAccountId: connection.externalAccountId ?? undefined
	};
	if (connection.accessTokenEncrypted) {
		credentials.accessToken = await decryptToken(connection.accessTokenEncrypted);
	}
	if (connection.refreshTokenEncrypted) {
		credentials.refreshToken = await decryptToken(connection.refreshTokenEncrypted);
	}
	if (connection.apiKeyEncrypted) {
		credentials.apiKey = await decryptToken(connection.apiKeyEncrypted);
	}
	if (connection.apiSecretEncrypted) {
		credentials.apiSecret = await decryptToken(connection.apiSecretEncrypted);
	}
	return credentials;
}

// ─── Main processor ───────────────────────────────────────────────────────────

export async function processPollJob(job: Job<PollJobData>): Promise<void> {
	const { locationId, platform, platformListingId } = job.data;

	// Load platform listing
	const [listing] = await db
		.select()
		.from(platformListings)
		.where(eq(platformListings.id, platformListingId))
		.limit(1);

	if (!listing) {
		console.warn(`[poll-worker] listing ${platformListingId} not found, skipping`);
		return;
	}

	// Skip if protection was disabled since the job was enqueued
	if (!listing.protectionEnabled) {
		return;
	}

	// Nothing to compare if we never synced or have no external ID
	if (!listing.externalId || !listing.lastSyncedPayload) {
		await db
			.update(platformListings)
			.set({ lastPolledAt: new Date() })
			.where(eq(platformListings.id, platformListingId));
		await scheduleNextPoll(listing, locationId, platform);
		return;
	}

	// Load location (for accountId)
	const [location] = await db
		.select()
		.from(locations)
		.where(eq(locations.id, locationId))
		.limit(1);

	if (!location) {
		console.warn(`[poll-worker] location ${locationId} not found, skipping`);
		return;
	}

	// Load platform connection
	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, location.accountId),
				eq(platformConnections.platform, platform as Platform)
			)
		)
		.limit(1);

	if (!connection || connection.status !== 'active') {
		console.warn(`[poll-worker] no active ${platform} connection for account ${location.accountId}`);
		await db
			.update(platformListings)
			.set({ lastPolledAt: new Date() })
			.where(eq(platformListings.id, platformListingId));
		await scheduleNextPoll(listing, locationId, platform);
		return;
	}

	const credentials = await buildCredentials(connection);
	const adapter = getAdapter(platform);

	// Fetch current platform state
	let currentState: AdapterLocation | null;
	try {
		currentState = await adapter.fetchListing(listing.externalId, credentials);
	} catch (err) {
		console.error(`[poll-worker] fetchListing failed for ${platform}/${listing.externalId}:`, err);
		// Don't throw — we don't want to retry infinitely for transient errors
		// (the next scheduled poll will retry naturally)
		await db
			.update(platformListings)
			.set({ lastPolledAt: new Date() })
			.where(eq(platformListings.id, platformListingId));
		await scheduleNextPoll(listing, locationId, platform);
		return;
	}

	if (!currentState) {
		// Listing no longer exists on the platform
		console.info(`[poll-worker] listing ${listing.externalId} not found on ${platform}`);
		await db
			.update(platformListings)
			.set({ lastPolledAt: new Date() })
			.where(eq(platformListings.id, platformListingId));
		await scheduleNextPoll(listing, locationId, platform);
		return;
	}

	// Parse the last-synced snapshot
	let snapshotBefore: AdapterLocation;
	try {
		snapshotBefore = JSON.parse(listing.lastSyncedPayload);
	} catch {
		console.error(`[poll-worker] could not parse lastSyncedPayload for listing ${platformListingId}`);
		await db
			.update(platformListings)
			.set({ lastPolledAt: new Date() })
			.where(eq(platformListings.id, platformListingId));
		await scheduleNextPoll(listing, locationId, platform);
		return;
	}

	const diffs = diffSnapshots(snapshotBefore, currentState);

	if (diffs.length > 0) {
		console.info(
			`[poll-worker] detected ${diffs.length} field change(s) on ${platform} listing for location ${locationId}`
		);

		const status = listing.autoRevertEnabled ? 'auto_reverted' : 'pending';

		// Record the change event
		await db.insert(listingChangeEvents).values({
			locationId,
			platform: platform as Platform,
			fieldDiffs: JSON.stringify(diffs),
			snapshotBefore: listing.lastSyncedPayload,
			snapshotAfter: JSON.stringify(currentState),
			status,
			detectedAt: new Date()
		});

		if (listing.autoRevertEnabled) {
			// Enqueue a sync job to push the last-known-good data back
			const [sqRow] = await db
				.insert(syncQueueTable)
				.values({
					locationId,
					platform: platform as Platform,
					accountId: location.accountId,
					jobType: 'full_sync',
					status: 'pending'
				})
				.returning({ id: syncQueueTable.id });

			if (sqRow) {
				await enqueueSyncJob('full_sync', {
					locationId,
					platform,
					syncQueueId: sqRow.id
				});
				console.info(`[poll-worker] auto-revert sync enqueued for location ${locationId} on ${platform}`);
			}
		}
	}

	// Update last polled timestamp
	await db
		.update(platformListings)
		.set({ lastPolledAt: new Date() })
		.where(eq(platformListings.id, platformListingId));

	// Schedule the next poll
	await scheduleNextPoll(listing, locationId, platform);
}

// ─── Scheduling helper ────────────────────────────────────────────────────────

async function scheduleNextPoll(
	listing: { pollingIntervalHours: number; id: string },
	locationId: string,
	platform: string
): Promise<void> {
	const delayMs = listing.pollingIntervalHours * 60 * 60 * 1000;
	await enqueuePollJob(
		{ locationId, platform, platformListingId: listing.id },
		{ delay: delayMs }
	);
}
