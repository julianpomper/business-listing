/**
 * PATCH /api/locations/[id]/change-events/[eventId]
 * Acknowledge a change event (mark as seen without reverting).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, listingChangeEvents } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { notFound, internalError, badRequest } from '$lib/server/api/errors.js';

export async function PATCH(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin', 'editor');
	const { id, eventId } = event.params as { id: string; eventId: string };

	let body: { status?: string };
	try {
		body = await event.request.json();
	} catch {
		return badRequest('Invalid JSON body');
	}

	if (!body.status || body.status !== 'acknowledged') {
		return badRequest('Only status "acknowledged" is accepted via this endpoint');
	}

	try {
		// Verify location ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) return notFound('Location');

		// Verify event belongs to this location
		const [event_] = await db
			.select({ id: listingChangeEvents.id, status: listingChangeEvents.status })
			.from(listingChangeEvents)
			.where(
				and(
					eq(listingChangeEvents.id, eventId),
					eq(listingChangeEvents.locationId, id)
				)
			)
			.limit(1);

		if (!event_) return notFound('Change event');

		if (event_.status !== 'pending') {
			return badRequest(`Event is already in status "${event_.status}"`);
		}

		await db
			.update(listingChangeEvents)
			.set({ status: 'acknowledged' })
			.where(eq(listingChangeEvents.id, eventId));

		return json({ ok: true });
	} catch {
		return internalError();
	}
}
