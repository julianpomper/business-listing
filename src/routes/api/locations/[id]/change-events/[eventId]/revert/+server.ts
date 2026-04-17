/**
 * POST /api/locations/[id]/change-events/[eventId]/revert
 * Trigger a manual revert: push the last-known-good data back to the platform.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, listingChangeEvents, platformListings } from '$lib/server/db/schema/index.js';
import { syncQueue as syncQueueTable } from '$lib/server/db/schema/sync_queue.js';
import { eq, and } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest } from '$lib/server/api/errors.js';
import { enqueueSyncJob } from '$lib/server/queue/queues.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import type { Platform } from '$lib/server/adapters/types.js';

export async function POST(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin', 'editor');
	const { id, eventId } = event.params as { id: string; eventId: string };

	// Rate limit: 5 revert requests per location per user per minute
	const rl = await checkRateLimit({
		key: `revert:${user.accountId}:${id}`,
		limit: 5,
		windowSecs: 60
	});
	if (!rl.allowed) {
		return new Response(
			JSON.stringify({
				error: 'Too many revert requests. Please wait before retrying.',
				retryAfter: rl.resetInSecs
			}),
			{
				status: 429,
				headers: {
					'Content-Type': 'application/json',
					'Retry-After': String(rl.resetInSecs),
					'X-RateLimit-Limit': '5',
					'X-RateLimit-Remaining': '0',
					'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + rl.resetInSecs)
				}
			}
		);
	}

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) return notFound('Location');

		// Load the change event
		const [changeEvent] = await db
			.select()
			.from(listingChangeEvents)
			.where(
				and(
					eq(listingChangeEvents.id, eventId),
					eq(listingChangeEvents.locationId, id)
				)
			)
			.limit(1);

		if (!changeEvent) return notFound('Change event');

		if (changeEvent.status === 'reverted' || changeEvent.status === 'auto_reverted') {
			return badRequest(`Change event has already been reverted (status: ${changeEvent.status})`);
		}

		// Verify the platform listing still exists and has an externalId
		const [listing] = await db
			.select({ id: platformListings.id, externalId: platformListings.externalId })
			.from(platformListings)
			.where(
				and(
					eq(platformListings.locationId, id),
					eq(platformListings.platform, changeEvent.platform)
				)
			)
			.limit(1);

		if (!listing?.externalId) {
			return badRequest('Platform listing not found or has no external ID — cannot revert');
		}

		// Enqueue a full_sync job (pushes current location data to the platform)
		const [sqRow] = await db
			.insert(syncQueueTable)
			.values({
				locationId: id,
				platform: changeEvent.platform as Platform,
				accountId: user.accountId,
				jobType: 'full_sync',
				status: 'pending'
			})
			.returning({ id: syncQueueTable.id });

		if (!sqRow) {
			return internalError();
		}

		await enqueueSyncJob('full_sync', {
			locationId: id,
			platform: changeEvent.platform,
			syncQueueId: sqRow.id
		});

		// Mark the change event as reverted
		await db
			.update(listingChangeEvents)
			.set({
				status: 'reverted',
				revertedAt: new Date(),
				revertedByUserId: user.id
			})
			.where(eq(listingChangeEvents.id, eventId));

		return json({ ok: true, syncQueueId: sqRow.id });
	} catch {
		return internalError();
	}
}
