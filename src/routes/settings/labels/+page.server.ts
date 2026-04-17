import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locationLabels } from '$lib/server/db/schema/index.js';
import { eq, asc } from 'drizzle-orm';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	const labels = await db
		.select()
		.from(locationLabels)
		.where(eq(locationLabels.accountId, user.accountId))
		.orderBy(asc(locationLabels.name));

	return { labels };
};
