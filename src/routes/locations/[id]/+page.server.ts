import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations, platformListings, syncQueue, reviews } from '$lib/server/db/schema/index.js';
import { eq, and, desc, count, avg } from 'drizzle-orm';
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

	const [listings, recentJobs, reviewStats, recentReviews] = await Promise.all([
		db.select().from(platformListings).where(eq(platformListings.locationId, id)),
		db
			.select()
			.from(syncQueue)
			.where(eq(syncQueue.locationId, id))
			.orderBy(desc(syncQueue.createdAt))
			.limit(10),
		db
			.select({ total: count(), avgRating: avg(reviews.rating) })
			.from(reviews)
			.where(eq(reviews.locationId, id)),
		db
			.select()
			.from(reviews)
			.where(eq(reviews.locationId, id))
			.orderBy(desc(reviews.reviewedAt))
			.limit(10)
	]);

	return {
		location,
		listings,
		recentJobs,
		reviewStats: {
			total: Number(reviewStats[0]?.total ?? 0),
			avgRating: reviewStats[0]?.avgRating ? Number(reviewStats[0].avgRating).toFixed(1) : null
		},
		recentReviews
	};
};
