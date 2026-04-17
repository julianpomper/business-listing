/**
 * BullMQ processor for the duplicate-scan-queue.
 *
 * Job types:
 *   duplicate_scan        — run detection for one location (all or one platform)
 *   duplicate_suppression — attempt suppression for one duplicate_listings row
 */

import type { Job } from 'bullmq';
import type { DuplicateScanJobData, DuplicateSuppressionJobData } from './queues.js';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/platform_connections.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { eq } from 'drizzle-orm';
import { detectDuplicates, suppressDuplicate } from '$lib/server/duplicates/detection.js';
import type { Platform } from '$lib/server/adapters/types.js';

export async function processDuplicateScanJob(
	job: Job<DuplicateScanJobData | DuplicateSuppressionJobData>
): Promise<void> {
	const { name, data } = job;

	if (name === 'duplicate_scan') {
		await handleDuplicateScan(job as Job<DuplicateScanJobData>);
	} else if (name === 'duplicate_suppression') {
		await handleDuplicateSuppression(job as Job<DuplicateSuppressionJobData>);
	} else {
		throw new Error(`Unknown duplicate queue job type: ${name}`);
	}
}

async function handleDuplicateScan(job: Job<DuplicateScanJobData>): Promise<void> {
	const { locationId, platform } = job.data;

	const [location] = await db
		.select()
		.from(locations)
		.where(eq(locations.id, locationId))
		.limit(1);

	if (!location) {
		throw new Error(`Location ${locationId} not found — skipping duplicate scan`);
	}

	// Determine which platforms to scan
	let platforms: Platform[];
	if (platform) {
		platforms = [platform as Platform];
	} else {
		const connections = await db
			.select({ platform: platformConnections.platform })
			.from(platformConnections)
			.where(eq(platformConnections.accountId, location.accountId));
		platforms = connections.map((c) => c.platform as Platform);
	}

	let totalInserted = 0;
	const errors: string[] = [];

	for (const p of platforms) {
		try {
			const result = await detectDuplicates(locationId, p);
			totalInserted += result.inserted;
			await job.updateProgress(Math.round((platforms.indexOf(p) + 1) / platforms.length * 100));
		} catch (err) {
			// Non-fatal: log and continue with remaining platforms
			const msg = err instanceof Error ? err.message : String(err);
			errors.push(`${p}: ${msg}`);
		}
	}

	if (errors.length > 0 && totalInserted === 0) {
		throw new Error(`All platforms failed during duplicate scan: ${errors.join('; ')}`);
	}
}

async function handleDuplicateSuppression(job: Job<DuplicateSuppressionJobData>): Promise<void> {
	const { duplicateListingId } = job.data;
	await suppressDuplicate(duplicateListingId);
}
