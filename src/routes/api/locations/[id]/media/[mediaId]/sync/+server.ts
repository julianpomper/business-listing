/**
 * POST /api/locations/[id]/media/[mediaId]/sync
 * Enqueue a photo_upload job for every active platform listing on this location.
 *
 * EAS-53: Location media management
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, media, platformListings, syncQueue } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { enqueueSyncJob } from '$lib/server/queue/queues.js';

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const mediaId = event.params.mediaId!;

	if (user.role === 'viewer') throw forbidden();

	try {
		// Verify location ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Verify media item exists and belongs to this account
		const [item] = await db
			.select({ id: media.id, status: media.status })
			.from(media)
			.where(
				and(
					eq(media.id, mediaId),
					eq(media.locationId, locationId),
					eq(media.accountId, user.accountId)
				)
			)
			.limit(1);
		if (!item) throw notFound('Media');

		// Get all platform listings for this location
		const listings = await db
			.select({ id: platformListings.id, platform: platformListings.platform })
			.from(platformListings)
			.where(eq(platformListings.locationId, locationId));

		const queued: string[] = [];
		for (const listing of listings) {
			const [sqRow] = await db
				.insert(syncQueue)
				.values({
					locationId,
					platform: listing.platform,
					jobType: 'photo_upload',
					status: 'pending',
					priority: 5
				})
				.returning({ id: syncQueue.id });

			await enqueueSyncJob('photo_upload', {
				locationId,
				platform: listing.platform,
				syncQueueId: sqRow.id,
				meta: { mediaId }
			});
			queued.push(listing.platform);
		}

		return json({ data: { queued } }, { status: 202 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/media/[mediaId]/sync]', err);
		throw internalError();
	}
}
