/**
 * GET  /api/locations/[id]/questions  — list Q&A from DB (Google only)
 * POST /api/locations/[id]/questions  — sync Q&A from Google and store results
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locations,
	platformListings,
	platformConnections,
	googleQuestions,
	googleAnswers
} from '$lib/server/db/schema/index.js';
import { eq, and, desc, count, asc, inArray } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { decryptToken } from '$lib/server/crypto.js';
import { z } from 'zod';

const QuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
	/** Filter to only questions without an owner answer */
	unanswered: z
		.string()
		.optional()
		.transform((v) => v === 'true' || v === '1'),
	sort: z.enum(['newest', 'oldest', 'upvotes']).optional().default('newest')
});

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;

	try {
		const { page, pageSize, unanswered, sort } = parseQuery(event.url, QuerySchema);
		const offset = (page - 1) * pageSize;

		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const conditions = [eq(googleQuestions.locationId, locationId)];
		if (unanswered) {
			conditions.push(eq(googleQuestions.hasOwnerAnswer, false));
		}
		const where = and(...conditions);

		const orderBy =
			sort === 'upvotes'
				? desc(googleQuestions.upvoteCount)
				: sort === 'oldest'
				? asc(googleQuestions.questionCreatedAt)
				: desc(googleQuestions.questionCreatedAt);

		const [rows, [{ total }]] = await Promise.all([
			db
				.select({
					id: googleQuestions.id,
					locationId: googleQuestions.locationId,
					externalId: googleQuestions.externalId,
					authorName: googleQuestions.authorName,
					authorPhotoUrl: googleQuestions.authorPhotoUrl,
					authorType: googleQuestions.authorType,
					upvoteCount: googleQuestions.upvoteCount,
					text: googleQuestions.text,
					totalAnswerCount: googleQuestions.totalAnswerCount,
					hasOwnerAnswer: googleQuestions.hasOwnerAnswer,
					questionCreatedAt: googleQuestions.questionCreatedAt,
					questionUpdatedAt: googleQuestions.questionUpdatedAt,
					syncedAt: googleQuestions.syncedAt
				})
				.from(googleQuestions)
				.where(where)
				.orderBy(orderBy)
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(googleQuestions).where(where)
		]);

		// Load answers for each question in a single query
		const questionIds = rows.map((r) => r.id);
		const answersRows =
			questionIds.length > 0
				? await db
						.select()
						.from(googleAnswers)
						.where(inArray(googleAnswers.questionId, questionIds))
				: [];

		// Group answers by question ID
		const answersMap = new Map<string, typeof answersRows>();
		for (const a of answersRows) {
			const list = answersMap.get(a.questionId) ?? [];
			list.push(a);
			answersMap.set(a.questionId, list);
		}

		const data = rows.map((q) => ({
			...q,
			answers: answersMap.get(q.id) ?? []
		}));

		return json({
			data,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/questions]', err);
		throw internalError();
	}
}

/**
 * POST /api/locations/[id]/questions — sync Q&A from Google for this location
 */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;

	if (user.role === 'viewer') throw forbidden();

	// Rate limit: 5 syncs per 5 minutes per location
	const rl = await checkRateLimit({
		key: `qa-sync:${user.accountId}:${locationId}`,
		limit: 5,
		windowSecs: 300
	});
	if (!rl.allowed)
		throw tooManyRequests('Q&A sync rate limit exceeded. Please wait before trying again.');

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Get Google platform listing for this location
		const [listing] = await db
			.select()
			.from(platformListings)
			.where(
				and(eq(platformListings.locationId, locationId), eq(platformListings.platform, 'google'))
			)
			.limit(1);

		if (!listing?.externalId) {
			return json(
				{ data: { synced: 0, errors: ['No Google listing found for this location'] } },
				{ status: 422 }
			);
		}

		// Get active Google connection
		const [connection] = await db
			.select()
			.from(platformConnections)
			.where(
				and(
					eq(platformConnections.accountId, user.accountId),
					eq(platformConnections.platform, 'google'),
					eq(platformConnections.status, 'active')
				)
			)
			.limit(1);

		if (!connection) {
			return json(
				{ data: { synced: 0, errors: ['No active Google connection'] } },
				{ status: 422 }
			);
		}

		const credentials = {
			accessToken: connection.accessTokenEncrypted
				? await decryptToken(connection.accessTokenEncrypted)
				: undefined,
			externalAccountId: connection.externalAccountId
		};

		let adapterQuestions;
		try {
			adapterQuestions = await getGoogleAdapter().fetchQuestions(
				listing.externalId,
				credentials
			);
		} catch (err) {
			console.error('[POST /api/locations/[id]/questions] Google fetch error:', err);
			return json({ data: { synced: 0, errors: ['Google Q&A fetch failed'] } }, { status: 502 });
		}

		let synced = 0;
		const errors: string[] = [];
		const now = new Date();

		for (const q of adapterQuestions) {
			try {
				// Upsert the question
				const [upserted] = await db
					.insert(googleQuestions)
					.values({
						locationId,
						externalId: q.externalId,
						authorName: q.author.displayName ?? null,
						authorPhotoUrl: q.author.profilePhotoUrl ?? null,
						authorType: q.author.type,
						upvoteCount: q.upvoteCount,
						text: q.text,
						totalAnswerCount: q.totalAnswerCount,
						questionCreatedAt: q.createdAt ?? null,
						questionUpdatedAt: q.updatedAt ?? null,
						syncedAt: now
					})
					.onConflictDoUpdate({
						target: [googleQuestions.locationId, googleQuestions.externalId],
						set: {
							authorName: q.author.displayName ?? null,
							authorPhotoUrl: q.author.profilePhotoUrl ?? null,
							authorType: q.author.type,
							upvoteCount: q.upvoteCount,
							text: q.text,
							totalAnswerCount: q.totalAnswerCount,
							questionCreatedAt: q.createdAt ?? null,
							questionUpdatedAt: q.updatedAt ?? null,
							syncedAt: now,
							updatedAt: now
						}
					})
					.returning({ id: googleQuestions.id });

				const questionDbId = upserted.id;
				let hasOwnerAnswer = false;

				// Upsert top answers inline with question
				for (const a of q.topAnswers) {
					await db
						.insert(googleAnswers)
						.values({
							questionId: questionDbId,
							externalId: a.externalId,
							authorName: a.author.displayName ?? null,
							authorPhotoUrl: a.author.profilePhotoUrl ?? null,
							authorType: a.author.type,
							upvoteCount: a.upvoteCount,
							text: a.text,
							isOwnerAnswer: a.author.type === 'MERCHANT',
							answerCreatedAt: a.createdAt ?? null,
							answerUpdatedAt: a.updatedAt ?? null
						})
						.onConflictDoUpdate({
							target: [googleAnswers.questionId, googleAnswers.externalId],
							set: {
								authorName: a.author.displayName ?? null,
								upvoteCount: a.upvoteCount,
								text: a.text,
								isOwnerAnswer: a.author.type === 'MERCHANT',
								answerUpdatedAt: a.updatedAt ?? null,
								updatedAt: now
							}
						});
					if (a.author.type === 'MERCHANT') hasOwnerAnswer = true;
				}

				// Update hasOwnerAnswer flag
				await db
					.update(googleQuestions)
					.set({ hasOwnerAnswer, updatedAt: now })
					.where(eq(googleQuestions.id, questionDbId));

				synced++;
			} catch (err) {
				console.error('[POST /api/locations/[id]/questions] upsert error:', err);
				errors.push(`Question ${q.externalId}: upsert failed`);
			}
		}

		return json({ data: { synced, errors } }, { status: 202 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/questions]', err);
		throw internalError();
	}
}
