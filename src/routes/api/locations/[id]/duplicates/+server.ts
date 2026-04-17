/**
 * GET  /api/locations/[id]/duplicates  — list duplicate listings for a location
 * POST /api/locations/[id]/duplicates  — trigger a duplicate scan (async via queue)
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, duplicateListings } from '$lib/server/db/schema/index.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest } from '$lib/server/api/errors.js';
import { enqueueDuplicateScan } from '$lib/server/queue/queues.js';
import { z } from 'zod';
import { parseBody } from '$lib/server/api/validate.js';

async function getOwnedLocation(accountId: string, id: string) {
	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, id), eq(locations.accountId, accountId)))
		.limit(1);
	return location ?? null;
}

/** GET /api/locations/[id]/duplicates */
export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const location = await getOwnedLocation(user.accountId, id);
		if (!location) throw notFound('Location');

		const url = new URL(event.request.url);
		const statusFilter = url.searchParams.get('status');

		const query = db
			.select()
			.from(duplicateListings)
			.where(eq(duplicateListings.locationId, id))
			.orderBy(desc(duplicateListings.detectedAt));

		const rows = await query;
		const filtered = statusFilter
			? rows.filter((r) => r.status === statusFilter)
			: rows;

		return json({ data: filtered });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[duplicates GET]', err);
		throw internalError();
	}
}

const ScanRequestSchema = z.object({
	/** Restrict scan to a single platform. Omit to scan all connected platforms. */
	platform: z.string().optional()
});

/** POST /api/locations/[id]/duplicates — enqueue a scan */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const location = await getOwnedLocation(user.accountId, id);
		if (!location) throw notFound('Location');

		let platform: string | undefined;
		const contentType = event.request.headers.get('content-type') ?? '';
		if (contentType.includes('application/json')) {
			const body = await parseBody(event.request, ScanRequestSchema);
			platform = body.platform;
		}

		const jobId = await enqueueDuplicateScan({ locationId: id, platform });

		return json({ data: { jobId, message: 'Duplicate scan queued' } }, { status: 202 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[duplicates POST]', err);
		throw internalError();
	}
}
