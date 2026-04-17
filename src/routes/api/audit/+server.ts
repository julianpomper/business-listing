/**
 * GET /api/audit — account-level audit log for admins.
 *
 * Returns all audit_log entries for the authenticated account.
 * Supports filtering by action, entityType, actor, and date range.
 *
 * Access: owner and admin roles only (viewers and editors cannot access
 * the full account-wide audit trail).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { auditLogs, users } from '$lib/server/db/schema/index.js';
import { eq, and, desc, gte, lte, count } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { ListAuditLogsQuerySchema } from '$lib/server/api/schemas.js';

export async function GET(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin');
	const query = parseQuery(event.url, ListAuditLogsQuerySchema);

	try {
		const { page, pageSize, action, entityType, actorId, dateFrom, dateTo } = query;
		const offset = (page - 1) * pageSize;

		const conditions = [eq(auditLogs.accountId, user.accountId)];

		if (action) conditions.push(eq(auditLogs.action, action));
		if (entityType) conditions.push(eq(auditLogs.entityType, entityType));
		if (actorId) conditions.push(eq(auditLogs.userId, actorId));
		if (dateFrom) conditions.push(gte(auditLogs.createdAt, new Date(dateFrom)));
		if (dateTo) conditions.push(lte(auditLogs.createdAt, new Date(dateTo)));

		const where = and(...conditions);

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

		return json({
			data: entries,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/audit]', err);
		throw internalError();
	}
}
