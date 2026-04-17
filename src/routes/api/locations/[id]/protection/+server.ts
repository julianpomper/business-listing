/**
 * GET  /api/locations/[id]/protection
 * Returns protection settings for each platform listing of a location.
 *
 * PATCH /api/locations/[id]/protection
 * Update protection settings for a specific platform listing.
 *
 * Body: {
 *   platform: string;                  // required
 *   protectionEnabled?: boolean;
 *   autoRevertEnabled?: boolean;
 *   pollingIntervalHours?: number;     // 1–168 (1 hour to 1 week)
 * }
 *
 * When protectionEnabled is set to true for the first time, a poll job is
 * scheduled immediately so the initial snapshot comparison happens soon.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, platformListings } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireRole } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest } from '$lib/server/api/errors.js';
import { enqueuePollJob } from '$lib/server/queue/queues.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) return notFound('Location');

		const listings = await db
			.select({
				id: platformListings.id,
				platform: platformListings.platform,
				protectionEnabled: platformListings.protectionEnabled,
				autoRevertEnabled: platformListings.autoRevertEnabled,
				pollingIntervalHours: platformListings.pollingIntervalHours,
				lastPolledAt: platformListings.lastPolledAt,
				syncStatus: platformListings.syncStatus
			})
			.from(platformListings)
			.where(eq(platformListings.locationId, id));

		return json({ listings });
	} catch {
		return internalError();
	}
}

export async function PATCH(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin', 'editor');
	const { id } = event.params as { id: string };

	let body: {
		platform?: string;
		protectionEnabled?: boolean;
		autoRevertEnabled?: boolean;
		pollingIntervalHours?: number;
	};
	try {
		body = await event.request.json();
	} catch {
		return badRequest('Invalid JSON body');
	}

	if (!body.platform) {
		return badRequest('platform is required');
	}

	if (
		body.pollingIntervalHours !== undefined &&
		(typeof body.pollingIntervalHours !== 'number' ||
			body.pollingIntervalHours < 1 ||
			body.pollingIntervalHours > 168)
	) {
		return badRequest('pollingIntervalHours must be between 1 and 168');
	}

	try {
		// Verify location ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) return notFound('Location');

		// Find the platform listing
		const [listing] = await db
			.select()
			.from(platformListings)
			.where(
				and(
					eq(platformListings.locationId, id),
					eq(platformListings.platform, body.platform as never)
				)
			)
			.limit(1);

		if (!listing) return notFound('Platform listing');

		const wasProtected = listing.protectionEnabled;

		const updates: Partial<typeof platformListings.$inferInsert> = {};
		if (body.protectionEnabled !== undefined) updates.protectionEnabled = body.protectionEnabled;
		if (body.autoRevertEnabled !== undefined) updates.autoRevertEnabled = body.autoRevertEnabled;
		if (body.pollingIntervalHours !== undefined) updates.pollingIntervalHours = body.pollingIntervalHours;

		const [updated] = await db
			.update(platformListings)
			.set({ ...updates, updatedAt: new Date() })
			.where(eq(platformListings.id, listing.id))
			.returning();

		// If protection was just enabled, schedule an immediate poll
		if (!wasProtected && updated.protectionEnabled && listing.externalId && listing.lastSyncedPayload) {
			await enqueuePollJob(
				{ locationId: id, platform: body.platform, platformListingId: listing.id },
				{ delay: 60_000 } // 1 minute delay to let the DB transaction settle
			);
		}

		return json({
			id: updated.id,
			platform: updated.platform,
			protectionEnabled: updated.protectionEnabled,
			autoRevertEnabled: updated.autoRevertEnabled,
			pollingIntervalHours: updated.pollingIntervalHours,
			lastPolledAt: updated.lastPolledAt
		});
	} catch {
		return internalError();
	}
}
