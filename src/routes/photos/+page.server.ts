import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations } from '$lib/server/db/schema/index.js';
import { eq, asc } from 'drizzle-orm';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	const allLocations = await db
		.select({ id: locations.id, name: locations.name, city: locations.city, state: locations.state })
		.from(locations)
		.where(eq(locations.accountId, user.accountId))
		.orderBy(asc(locations.name));

	return { locations: allLocations };
};
