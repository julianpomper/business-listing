/**
 * POST /api/sync/retry/[jobId]
 *
 * Manually retry a failed sync queue job.
 * Requires authentication; user must own the location the job belongs to.
 *
 * Rate limited: max 10 retries per minute per account.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { syncQueue } from '$lib/server/db/schema/index.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, forbidden, badRequest, internalError, apiError } from '$lib/server/api/errors.js';
import { getSyncQueue } from '$lib/server/queue/queues.js';

// Simple sliding-window rate limit: max 10 retries per 60s per account
const RETRY_LIMIT = 10;
const RETRY_WINDOW_MS = 60_000;
const retryCounts = new Map<string, number[]>();

function checkRetryRateLimit(accountId: string): boolean {
	const now = Date.now();
	const timestamps = (retryCounts.get(accountId) ?? []).filter(
		(t) => now - t < RETRY_WINDOW_MS
	);
	if (timestamps.length >= RETRY_LIMIT) return false;
	timestamps.push(now);
	retryCounts.set(accountId, timestamps);
	return true;
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);

	if (!checkRetryRateLimit(user.accountId)) {
		throw apiError(429, 'Too many retry requests. Max 10 retries per minute per account.');
	}
	const jobId = event.params.jobId!;

	try {
		// Load the sync_queue row
		const [queueJob] = await db
			.select()
			.from(syncQueue)
			.where(eq(syncQueue.id, jobId));

		if (!queueJob) {
			throw notFound('Sync job');
		}

		// Verify the location belongs to the user's account
		const [location] = await db
			.select({ id: locations.id, accountId: locations.accountId })
			.from(locations)
			.where(
				and(eq(locations.id, queueJob.locationId), eq(locations.accountId, user.accountId))
			);

		if (!location) {
			throw forbidden();
		}

		if (queueJob.status !== 'failed' && queueJob.status !== 'cancelled') {
			throw badRequest(
				`Job cannot be retried in status: ${queueJob.status}. Only failed or cancelled jobs can be retried.`
			);
		}

		// If there's a BullMQ job ID, try to promote/retry it directly
		if (queueJob.bullJobId) {
			const queue = getSyncQueue();
			const bullJob = await queue.getJob(queueJob.bullJobId);
			if (bullJob) {
				await bullJob.retry();
				await db
					.update(syncQueue)
					.set({ status: 'pending', errorMessage: null, errorStack: null })
					.where(eq(syncQueue.id, jobId));
				return json({ data: { message: 'Job queued for retry', jobId } });
			}
		}

		// BullMQ job is gone (cleaned up) — re-enqueue
		const { enqueueSyncJob } = await import('$lib/server/queue/queues.js');
		const newBullJobId = await enqueueSyncJob(
			queueJob.jobType,
			{
				locationId: queueJob.locationId,
				platform: queueJob.platform,
				syncQueueId: queueJob.id,
				meta: queueJob.payload ? JSON.parse(queueJob.payload) : undefined
			}
		);

		await db
			.update(syncQueue)
			.set({
				status: 'pending',
				bullJobId: newBullJobId,
				errorMessage: null,
				errorStack: null,
				attempts: 0,
				scheduledAt: new Date()
			})
			.where(eq(syncQueue.id, jobId));

		return json({ data: { message: 'Job re-queued', jobId, bullJobId: newBullJobId } });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/sync/retry]', err);
		throw internalError();
	}
}
