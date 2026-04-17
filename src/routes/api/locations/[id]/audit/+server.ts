/**
 * GET /api/locations/[id]/audit — paginated audit log for a single location.
 *
 * Returns audit_log entries scoped to the authenticated account + given location.
 * Supports filtering by action, actor, and date range.
 *
 * Access: any authenticated user (viewers can read history; writes are guarded
 * at the mutation endpoints).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { auditLogs, locations, users } from '$lib/server/db/schema/index.js';
import { eq, and, desc, gte, lte, count } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { notFound, internalError } from '$lib/server/api/errors.js';
import { ListAuditLogsQuerySchema } from '$lib/server/api/schemas.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };
	const query = parseQuery(event.url, ListAuditLogsQuerySchema);

	try {
		// Verify the location belongs to this account
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) throw notFound('Location');

		const { page, pageSize, action, actorId, dateFrom, dateTo } = query;
		const offset = (page - 1) * pageSize;

		// Build WHERE conditions
		const conditions = [
			eq(auditLogs.accountId, user.accountId),
			eq(auditLogs.entityType, 'location'),
			eq(auditLogs.entityId, id)
		];

		if (action) conditions.push(eq(auditLogs.action, action));
		if (actorId) conditions.push(eq(auditLogs.userId, actorId));
		if (dateFrom) conditions.push(gte(auditLogs.createdAt, new Date(dateFrom)));
		if (dateTo) conditions.push(lte(auditLogs.createdAt, new Date(dateTo)));

		const where = and(...conditions);

		const isViewer = user.role === 'viewer';

		const [entries, [{ total }]] = await Promise.all([
			db
				.select({
					id: auditLogs.id,
					action: auditLogs.action,
					entityType: auditLogs.entityType,
					entityId: auditLogs.entityId,
					before: auditLogs.before,
					after: auditLogs.after,
					metadata: auditLogs.metadata,
					ipAddress: auditLogs.ipAddress,
					createdAt: auditLogs.createdAt,
					actorId: auditLogs.userId,
					actorName: users.name,
					actorEmail: users.email
				})
				.from(auditLogs)
				.leftJoin(users, eq(auditLogs.userId, users.id))
				.where(where)
				.orderBy(desc(auditLogs.createdAt))
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(auditLogs).where(where)
		]);

		// Strip IP addresses for viewer-role users — they should not see internal
		// network details that could be used for attribution or fingerprinting.
		const safeEntries = isViewer
			? entries.map(({ ipAddress: _ip, ...rest }) => rest)
			: entries;

		return json({
			data: safeEntries,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/audit]', err);
		throw internalError();
	}
}
