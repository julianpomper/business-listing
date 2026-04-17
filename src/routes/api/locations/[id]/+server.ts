/**
 * GET    /api/locations/[id] — get location with platform_listings
 * PATCH  /api/locations/[id] — update location
 * DELETE /api/locations/[id] — soft-delete (sets status=closed)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, platformListings } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { UpdateLocationSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

async function getOwnedLocation(accountId: string, id: string) {
	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, id), eq(locations.accountId, accountId)))
		.limit(1);
	return location ?? null;
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const location = await getOwnedLocation(user.accountId, id);
		if (!location) throw notFound('Location');

		const listings = await db
			.select()
			.from(platformListings)
			.where(eq(platformListings.locationId, id));

		return json({ data: { ...location, platformListings: listings } });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]]', err);
		throw internalError();
	}
}

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	// Only owners/admins/editors can update
	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, UpdateLocationSchema);

	try {
		const existing = await getOwnedLocation(user.accountId, id);
		if (!existing) throw notFound('Location');

		const [updated] = await db
			.update(locations)
			.set({ ...body, updatedAt: new Date() })
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.returning();

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'update',
			entityType: 'location',
			entityId: id,
			before: JSON.stringify(existing),
			after: JSON.stringify(updated),
			...requestContext(event.request)
		});

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PATCH /api/locations/[id]]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	if (!['owner', 'admin'].includes(user.role)) throw forbidden();

	try {
		const existing = await getOwnedLocation(user.accountId, id);
		if (!existing) throw notFound('Location');

		// Soft delete: set status to closed
		await db
			.update(locations)
			.set({ status: 'closed', updatedAt: new Date() })
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)));

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'delete',
			entityType: 'location',
			entityId: id,
			before: JSON.stringify(existing),
			...requestContext(event.request)
		});

		return new Response(null, { status: 204 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/locations/[id]]', err);
		throw internalError();
	}
}
