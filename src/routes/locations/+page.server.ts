import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations } from '$lib/server/db/schema/index.js';
import { eq, and, ilike, count, asc } from 'drizzle-orm';
import { z } from 'zod';
import type { ServerLoadEvent } from '@sveltejs/kit';

const QuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	q: z.string().max(255).optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional()
});

const PAGE_SIZE = 20;

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);
	const params = QuerySchema.parse(Object.fromEntries(event.url.searchParams));
	const { page, q, status } = params;
	const offset = (page - 1) * PAGE_SIZE;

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
			.limit(PAGE_SIZE)
			.offset(offset),
		db.select({ total: count() }).from(locations).where(where)
	]);

	return {
		locations: rows,
		meta: {
			page,
			pageSize: PAGE_SIZE,
			total: Number(total),
			totalPages: Math.ceil(Number(total) / PAGE_SIZE)
		},
		filters: { q, status }
	};
};
