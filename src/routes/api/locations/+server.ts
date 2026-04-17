/**
 * GET  /api/locations — list locations for the authenticated account
 * POST /api/locations — create a new location
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations } from '$lib/server/db/schema/index.js';
import { eq, and, ilike, count, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody, parseQuery } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { CreateLocationSchema, ListLocationsQuerySchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const query = parseQuery(event.url, ListLocationsQuerySchema);

	try {
		const { page, pageSize, q, status } = query;
		const offset = (page - 1) * pageSize;

		const conditions = [eq(locations.accountId, user.accountId)];
		if (status) conditions.push(eq(locations.status, status));
		if (q) conditions.push(ilike(locations.name, `%${q}%`));

		const where = and(...conditions);

		const [rows, [{ total }]] = await Promise.all([
			db
				.select()
				.from(locations)
				.where(where)
				.orderBy(asc(locations.name))
				.limit(pageSize)
				.offset(offset),
			db.select({ total: count() }).from(locations).where(where)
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
		console.error('[GET /api/locations]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const body = await parseBody(event.request, CreateLocationSchema);

	try {
		const [location] = await db
			.insert(locations)
			.values({
				...body,
				accountId: user.accountId
			})
			.returning();

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'create',
			entityType: 'location',
			entityId: location.id,
			after: JSON.stringify(location),
			...requestContext(event.request)
		});

		return json({ data: location }, { status: 201 });
	} catch (err) {
		console.error('[POST /api/locations]', err);
		throw internalError();
	}
}
