/**
 * POST /api/locations/bulk — apply the same field updates to multiple locations
 *
 * Accepts a list of location IDs (max 100) and a partial set of fields to update.
 * All IDs must belong to the authenticated account — any foreign IDs are silently
 * ignored (they will simply not appear in the returned updated list).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, auditLogs } from '$lib/server/db/schema/index.js';
import { eq, and, inArray } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { forbidden, internalError } from '$lib/server/api/errors.js';
import { BulkUpdateLocationsSchema } from '$lib/server/api/schemas.js';

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, BulkUpdateLocationsSchema);
	const { ids, updates } = body;

	try {
		const updated = await db
			.update(locations)
			.set({ ...updates, updatedAt: new Date() })
			.where(
				and(
					inArray(locations.id, ids),
					eq(locations.accountId, user.accountId)
				)
			)
			.returning();

		// Audit log: one entry per affected location so the trail is queryable by entity
		if (updated.length > 0) {
			db.insert(auditLogs)
				.values(
					updated.map((loc) => ({
						accountId: user.accountId,
						userId: user.id,
						action: 'update' as const,
						entityType: 'location',
						entityId: loc.id,
						after: JSON.stringify(updates),
						metadata: JSON.stringify({ bulkOperation: true, totalInBatch: ids.length }),
						ipAddress:
							event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
						userAgent: event.request.headers.get('user-agent') ?? null
					}))
				)
				.catch((err) => console.error('[audit] Failed to log bulk location update:', err));
		}

		return json({
			data: updated,
			meta: { updatedCount: updated.length }
		});
	} catch (err) {
		console.error('[POST /api/locations/bulk]', err);
		throw internalError();
	}
}
