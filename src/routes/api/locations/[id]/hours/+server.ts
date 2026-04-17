/**
 * GET  /api/locations/[id]/hours — list all opening hours for a location
 * POST /api/locations/[id]/hours — add a new opening hour entry
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, openingHours } from '$lib/server/db/schema/index.js';
import { eq, and, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { CreateLocationHoursSchema } from '$lib/server/api/schemas.js';

async function getOwnedLocation(accountId: string, locationId: string) {
	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, locationId), eq(locations.accountId, accountId)))
		.limit(1);
	return location ?? null;
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const location = await getOwnedLocation(user.accountId, id);
		if (!location) throw notFound('Location');

		const hours = await db
			.select()
			.from(openingHours)
			.where(eq(openingHours.locationId, id))
			.orderBy(asc(openingHours.type), asc(openingHours.dayOfWeek));

		return json({ data: hours });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/hours]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, CreateLocationHoursSchema);

	try {
		const location = await getOwnedLocation(user.accountId, id);
		if (!location) throw notFound('Location');

		const [entry] = await db
			.insert(openingHours)
			.values({ ...body, locationId: id })
			.returning();

		// Touch location updatedAt
		await db
			.update(locations)
			.set({ updatedAt: new Date() })
			.where(eq(locations.id, id));

		return json({ data: entry }, { status: 201 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/hours]', err);
		throw internalError();
	}
}
