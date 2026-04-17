/**
 * GET /api/locations/[id]/change-events
 * List detected external change events for a location, newest first.
 *
 * Query params:
 *   status  — filter by status (pending | acknowledged | reverted | auto_reverted)
 *   limit   — max results (default 50)
 *   offset  — pagination offset (default 0)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, listingChangeEvents } from '$lib/server/db/schema/index.js';
import { users } from '$lib/server/db/schema/users.js';
import { eq, and, desc } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest } from '$lib/server/api/errors.js';

const VALID_STATUSES = new Set(['pending', 'acknowledged', 'reverted', 'auto_reverted']);

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };
	const url = event.url;

	const statusFilter = url.searchParams.get('status');
	const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
	const offset = parseInt(url.searchParams.get('offset') ?? '0', 10);

	if (statusFilter && !VALID_STATUSES.has(statusFilter)) {
		return badRequest(`Invalid status filter. Valid values: ${[...VALID_STATUSES].join(', ')}`);
	}

	if (isNaN(limit) || limit < 1 || isNaN(offset) || offset < 0) {
		return badRequest('Invalid pagination parameters');
	}

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) return notFound('Location');

		const conditions = [eq(listingChangeEvents.locationId, id)];
		if (statusFilter) {
			conditions.push(
				eq(
					listingChangeEvents.status,
					statusFilter as 'pending' | 'acknowledged' | 'reverted' | 'auto_reverted'
				)
			);
		}

		const events = await db
			.select({
				id: listingChangeEvents.id,
				platform: listingChangeEvents.platform,
				fieldDiffs: listingChangeEvents.fieldDiffs,
				snapshotBefore: listingChangeEvents.snapshotBefore,
				snapshotAfter: listingChangeEvents.snapshotAfter,
				status: listingChangeEvents.status,
				revertedAt: listingChangeEvents.revertedAt,
				revertedByUserName: users.name,
				revertedByUserEmail: users.email,
				notificationSentAt: listingChangeEvents.notificationSentAt,
				detectedAt: listingChangeEvents.detectedAt,
				createdAt: listingChangeEvents.createdAt
			})
			.from(listingChangeEvents)
			.leftJoin(users, eq(listingChangeEvents.revertedByUserId, users.id))
			.where(and(...conditions))
			.orderBy(desc(listingChangeEvents.detectedAt))
			.limit(limit)
			.offset(offset);

		return json({
			events: events.map((e) => ({
				...e,
				fieldDiffs: JSON.parse(e.fieldDiffs)
			})),
			limit,
			offset
		});
	} catch {
		return internalError();
	}
}
