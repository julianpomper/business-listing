/**
 * GET /api/import/history
 *
 * List import jobs for the authenticated account, newest first.
 * Used by the Import History tab in the UI.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAuth } from '$lib/server/api/auth.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { db } from '$lib/server/db.js';
import { importJobs } from '$lib/server/db/schema/index.js';
import { eq, and, desc, count } from 'drizzle-orm';

const HistoryQuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(50).optional().default(20)
});

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { page, pageSize } = parseQuery(event.url, HistoryQuerySchema);
	const offset = (page - 1) * pageSize;

	try {
		const where = eq(importJobs.accountId, user.accountId);

		const [rows, [{ total }]] = await Promise.all([
			db
				.select()
				.from(importJobs)
				.where(where)
				.orderBy(desc(importJobs.createdAt))
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(importJobs).where(where)
		]);

		// Strip the raw csvText-bearing errors from the response (can be large)
		const sanitised = rows.map((row) => {
			let parsedErrors: unknown = null;
			if (row.errors) {
				try {
					parsedErrors = JSON.parse(row.errors);
				} catch {
					parsedErrors = [];
				}
			}
			return { ...row, errors: parsedErrors };
		});

		return json({
			data: sanitised,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			}
		});
	} catch (err) {
		console.error('[GET /api/import/history]', err);
		throw internalError();
	}
}
