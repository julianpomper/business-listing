/**
 * BullMQ Queue instances.
 *
 * All sync operations go through the single `sync-queue`.  The job `name`
 * field doubles as the job type: full_sync | partial_update | photo_upload |
 * hours_update | delete_listing | csv_import.
 *
 * Queues are lazily instantiated and cached — safe to import in server-only
 * code (not in client bundles).
 */

import { Queue } from 'bullmq';
import { getConnectionOptions } from './connection.js';

// ─── Import queue ────────────────────────────────────────────────────────────

export const IMPORT_QUEUE_NAME = 'import-queue';

export interface CsvImportJobData {
	/** import_jobs row ID */
	importJobId: string;
	accountId: string;
	/** The CSV text content (kept in job data for small files; large files could use a temp path) */
	csvText: string;
	/** Whether to skip rows that are duplicates of existing locations */
	skipDuplicates: boolean;
}

let _importQueue: Queue<CsvImportJobData> | null = null;

export function getImportQueue(): Queue<CsvImportJobData> {
	if (!_importQueue) {
		_importQueue = new Queue<CsvImportJobData>(IMPORT_QUEUE_NAME, {
			connection: getConnectionOptions(),
			defaultJobOptions: {
				attempts: 3,
				backoff: { type: 'exponential', delay: 1000 },
				removeOnComplete: { count: 200 },
				removeOnFail: { count: 100 }
			}
		});
	}
	return _importQueue;
}

export async function resetImportQueue(): Promise<void> {
	if (_importQueue) {
		await _importQueue.close();
		_importQueue = null;
	}
}

export async function enqueueCsvImport(data: CsvImportJobData): Promise<string> {
	const queue = getImportQueue();
	const job = await queue.add('csv_import', data);
	return job.id!;
}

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
	jobType: 'full_sync' | 'partial_update' | 'photo_upload' | 'delete_photo' | 'hours_update' | 'delete_listing',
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

// ─── Poll queue ───────────────────────────────────────────────────────────────
// The poll queue runs lightweight read-only platform fetches to detect
// external changes (profile protection / EAS-81).  Kept separate from
// sync-queue so retries and concurrency can be tuned independently.

export const POLL_QUEUE_NAME = 'poll-queue';

export interface PollJobData {
	locationId: string;
	platform: string;
	platformListingId: string;
}

let _pollQueue: Queue<PollJobData> | null = null;

export function getPollQueue(): Queue<PollJobData> {
	if (!_pollQueue) {
		_pollQueue = new Queue<PollJobData>(POLL_QUEUE_NAME, {
			connection: getConnectionOptions(),
			defaultJobOptions: {
				attempts: 3,
				backoff: { type: 'exponential', delay: 5000 },
				removeOnComplete: { count: 200 },
				removeOnFail: { count: 100 }
			}
		});
	}
	return _pollQueue;
}

export async function resetPollQueue(): Promise<void> {
	if (_pollQueue) {
		await _pollQueue.close();
		_pollQueue = null;
	}
}

export async function enqueuePollJob(data: PollJobData, opts?: { delay?: number }): Promise<string> {
	const queue = getPollQueue();
	const job = await queue.add('poll_listing', data, { delay: opts?.delay });
	return job.id!;
}

// ─── Duplicate scan queue ─────────────────────────────────────────────────────

export const DUPLICATE_SCAN_QUEUE_NAME = 'duplicate-scan-queue';

export interface DuplicateScanJobData {
	locationId: string;
	/** Platform to scan. If omitted, all active platform connections are scanned. */
	platform?: string;
}

export interface DuplicateSuppressionJobData {
	duplicateListingId: string;
}

let _dupScanQueue: Queue<DuplicateScanJobData | DuplicateSuppressionJobData> | null = null;

export function getDuplicateScanQueue(): Queue<DuplicateScanJobData | DuplicateSuppressionJobData> {
	if (!_dupScanQueue) {
		_dupScanQueue = new Queue<DuplicateScanJobData | DuplicateSuppressionJobData>(
			DUPLICATE_SCAN_QUEUE_NAME,
			{
				connection: getConnectionOptions(),
				defaultJobOptions: {
					attempts: 3,
					backoff: { type: 'exponential', delay: 5000 },
					removeOnComplete: { count: 200 },
					removeOnFail: { count: 100 }
				}
			}
		);
	}
	return _dupScanQueue;
}

export async function resetDuplicateScanQueue(): Promise<void> {
	if (_dupScanQueue) {
		await _dupScanQueue.close();
		_dupScanQueue = null;
	}
}

export async function enqueueDuplicateScan(
	data: DuplicateScanJobData,
	opts?: { delay?: number }
): Promise<string> {
	const queue = getDuplicateScanQueue();
	const job = await queue.add('duplicate_scan', data, { delay: opts?.delay });
	return job.id!;
}

export async function enqueueDuplicateSuppression(
	data: DuplicateSuppressionJobData
): Promise<string> {
	const queue = getDuplicateScanQueue();
	const job = await queue.add('duplicate_suppression', data);
	return job.id!;
}

// ─── Analytics queue ──────────────────────────────────────────────────────────
// Fetches GBP (and future platform) performance metrics and stores them in
// the location_analytics table.  Kept separate from sync-queue so it can be
// throttled independently.

export const ANALYTICS_QUEUE_NAME = 'analytics-queue';

export interface AnalyticsJobData {
	connectionId: string;
	accountId: string;
	startDate: string;
	endDate: string;
}

let _analyticsQueue: Queue<AnalyticsJobData> | null = null;

export function getAnalyticsQueue(): Queue<AnalyticsJobData> {
	if (!_analyticsQueue) {
		_analyticsQueue = new Queue<AnalyticsJobData>(ANALYTICS_QUEUE_NAME, {
			connection: getConnectionOptions(),
			defaultJobOptions: {
				attempts: 3,
				backoff: { type: 'exponential', delay: 5000 },
				removeOnComplete: { count: 200 },
				removeOnFail: { count: 100 }
			}
		});
	}
	return _analyticsQueue;
}

export async function resetAnalyticsQueue(): Promise<void> {
	if (_analyticsQueue) {
		await _analyticsQueue.close();
		_analyticsQueue = null;
	}
}

export async function enqueueAnalyticsJob(
	data: AnalyticsJobData,
	opts?: { delay?: number }
): Promise<string> {
	const queue = getAnalyticsQueue();
	const job = await queue.add('fetch_insights', data, { delay: opts?.delay });
	return job.id!;
}
