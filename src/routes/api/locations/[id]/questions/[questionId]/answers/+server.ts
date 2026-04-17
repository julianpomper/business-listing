/**
 * POST   /api/locations/[id]/questions/[questionId]/answers  — post owner answer to Google
 * PATCH  /api/locations/[id]/questions/[questionId]/answers  — update owner answer
 * DELETE /api/locations/[id]/questions/[questionId]/answers  — delete owner answer
 *
 * Each GBP question can have at most one owner (MERCHANT) answer.
 * The API reflects this: POST creates, PATCH updates, DELETE removes the owner answer.
 *
 * Suggested answers:
 *   GET /api/locations/[id]/questions/[questionId]/answers?suggested=true
 *   Returns pre-filled text based on location data (hours, address, website).
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locations,
	platformListings,
	platformConnections,
	googleQuestions,
	googleAnswers,
	auditLogs
} from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import {
	notFound,
	internalError,
	forbidden,
	badRequest,
	tooManyRequests
} from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { decryptToken } from '$lib/server/crypto.js';
import { z } from 'zod';

const AnswerSchema = z.object({
	text: z.string().min(1).max(4000).trim()
});

/** Resolve the active Google platform connection credentials for an account. */
async function getGoogleCredentials(accountId: string) {
	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.platform, 'google'),
				eq(platformConnections.status, 'active')
			)
		)
		.limit(1);

	if (!connection) return null;

	return {
		accessToken: connection.accessTokenEncrypted
			? await decryptToken(connection.accessTokenEncrypted)
			: undefined,
		externalAccountId: connection.externalAccountId
	};
}

/**
 * GET /api/locations/[id]/questions/[questionId]/answers?suggested=true
 * Returns suggested answer text based on location data when suggested=true.
 * Otherwise returns the current owner answer for the question.
 */
export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const questionId = event.params.questionId!;
	const suggested = event.url.searchParams.get('suggested') === 'true';

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Verify question belongs to location
		const [question] = await db
			.select()
			.from(googleQuestions)
			.where(and(eq(googleQuestions.id, questionId), eq(googleQuestions.locationId, locationId)))
			.limit(1);
		if (!question) throw notFound('Question');

		if (suggested) {
			// Build suggested answer from question text + location data
			const suggestedText = buildSuggestedAnswer(question.text, location);
			return json({ data: { suggested: suggestedText } });
		}

		// Return current owner answer(s)
		const ownerAnswers = await db
			.select()
			.from(googleAnswers)
			.where(and(eq(googleAnswers.questionId, questionId), eq(googleAnswers.isOwnerAnswer, true)));

		return json({ data: ownerAnswers });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/questions/[questionId]/answers]', err);
		throw internalError();
	}
}

/**
 * POST — post a new owner answer to a Google Q&A question.
 * Returns 409 if an owner answer already exists (use PATCH to update).
 */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const questionId = event.params.questionId!;

	if (user.role === 'viewer') throw forbidden();

	const rl = await checkRateLimit({
		key: `qa-answer:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed)
		throw tooManyRequests('Answer rate limit exceeded. Please wait before trying again.');

	const body = await event.request.json().catch(() => null);
	const parsed = AnswerSchema.safeParse(body);
	if (!parsed.success) throw badRequest('Answer text is required (max 4000 chars)');

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Verify question belongs to location
		const [question] = await db
			.select()
			.from(googleQuestions)
			.where(and(eq(googleQuestions.id, questionId), eq(googleQuestions.locationId, locationId)))
			.limit(1);
		if (!question) throw notFound('Question');

		// Check no owner answer already exists
		if (question.hasOwnerAnswer) {
			throw badRequest(
				'An owner answer already exists for this question. Use PATCH to update it.'
			);
		}

		const credentials = await getGoogleCredentials(user.accountId);
		if (!credentials) throw badRequest('No active Google connection found');

		// Post to Google
		const result = await getGoogleAdapter().answerQuestion(
			question.externalId,
			parsed.data.text,
			credentials
		);
		if (!result.success) throw badRequest(result.error ?? 'Failed to post answer to Google');

		// Guard: Google must return an externalId. Without it we cannot later update or
		// delete the answer (the adapter validates the GBP resource name pattern before
		// any URL construction, so a `local-*` placeholder would permanently block
		// PATCH and DELETE). Fail fast instead of storing unusable data.
		if (!result.externalId) {
			console.error('[POST answers] Google returned success but no externalId — refusing to store answer without a valid resource name');
			throw internalError();
		}

		const now = new Date();

		// Store answer in DB
		const [answer] = await db
			.insert(googleAnswers)
			.values({
				questionId,
				externalId: result.externalId,
				authorName: null,
				authorPhotoUrl: null,
				authorType: 'MERCHANT',
				upvoteCount: 0,
				text: parsed.data.text,
				isOwnerAnswer: true,
				authoredByUserId: user.id
			})
			.returning();

		// Update question's hasOwnerAnswer flag
		await db
			.update(googleQuestions)
			.set({ hasOwnerAnswer: true, updatedAt: now })
			.where(eq(googleQuestions.id, questionId));

		// Audit log
		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: 'create',
				entityType: 'google_answer',
				entityId: answer.id,
				after: JSON.stringify({ text: answer.text }),
				metadata: JSON.stringify({ locationId, questionId }),
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log qa_answer_created:', err));

		return json({ data: answer }, { status: 201 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/questions/[questionId]/answers]', err);
		throw internalError();
	}
}

/**
 * PATCH — update the existing owner answer for a question.
 */
export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const questionId = event.params.questionId!;

	if (user.role === 'viewer') throw forbidden();

	const rl = await checkRateLimit({
		key: `qa-answer:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed)
		throw tooManyRequests('Answer rate limit exceeded. Please wait before trying again.');

	const body = await event.request.json().catch(() => null);
	const parsed = AnswerSchema.safeParse(body);
	if (!parsed.success) throw badRequest('Answer text is required (max 4000 chars)');

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Verify question belongs to location
		const [question] = await db
			.select()
			.from(googleQuestions)
			.where(and(eq(googleQuestions.id, questionId), eq(googleQuestions.locationId, locationId)))
			.limit(1);
		if (!question) throw notFound('Question');

		// Find existing owner answer
		const [existingAnswer] = await db
			.select()
			.from(googleAnswers)
			.where(
				and(eq(googleAnswers.questionId, questionId), eq(googleAnswers.isOwnerAnswer, true))
			)
			.limit(1);
		if (!existingAnswer) throw badRequest('No owner answer to update. Use POST to create one.');

		const credentials = await getGoogleCredentials(user.accountId);
		if (!credentials) throw badRequest('No active Google connection found');

		// Update on Google
		const result = await getGoogleAdapter().updateAnswer(
			existingAnswer.externalId,
			parsed.data.text,
			credentials
		);
		if (!result.success) throw badRequest(result.error ?? 'Failed to update answer on Google');

		const now = new Date();

		// Update in DB
		const [updated] = await db
			.update(googleAnswers)
			.set({
				text: parsed.data.text,
				authoredByUserId: user.id,
				answerUpdatedAt: now,
				updatedAt: now
			})
			.where(eq(googleAnswers.id, existingAnswer.id))
			.returning();

		// Audit log
		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: 'update',
				entityType: 'google_answer',
				entityId: existingAnswer.id,
				before: JSON.stringify({ text: existingAnswer.text }),
				after: JSON.stringify({ text: parsed.data.text }),
				metadata: JSON.stringify({ locationId, questionId }),
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log qa_answer_updated:', err));

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PATCH /api/locations/[id]/questions/[questionId]/answers]', err);
		throw internalError();
	}
}

/**
 * DELETE — delete the owner answer from a question.
 */
export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;
	const questionId = event.params.questionId!;

	if (user.role === 'viewer') throw forbidden();

	const rl = await checkRateLimit({
		key: `qa-answer:${user.accountId}:${locationId}`,
		limit: 20,
		windowSecs: 60
	});
	if (!rl.allowed)
		throw tooManyRequests('Answer rate limit exceeded. Please wait before trying again.');

	try {
		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Verify question belongs to location
		const [question] = await db
			.select()
			.from(googleQuestions)
			.where(and(eq(googleQuestions.id, questionId), eq(googleQuestions.locationId, locationId)))
			.limit(1);
		if (!question) throw notFound('Question');

		// Find existing owner answer
		const [existingAnswer] = await db
			.select()
			.from(googleAnswers)
			.where(
				and(eq(googleAnswers.questionId, questionId), eq(googleAnswers.isOwnerAnswer, true))
			)
			.limit(1);
		if (!existingAnswer) throw badRequest('No owner answer to delete.');

		const credentials = await getGoogleCredentials(user.accountId);
		if (!credentials) throw badRequest('No active Google connection found');

		// Delete from Google
		const result = await getGoogleAdapter().deleteAnswer(existingAnswer.externalId, credentials);
		if (!result.success) throw badRequest(result.error ?? 'Failed to delete answer from Google');

		const now = new Date();

		// Delete from DB
		await db.delete(googleAnswers).where(eq(googleAnswers.id, existingAnswer.id));

		// Update hasOwnerAnswer flag on question
		await db
			.update(googleQuestions)
			.set({ hasOwnerAnswer: false, updatedAt: now })
			.where(eq(googleQuestions.id, questionId));

		// Audit log
		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: 'delete',
				entityType: 'google_answer',
				entityId: existingAnswer.id,
				before: JSON.stringify({ text: existingAnswer.text }),
				metadata: JSON.stringify({ locationId, questionId }),
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log qa_answer_deleted:', err));

		return json({ data: { deleted: true } });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/locations/[id]/questions/[questionId]/answers]', err);
		throw internalError();
	}
}

// ─── Suggested answer generation ─────────────────────────────────────────────

type LocationRow = {
	name: string;
	phone?: string | null;
	website?: string | null;
	streetAddress?: string | null;
	city?: string | null;
	state?: string | null;
	postalCode?: string | null;
};

/**
 * Generate a suggested answer based on common question patterns and location data.
 * Matches question text to known patterns and pre-fills relevant location information.
 */
function buildSuggestedAnswer(questionText: string, location: LocationRow): string | null {
	const q = questionText.toLowerCase();

	// Hours-related questions
	if (/hours|open|close|schedule|time/.test(q)) {
		return `Thank you for your question! For our current hours, please visit our website${location.website ? ` at ${location.website}` : ''} or give us a call${location.phone ? ` at ${location.phone}` : ''}. Our hours may vary during holidays.`;
	}

	// Location/directions questions
	if (/where|address|location|directions|parking|find/.test(q)) {
		const addr = [location.streetAddress, location.city, location.state, location.postalCode]
			.filter(Boolean)
			.join(', ');
		if (addr) {
			return `We are located at ${addr}. ${location.website ? `For directions, you can also visit ${location.website}.` : 'We look forward to seeing you!'}`;
		}
		return null;
	}

	// Phone/contact questions
	if (/phone|call|contact|reach|speak/.test(q)) {
		if (location.phone) {
			return `You can reach us by phone at ${location.phone}.${location.website ? ` You can also contact us through our website at ${location.website}.` : ''}`;
		}
		return null;
	}

	// Website questions
	if (/website|online|booking|appointment|reservation/.test(q)) {
		if (location.website) {
			return `You can visit our website at ${location.website} for more information and to make bookings or appointments.`;
		}
		return null;
	}

	// Generic fallback
	return `Thank you for your question! Please feel free to${location.phone ? ` call us at ${location.phone}` : ''}${location.website ? ` or visit ${location.website}` : ''} for more information. We look forward to hearing from you!`;
}
