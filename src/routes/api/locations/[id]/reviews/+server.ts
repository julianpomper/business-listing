/**
 * GET  /api/locations/[id]/reviews — list reviews for a location (from DB)
 * POST /api/locations/[id]/reviews/fetch — trigger platform fetch and store
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locations,
	reviews,
	platformListings,
	platformConnections
} from '$lib/server/db/schema/index.js';
import { eq, and, desc, count, avg } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';
import { getYelpAdapter } from '$lib/server/adapters/yelp/index.js';
import { decryptToken } from '$lib/server/crypto.js';
import { z } from 'zod';

const QuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
	platform: z
		.enum(['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'])
		.optional(),
	status: z.enum(['new', 'read', 'replied', 'flagged', 'archived']).optional()
});

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const id = event.params.id!;

	const query = QuerySchema.parse(Object.fromEntries(event.url.searchParams));
	const { page, pageSize, platform, status } = query;
	const offset = (page - 1) * pageSize;

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const conditions = [eq(reviews.locationId, id)];
		if (platform) conditions.push(eq(reviews.platform, platform));
		if (status) conditions.push(eq(reviews.status, status));
		const where = and(...conditions);

		const [rows, [{ total }], [aggregates]] = await Promise.all([
			db
				.select({
					id: reviews.id,
					locationId: reviews.locationId,
					platform: reviews.platform,
					externalId: reviews.externalId,
					reviewerName: reviews.reviewerName,
					reviewerPhotoUrl: reviews.reviewerPhotoUrl,
					rating: reviews.rating,
					body: reviews.body,
					language: reviews.language,
					status: reviews.status,
					replyText: reviews.replyText,
					repliedAt: reviews.repliedAt,
					isVerified: reviews.isVerified,
					reviewedAt: reviews.reviewedAt,
					createdAt: reviews.createdAt,
					updatedAt: reviews.updatedAt
				})
				.from(reviews)
				.where(where)
				.orderBy(desc(reviews.reviewedAt))
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(reviews).where(where),
			db
				.select({ avgRating: avg(reviews.rating), total: count() })
				.from(reviews)
				.where(eq(reviews.locationId, id))
		]);

		return json({
			data: rows,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			},
			aggregate: {
				avgRating: aggregates?.avgRating ? Number(aggregates.avgRating).toFixed(1) : null,
				total: Number(aggregates?.total ?? 0)
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/reviews]', err);
		throw internalError();
	}
}

/**
 * POST /api/locations/[id]/reviews — trigger a live review fetch from all platforms
 * and upsert results into the reviews table.
 */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const id = event.params.id!;

	if (user.role === 'viewer') throw forbidden();

	// 5 review-fetch requests per 5 minutes per account+location
	const rl = await checkRateLimit({
		key: `reviews-fetch:${user.accountId}:${id}`,
		limit: 5,
		windowSecs: 300
	});
	if (!rl.allowed) throw tooManyRequests('Review fetch rate limit exceeded. Please wait before trying again.');

	try {
		const [location] = await db
			.select({ id: locations.id, accountId: locations.accountId })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Get all active platform connections for this account
		const connections = await db
			.select()
			.from(platformConnections)
			.where(
				and(
					eq(platformConnections.accountId, user.accountId),
					eq(platformConnections.status, 'active')
				)
			);

		// Get platform listings to find external IDs
		const listings = await db
			.select()
			.from(platformListings)
			.where(eq(platformListings.locationId, id));

		let fetched = 0;
		const errors: string[] = [];

		for (const listing of listings) {
			const connection = connections.find((c) => c.platform === listing.platform);
			if (!connection || !listing.externalId) continue;

			const credentials = {
				accessToken: connection.accessTokenEncrypted
					? await decryptToken(connection.accessTokenEncrypted)
					: connection.apiKeyEncrypted
					? await decryptToken(connection.apiKeyEncrypted)
					: undefined,
				refreshToken: connection.refreshTokenEncrypted
					? await decryptToken(connection.refreshTokenEncrypted)
					: undefined,
				externalAccountId: connection.externalAccountId
			};

			let adapterReviews;
			try {
				if (listing.platform === 'google') {
					adapterReviews = await getGoogleAdapter().fetchReviews(
						listing.externalId,
						credentials
					);
				} else if (listing.platform === 'facebook') {
					adapterReviews = await getFacebookAdapter().fetchReviews(
						listing.externalId,
						credentials
					);
				} else if (listing.platform === 'yelp') {
					adapterReviews = await getYelpAdapter().fetchReviews(
						listing.externalId,
						credentials
					);
				} else {
					continue; // unsupported platforms
				}
			} catch (err) {
				// Log full error server-side; return a generic message to the caller
				console.error(`[POST /api/locations/[id]/reviews] ${listing.platform} fetch error:`, err);
				errors.push(`${listing.platform}: sync failed`);
				continue;
			}

			// Insert reviews that don't already exist (check by externalId)
			for (const r of adapterReviews) {
				const [existing] = await db
					.select({ id: reviews.id })
					.from(reviews)
					.where(
						and(
							eq(reviews.locationId, id),
							eq(reviews.platform, listing.platform),
							eq(reviews.externalId, r.externalId)
						)
					)
					.limit(1);
				if (existing) continue;

				await db.insert(reviews).values({
					locationId: id,
					platform: listing.platform,
					externalId: r.externalId,
					reviewerName: r.reviewerName,
					reviewerPhotoUrl: r.reviewerPhotoUrl,
					rating: r.rating,
					body: r.body,
					language: r.language ?? 'en',
					isVerified: r.isVerified ?? false,
					reviewedAt: r.reviewedAt,
					status: 'new'
				});
				fetched++;
			}
		}

		return json({ data: { fetched, errors } }, { status: 202 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/reviews]', err);
		throw internalError();
	}
}
