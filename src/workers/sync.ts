/**
 * Sync queue worker — standalone Node.js process.
 *
 * Start with:
 *   node --loader tsx/esm src/workers/sync.ts
 * or via Docker (see docker-compose.dev.yml).
 *
 * The worker:
 *  - Connects to Valkey via VALKEY_URL
 *  - Registers the processor for sync-queue jobs
 *  - On SIGTERM/SIGINT performs a graceful shutdown
 */

import 'dotenv/config';
import { Worker, type Job } from 'bullmq';
import { getConnectionOptions } from '../lib/server/queue/connection.js';
import { SYNC_QUEUE_NAME, type SyncJobData } from '../lib/server/queue/queues.js';
import { processSyncJob } from '../lib/server/queue/processor.js';

const CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY ?? '5', 10);

const worker = new Worker<SyncJobData>(
	SYNC_QUEUE_NAME,
	async (job: Job<SyncJobData>) => {
		await processSyncJob(job);
	},
	{
		connection: getConnectionOptions(),
		concurrency: CONCURRENCY,
		// Dead-letter: jobs that exhaust all retries move to "failed" state in
		// BullMQ — they remain visible in the bull-board dashboard.
		removeOnComplete: { count: 500 },
		removeOnFail: { count: 200 }
	}
);

worker.on('completed', (job) => {
	console.log(`[sync-worker] job ${job.id} (${job.name}) completed`);
});

worker.on('failed', (job, err) => {
	console.error(`[sync-worker] job ${job?.id} (${job?.name}) failed:`, err.message);
});

worker.on('error', (err) => {
	console.error('[sync-worker] worker error:', err);
});

console.log(`[sync-worker] started — queue: ${SYNC_QUEUE_NAME}, concurrency: ${CONCURRENCY}`);

// ─── Graceful shutdown ────────────────────────────────────────────────────────

async function shutdown(signal: string) {
	console.log(`[sync-worker] received ${signal}, shutting down…`);
	await worker.close();
	console.log('[sync-worker] shutdown complete');
	process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
