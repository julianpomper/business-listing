/**
 * Health score DB orchestration — fetches the data needed for scoring and
 * delegates to the pure scorer. Import this module only in server-side code.
 */

import { db } from '$lib/server/db.js';
import {
	locations,
	openingHours,
	media,
	platformListings,
	platformConnections
} from '$lib/server/db/schema/index.js';
import { eq, and, count, inArray, ne } from 'drizzle-orm';
import {
	calculateLocationHealth,
	calculatePlatformHealth,
	type Platform,
	type LocationHealthScore,
	type PlatformHealthScore
} from './scorer.js';

export type { LocationHealthScore, PlatformHealthScore };
export { PLATFORM_REQUIREMENTS, FIELD_WEIGHTS, FIELD_LABELS, gradeColor, isFieldPresent } from './scorer.js';

export interface LocationHealthReport {
	locationId: string;
	locationName: string;
	overall: LocationHealthScore;
	platforms: PlatformHealthScore[];
}

export interface AccountHealthSummary {
	totalLocations: number;
	averageScore: number;
	excellent: number;
	good: number;
	fair: number;
	poor: number;
	locations: Array<{
		id: string;
		name: string;
		score: number;
		grade: LocationHealthScore['grade'];
	}>;
}

export async function getLocationHealth(locationId: string, accountId: string): Promise<LocationHealthReport | null> {
	const [location] = await db
		.select()
		.from(locations)
		.where(and(eq(locations.id, locationId), eq(locations.accountId, accountId)))
		.limit(1);

	if (!location) return null;

	// Count regular opening hours days
	const [hoursResult] = await db
		.select({ count: count() })
		.from(openingHours)
		.where(and(eq(openingHours.locationId, locationId), eq(openingHours.type, 'regular')));
	const hoursCount = Number(hoursResult?.count ?? 0);

	// Count ready photos
	const [photoResult] = await db
		.select({ count: count() })
		.from(media)
		.where(and(eq(media.locationId, locationId), eq(media.status, 'ready'), eq(media.type, 'photo')));
	const photoCount = Number(photoResult?.count ?? 0);

	// Get active platform connections for this account
	const connections = await db
		.select({ platform: platformConnections.platform })
		.from(platformConnections)
		.where(and(eq(platformConnections.accountId, accountId), eq(platformConnections.status, 'active')));

	const connectedPlatforms = connections.map((c) => c.platform as Platform);

	const locationFields = {
		name: location.name,
		streetAddress: location.streetAddress,
		city: location.city,
		state: location.state,
		postalCode: location.postalCode,
		phone: location.phone,
		website: location.website,
		description: location.description,
		categoryId: location.categoryId
	};

	const overall = calculateLocationHealth(locationFields, hoursCount, photoCount);

	const platforms = connectedPlatforms.map((platform) =>
		calculatePlatformHealth(locationFields, hoursCount, photoCount, platform)
	);

	return {
		locationId,
		locationName: location.name,
		overall,
		platforms
	};
}

export async function getAccountHealthSummary(accountId: string): Promise<AccountHealthSummary> {
	const allLocations = await db
		.select()
		.from(locations)
		.where(and(eq(locations.accountId, accountId), ne(locations.status, 'closed')))
		.orderBy(locations.name);

	if (allLocations.length === 0) {
		return { totalLocations: 0, averageScore: 0, excellent: 0, good: 0, fair: 0, poor: 0, locations: [] };
	}

	// Batch fetch hours counts and photo counts for all locations
	const locationIds = allLocations.map((l) => l.id);

	if (locationIds.length === 0) {
		return { totalLocations: 0, averageScore: 0, excellent: 0, good: 0, fair: 0, poor: 0, locations: [] };
	}

	const [hoursCounts, photoCounts] = await Promise.all([
		db
			.select({ locationId: openingHours.locationId, count: count() })
			.from(openingHours)
			.where(and(eq(openingHours.type, 'regular'), inArray(openingHours.locationId, locationIds)))
			.groupBy(openingHours.locationId),
		db
			.select({ locationId: media.locationId, count: count() })
			.from(media)
			.where(
				and(
					eq(media.status, 'ready'),
					eq(media.type, 'photo'),
					inArray(media.locationId, locationIds as string[])
				)
			)
			.groupBy(media.locationId)
	]);

	const hoursMap = new Map(hoursCounts.map((r) => [r.locationId, Number(r.count)]));
	const photoMap = new Map(photoCounts.map((r) => [(r.locationId as string), Number(r.count)]));

	const scoredLocations = allLocations.map((location) => {
		const hoursCount = hoursMap.get(location.id) ?? 0;
		const photoCount = photoMap.get(location.id) ?? 0;

		const health = calculateLocationHealth(
			{
				name: location.name,
				streetAddress: location.streetAddress,
				city: location.city,
				state: location.state,
				postalCode: location.postalCode,
				phone: location.phone,
				website: location.website,
				description: location.description,
				categoryId: location.categoryId
			},
			hoursCount,
			photoCount
		);

		return { id: location.id, name: location.name, score: health.score, grade: health.grade };
	});

	const gradeCounts = { excellent: 0, good: 0, fair: 0, poor: 0 };
	for (const loc of scoredLocations) {
		gradeCounts[loc.grade]++;
	}

	const averageScore =
		scoredLocations.length > 0
			? Math.round(scoredLocations.reduce((sum, l) => sum + l.score, 0) / scoredLocations.length)
			: 0;

	return {
		totalLocations: scoredLocations.length,
		averageScore,
		...gradeCounts,
		locations: scoredLocations.sort((a, b) => a.score - b.score)
	};
}
