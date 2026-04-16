/**
 * Foursquare adapter (P2)
 *
 * API: Foursquare Places API v3
 * Auth: API key via `Authorization: fsq {API_KEY}` header
 *
 * Required env vars:
 *   FOURSQUARE_API_KEY — Places API key from Foursquare Developer Portal
 *
 * Capabilities:
 *   - fetchListing:    GET /places/{fsq_id} — place details
 *   - fetchReviews:    GET /places/{fsq_id}/tips — Foursquare tips as reviews
 *   - listLocations:   GET /places/search — search by name + lat/lng
 *
 * Limitations:
 *   Foursquare's Places API v3 is a consumer search API, not a business
 *   management API. Claiming/editing listings requires the Foursquare for
 *   Business portal. As a result, upsertLocation and deleteLocation are
 *   read-only stubs.
 *
 * Docs: https://docs.foursquare.com/developer/reference/places-api-overview
 *
 * Rate limits: 100k calls/month on free tier; 50 req/s.
 */

import type {
	PlatformAdapter,
	AdapterLocation,
	AdapterListedLocation,
	AdapterCredentials,
	AdapterReview,
	SyncResult,
	ReviewReplyResult
} from '../types.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const FSQ_API_BASE = 'https://api.foursquare.com/v3';

// ─── Adapter ──────────────────────────────────────────────────────────────────

export class FoursquareAdapter implements PlatformAdapter {
	platform = 'foursquare' as const;

	private readonly apiKey: string;

	constructor() {
		const key = process.env.FOURSQUARE_API_KEY;
		if (!key) {
			throw new Error('FOURSQUARE_API_KEY must be set');
		}
		this.apiKey = key;
	}

	// ─── Auth header ──────────────────────────────────────────────────────────────

	/** Build request headers, preferring a per-account key over the operator env-var. */
	private authHeaders(credentialsApiKey?: string): Record<string, string> {
		return {
			Accept: 'application/json',
			Authorization: `fsq ${credentialsApiKey ?? this.apiKey}`
		};
	}

	// ─── Read operations ─────────────────────────────────────────────────────────

	/**
	 * Fetch a place by its Foursquare FSQ ID.
	 */
	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		try {
			const resp = await fetch(
				`${FSQ_API_BASE}/places/${encodeURIComponent(externalId)}?fields=fsq_id,name,description,geocodes,location,tel,website,hours`,
				{ headers: this.authHeaders(credentials.apiKey) }
			);

			if (!resp.ok) return null;

			const data = await resp.json() as Record<string, unknown>;
			return this.fsqToLocation(data);
		} catch {
			return null;
		}
	}

	/**
	 * Fetch tips (user reviews / short text notes) for a place.
	 * Foursquare tips are not star-rated — only text body and author.
	 */
	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		try {
			const resp = await fetch(
				`${FSQ_API_BASE}/places/${encodeURIComponent(externalId)}/tips?limit=50&fields=id,text,agree_count,created_at,author`,
				{ headers: this.authHeaders(credentials.apiKey) }
			);

			if (!resp.ok) return [];

			const data = await resp.json() as Record<string, unknown>[];

			return data.map((tip) => {
				const author = tip.author as Record<string, string> | undefined;
				return {
					externalId: String(tip.id ?? ''),
					reviewerName: author?.name,
					reviewerPhotoUrl: author?.photo
						? (() => {
								const p = author.photo as unknown as Record<string, string>;
								return `${p.prefix}original${p.suffix}`;
							})()
						: undefined,
					rating: undefined, // Foursquare tips have no star rating
					body: tip.text as string | undefined,
					isVerified: false,
					reviewedAt: tip.created_at ? new Date((tip.created_at as number) * 1000) : undefined
				};
			});
		} catch {
			return [];
		}
	}

	/**
	 * Search Foursquare for venues matching the account's locations.
	 * Returns FSQ place data mapped to AdapterListedLocation.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		// Without specific search terms we can't enumerate. Return empty.
		// Callers should use searchPlaces() directly with location data.
		void credentials;
		return [];
	}

	// ─── Write operations (not supported — search API only) ──────────────────────

	async upsertLocation(
		_location: AdapterLocation,
		_credentials: AdapterCredentials
	): Promise<SyncResult> {
		return {
			success: false,
			error: 'Foursquare Places API v3 is a search API and does not support business listing writes. Manage listings via Foursquare for Business.'
		};
	}

	async deleteLocation(
		_externalId: string,
		_credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		return {
			success: false,
			error: 'Foursquare Places API v3 does not support listing deletion via API.'
		};
	}

	async replyToReview(
		_reviewExternalId: string,
		_replyText: string,
		_credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		return {
			success: false,
			error: 'Foursquare Places API v3 does not support tip replies via API.'
		};
	}

	// ─── OAuth stubs (no OAuth for Foursquare Places API v3) ─────────────────────

	getAuthorizationUrl(_params: { redirectUri: string; state: string }): string {
		throw new Error('Foursquare Places API v3 uses an API key, not OAuth.');
	}

	async exchangeCode(_params: { code: string; redirectUri: string }): Promise<never> {
		throw new Error('Foursquare Places API v3 uses an API key, not OAuth.');
	}

	async refreshAccessToken(_refreshToken: string): Promise<never> {
		throw new Error('Foursquare Places API v3 uses an API key, not OAuth.');
	}

	// ─── Search helper ────────────────────────────────────────────────────────────

	/**
	 * Search Foursquare for places matching the given name and coordinates.
	 */
	async searchPlaces(params: {
		query: string;
		latitude: number;
		longitude: number;
		radiusMeters?: number;
	}): Promise<Array<{ fsqId: string; name: string; address: string }>> {
		try {
			const url = new URL(`${FSQ_API_BASE}/places/search`);
			url.searchParams.set('query', params.query);
			url.searchParams.set('ll', `${params.latitude},${params.longitude}`);
			url.searchParams.set('radius', String(params.radiusMeters ?? 500));
			url.searchParams.set('limit', '5');
			url.searchParams.set('fields', 'fsq_id,name,location');

			const resp = await fetch(url.toString(), { headers: this.authHeaders() });
			if (!resp.ok) return [];

			const data = await resp.json() as { results?: Record<string, unknown>[] };
			const results = data.results ?? [];

			return results.map((r) => {
				const loc = r.location as Record<string, string> | undefined;
				return {
					fsqId: String(r.fsq_id ?? ''),
					name: (r.name as string) ?? '',
					address: loc?.formatted_address ?? ''
				};
			}).filter((r) => r.fsqId);
		} catch {
			return [];
		}
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────────

	private fsqToLocation(data: Record<string, unknown>): AdapterLocation {
		const loc = data.location as Record<string, unknown> | undefined;
		const geo = data.geocodes as
			| { main?: { latitude: number; longitude: number } }
			| undefined;

		// Build opening hours from FSQ structure
		// FSQ hours: { regular: [{day:1,open:"1000",close:"2100"}, ...] }
		const hoursRaw = data.hours as { regular?: Array<{ day: number; open: string; close: string }> } | undefined;
		const openingHours = hoursRaw?.regular?.map((h) => ({
			// FSQ day 1=Mon...7=Sun, we use 0=Sun..6=Sat
			dayOfWeek: h.day === 7 ? 0 : h.day,
			openTime: `${h.open.slice(0, 2)}:${h.open.slice(2)}`,
			closeTime: `${h.close.slice(0, 2)}:${h.close.slice(2)}`,
			isClosed: false,
			is24Hours: h.open === '0000' && h.close === '2400'
		}));

		return {
			id: '',
			name: (data.name as string) ?? '',
			description: (data.description as string) ?? null,
			streetAddress: (loc?.address as string) ?? null,
			addressLine2: null,
			city: (loc?.city as string) ?? null,
			state: (loc?.region as string) ?? null,
			postalCode: (loc?.postcode as string) ?? null,
			countryCode: (loc?.country as string) ?? 'US',
			latitude: geo?.main?.latitude ?? null,
			longitude: geo?.main?.longitude ?? null,
			phone: (data.tel as string) ?? null,
			website: (data.website as string) ?? null,
			timezone: 'UTC',
			isServiceAreaBusiness: false,
			openingHours
		};
	}
}

/** Singleton — lazy-instantiated. */
let _instance: FoursquareAdapter | null = null;
export function getFoursquareAdapter(): FoursquareAdapter {
	if (!_instance) _instance = new FoursquareAdapter();
	return _instance;
}
