/**
 * DELETE /api/api-keys/[id] — revoke an API key
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { apiKeys } from '$lib/server/db/schema/index.js';
import { eq, and, isNull } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params;

	try {
		const [revoked] = await db
			.update(apiKeys)
			.set({ revokedAt: new Date(), updatedAt: new Date() })
			.where(
				and(
					eq(apiKeys.id, id!),
					eq(apiKeys.accountId, user.accountId),
					isNull(apiKeys.revokedAt)
				)
			)
			.returning({ id: apiKeys.id });

		if (!revoked) {
			throw notFound('API key');
		}

		return json({ data: { id: revoked.id } });
	} catch (err) {
		// Re-throw errors already produced by notFound()
		if (err && typeof err === 'object' && 'status' in err) {
			throw err;
		}
		console.error('[DELETE /api/api-keys/[id]]', err);
		throw internalError();
	}
}
