/**
 * Duplicate listing detection service.
 *
 * Uses a two-stage approach:
 *   1. Platform adapter (optional searchDuplicates): ask the platform directly.
 *   2. Fuzzy in-process fallback: score candidates from listLocations() using
 *      a weighted bigram similarity on name + address strings.
 *
 * All detected duplicates are upserted into duplicate_listings, avoiding
 * re-alerting on already-known entries.
 */

import { db } from '$lib/server/db.js';
import {
	duplicateListings,
	locations,
	platformListings,
	platformConnections
} from '$lib/server/db/schema/index.js';
import { eq, and, inArray } from 'drizzle-orm';
import { getAdapter } from '$lib/server/adapters/registry.js';
import { decryptToken } from '$lib/server/crypto.js';
import type {
	AdapterCredentials,
	AdapterLocation,
	DuplicateCandidate,
	Platform
} from '$lib/server/adapters/types.js';

// ─── Fuzzy similarity ─────────────────────────────────────────────────────────

/**
 * Build a set of bigrams from a normalised string.
 * "abc" → {ab, bc}
 */
function bigrams(str: string): Set<string> {
	const s = str.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
	const result = new Set<string>();
	for (let i = 0; i < s.length - 1; i++) {
		result.add(s.slice(i, i + 2));
	}
	return result;
}

/** Sørensen–Dice coefficient for two bigram sets, range [0, 1] */
function dice(a: Set<string>, b: Set<string>): number {
	if (a.size === 0 && b.size === 0) return 1;
	if (a.size === 0 || b.size === 0) return 0;
	let intersection = 0;
	for (const bg of a) {
		if (b.has(bg)) intersection++;
	}
	return (2 * intersection) / (a.size + b.size);
}

/**
 * Combined similarity score for a candidate.
 * 60% weight on name similarity, 40% on address similarity.
 */
export function computeSimilarity(
	canonicalName: string,
	canonicalAddress: string,
	candidateName: string,
	candidateAddress: string
): number {
	const nameSim = dice(bigrams(canonicalName), bigrams(candidateName));
	const addrSim = dice(bigrams(canonicalAddress), bigrams(candidateAddress));
	return nameSim * 0.6 + addrSim * 0.4;
}

// ─── URL sanitization ─────────────────────────────────────────────────────────

/**
 * Sanitize a candidate listing URL to http/https only.
 * Returns null for any other scheme (e.g. javascript:, data:) to prevent stored XSS.
 */
function sanitizeListingUrl(url: string | null | undefined): string | null {
	if (!url) return null;
	try {
		const parsed = new URL(url);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return url;
	} catch {
		// Malformed URL — discard
	}
	return null;
}

// ─── Core detection logic ─────────────────────────────────────────────────────

export const SIMILARITY_THRESHOLD = 0.65;

interface DetectionResult {
	inserted: number;
	skipped: number;
	candidates: DuplicateCandidate[];
}

/**
 * Run duplicate detection for one location on one platform.
 *
 * Steps:
 *   1. Load location + platform listing (canonical external ID)
 *   2. Resolve platform adapter + credentials
 *   3. Get candidates via adapter.searchDuplicates() or adapter.listLocations()
 *   4. Score each candidate; filter above threshold; exclude canonical
 *   5. Upsert into duplicate_listings (ON CONFLICT DO NOTHING for existing)
 */
export async function detectDuplicates(
	locationId: string,
	platform: Platform
): Promise<DetectionResult> {
	// 1. Load location
	const [location] = await db.select().from(locations).where(eq(locations.id, locationId)).limit(1);
	if (!location) throw new Error(`Location ${locationId} not found`);

	// 2. Load canonical platform listing
	const [canonicalListing] = await db
		.select()
		.from(platformListings)
		.where(and(eq(platformListings.locationId, locationId), eq(platformListings.platform, platform)))
		.limit(1);

	const canonicalExternalId = canonicalListing?.externalId ?? null;

	// 3. Load connection + credentials
	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, location.accountId),
				eq(platformConnections.platform, platform),
				eq(platformConnections.isActive, true)
			)
		)
		.limit(1);

	if (!connection) {
		return { inserted: 0, skipped: 0, candidates: [] };
	}

	if (!process.env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY env var not set');

	const credentials: AdapterCredentials = {
		externalAccountId: connection.externalAccountId ?? undefined
	};
	if (connection.accessTokenEncrypted) {
		credentials.accessToken = await decryptToken(connection.accessTokenEncrypted);
	}
	if (connection.refreshTokenEncrypted) {
		credentials.refreshToken = await decryptToken(connection.refreshTokenEncrypted);
	}
	if (connection.apiKeyEncrypted) {
		credentials.apiKey = await decryptToken(connection.apiKeyEncrypted);
	}

	const adapter = getAdapter(platform);
	const adapterLocation: AdapterLocation = {
		id: location.id,
		name: location.name,
		streetAddress: location.streetAddress,
		city: location.city,
		state: location.state,
		postalCode: location.postalCode,
		countryCode: location.countryCode,
		latitude: location.latitude,
		longitude: location.longitude,
		timezone: location.timezone,
		isServiceAreaBusiness: false,
		googlePlaceId: location.googlePlaceId ?? null
	};

	// 4. Get candidates
	let candidates: DuplicateCandidate[] = [];

	if (adapter.searchDuplicates) {
		candidates = await adapter.searchDuplicates(adapterLocation, canonicalExternalId, credentials);
	} else if (adapter.listLocations) {
		const all = await adapter.listLocations(credentials);
		const canonicalAddress = [
			location.streetAddress,
			location.city,
			location.state,
			location.postalCode
		]
			.filter(Boolean)
			.join(' ');

		for (const listed of all) {
			if (listed.externalId === canonicalExternalId) continue;
			const listedAddress = [listed.streetAddress, listed.city, listed.state, listed.postalCode]
				.filter(Boolean)
				.join(' ');
			const score = computeSimilarity(location.name, canonicalAddress, listed.name, listedAddress);
			if (score >= SIMILARITY_THRESHOLD) {
				candidates.push({
					externalId: listed.externalId,
					name: listed.name,
					address: listedAddress || undefined
				});
			}
		}
	}

	// 5. Filter out canonical + compute scores, then upsert
	const canonicalAddress = [location.streetAddress, location.city, location.state, location.postalCode]
		.filter(Boolean)
		.join(' ');

	let inserted = 0;
	let skipped = 0;

	for (const candidate of candidates) {
		if (candidate.externalId === canonicalExternalId) {
			skipped++;
			continue;
		}
		const similarityScore = computeSimilarity(
			location.name,
			canonicalAddress,
			candidate.name,
			candidate.address ?? ''
		);
		if (similarityScore < SIMILARITY_THRESHOLD) {
			skipped++;
			continue;
		}

		try {
			await db
				.insert(duplicateListings)
				.values({
					locationId,
					accountId: location.accountId,
					platform,
					duplicateExternalId: candidate.externalId,
					duplicateName: candidate.name ?? null,
					duplicateAddress: candidate.address ?? null,
					duplicateUrl: sanitizeListingUrl(candidate.listingUrl),
					similarityScore,
					metadata: candidate.metadata ? JSON.stringify(candidate.metadata) : null,
					status: 'detected'
				})
				.onConflictDoNothing();
			inserted++;
		} catch {
			skipped++;
		}
	}

	return { inserted, skipped, candidates };
}

// ─── Suppression ──────────────────────────────────────────────────────────────

/**
 * Attempt to suppress a duplicate listing on the platform.
 * Updates the duplicate_listings row status accordingly.
 */
export async function suppressDuplicate(duplicateId: string): Promise<void> {
	const [dup] = await db
		.select()
		.from(duplicateListings)
		.where(eq(duplicateListings.id, duplicateId))
		.limit(1);

	if (!dup) throw new Error(`Duplicate listing ${duplicateId} not found`);
	if (!['detected', 'confirmed', 'error'].includes(dup.status)) {
		throw new Error(`Duplicate is already in terminal state: ${dup.status}`);
	}

	// Load canonical listing external ID
	const [canonical] = await db
		.select()
		.from(platformListings)
		.where(
			and(
				eq(platformListings.locationId, dup.locationId),
				eq(platformListings.platform, dup.platform)
			)
		)
		.limit(1);

	if (!canonical?.externalId) {
		await db
			.update(duplicateListings)
			.set({ status: 'error', errorMessage: 'No canonical external ID on record', updatedAt: new Date() })
			.where(eq(duplicateListings.id, duplicateId));
		return;
	}

	// Load connection
	const [location] = await db
		.select()
		.from(locations)
		.where(eq(locations.id, dup.locationId))
		.limit(1);

	const [connection] = await db
		.select()
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, dup.accountId),
				eq(platformConnections.platform, dup.platform),
				eq(platformConnections.isActive, true)
			)
		)
		.limit(1);

	if (!connection) {
		await db
			.update(duplicateListings)
			.set({ status: 'error', errorMessage: 'No active platform connection', updatedAt: new Date() })
			.where(eq(duplicateListings.id, duplicateId));
		return;
	}

	if (!process.env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY env var not set');

	const credentials: AdapterCredentials = {
		externalAccountId: connection.externalAccountId ?? undefined
	};
	if (connection.accessTokenEncrypted) {
		credentials.accessToken = await decryptToken(connection.accessTokenEncrypted);
	}
	if (connection.refreshTokenEncrypted) {
		credentials.refreshToken = await decryptToken(connection.refreshTokenEncrypted);
	}

	const adapter = getAdapter(dup.platform as Platform);

	if (!adapter.suppressDuplicate) {
		// Platform doesn't support auto-suppression — mark as confirmed for manual handling
		await db
			.update(duplicateListings)
			.set({
				status: 'confirmed',
				errorMessage: 'Platform does not support automated suppression — manual action required',
				updatedAt: new Date()
			})
			.where(eq(duplicateListings.id, duplicateId));
		return;
	}

	const result = await adapter.suppressDuplicate(
		dup.duplicateExternalId,
		canonical.externalId,
		credentials
	);

	if (result.success) {
		await db
			.update(duplicateListings)
			.set({ status: 'suppressed', resolvedAt: new Date(), updatedAt: new Date() })
			.where(eq(duplicateListings.id, duplicateId));
	} else {
		await db
			.update(duplicateListings)
			.set({ status: 'error', errorMessage: result.error ?? 'Suppression failed', updatedAt: new Date() })
			.where(eq(duplicateListings.id, duplicateId));
	}
}
