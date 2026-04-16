import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations, platformListings, syncQueue } from '$lib/server/db/schema/index.js';
import { eq, and, count, desc } from 'drizzle-orm';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { getAccountHealthSummary } from '$lib/server/health/index.js';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	const [
		[{ total }],
		[{ active }],
		[{ draft }],
		syncedListings,
		errorListings,
		recentActivity,
		healthSummary
	] = await Promise.all([
		db.select({ total: count() }).from(locations).where(eq(locations.accountId, user.accountId)),
		db
			.select({ active: count() })
			.from(locations)
			.where(and(eq(locations.accountId, user.accountId), eq(locations.status, 'active'))),
		db
			.select({ draft: count() })
			.from(locations)
			.where(and(eq(locations.accountId, user.accountId), eq(locations.status, 'draft'))),
		db
			.select({ total: count() })
			.from(platformListings)
			.innerJoin(locations, eq(platformListings.locationId, locations.id))
			.where(
				and(
					eq(locations.accountId, user.accountId),
					eq(platformListings.syncStatus, 'synced')
				)
			),
		db
			.select({ total: count() })
			.from(platformListings)
			.innerJoin(locations, eq(platformListings.locationId, locations.id))
			.where(
				and(
					eq(locations.accountId, user.accountId),
					eq(platformListings.syncStatus, 'error')
				)
			),
		db
			.select()
			.from(locations)
			.where(eq(locations.accountId, user.accountId))
			.orderBy(desc(locations.updatedAt))
			.limit(5),
		getAccountHealthSummary(user.accountId)
	]);

	return {
		stats: {
			total: Number(total),
			active: Number(active),
			draft: Number(draft),
			syncedListings: Number(syncedListings[0]?.total ?? 0),
			errorListings: Number(errorListings[0]?.total ?? 0)
		},
		recentActivity,
		healthSummary
	};
};
