/**
 * DELETE /api/connections/[id] — remove a platform connection
 *
 * Revokes the connection record. Does NOT call the platform's token revocation
 * endpoint (that's handled in the platform adapter — EAS-10/EAS-11).
 */
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'connections:write');
	const { id } = event.params as { id: string };

	if (!['owner', 'admin'].includes(user.role)) throw forbidden();

	try {
		const [conn] = await db
			.select({ id: platformConnections.id })
			.from(platformConnections)
			.where(
				and(eq(platformConnections.id, id), eq(platformConnections.accountId, user.accountId))
			)
			.limit(1);

		if (!conn) throw notFound('Platform connection');

		await db.delete(platformConnections).where(eq(platformConnections.id, id));

		return new Response(null, { status: 204 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/connections/[id]]', err);
		throw internalError();
	}
}
