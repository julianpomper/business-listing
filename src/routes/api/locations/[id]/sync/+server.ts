/**
 * POST /api/locations/[id]/sync — enqueue sync jobs for all connected platforms
 *
 * Creates sync_queue entries for each active platform_listing.
 * The BullMQ worker (EAS-9) picks these up and dispatches to platform adapters.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, platformListings, syncQueue } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	if (user.role === 'viewer') throw forbidden();

	// Rate limit: 5 sync requests per location per user per minute
	const rl = await checkRateLimit({
		key: `sync:${user.accountId}:${event.params.id}`,
		limit: 5,
		windowSecs: 60
	});
	if (!rl.allowed) {
		return new Response(
			JSON.stringify({
				error: 'Too many sync requests. Please wait before retrying.',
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
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id, name: locations.name })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) throw notFound('Location');

		// Get all platform listings for this location
		const listings = await db
			.select()
			.from(platformListings)
			.where(eq(platformListings.locationId, id));

		if (listings.length === 0) {
			return json({ data: { queued: 0, message: 'No platform listings found for this location' } });
		}

		// Enqueue a full_sync job for each platform
		const jobs = await db
			.insert(syncQueue)
			.values(
				listings.map((listing) => ({
					locationId: id,
					platform: listing.platform,
					jobType: 'full_sync' as const,
					status: 'pending' as const,
					payload: JSON.stringify({ locationId: id, platform: listing.platform }),
					maxAttempts: 3
				}))
			)
			.returning({ id: syncQueue.id, platform: syncQueue.platform });

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'sync_started',
			entityType: 'location',
			entityId: id,
			metadata: JSON.stringify({
				platforms: jobs.map((j) => j.platform),
				jobCount: jobs.length
			}),
			...requestContext(event.request)
		});

		return json(
			{
				data: {
					queued: jobs.length,
					jobs: jobs.map((j) => ({ id: j.id, platform: j.platform }))
				}
			},
			{ status: 202 }
		);
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/sync]', err);
		throw internalError();
	}
}
