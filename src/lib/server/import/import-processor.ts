/**
 * BullMQ processor for CSV import jobs.
 *
 * Reads the CSV text from the job data, parses it, runs deduplication, and
 * inserts valid rows into the locations table.  Updates the import_jobs row
 * throughout so the UI can track progress.
 */

import type { Job } from 'bullmq';
import type { CsvImportJobData } from '$lib/server/queue/queues.js';
import { db } from '$lib/server/db.js';
import { importJobs, locations } from '$lib/server/db/schema/index.js';
import { eq } from 'drizzle-orm';
import { parseCsv } from './csv-parser.js';
import { checkDuplicates } from './deduplication.js';

const BATCH_SIZE = 50;

export async function processCsvImport(job: Job<CsvImportJobData>): Promise<void> {
	const { importJobId, accountId, csvText, skipDuplicates } = job.data;

	// Mark as processing
	await db
		.update(importJobs)
		.set({ status: 'processing' })
		.where(eq(importJobs.id, importJobId));

	try {
		const parsed = parseCsv(csvText);
		const validRows = parsed.rows.filter((r) => !r.invalid);
		const allErrors = parsed.rows.flatMap((r) => r.errors);

		let importedRows = 0;
		let skippedRows = parsed.invalidRows;
		const rowErrors = [...allErrors];

		// Fetch existing locations for deduplication
		let existingLocations: Array<{ id: string; name: string; streetAddress: string | null; city: string | null; postalCode: string | null; phone: string | null }> = [];
		if (skipDuplicates) {
			existingLocations = await db
				.select({
					id: locations.id,
					name: locations.name,
					streetAddress: locations.streetAddress,
					city: locations.city,
					postalCode: locations.postalCode,
					phone: locations.phone
				})
				.from(locations)
				.where(eq(locations.accountId, accountId));
		}

		const dupChecks = checkDuplicates(
			validRows.map((r) => r.data),
			existingLocations
		);

		// Process in batches
		for (let batchStart = 0; batchStart < validRows.length; batchStart += BATCH_SIZE) {
			const batch = validRows.slice(batchStart, batchStart + BATCH_SIZE);
			const batchDups = dupChecks.slice(batchStart, batchStart + BATCH_SIZE);

			const toInsert = batch
				.map((row, i) => ({ row, dup: batchDups[i] }))
				.filter(({ dup }) => !skipDuplicates || !dup.duplicateOfId);

			if (toInsert.length > 0) {
				const inserted = await db
					.insert(locations)
					.values(
						toInsert.map(({ row }) => ({
							...row.data,
							accountId,
							status: row.data.status ?? 'draft'
						}))
					)
					.returning({ id: locations.id });
				importedRows += inserted.length;
			}

			// Count skipped duplicates
			const dupSkipped = batch.filter((_, i) => skipDuplicates && batchDups[i].duplicateOfId);
			skippedRows += dupSkipped.length;

			// Update progress
			await db
				.update(importJobs)
				.set({ importedRows, skippedRows })
				.where(eq(importJobs.id, importJobId));
		}

		// Finalise
		await db
			.update(importJobs)
			.set({
				status: 'done',
				totalRows: parsed.totalRows,
				importedRows,
				skippedRows,
				failedRows: parsed.invalidRows,
				errors: rowErrors.length > 0 ? JSON.stringify(rowErrors) : null,
				completedAt: new Date()
			})
			.where(eq(importJobs.id, importJobId));
	} catch (err) {
		await db
			.update(importJobs)
			.set({
				status: 'failed',
				errors: JSON.stringify([{ row: 0, message: String(err) }]),
				completedAt: new Date()
			})
			.where(eq(importJobs.id, importJobId));
		throw err;
	}
}
