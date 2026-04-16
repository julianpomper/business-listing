/**
 * GET /api/sync/status/[locationId]
 *
 * Returns the sync status for a location across all platforms.
 * Requires authentication.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { syncQueue } from '$lib/server/db/schema/index.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.locationId!;

	try {
		// Verify location belongs to user's account
		const [location] = await db
			.select({ id: locations.id, accountId: locations.accountId })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)));

		if (!location) {
			throw notFound('Location');
		}

		// Fetch most recent job per platform
		const jobs = await db
			.select()
			.from(syncQueue)
			.where(eq(syncQueue.locationId, locationId))
			.orderBy(desc(syncQueue.createdAt))
			.limit(50);

		// Group by platform, keeping the latest job per platform
		const platformMap = new Map<
			string,
			{
				platform: string;
				status: string;
				jobType: string;
				lastAttempt: Date | null;
				completedAt: Date | null;
				errorMessage: string | null;
				attempts: number;
				maxAttempts: number;
			}
		>();

		for (const job of jobs) {
			if (!platformMap.has(job.platform)) {
				platformMap.set(job.platform, {
					platform: job.platform,
					status: job.status,
					jobType: job.jobType,
					lastAttempt: job.startedAt,
					completedAt: job.completedAt,
					errorMessage: job.errorMessage,
					attempts: job.attempts,
					maxAttempts: job.maxAttempts
				});
			}
		}

		return json({
			data: {
				locationId,
				platforms: Array.from(platformMap.values())
			}
		});
	} catch (err) {
		// Re-throw HTTP errors (from notFound etc)
		if (err instanceof Response) throw err;
		console.error('[GET /api/sync/status]', err);
		throw internalError();
	}
}
