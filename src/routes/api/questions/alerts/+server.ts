/**
 * GET /api/questions/alerts — surface locations with unanswered Google Q&A questions
 *
 * Returns a list of locations that have at least one question without an owner answer,
 * sorted by unanswered count descending. Useful for dashboard alerts and bulk triage.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, googleQuestions } from '$lib/server/db/schema/index.js';
import { eq, and, count, sql } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { internalError } from '$lib/server/api/errors.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const alerts = await db
			.select({
				locationId: googleQuestions.locationId,
				locationName: locations.name,
				locationCity: locations.city,
				locationState: locations.state,
				unansweredCount: count(googleQuestions.id)
			})
			.from(googleQuestions)
			.innerJoin(locations, eq(locations.id, googleQuestions.locationId))
			.where(
				and(
					eq(locations.accountId, user.accountId),
					eq(googleQuestions.hasOwnerAnswer, false)
				)
			)
			.groupBy(
				googleQuestions.locationId,
				locations.name,
				locations.city,
				locations.state
			)
			.orderBy(sql`count(${googleQuestions.id}) desc`);

		return json({
			data: alerts.map((a) => ({
				locationId: a.locationId,
				locationName: a.locationName,
				locationCity: a.locationCity,
				locationState: a.locationState,
				unansweredCount: Number(a.unansweredCount)
			}))
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/questions/alerts]', err);
		throw internalError();
	}
}
