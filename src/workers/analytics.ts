/**
 * Analytics queue worker — standalone Node.js process.
 *
 * Runs scheduled insight fetches from platform APIs and upserts the results
 * into the location_analytics time-series table.
 *
 * Start with:
 *   node --loader tsx/esm src/workers/analytics.ts
 * or via Docker (see docker-compose.dev.yml).
 */

import 'dotenv/config';
import { Worker, type Job } from 'bullmq';
import { getConnectionOptions } from '../lib/server/queue/connection.js';
import { ANALYTICS_QUEUE_NAME, type AnalyticsJobData } from '../lib/server/queue/queues.js';
import { processAnalyticsJob } from '../lib/server/queue/analytics-processor.js';

const CONCURRENCY = parseInt(process.env.ANALYTICS_WORKER_CONCURRENCY ?? '2', 10);

const worker = new Worker<AnalyticsJobData>(
	ANALYTICS_QUEUE_NAME,
	async (job: Job<AnalyticsJobData>) => {
		await processAnalyticsJob(job);
	},
	{
		connection: getConnectionOptions(),
		concurrency: CONCURRENCY,
		removeOnComplete: { count: 200 },
		removeOnFail: { count: 100 }
	}
);

worker.on('completed', (job) => {
	console.log(`[analytics-worker] job ${job.id} (${job.name}) completed`);
});

worker.on('failed', (job, err) => {
	console.error(`[analytics-worker] job ${job?.id} (${job?.name}) failed:`, err.message);
});

worker.on('error', (err) => {
	console.error('[analytics-worker] worker error:', err);
});

console.log(
	`[analytics-worker] started — queue: ${ANALYTICS_QUEUE_NAME}, concurrency: ${CONCURRENCY}`
);

async function shutdown(signal: string) {
	console.log(`[analytics-worker] received ${signal}, shutting down…`);
	await worker.close();
	console.log('[analytics-worker] shutdown complete');
	process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
