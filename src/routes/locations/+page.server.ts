import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { locations, openingHours, media } from '$lib/server/db/schema/index.js';
import { eq, and, ilike, count, asc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { calculateLocationHealth } from '$lib/server/health/scorer.js';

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

	// Batch fetch health inputs for current page
	const pageIds = rows.map((r) => r.id);
	let hoursCounts: Array<{ locationId: string; count: number }> = [];
	let photoCounts: Array<{ locationId: string | null; count: number }> = [];
	if (pageIds.length > 0) {
		[hoursCounts, photoCounts] = await Promise.all([
			db
				.select({ locationId: openingHours.locationId, count: count() })
				.from(openingHours)
				.where(and(eq(openingHours.type, 'regular'), inArray(openingHours.locationId, pageIds)))
				.groupBy(openingHours.locationId),
			db
				.select({ locationId: media.locationId, count: count() })
				.from(media)
				.where(and(eq(media.status, 'ready'), eq(media.type, 'photo'), inArray(media.locationId, pageIds as string[])))
				.groupBy(media.locationId)
		]);
	}

	const hoursMap = new Map(hoursCounts.map((r) => [r.locationId, Number(r.count)]));
	const photoMap = new Map(photoCounts.map((r) => [r.locationId as string, Number(r.count)]));

	const locationsWithHealth = rows.map((loc) => {
		const h = calculateLocationHealth(
			{
				name: loc.name,
				streetAddress: loc.streetAddress,
				city: loc.city,
				state: loc.state,
				postalCode: loc.postalCode,
				phone: loc.phone,
				website: loc.website,
				description: loc.description,
				categoryId: loc.categoryId
			},
			hoursMap.get(loc.id) ?? 0,
			photoMap.get(loc.id) ?? 0
		);
		return { ...loc, healthScore: h.score, healthGrade: h.grade };
	});

	return {
		locations: locationsWithHealth,
		meta: {
			page,
			pageSize: PAGE_SIZE,
			total: Number(total),
			totalPages: Math.ceil(Number(total) / PAGE_SIZE)
		},
		filters: { q, status }
	};
};
