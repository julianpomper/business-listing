import type { PageServerLoad } from './$types.js';
import { db } from '$lib/server/db.js';
import { reviews, locations } from '$lib/server/db/schema/index.js';
import { eq, and, desc, count, avg, asc, gte, lte } from 'drizzle-orm';
import { requireAuth } from '$lib/server/auth/guards.js';
import { z } from 'zod';

const FilterSchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
	platform: z
		.enum(['google', 'facebook', 'yelp', 'apple', 'bing', 'tripadvisor', 'foursquare'])
		.optional(),
	status: z.enum(['new', 'read', 'replied', 'flagged', 'archived']).optional(),
	locationId: z.string().uuid().optional(),
	minRating: z.coerce.number().int().min(1).max(5).optional(),
	maxRating: z.coerce.number().int().min(1).max(5).optional()
});

export const load: PageServerLoad = async (event) => {
	const user = requireAuth(event);

	const parseResult = FilterSchema.safeParse(Object.fromEntries(event.url.searchParams));
	const params = parseResult.success ? parseResult.data : FilterSchema.parse({});
	const { page, pageSize, platform, status, locationId, minRating, maxRating } = params;
	const offset = (page - 1) * pageSize;

	// Get all locations the user has access to, for the filter dropdown
	const userLocations = await db
		.select({ id: locations.id, name: locations.name })
		.from(locations)
		.where(eq(locations.accountId, user.accountId))
		.orderBy(asc(locations.name));

	// Build WHERE conditions joining reviews ↔ locations (for accountId scope)
	const conditions = [eq(locations.accountId, user.accountId)];
	if (platform) conditions.push(eq(reviews.platform, platform));
	if (status) conditions.push(eq(reviews.status, status));
	if (locationId) conditions.push(eq(reviews.locationId, locationId));
	if (minRating !== undefined) conditions.push(gte(reviews.rating, minRating));
	if (maxRating !== undefined) conditions.push(lte(reviews.rating, maxRating));

	const where = and(...conditions);

	const [rows, [{ total }], [stats]] = await Promise.all([
		db
			.select({
				id: reviews.id,
				locationId: reviews.locationId,
				locationName: locations.name,
				platform: reviews.platform,
				reviewerName: reviews.reviewerName,
				reviewerPhotoUrl: reviews.reviewerPhotoUrl,
				rating: reviews.rating,
				body: reviews.body,
				status: reviews.status,
				replyText: reviews.replyText,
				repliedAt: reviews.repliedAt,
				reviewedAt: reviews.reviewedAt,
				createdAt: reviews.createdAt
			})
			.from(reviews)
			.innerJoin(locations, eq(reviews.locationId, locations.id))
			.where(where)
			.orderBy(desc(reviews.reviewedAt))
			.limit(pageSize)
			.offset(offset),
		db
			.select({ total: count() })
			.from(reviews)
			.innerJoin(locations, eq(reviews.locationId, locations.id))
			.where(where),
		db
			.select({ avgRating: avg(reviews.rating), total: count() })
			.from(reviews)
			.innerJoin(locations, eq(reviews.locationId, locations.id))
			.where(where)
	]);

	return {
		reviews: rows,
		meta: {
			page,
			pageSize,
			total: Number(total),
			totalPages: Math.ceil(Number(total) / pageSize)
		},
		stats: {
			avgRating: stats?.avgRating ? Number(stats.avgRating).toFixed(1) : null,
			total: Number(stats?.total ?? 0)
		},
		userLocations,
		filters: { platform, status, locationId, minRating, maxRating, page }
	};
};
