/**
 * POST /api/import/csv/confirm
 *
 * Confirm and execute a CSV import.
 *
 * - For files with ≤ 200 rows: insert synchronously, return final counts.
 * - For larger files: enqueue a background job, return the import job ID
 *   so the client can poll /api/import/history for progress.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAuth } from '$lib/server/api/auth.js';
import { badRequest, internalError } from '$lib/server/api/errors.js';
import { parseBody } from '$lib/server/api/validate.js';
import { db } from '$lib/server/db.js';
import { importJobs, locations } from '$lib/server/db/schema/index.js';
import { eq } from 'drizzle-orm';
import { parseCsv } from '$lib/server/import/csv-parser.js';
import { checkDuplicates } from '$lib/server/import/deduplication.js';
import { enqueueCsvImport } from '$lib/server/queue/queues.js';

const SYNC_THRESHOLD = 200; // rows below this are inserted synchronously

const MAX_CSV_BYTES = 10 * 1024 * 1024; // 10 MB — matches the multipart upload cap

const ConfirmCsvImportSchema = z.object({
	// Cap matches the file-upload limit so direct JSON POSTs can't bypass it
	csvText: z.string().min(1).max(MAX_CSV_BYTES),
	filename: z.string().max(255).optional(),
	skipDuplicates: z.boolean().optional().default(true)
});

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const body = await parseBody(event.request, ConfirmCsvImportSchema);

	const parsed = parseCsv(body.csvText);
	if (parsed.totalRows === 0) {
		throw badRequest('CSV file contains no data rows');
	}

	// Create import job record
	const [importJob] = await db
		.insert(importJobs)
		.values({
			accountId: user.accountId,
			userId: user.id,
			type: 'csv',
			filename: body.filename ?? 'import.csv',
			totalRows: parsed.totalRows,
			status: 'pending'
		})
		.returning();

	try {
		if (parsed.totalRows <= SYNC_THRESHOLD) {
			// ── Synchronous path ────────────────────────────────────────────────
			const validRows = parsed.rows.filter((r) => !r.invalid);

			let existingLocations: Array<{ id: string; name: string; streetAddress: string | null; city: string | null; postalCode: string | null; phone: string | null }> = [];
			if (body.skipDuplicates) {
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
					.where(eq(locations.accountId, user.accountId));
			}

			const dupChecks = checkDuplicates(
				validRows.map((r) => r.data),
				existingLocations
			);

			const toInsert = validRows.filter((_, i) => !body.skipDuplicates || !dupChecks[i].duplicateOfId);
			const skippedDuplicates = validRows.length - toInsert.length;

			let insertedCount = 0;
			if (toInsert.length > 0) {
				const inserted = await db
					.insert(locations)
					.values(
						toInsert.map((r) => ({
							...r.data,
							accountId: user.accountId,
							status: r.data.status ?? 'draft'
						}))
					)
					.returning({ id: locations.id });
				insertedCount = inserted.length;
			}

			const allErrors = parsed.rows.flatMap((r) => r.errors);
			const skippedRows = parsed.invalidRows + skippedDuplicates;

			await db
				.update(importJobs)
				.set({
					status: 'done',
					importedRows: insertedCount,
					skippedRows,
					failedRows: parsed.invalidRows,
					errors: allErrors.length > 0 ? JSON.stringify(allErrors) : null,
					completedAt: new Date()
				})
				.where(eq(importJobs.id, importJob.id));

			return json({
				data: {
					importJobId: importJob.id,
					async: false,
					totalRows: parsed.totalRows,
					importedRows: insertedCount,
					skippedRows,
					failedRows: parsed.invalidRows
				}
			});
		} else {
			// ── Async path ────────────────────────────────────────────────────
			const bullJobId = await enqueueCsvImport({
				importJobId: importJob.id,
				accountId: user.accountId,
				csvText: body.csvText,
				skipDuplicates: body.skipDuplicates
			});

			await db
				.update(importJobs)
				.set({ bullJobId })
				.where(eq(importJobs.id, importJob.id));

			return json({
				data: {
					importJobId: importJob.id,
					async: true,
					totalRows: parsed.totalRows
				}
			}, { status: 202 });
		}
	} catch (err) {
		// Mark the job as failed if something unexpected happens
		await db
			.update(importJobs)
			.set({
				status: 'failed',
				errors: JSON.stringify([{ row: 0, message: String(err) }]),
				completedAt: new Date()
			})
			.where(eq(importJobs.id, importJob.id));

		console.error('[POST /api/import/csv/confirm]', err);
		throw internalError();
	}
}
