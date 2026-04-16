/**
 * DELETE /api/locations/[id]/media/[mediaId]  — remove a media item
 *
 * Deletes from MinIO and from the DB.
 * EAS-53: Location media management
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, media } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { deleteObject } from '$lib/server/minio.js';

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const locationId = event.params.id!;
	const mediaId = event.params.mediaId!;

	if (user.role === 'viewer') throw forbidden();

	try {
		// Verify ownership of the location
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Find and verify the media item belongs to this account + location
		const [item] = await db
			.select()
			.from(media)
			.where(
				and(
					eq(media.id, mediaId),
					eq(media.locationId, locationId),
					eq(media.accountId, user.accountId)
				)
			)
			.limit(1);
		if (!item) throw notFound('Media');

		// Delete from MinIO (best-effort — don't fail if already gone)
		await deleteObject(item.objectKey);

		// Delete from DB — include accountId for defense-in-depth
		await db.delete(media).where(and(eq(media.id, mediaId), eq(media.accountId, user.accountId)));

		return json({ data: { deleted: true } });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/locations/[id]/media/[mediaId]]', err);
		throw internalError();
	}
}
