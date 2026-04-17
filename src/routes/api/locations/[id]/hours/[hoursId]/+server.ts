/**
 * PUT    /api/locations/[id]/hours/[hoursId] — update a location opening hour entry
 * DELETE /api/locations/[id]/hours/[hoursId] — remove a location opening hour entry
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, openingHours } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { UpdateLocationHoursSchema } from '$lib/server/api/schemas.js';

async function getOwnedHourEntry(accountId: string, locationId: string, hoursId: string) {
	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, locationId), eq(locations.accountId, accountId)))
		.limit(1);
	if (!location) return null;

	const [entry] = await db
		.select()
		.from(openingHours)
		.where(and(eq(openingHours.id, hoursId), eq(openingHours.locationId, locationId)))
		.limit(1);
	return entry ?? null;
}

export async function PUT(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id, hoursId } = event.params as { id: string; hoursId: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, UpdateLocationHoursSchema);

	try {
		const entry = await getOwnedHourEntry(user.accountId, id, hoursId);
		if (!entry) throw notFound('Opening hour entry');

		const [updated] = await db
			.update(openingHours)
			.set({ ...body, updatedAt: new Date() })
			.where(and(eq(openingHours.id, hoursId), eq(openingHours.locationId, id)))
			.returning();

		// Touch location updatedAt
		await db
			.update(locations)
			.set({ updatedAt: new Date() })
			.where(eq(locations.id, id));

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PUT /api/locations/[id]/hours/[hoursId]]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id, hoursId } = event.params as { id: string; hoursId: string };

	if (user.role === 'viewer') throw forbidden();

	try {
		const entry = await getOwnedHourEntry(user.accountId, id, hoursId);
		if (!entry) throw notFound('Opening hour entry');

		await db
			.delete(openingHours)
			.where(and(eq(openingHours.id, hoursId), eq(openingHours.locationId, id)));

		// Touch location updatedAt
		await db
			.update(locations)
			.set({ updatedAt: new Date() })
			.where(eq(locations.id, id));

		return new Response(null, { status: 204 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/locations/[id]/hours/[hoursId]]', err);
		throw internalError();
	}
}
