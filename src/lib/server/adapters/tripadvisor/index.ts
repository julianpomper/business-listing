/**
 * TripAdvisor adapter (P2 — read-only)
 *
 * API: TripAdvisor Content API v3
 * Auth: API key via `key` query parameter
 *
 * Required env vars:
 *   TRIPADVISOR_API_KEY — Content API key from TripAdvisor Developer Portal
 *
 * Capabilities:
 *   - fetchListing:    GET /location/{id}/details — full place details
 *   - fetchReviews:    GET /location/{id}/reviews — up to 5 reviews per page
 *   - listLocations:   GET /location/search — search by name + address
 *
 * Not supported (TripAdvisor does not offer write APIs for business listings):
 *   - upsertLocation, deleteLocation, replyToReview, exchangeCode, refreshAccessToken
 *
 * Docs: https://tripadvisor-content-api.readme.io/reference/overview
 *
 * Rate limits: 5000 calls/month on free tier; 50 req/s.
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

const TA_API_BASE = 'https://api.content.tripadvisor.com/api/v1';

// ─── Adapter ──────────────────────────────────────────────────────────────────

export class TripAdvisorAdapter implements PlatformAdapter {
	platform = 'tripadvisor' as const;

	private readonly apiKey: string;

	constructor() {
		const key = process.env.TRIPADVISOR_API_KEY;
		if (!key) {
			throw new Error('TRIPADVISOR_API_KEY must be set');
		}
		this.apiKey = key;
	}

	// ─── Read operations ─────────────────────────────────────────────────────────

	/**
	 * Fetch full place details from TripAdvisor.
	 * The externalId here is a TripAdvisor location ID (numeric string).
	 */
	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		try {
			const url = new URL(`${TA_API_BASE}/location/${encodeURIComponent(externalId)}/details`);
			// Prefer per-account key passed via credentials; fall back to operator env-var.
			// Note: TripAdvisor requires the key as a query param — ensure log middleware
			// redacts the `key` parameter to avoid leaking it in server access logs.
			url.searchParams.set('key', credentials.apiKey ?? this.apiKey);
			url.searchParams.set('language', 'en');

			const resp = await fetch(url.toString(), {
				headers: { Accept: 'application/json' }
			});

			if (!resp.ok) return null;

			const data = await resp.json() as Record<string, unknown>;
			return this.taToLocation(data);
		} catch {
			return null;
		}
	}

	/**
	 * Fetch reviews from TripAdvisor (read-only; up to 5 per page, max 1 page).
	 */
	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		try {
			const url = new URL(`${TA_API_BASE}/location/${encodeURIComponent(externalId)}/reviews`);
			url.searchParams.set('key', credentials.apiKey ?? this.apiKey);
			url.searchParams.set('language', 'en');

			const resp = await fetch(url.toString(), {
				headers: { Accept: 'application/json' }
			});

			if (!resp.ok) return [];

			const data = await resp.json() as { data?: Record<string, unknown>[] };
			const reviews = data.data ?? [];

			return reviews.map((r) => ({
				externalId: String(r.id ?? `ta_${externalId}_${r.published_date}`),
				reviewerName: (r.user as Record<string, string> | undefined)?.username,
				rating: typeof r.rating === 'number' ? r.rating : undefined,
				body: r.text as string | undefined,
				language: r.lang as string | undefined,
				isVerified: false,
				reviewedAt: r.published_date ? new Date(r.published_date as string) : undefined
			}));
		} catch {
			return [];
		}
	}

	/**
	 * Search TripAdvisor for locations matching the given location data.
	 * Returns a list for the import flow.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		// TripAdvisor search requires either a query string or lat/lng.
		// Without specific location data in credentials, we can't search.
		// Callers should use the search endpoint directly with a location.
		void credentials;
		return [];
	}

	// ─── Write operations (not supported) ────────────────────────────────────────

	async upsertLocation(
		_location: AdapterLocation,
		_credentials: AdapterCredentials
	): Promise<SyncResult> {
		return {
			success: false,
			error: 'TripAdvisor does not offer a business listing write API. Listings are managed by TripAdvisor editorial.'
		};
	}

	async deleteLocation(
		_externalId: string,
		_credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		return {
			success: false,
			error: 'TripAdvisor does not support listing deletion via API.'
		};
	}

	async replyToReview(
		_reviewExternalId: string,
		_replyText: string,
		_credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		return {
			success: false,
			error: 'TripAdvisor does not support review replies via the Content API.'
		};
	}

	// ─── OAuth stubs (no OAuth for TripAdvisor Content API) ──────────────────────

	getAuthorizationUrl(_params: { redirectUri: string; state: string }): string {
		throw new Error('TripAdvisor Content API uses an API key, not OAuth.');
	}

	async exchangeCode(_params: { code: string; redirectUri: string }): Promise<never> {
		throw new Error('TripAdvisor Content API uses an API key, not OAuth.');
	}

	async refreshAccessToken(_refreshToken: string): Promise<never> {
		throw new Error('TripAdvisor Content API uses an API key, not OAuth.');
	}

	// ─── Search helper ────────────────────────────────────────────────────────────

	/**
	 * Search TripAdvisor for a location by name + address string.
	 * Returns matched location IDs that callers can pass to fetchListing.
	 */
	async searchLocations(params: {
		query: string;
		address?: string;
		latitude?: number;
		longitude?: number;
	}): Promise<Array<{ locationId: string; name: string; address: string }>> {
		try {
			const url = new URL(`${TA_API_BASE}/location/search`);
			url.searchParams.set('key', this.apiKey);
			url.searchParams.set('searchQuery', params.query);
			url.searchParams.set('language', 'en');
			if (params.address) url.searchParams.set('address', params.address);
			if (params.latitude != null && params.longitude != null) {
				url.searchParams.set('latLong', `${params.latitude},${params.longitude}`);
			}

			const resp = await fetch(url.toString(), {
				headers: { Accept: 'application/json' }
			});

			if (!resp.ok) return [];

			const data = await resp.json() as { data?: Record<string, unknown>[] };
			const results = data.data ?? [];

			return results.map((r) => ({
				locationId: String(r.location_id ?? ''),
				name: (r.name as string) ?? '',
				address: (r.address_obj as Record<string, string> | undefined)?.address_string ?? ''
			})).filter((r) => r.locationId);
		} catch {
			return [];
		}
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────────

	private taToLocation(data: Record<string, unknown>): AdapterLocation {
		const addr = data.address_obj as Record<string, string> | undefined;
		const geo = data.latitude != null && data.longitude != null;

		return {
			id: '',
			name: (data.name as string) ?? '',
			description: (data.description as string) ?? null,
			streetAddress: addr?.address1 ?? null,
			addressLine2: addr?.address2 ?? null,
			city: addr?.city ?? null,
			state: addr?.state ?? null,
			postalCode: addr?.postalcode ?? null,
			countryCode: addr?.country ?? 'US',
			latitude: geo ? Number(data.latitude) : null,
			longitude: geo ? Number(data.longitude) : null,
			phone: (data.phone as string) ?? null,
			website: (data.website as string) ?? null,
			timezone: (data.timezone as string) ?? 'UTC',
			isServiceAreaBusiness: false
		};
	}
}

/** Singleton — lazy-instantiated. */
let _instance: TripAdvisorAdapter | null = null;
export function getTripAdvisorAdapter(): TripAdvisorAdapter {
	if (!_instance) _instance = new TripAdvisorAdapter();
	return _instance;
}
