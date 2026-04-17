/**
 * GET    /api/locations/:id/labels — list labels assigned to a location
 * POST   /api/locations/:id/labels — assign labels to a location (upsert)
 * DELETE /api/locations/:id/labels — remove specific labels from a location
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
import { notFound, forbidden, internalError } from '$lib/server/api/errors.js';
import { AssignLabelsSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

/** Ensure the location belongs to the authenticated account */
async function getOwnedLocation(locationId: string, accountId: string) {
	const [loc] = await db
		.select({ id: locations.id })
		.from(locations)
		.where(and(eq(locations.id, locationId), eq(locations.accountId, accountId)))
		.limit(1);
	return loc ?? null;
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;

	const owned = await getOwnedLocation(locationId, user.accountId);
	if (!owned) throw notFound('Location');

	try {
		const rows = await db
			.select({ label: locationLabels })
			.from(locationLabelAssignments)
			.innerJoin(locationLabels, eq(locationLabels.id, locationLabelAssignments.labelId))
			.where(eq(locationLabelAssignments.locationId, locationId));

		return json({ data: rows.map((r) => r.label) });
	} catch (err) {
		console.error('[GET /api/locations/:id/labels]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const locationId = event.params.id!;
	const body = await parseBody(event.request, AssignLabelsSchema);

	const owned = await getOwnedLocation(locationId, user.accountId);
	if (!owned) throw notFound('Location');

	// Verify all labels belong to the account
	const validLabels = await db
		.select({ id: locationLabels.id })
		.from(locationLabels)
		.where(
			and(
				inArray(locationLabels.id, body.labelIds),
				eq(locationLabels.accountId, user.accountId)
			)
		);

	if (validLabels.length === 0) throw notFound('Labels');

	try {
		// Upsert — ignore conflicts on PK (already assigned)
		await db
			.insert(locationLabelAssignments)
			.values(validLabels.map((l) => ({ locationId, labelId: l.id })))
			.onConflictDoNothing();

		// Return full updated label list for this location
		const rows = await db
			.select({ label: locationLabels })
			.from(locationLabelAssignments)
			.innerJoin(locationLabels, eq(locationLabels.id, locationLabelAssignments.labelId))
			.where(eq(locationLabelAssignments.locationId, locationId));

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'update',
			entityType: 'location',
			entityId: locationId,
			metadata: JSON.stringify({ op: 'labels_assigned', labelIds: validLabels.map((l) => l.id) }),
			...requestContext(event.request)
		});

		return json({ data: rows.map((r) => r.label) }, { status: 200 });
	} catch (err) {
		console.error('[POST /api/locations/:id/labels]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const locationId = event.params.id!;
	const body = await parseBody(event.request, AssignLabelsSchema);

	const owned = await getOwnedLocation(locationId, user.accountId);
	if (!owned) throw notFound('Location');

	try {
		await db
			.delete(locationLabelAssignments)
			.where(
				and(
					eq(locationLabelAssignments.locationId, locationId),
					inArray(locationLabelAssignments.labelId, body.labelIds)
				)
			);

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'update',
			entityType: 'location',
			entityId: locationId,
			metadata: JSON.stringify({ op: 'labels_removed', labelIds: body.labelIds }),
			...requestContext(event.request)
		});

		return json({ data: { removed: true } });
	} catch (err) {
		console.error('[DELETE /api/locations/:id/labels]', err);
		throw internalError();
	}
}
