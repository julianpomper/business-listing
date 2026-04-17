/**
 * GET /api/locations/[id]/validate
 *
 * Returns per-platform validation results for a location.
 * Used by the location detail page to surface field-level warnings
 * and by the sync status dashboard to show validation issues.
 *
 * Optional query params:
 *   ?platforms=google,facebook  — limit to specific platforms (comma-separated)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, openingHours } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';
import {
	validateAllPlatforms,
	type ValidatableLocation
} from '$lib/server/adapters/validation.js';
import type { Platform } from '$lib/server/adapters/types.js';

const ALL_PLATFORMS: Platform[] = [
	'google',
	'facebook',
	'apple',
	'bing',
	'yelp',
	'tripadvisor',
	'foursquare'
];

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	// Optional platform filter
	const platformsParam = event.url.searchParams.get('platforms');
	let platforms: Platform[] = ALL_PLATFORMS;
	if (platformsParam) {
		const requested = platformsParam.split(',').map((p) => p.trim().toLowerCase()) as Platform[];
		platforms = requested.filter((p) => ALL_PLATFORMS.includes(p));
		if (platforms.length === 0) platforms = ALL_PLATFORMS;
	}

	try {
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, id), eq(locations.accountId, user.accountId)))
			.limit(1);

		if (!location) throw notFound('Location');

		// Fetch opening hours for completeness context
		const hours = await db
			.select()
			.from(openingHours)
			.where(eq(openingHours.locationId, id));

		const validatable: ValidatableLocation = {
			name: location.name,
			description: location.description,
			streetAddress: location.streetAddress,
			addressLine2: location.addressLine2,
			city: location.city,
			state: location.state,
			postalCode: location.postalCode,
			countryCode: location.countryCode,
			phone: location.phone,
			website: location.website,
			email: location.email,
			timezone: location.timezone,
			isServiceAreaBusiness: location.isServiceAreaBusiness,
			categoryGoogleId: location.googlePlaceId ?? null,
			latitude: location.latitude,
			longitude: location.longitude
		};

		const report = validateAllPlatforms(validatable, platforms);

		// Compute a simple readiness score: % of platforms that can sync
		const syncable = report.platforms.filter((p) => p.canSync).length;
		const readinessScore =
			report.platforms.length > 0
				? Math.round((syncable / report.platforms.length) * 100)
				: 100;

		return json({
			data: {
				locationId: id,
				readinessScore,
				overallCanSync: report.overallCanSync,
				platforms: report.platforms,
				autoFormatted: report.autoFormatted,
				openingHoursCount: hours.length
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/validate]', err);
		throw internalError();
	}
}
