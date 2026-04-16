/**
 * GET /api/locations/[id]/listings — get all platform listings for a location
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, platformListings } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) throw notFound('Location');

		const listings = await db
			.select()
			.from(platformListings)
			.where(eq(platformListings.locationId, id));

		return json({ data: listings });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/listings]', err);
		throw internalError();
	}
}
