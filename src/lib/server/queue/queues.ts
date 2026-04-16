/**
 * BullMQ Queue instances.
 *
 * All sync operations go through the single `sync-queue`.  The job `name`
 * field doubles as the job type: full_sync | partial_update | photo_upload |
 * hours_update | delete_listing.
 *
 * Queues are lazily instantiated and cached — safe to import in server-only
 * code (not in client bundles).
 */

import { Queue } from 'bullmq';
import { getConnectionOptions } from './connection.js';

export const SYNC_QUEUE_NAME = 'sync-queue';

export interface SyncJobData {
	locationId: string;
	platform: string;
	/** Internal sync_queue row ID for status tracking */
	syncQueueId: string;
	/** Optional extra context (e.g. photo URL, specific fields) */
	meta?: Record<string, unknown>;
}

let _syncQueue: Queue<SyncJobData> | null = null;

/** Returns the singleton sync Queue instance. */
export function getSyncQueue(): Queue<SyncJobData> {
	if (!_syncQueue) {
		_syncQueue = new Queue<SyncJobData>(SYNC_QUEUE_NAME, {
			connection: getConnectionOptions(),
			defaultJobOptions: {
				attempts: 5,
				backoff: {
					type: 'exponential',
					delay: 2000 // 2 s initial, then 4 s, 8 s, 16 s, 32 s
				},
				removeOnComplete: { count: 500 },
				removeOnFail: { count: 200 }
			}
		});
	}
	return _syncQueue;
}

/** Reset the cached queue (useful in tests). */
export async function resetSyncQueue(): Promise<void> {
	if (_syncQueue) {
		await _syncQueue.close();
		_syncQueue = null;
	}
}

/**
 * Enqueue a sync job and return the BullMQ job ID.
 * Also writes the bull job ID back to the sync_queue DB row (caller's
 * responsibility — we return the ID so callers can update the row).
 */
export async function enqueueSyncJob(
	jobType: 'full_sync' | 'partial_update' | 'photo_upload' | 'hours_update' | 'delete_listing',
	data: SyncJobData,
	opts?: { delay?: number; priority?: number }
): Promise<string> {
	const queue = getSyncQueue();
	const job = await queue.add(jobType, data, {
		delay: opts?.delay,
		priority: opts?.priority
	});
	return job.id!;
}
