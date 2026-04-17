/**
 * Duplicate scan worker — standalone Node.js process.
 *
 * Start with:
 *   node --loader tsx/esm src/workers/duplicate-scan.ts
 * or via Docker (see docker-compose.dev.yml).
 *
 * Processes:
 *   duplicate_scan        — detect duplicates for a location across platforms
 *   duplicate_suppression — suppress a specific duplicate on the platform
 */

import 'dotenv/config';
import { Worker, type Job } from 'bullmq';
import { getConnectionOptions } from '../lib/server/queue/connection.js';
import {
	DUPLICATE_SCAN_QUEUE_NAME,
	type DuplicateScanJobData,
	type DuplicateSuppressionJobData
} from '../lib/server/queue/queues.js';
import { processDuplicateScanJob } from '../lib/server/queue/duplicate-processor.js';

const CONCURRENCY = parseInt(process.env.DUPLICATE_WORKER_CONCURRENCY ?? '3', 10);

const worker = new Worker<DuplicateScanJobData | DuplicateSuppressionJobData>(
	DUPLICATE_SCAN_QUEUE_NAME,
	async (job: Job<DuplicateScanJobData | DuplicateSuppressionJobData>) => {
		await processDuplicateScanJob(job);
	},
	{
		connection: getConnectionOptions(),
		concurrency: CONCURRENCY,
		removeOnComplete: { count: 200 },
		removeOnFail: { count: 100 }
	}
);

worker.on('completed', (job) => {
	console.log(`[duplicate-worker] job ${job.id} (${job.name}) completed`);
});

worker.on('failed', (job, err) => {
	console.error(`[duplicate-worker] job ${job?.id} (${job?.name}) failed:`, err.message);
});

worker.on('error', (err) => {
	console.error('[duplicate-worker] worker error:', err);
});

console.log(
	`[duplicate-worker] started — queue: ${DUPLICATE_SCAN_QUEUE_NAME}, concurrency: ${CONCURRENCY}`
);

async function shutdown(signal: string) {
	console.log(`[duplicate-worker] received ${signal}, shutting down…`);
	await worker.close();
	console.log('[duplicate-worker] shutdown complete');
	process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
