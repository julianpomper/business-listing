/**
 * GET /api/users — list users for the authenticated account
 *
 * Only admins and owners can list users.
 * Results are fetched from the local DB (which is the source of truth for roles/status)
 * and enriched with Keycloak data when needed.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/index.js';
import { eq, and, ilike, count, asc } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { ListUsersQuerySchema } from '$lib/server/api/schemas.js';

export async function GET(event: RequestEvent) {
	const user = requireRole(event, 'owner', 'admin');
	const query = parseQuery(event.url, ListUsersQuerySchema);

	try {
		const { page, pageSize, q } = query;
		const offset = (page - 1) * pageSize;

		const conditions = [eq(users.accountId, user.accountId)];
		if (q) {
			conditions.push(ilike(users.email, `%${q}%`));
		}

		const where = and(...conditions);

		const [rows, [{ total }]] = await Promise.all([
			db
				.select({
					id: users.id,
					email: users.email,
					name: users.name,
					role: users.role,
					isActive: users.isActive,
					keycloakId: users.keycloakId,
					lastLoginAt: users.lastLoginAt,
					createdAt: users.createdAt
				})
				.from(users)
				.where(where)
				.orderBy(asc(users.createdAt))
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(users).where(where)
		]);

		return json({
			data: rows,
			meta: {
				page,
				pageSize,
				total: Number(total),
				totalPages: Math.ceil(Number(total) / pageSize)
			}
		});
	} catch (err) {
		console.error('[GET /api/users]', err);
		throw internalError();
	}
}
