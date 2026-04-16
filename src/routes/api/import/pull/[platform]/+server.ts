/**
 * POST /api/import/pull/[platform]
 *
 * Fetch existing listings from a connected platform and import them as
 * location records.
 *
 * Flow:
 * 1. Validate the platform slug and load the account's platform connection.
 * 2. Decrypt credentials and call adapter.listLocations().
 * 3. Run deduplication against existing locations.
 * 4. Insert new locations (skipping duplicates).
 * 5. Return summary + preview of what was imported.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { requireAuth } from '$lib/server/api/auth.js';
import {
	badRequest,
	notFound,
	internalError
} from '$lib/server/api/errors.js';
import { parseBody } from '$lib/server/api/validate.js';
import { db } from '$lib/server/db.js';
import { importJobs, locations, platformConnections } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { getAdapter } from '$lib/server/adapters/registry.js';
import { decryptToken } from '$lib/server/crypto.js';
import { checkDuplicates } from '$lib/server/import/deduplication.js';
import type { AdapterCredentials } from '$lib/server/adapters/types.js';

const VALID_PLATFORMS = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'] as const;
type SupportedPlatform = (typeof VALID_PLATFORMS)[number];

const PullImportSchema = z.object({
	skipDuplicates: z.boolean().optional().default(true)
});

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	const { platform } = event.params as { platform: string };

	if (!VALID_PLATFORMS.includes(platform as SupportedPlatform)) {
		throw badRequest(`Unknown platform: ${platform}`);
	}

	const body = await parseBody(event.request, PullImportSchema);

	// Load the active platform connection for this account
	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, user.accountId),
				eq(platformConnections.platform, platform as SupportedPlatform),
				eq(platformConnections.status, 'active')
			)
		)
		.limit(1);

	if (!connection) {
		throw notFound(`No active ${platform} connection`);
	}

	// Resolve adapter
	let adapter;
	try {
		adapter = getAdapter(platform);
	} catch {
		throw badRequest(`No adapter registered for platform: ${platform}`);
	}

	if (typeof adapter.listLocations !== 'function') {
		throw badRequest(`Platform ${platform} does not support listing locations`);
	}

	// Decrypt credentials
	if (!process.env.ENCRYPTION_KEY) throw internalError();

	const credentials: AdapterCredentials = {
		externalAccountId: connection.externalAccountId
	};

	if (connection.accessTokenEncrypted) {
		try {
			credentials.accessToken = await decryptToken(connection.accessTokenEncrypted);
		} catch {
			throw internalError();
		}
	}
	if (connection.refreshTokenEncrypted) {
		try {
			credentials.refreshToken = await decryptToken(connection.refreshTokenEncrypted);
		} catch {
			// non-fatal
		}
	}
	if (connection.apiKeyEncrypted) {
		try {
			credentials.apiKey = await decryptToken(connection.apiKeyEncrypted);
		} catch {
			// non-fatal — adapter will return empty list if no usable credential
		}
	}

	// Fetch listings from platform
	let listedLocations;
	try {
		listedLocations = await adapter.listLocations!(credentials);
	} catch (err) {
		console.error(`[POST /api/import/pull/${platform}] listLocations error:`, err);
		throw internalError();
	}

	if (listedLocations.length === 0) {
		return json({
			data: {
				platform,
				totalFetched: 0,
				importedRows: 0,
				skippedRows: 0,
				locations: []
			}
		});
	}

	// Load existing locations for dedup
	let existingLocations: Array<{ id: string; name: string; streetAddress: string | null; city: string | null; postalCode: string | null; phone: string | null }> = [];
	if (body.skipDuplicates) {
		existingLocations = await db
			.select({
				id: locations.id,
				name: locations.name,
				streetAddress: locations.streetAddress,
				city: locations.city,
				postalCode: locations.postalCode,
				phone: locations.phone
			})
			.from(locations)
			.where(eq(locations.accountId, user.accountId));
	}

	const dupChecks = checkDuplicates(
		listedLocations.map((l) => ({
			name: l.name,
			streetAddress: l.streetAddress ?? undefined,
			city: l.city ?? undefined,
			postalCode: l.postalCode ?? undefined,
			phone: l.phone ?? undefined,
			countryCode: l.countryCode ?? 'US',
			timezone: l.timezone ?? 'America/New_York',
			isServiceAreaBusiness: l.isServiceAreaBusiness,
			status: 'draft' as const
		})),
		existingLocations
	);

	const toInsert = listedLocations.filter(
		(_, i) => !body.skipDuplicates || !dupChecks[i].duplicateOfId
	);
	const skippedCount = listedLocations.length - toInsert.length;

	let insertedLocations: Array<{ id: string }> = [];
	if (toInsert.length > 0) {
		insertedLocations = await db
			.insert(locations)
			.values(
				toInsert.map((loc) => ({
					accountId: user.accountId,
					name: loc.name,
					description: loc.description,
					streetAddress: loc.streetAddress,
					city: loc.city,
					state: loc.state,
					postalCode: loc.postalCode,
					countryCode: loc.countryCode ?? 'US',
					latitude: loc.latitude,
					longitude: loc.longitude,
					phone: loc.phone,
					website: loc.website,
					timezone: loc.timezone ?? 'America/New_York',
					isServiceAreaBusiness: loc.isServiceAreaBusiness,
					serviceAreaDescription: loc.serviceAreaDescription,
					googlePlaceId: platform === 'google' ? loc.googlePlaceId : null,
					status: 'draft' as const
				}))
			)
			.returning({ id: locations.id });
	}

	// Log import job record
	await db.insert(importJobs).values({
		accountId: user.accountId,
		userId: user.id,
		type: 'platform_pull',
		platform: platform as SupportedPlatform,
		status: 'done',
		totalRows: listedLocations.length,
		importedRows: insertedLocations.length,
		skippedRows: skippedCount,
		failedRows: 0,
		completedAt: new Date()
	});

	return json({
		data: {
			platform,
			totalFetched: listedLocations.length,
			importedRows: insertedLocations.length,
			skippedRows: skippedCount,
			locations: insertedLocations.map((l) => l.id)
		}
	});
}
