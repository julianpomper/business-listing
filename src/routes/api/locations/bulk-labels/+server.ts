/**
 * POST   /api/locations/bulk-labels        — assign labels to many locations
 * DELETE /api/locations/bulk-labels        — remove labels from many locations
 *
 * Body for POST/DELETE:
 *   { locationIds: string[], labelIds: string[] }
 *
 * Only locations belonging to the authenticated account are affected.
 * Unknown locationIds are silently ignored.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locationLabels,
	locationLabelAssignments,
	locations
} from '$lib/server/db/schema/index.js';
import { eq, and, inArray } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { forbidden, internalError, notFound } from '$lib/server/api/errors.js';
import { BulkAssignLabelsSchema, BulkRemoveLabelsSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

async function getOwnedLocationIds(
	requestedIds: string[],
	accountId: string
): Promise<string[]> {
	const rows = await db
		.select({ id: locations.id })
		.from(locations)
		.where(and(inArray(locations.id, requestedIds), eq(locations.accountId, accountId)));
	return rows.map((r) => r.id);
}

async function getValidLabelIds(requestedIds: string[], accountId: string): Promise<string[]> {
	const rows = await db
		.select({ id: locationLabels.id })
		.from(locationLabels)
		.where(and(inArray(locationLabels.id, requestedIds), eq(locationLabels.accountId, accountId)));
	return rows.map((r) => r.id);
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, BulkAssignLabelsSchema);

	const [ownedLocationIds, validLabelIds] = await Promise.all([
		getOwnedLocationIds(body.locationIds, user.accountId),
		getValidLabelIds(body.labelIds, user.accountId)
	]);

	if (ownedLocationIds.length === 0) throw notFound('Locations');
	if (validLabelIds.length === 0) throw notFound('Labels');

	try {
		const assignments = ownedLocationIds.flatMap((locationId) =>
			validLabelIds.map((labelId) => ({ locationId, labelId }))
		);

		await db
			.insert(locationLabelAssignments)
			.values(assignments)
			.onConflictDoNothing();

		for (const locationId of ownedLocationIds) {
			writeAuditLog({
				accountId: user.accountId,
				userId: user.id,
				action: 'update',
				entityType: 'location',
				entityId: locationId,
				metadata: JSON.stringify({ op: 'bulk_labels_assigned', labelIds: validLabelIds }),
				...requestContext(event.request)
			});
		}

		return json({
			data: { assignedCount: ownedLocationIds.length * validLabelIds.length }
		});
	} catch (err) {
		console.error('[POST /api/locations/bulk-labels]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, BulkRemoveLabelsSchema);

	const ownedLocationIds = await getOwnedLocationIds(body.locationIds, user.accountId);
	if (ownedLocationIds.length === 0) throw notFound('Locations');

	try {
		await db
			.delete(locationLabelAssignments)
			.where(
				and(
					inArray(locationLabelAssignments.locationId, ownedLocationIds),
					inArray(locationLabelAssignments.labelId, body.labelIds)
				)
			);

		for (const locationId of ownedLocationIds) {
			writeAuditLog({
				accountId: user.accountId,
				userId: user.id,
				action: 'update',
				entityType: 'location',
				entityId: locationId,
				metadata: JSON.stringify({ op: 'bulk_labels_removed', labelIds: body.labelIds }),
				...requestContext(event.request)
			});
		}

		return json({ data: { removed: true } });
	} catch (err) {
		console.error('[DELETE /api/locations/bulk-labels]', err);
		throw internalError();
	}
}
