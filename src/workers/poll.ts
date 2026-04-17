/**
 * Poll queue worker — standalone Node.js process.
 *
 * Fetches current listing state from each platform and diffs it against the
 * last-synced snapshot.  When external changes are detected, records a
 * listing_change_events row and optionally triggers an auto-revert sync.
 *
 * Start with:
 *   node --import tsx/esm src/workers/poll.ts
 * or via Docker (see docker-compose.dev.yml / docker-compose.yml).
 */

import 'dotenv/config';
import { Worker, type Job } from 'bullmq';
import { getConnectionOptions } from '../lib/server/queue/connection.js';
import { POLL_QUEUE_NAME, type PollJobData } from '../lib/server/queue/queues.js';
import { processPollJob } from '../lib/server/queue/poll-processor.js';

const CONCURRENCY = parseInt(process.env.POLL_WORKER_CONCURRENCY ?? '3', 10);

const worker = new Worker<PollJobData>(
	POLL_QUEUE_NAME,
	async (job: Job<PollJobData>) => {
		await processPollJob(job);
	},
	{
		connection: getConnectionOptions(),
		concurrency: CONCURRENCY,
		removeOnComplete: { count: 200 },
		removeOnFail: { count: 100 }
	}
);

worker.on('completed', (job) => {
	console.log(`[poll-worker] job ${job.id} (${job.name}) completed`);
});

worker.on('failed', (job, err) => {
	console.error(`[poll-worker] job ${job?.id} (${job?.name}) failed:`, err.message);
});

worker.on('error', (err) => {
	console.error('[poll-worker] worker error:', err);
});

console.log(`[poll-worker] started — queue: ${POLL_QUEUE_NAME}, concurrency: ${CONCURRENCY}`);

// ─── Graceful shutdown ────────────────────────────────────────────────────────

async function shutdown(signal: string) {
	console.log(`[poll-worker] received ${signal}, shutting down…`);
	await worker.close();
	console.log('[poll-worker] shutdown complete');
	process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
