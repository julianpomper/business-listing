/**
 * DELETE /api/locations/[id]/photos/[photoId]
 *
 * Soft-deletes a location_photos row and enqueues a delete_photo job
 * to remove it from the platform.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { deleteLocationPhoto } from '$lib/server/photos.js';

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	const photoId = event.params.photoId!;

	if (user.role === 'viewer') throw forbidden();

	try {
		await deleteLocationPhoto(photoId, user.accountId);
		return json({ data: { deleted: true } });
	} catch (err) {
		if (err instanceof Response) throw err;
		if (err instanceof Error && err.message === 'Photo not found') {
			throw notFound('Photo');
		}
		console.error('[DELETE /api/locations/[id]/photos/[photoId]]', err);
		throw internalError();
	}
}
