/**
 * PATCH /api/locations/[id]/duplicates/[duplicateId]
 *   Update status of a duplicate listing.
 *   Allowed transitions from 'detected' or 'confirmed':
 *     - status: 'confirmed'    → operator confirms it is a duplicate
 *     - status: 'dismissed'    → operator dismisses (not a duplicate)
 *     - status: 'suppressed'   → queue suppression action via platform adapter
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, duplicateListings } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest, forbidden } from '$lib/server/api/errors.js';
import { parseBody } from '$lib/server/api/validate.js';
import { enqueueDuplicateSuppression } from '$lib/server/queue/queues.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';
import { z } from 'zod';

const UpdateDuplicateSchema = z.object({
	status: z.enum(['confirmed', 'dismissed', 'suppressed'])
});

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	const { id, duplicateId } = event.params as { id: string; duplicateId: string };

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Load duplicate
		const [dup] = await db
			.select()
			.from(duplicateListings)
			.where(
				and(
					eq(duplicateListings.id, duplicateId),
					eq(duplicateListings.locationId, id)
				)
			)
			.limit(1);
		if (!dup) throw notFound('Duplicate listing');

		// Only allow transitions from active states
		const activeStates = ['detected', 'confirmed', 'error'];
		if (!activeStates.includes(dup.status)) {
			throw badRequest(`Cannot update a duplicate in '${dup.status}' state`);
		}

		const body = await parseBody(event.request, UpdateDuplicateSchema);

		if (body.status === 'suppressed') {
			// Queue async suppression — update status optimistically to 'confirmed'
			// so the UI reflects operator intent; worker will set it to 'suppressed' or 'error'
			await db
				.update(duplicateListings)
				.set({ status: 'confirmed', updatedAt: new Date() })
				.where(eq(duplicateListings.id, duplicateId));

			const jobId = await enqueueDuplicateSuppression({ duplicateListingId: duplicateId });
			const [updated] = await db
				.select()
				.from(duplicateListings)
				.where(eq(duplicateListings.id, duplicateId))
				.limit(1);

			writeAuditLog({
				accountId: user.accountId,
				userId: user.id,
				action: 'update',
				entityType: 'duplicate_listing',
				entityId: duplicateId,
				before: JSON.stringify(dup),
				after: JSON.stringify({ ...updated, suppressionJobId: jobId }),
				...requestContext(event.request)
			});

			return json({ data: updated, suppression: { jobId } });
		}

		// Direct status update (confirmed / dismissed)
		const resolvedAt = body.status === 'dismissed' ? new Date() : null;
		await db
			.update(duplicateListings)
			.set({
				status: body.status,
				resolvedAt: resolvedAt ?? undefined,
				updatedAt: new Date()
			})
			.where(eq(duplicateListings.id, duplicateId));

		const [updated] = await db
			.select()
			.from(duplicateListings)
			.where(eq(duplicateListings.id, duplicateId))
			.limit(1);

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'update',
			entityType: 'duplicate_listing',
			entityId: duplicateId,
			before: JSON.stringify(dup),
			after: JSON.stringify(updated),
			...requestContext(event.request)
		});

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[duplicate PATCH]', err);
		throw internalError();
	}
}
