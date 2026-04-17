import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations, duplicateListings } from '$lib/server/db/schema/index.js';
import { eq, and, desc } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);
	const id = event.params.id!;

	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
		.limit(1);

	if (!location) throw error(404, 'Location not found');

	const duplicates = await db
		.select()
		.from(duplicateListings)
		.where(eq(duplicateListings.locationId, id))
		.orderBy(desc(duplicateListings.detectedAt));

	return { location, duplicates };
};
