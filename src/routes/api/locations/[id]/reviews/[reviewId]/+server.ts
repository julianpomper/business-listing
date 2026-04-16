/**
 * POST   /api/locations/[id]/reviews/[reviewId] — submit a new reply via platform API
 * PATCH  /api/locations/[id]/reviews/[reviewId] — update reply text OR review status
 * DELETE /api/locations/[id]/reviews/[reviewId] — delete existing reply via platform API
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, reviews, platformConnections } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, badRequest, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';
import { getYelpAdapter } from '$lib/server/adapters/yelp/index.js';
import { decryptToken } from '$lib/server/crypto.js';
import { z } from 'zod';

const ReplySchema = z.object({ text: z.string().min(1).max(4000) });
const StatusSchema = z.object({
	status: z.enum(['new', 'read', 'replied', 'flagged', 'archived'])
});

/** Columns safe to return to clients — excludes repliedByUserId (internal user UUID). */
const REVIEW_PUBLIC_COLUMNS = {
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
};

/** Resolve the active platform connection and decrypt the access token. */
async function getCredentials(accountId: string, platform: string) {
	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.platform, platform as 'google' | 'facebook' | 'yelp' | 'apple' | 'bing' | 'tripadvisor' | 'foursquare'),
				eq(platformConnections.status, 'active')
			)
		)
		.limit(1);

	if (!connection) return null;

	return {
		accessToken: connection.accessTokenEncrypted
			? await decryptToken(connection.accessTokenEncrypted)
			: connection.apiKeyEncrypted
			? await decryptToken(connection.apiKeyEncrypted)
			: undefined,
		externalAccountId: connection.externalAccountId
	};
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const reviewId = event.params.reviewId!;

	if (user.role === 'viewer') throw forbidden();

	// 20 reply writes per minute per account to avoid platform API abuse
	const rl = await checkRateLimit({
		key: `reply-write:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed) throw tooManyRequests('Reply rate limit exceeded. Please wait before trying again.');

	const body = await event.request.json().catch(() => null);
	const parsed = ReplySchema.safeParse(body);
	if (!parsed.success) throw badRequest('Reply text is required');

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Get review
		const [review] = await db
			.select()
			.from(reviews)
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.limit(1);
		if (!review) throw notFound('Review');

		const credentials = await getCredentials(user.accountId, review.platform);
		if (!credentials) throw badRequest(`No active ${review.platform} connection found`);

		let result;
		if (review.platform === 'google') {
			result = await getGoogleAdapter().replyToReview(review.externalId, parsed.data.text, credentials);
		} else if (review.platform === 'facebook') {
			result = await getFacebookAdapter().replyToReview(review.externalId, parsed.data.text, credentials);
		} else if (review.platform === 'yelp') {
			result = await getYelpAdapter().replyToReview(review.externalId, parsed.data.text, credentials);
		} else {
			throw badRequest(`Reply not supported for platform: ${review.platform}`);
		}

		if (!result.success) throw badRequest(result.error ?? 'Reply failed');

		// Scope by both reviewId and locationId to prevent cross-location update
		const [updated] = await db
			.update(reviews)
			.set({
				status: 'replied',
				replyText: parsed.data.text,
				repliedAt: new Date(),
				repliedByUserId: user.id,
				updatedAt: new Date()
			})
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.returning(REVIEW_PUBLIC_COLUMNS);

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/reviews/[reviewId]]', err);
		throw internalError();
	}
}

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const reviewId = event.params.reviewId!;

	if (user.role === 'viewer') throw forbidden();

	// 20 reply writes per minute per account to avoid platform API abuse
	const rl = await checkRateLimit({
		key: `reply-write:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed) throw tooManyRequests('Reply rate limit exceeded. Please wait before trying again.');

	const body = await event.request.json().catch(() => null);

	// Detect whether this is a reply-text update or a status update
	const replyParsed = ReplySchema.safeParse(body);
	const statusParsed = StatusSchema.safeParse(body);

	if (!replyParsed.success && !statusParsed.success) {
		throw badRequest('Provide either { text } to update reply or { status } to update status');
	}

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		if (statusParsed.success) {
			// Status-only update — no need to fetch the review first
			const [updated] = await db
				.update(reviews)
				.set({ status: statusParsed.data.status, updatedAt: new Date() })
				.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
				.returning(REVIEW_PUBLIC_COLUMNS);

			if (!updated) throw notFound('Review');
			return json({ data: updated });
		}

		// Reply-text edit path — need the full review and platform credentials
		const [review] = await db
			.select()
			.from(reviews)
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.limit(1);
		if (!review) throw notFound('Review');

		if (!review.replyText) throw badRequest('No existing reply to edit');

		const credentials = await getCredentials(user.accountId, review.platform);
		if (!credentials) throw badRequest(`No active ${review.platform} connection found`);

		let result;
		if (review.platform === 'google') {
			result = await getGoogleAdapter().updateReply!(review.externalId, replyParsed.data.text, credentials);
		} else if (review.platform === 'facebook') {
			result = await getFacebookAdapter().updateReply!(review.externalId, replyParsed.data.text, credentials);
		} else if (review.platform === 'yelp') {
			result = await getYelpAdapter().updateReply!(review.externalId, replyParsed.data.text, credentials);
		} else {
			throw badRequest(`Reply editing not supported for platform: ${review.platform}`);
		}

		if (!result.success) throw badRequest(result.error ?? 'Reply update failed');

		const [updated] = await db
			.update(reviews)
			.set({
				replyText: replyParsed.data.text,
				repliedAt: new Date(),
				repliedByUserId: user.id,
				updatedAt: new Date()
			})
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.returning(REVIEW_PUBLIC_COLUMNS);

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PATCH /api/locations/[id]/reviews/[reviewId]]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const reviewId = event.params.reviewId!;

	if (user.role === 'viewer') throw forbidden();

	// 20 reply writes per minute per account to avoid platform API abuse
	const rl = await checkRateLimit({
		key: `reply-write:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed) throw tooManyRequests('Reply rate limit exceeded. Please wait before trying again.');

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const [review] = await db
			.select()
			.from(reviews)
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.limit(1);
		if (!review) throw notFound('Review');

		if (!review.replyText) throw badRequest('No reply to delete');

		const credentials = await getCredentials(user.accountId, review.platform);
		if (!credentials) throw badRequest(`No active ${review.platform} connection found`);

		let result;
		if (review.platform === 'google') {
			result = await getGoogleAdapter().deleteReply!(review.externalId, credentials);
		} else if (review.platform === 'facebook') {
			result = await getFacebookAdapter().deleteReply!(review.externalId, credentials);
		} else if (review.platform === 'yelp') {
			result = await getYelpAdapter().deleteReply!(review.externalId, credentials);
		} else {
			throw badRequest(`Reply deletion not supported for platform: ${review.platform}`);
		}

		if (!result.success) throw badRequest(result.error ?? 'Reply deletion failed');

		const [updated] = await db
			.update(reviews)
			.set({
				replyText: null,
				repliedAt: null,
				repliedByUserId: null,
				status: 'read',
				updatedAt: new Date()
			})
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.returning(REVIEW_PUBLIC_COLUMNS);

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/locations/[id]/reviews/[reviewId]]', err);
		throw internalError();
	}
}
