/**
 * Server load for the admin audit log page.
 *
 * Access: owner and admin roles only.
 */
import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { auditLogs, users, locations } from '$lib/server/db/schema/index.js';
import { eq, and, desc, gte, lte, count } from 'drizzle-orm';
import { error, redirect } from '@sveltejs/kit';
import type { ServerLoadEvent } from '@sveltejs/kit';

const PAGE_SIZE = 25;

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	if (!['owner', 'admin'].includes(user.role)) {
		throw error(403, 'Forbidden');
	}

	const url = event.url;
	const page = Math.max(1, Number(url.searchParams.get('page') ?? '1'));
	const action = url.searchParams.get('action') ?? undefined;
	const entityType = url.searchParams.get('entityType') ?? undefined;
	const actorId = url.searchParams.get('actorId') ?? undefined;
	const dateFrom = url.searchParams.get('dateFrom') ?? undefined;
	const dateTo = url.searchParams.get('dateTo') ?? undefined;

	const offset = (page - 1) * PAGE_SIZE;

	const conditions: ReturnType<typeof eq>[] = [eq(auditLogs.accountId, user.accountId)];
	if (action) conditions.push(eq(auditLogs.action, action as Parameters<typeof eq>[1]));
	if (entityType) conditions.push(eq(auditLogs.entityType, entityType));
	if (actorId) conditions.push(eq(auditLogs.userId, actorId));
	if (dateFrom) conditions.push(gte(auditLogs.createdAt, new Date(dateFrom)));
	if (dateTo) conditions.push(lte(auditLogs.createdAt, new Date(dateTo)));

	const where = and(...conditions);

	const [entries, [{ total }], accountUsers] = await Promise.all([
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
			.limit(PAGE_SIZE)
			.offset(offset),
		db.select({ total: count() }).from(auditLogs).where(where),
		db
			.select({ id: users.id, name: users.name, email: users.email })
			.from(users)
			.where(eq(users.accountId, user.accountId))
	]);

	return {
		entries,
		accountUsers,
		pagination: {
			page,
			pageSize: PAGE_SIZE,
			total: Number(total),
			totalPages: Math.ceil(Number(total) / PAGE_SIZE)
		},
		filters: { action, entityType, actorId, dateFrom, dateTo }
	};
};
