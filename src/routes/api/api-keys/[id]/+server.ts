/**
 * DELETE /api/api-keys/[id] — revoke an API key
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { apiKeys, auditLogs } from '$lib/server/db/schema/index.js';
import { eq, and, isNull } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'api-keys:manage');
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

		// Audit log: API key revoked
		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: 'delete',
				entityType: 'api_key',
				entityId: revoked.id,
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log api_key revoke:', err));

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
