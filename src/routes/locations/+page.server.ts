import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import {
	locations,
	openingHours,
	media,
	locationLabels,
	locationLabelAssignments
} from '$lib/server/db/schema/index.js';
import { eq, and, ilike, count, asc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { calculateLocationHealth } from '$lib/server/health/scorer.js';
import { parseQuery } from '$lib/server/api/validate.js';

const QuerySchema = z.object({
	page: z.coerce.number().int().min(1).optional().default(1),
	q: z.string().max(255).optional(),
	status: z.enum(['draft', 'active', 'suspended', 'closed']).optional(),
	labelId: z.string().uuid().optional()
});

const PAGE_SIZE = 20;

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);
	const params = parseQuery(event.url, QuerySchema);
	const { page, q, status, labelId } = params;
	const offset = (page - 1) * PAGE_SIZE;

	// When filtering by label, get location IDs in that label first
	let labelFilterIds: string[] | null = null;
	if (labelId) {
		const assigned = await db
			.select({ locationId: locationLabelAssignments.locationId })
			.from(locationLabelAssignments)
			.innerJoin(locationLabels, eq(locationLabels.id, locationLabelAssignments.labelId))
			.where(
				and(
					eq(locationLabelAssignments.labelId, labelId),
					eq(locationLabels.accountId, user.accountId)
				)
			);
		labelFilterIds = assigned.map((r) => r.locationId);
		// If the label exists but has no locations, return empty result immediately
		if (labelFilterIds.length === 0) {
			const allLabels = await db
				.select()
				.from(locationLabels)
				.where(eq(locationLabels.accountId, user.accountId))
				.orderBy(asc(locationLabels.name));
			return {
				locations: [],
				meta: { page, pageSize: PAGE_SIZE, total: 0, totalPages: 0 },
				filters: { q, status, labelId },
				allLabels
			};
		}
	}

	const conditions = [eq(locations.accountId, user.accountId)];
	if (status) conditions.push(eq(locations.status, status));
	if (q) conditions.push(ilike(locations.name, `%${q}%`));
	if (labelFilterIds) conditions.push(inArray(locations.id, labelFilterIds));
	const where = and(...conditions);

	const [rows, [{ total }], allLabels] = await Promise.all([
		db
			.select()
			.from(locations)
			.where(where)
			.orderBy(asc(locations.name))
			.limit(PAGE_SIZE)
			.offset(offset),
		db.select({ total: count() }).from(locations).where(where),
		db
			.select()
			.from(locationLabels)
			.where(eq(locationLabels.accountId, user.accountId))
			.orderBy(asc(locationLabels.name))
	]);

	// Batch fetch health inputs for current page
	const pageIds = rows.map((r) => r.id);
	let hoursCounts: Array<{ locationId: string; count: number }> = [];
	let photoCounts: Array<{ locationId: string | null; count: number }> = [];
	let labelRows: Array<{ locationId: string; label: typeof locationLabels.$inferSelect }> = [];
	if (pageIds.length > 0) {
		[hoursCounts, photoCounts, labelRows] = await Promise.all([
			db
				.select({ locationId: openingHours.locationId, count: count() })
				.from(openingHours)
				.where(and(eq(openingHours.type, 'regular'), inArray(openingHours.locationId, pageIds)))
				.groupBy(openingHours.locationId),
			db
				.select({ locationId: media.locationId, count: count() })
				.from(media)
				.where(and(eq(media.status, 'ready'), eq(media.type, 'photo'), inArray(media.locationId, pageIds as string[])))
				.groupBy(media.locationId),
			db
				.select({ locationId: locationLabelAssignments.locationId, label: locationLabels })
				.from(locationLabelAssignments)
				.innerJoin(locationLabels, eq(locationLabels.id, locationLabelAssignments.labelId))
				.where(inArray(locationLabelAssignments.locationId, pageIds))
		]);
	}

	const hoursMap = new Map(hoursCounts.map((r) => [r.locationId, Number(r.count)]));
	const photoMap = new Map(photoCounts.map((r) => [r.locationId as string, Number(r.count)]));

	// Group labels by locationId
	const labelsMap = new Map<string, typeof locationLabels.$inferSelect[]>();
	for (const { locationId, label } of labelRows) {
		const arr = labelsMap.get(locationId) ?? [];
		arr.push(label);
		labelsMap.set(locationId, arr);
	}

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
		return { ...loc, healthScore: h.score, healthGrade: h.grade, labels: labelsMap.get(loc.id) ?? [] };
	});

	return {
		locations: locationsWithHealth,
		meta: {
			page,
			pageSize: PAGE_SIZE,
			total: Number(total),
			totalPages: Math.ceil(Number(total) / PAGE_SIZE)
		},
		filters: { q, status, labelId },
		allLabels
	};
};
