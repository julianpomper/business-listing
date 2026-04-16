/**
 * POST /api/locations/[id]/reviews/[reviewId]/reply — reply to a review via platform API
 * PATCH /api/locations/[id]/reviews/[reviewId] — update review status (mark read, flag, archive)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, reviews, platformConnections } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, badRequest } from '$lib/server/api/errors.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';
import { getYelpAdapter } from '$lib/server/adapters/yelp/index.js';
import { decryptToken } from '$lib/server/crypto.js';
import { z } from 'zod';

const ReplySchema = z.object({ text: z.string().min(1).max(4000) });
const StatusSchema = z.object({
	status: z.enum(['new', 'read', 'replied', 'flagged', 'archived'])
});

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const reviewId = event.params.reviewId!;

	if (user.role === 'viewer') throw forbidden();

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

		// Get platform connection
		const [connection] = await db
			.select()
			.from(platformConnections)
			.where(
				and(
					eq(platformConnections.accountId, user.accountId),
					eq(platformConnections.platform, review.platform),
					eq(platformConnections.status, 'active')
				)
			)
			.limit(1);

		if (!connection) {
			throw badRequest(`No active ${review.platform} connection found`);
		}

		const credentials = {
			accessToken: connection.accessTokenEncrypted
				? await decryptToken(connection.accessTokenEncrypted)
				: undefined,
			externalAccountId: connection.externalAccountId
		};

		let result;
		if (review.platform === 'google') {
			result = await getGoogleAdapter().replyToReview(
				review.externalId,
				parsed.data.text,
				credentials
			);
		} else if (review.platform === 'facebook') {
			result = await getFacebookAdapter().replyToReview(
				review.externalId,
				parsed.data.text,
				credentials
			);
		} else if (review.platform === 'yelp') {
			result = await getYelpAdapter().replyToReview(
				review.externalId,
				parsed.data.text,
				credentials
			);
		} else {
			throw badRequest(`Reply not supported for platform: ${review.platform}`);
		}

		if (!result.success) {
			throw badRequest(result.error ?? 'Reply failed');
		}

		// Update review status to replied and store reply text
		// Scope by both reviewId and locationId to prevent cross-location update
		const [updated] = await db
			.update(reviews)
			.set({
				status: 'replied',
				replyText: parsed.data.text,
				repliedAt: new Date(),
				updatedAt: new Date()
			})
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.returning();

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/reviews/[reviewId]/reply]', err);
		throw internalError();
	}
}

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const reviewId = event.params.reviewId!;

	if (user.role === 'viewer') throw forbidden();

	const body = await event.request.json().catch(() => null);
	const parsed = StatusSchema.safeParse(body);
	if (!parsed.success) throw badRequest('Invalid status');

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const [updated] = await db
			.update(reviews)
			.set({ status: parsed.data.status, updatedAt: new Date() })
			.where(and(eq(reviews.id, reviewId), eq(reviews.locationId, locationId)))
			.returning();

		if (!updated) throw notFound('Review');
		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PATCH /api/locations/[id]/reviews/[reviewId]]', err);
		throw internalError();
	}
}
