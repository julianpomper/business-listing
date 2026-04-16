/**
 * Yelp adapter (P1)
 *
 * API: Yelp Fusion API v3
 * Auth: OAuth 2.0 (Authorization Code flow)
 *
 * Required env vars:
 *   YELP_CLIENT_ID     — Yelp app client ID
 *   YELP_CLIENT_SECRET — Yelp app client secret
 *
 * Capabilities & limitations:
 *   - fetchListing:    Full read via GET /v3/businesses/{id}
 *   - fetchReviews:    Up to 20 reviews via GET /v3/businesses/{id}/reviews
 *   - replyToReview:   POST /v3/businesses/{id}/reviews/{reviewId}/response
 *   - upsertLocation:  Limited write — Yelp allows updating hours, phone, and
 *                      attributes via PUT /v3/businesses/{id}. Name, address,
 *                      and categories are read-only by policy.
 *   - deleteLocation:  Not supported — returns success with a warning. Business
 *                      owners must close or remove the listing via the Yelp for
 *                      Business portal.
 *   - listLocations:   GET /v3/businesses/self/managed — lists all businesses
 *                      managed by the authenticated account.
 *
 * Docs: https://docs.developer.yelp.com/docs/fusion-intro
 */

import type {
	PlatformAdapter,
	AdapterLocation,
	AdapterListedLocation,
	AdapterCredentials,
	AdapterReview,
	OAuthTokens,
	SyncResult,
	ReviewReplyResult
} from '../types.js';

// ─── API constants ────────────────────────────────────────────────────────────

const YELP_API_BASE = 'https://api.yelp.com/v3';
const YELP_AUTH_URL = 'https://www.yelp.com/oauth2/authorize';
const YELP_TOKEN_URL = 'https://api.yelp.com/oauth2/token';

/** Scopes needed for business owner features */
const YELP_SCOPES = 'r_business_admin w_business_admin r_reviews w_reviews';

/** Day-of-week index (0=Mon, 6=Sun) as used by Yelp hours.open[].day */
const YELP_DAY_TO_DOW: Record<number, number> = {
	0: 1, // Yelp Monday → DOW 1
	1: 2,
	2: 3,
	3: 4,
	4: 5,
	5: 6,
	6: 0 // Yelp Sunday → DOW 0
};

const DOW_TO_YELP_DAY: Record<number, number> = {
	0: 6, // DOW Sunday → Yelp 6
	1: 0, // DOW Monday → Yelp 0
	2: 1,
	3: 2,
	4: 3,
	5: 4,
	6: 5 // DOW Saturday → Yelp 5
};

// ─── Adapter ──────────────────────────────────────────────────────────────────

export class YelpAdapter implements PlatformAdapter {
	platform = 'yelp' as const;

	// OAuth credentials — only needed if the Authorization Code flow is used.
	// Yelp is currently connected as an API-key platform; these are optional.
	private readonly clientId: string | null;
	private readonly clientSecret: string | null;

	constructor() {
		this.clientId = process.env.YELP_CLIENT_ID ?? null;
		this.clientSecret = process.env.YELP_CLIENT_SECRET ?? null;
	}

	/**
	 * Return the bearer token for a Yelp API call.
	 *
	 * Yelp connections are stored as API keys (`credentials.apiKey`). OAuth-derived
	 * access tokens are also accepted here for future OAuth flow support.
	 */
	private bearerToken(credentials: AdapterCredentials): string | undefined {
		return credentials.accessToken ?? credentials.apiKey ?? undefined;
	}

	// ─── OAuth ────────────────────────────────────────────────────────────────
	//
	// NOTE: Yelp is currently wired as an API-key platform (see API_KEY_PLATFORMS
	// in connections/+page.server.ts). The Authorization Code flow below is
	// implemented for completeness but requires a /api/connect/yelp initiation
	// route and a /api/connect/yelp/callback route with verifyOAuthState() before
	// it can be used. Do not add a callback route without CSRF state validation.

	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		if (!this.clientId) throw new Error('YELP_CLIENT_ID is required for OAuth flow');
		const params = new URLSearchParams({
			response_type: 'code',
			client_id: this.clientId,
			redirect_uri: redirectUri,
			scope: YELP_SCOPES,
			state
		});
		return `${YELP_AUTH_URL}?${params}`;
	}

	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		if (!this.clientId || !this.clientSecret) {
			throw new Error('YELP_CLIENT_ID and YELP_CLIENT_SECRET are required for OAuth flow');
		}

		const resp = await fetch(YELP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				code,
				redirect_uri: redirectUri,
				client_id: this.clientId,
				client_secret: this.clientSecret
			})
		});

		if (!resp.ok) {
			// Log the full error server-side; do not surface raw API response to callers.
			const err = await resp.text();
			console.error('[Yelp] token exchange failed:', resp.status, err);
			throw new Error(`Yelp token exchange failed: ${resp.status}`);
		}

		const data = await resp.json();

		// Fetch the account name after getting the token
		let externalAccountId: string | undefined;
		let externalAccountName: string | undefined;
		try {
			const meResp = await fetch(`${YELP_API_BASE}/businesses/self`, {
				headers: { Authorization: `Bearer ${data.access_token}` }
			});
			if (meResp.ok) {
				const me = await meResp.json();
				externalAccountId = me.id as string | undefined;
				externalAccountName = me.name as string | undefined;
			}
		} catch {
			// Non-fatal
		}

		return {
			accessToken: data.access_token as string,
			refreshToken: data.refresh_token as string | undefined,
			expiresAt: data.expires_in
				? new Date(Date.now() + (data.expires_in as number) * 1000)
				: undefined,
			scopes: YELP_SCOPES,
			externalAccountId,
			externalAccountName
		};
	}

	async refreshAccessToken(
		refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		if (!this.clientId || !this.clientSecret) {
			throw new Error('YELP_CLIENT_ID and YELP_CLIENT_SECRET are required for OAuth flow');
		}

		const resp = await fetch(YELP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'refresh_token',
				refresh_token: refreshToken,
				client_id: this.clientId,
				client_secret: this.clientSecret
			})
		});

		if (!resp.ok) {
			// Log the full error server-side; do not surface raw API response to callers.
			const err = await resp.text();
			console.error('[Yelp] token refresh failed:', resp.status, err);
			throw new Error(`Yelp token refresh failed: ${resp.status}`);
		}

		const data = await resp.json();
		return {
			accessToken: data.access_token as string,
			expiresAt: data.expires_in
				? new Date(Date.now() + (data.expires_in as number) * 1000)
				: undefined
		};
	}

	// ─── Sync ─────────────────────────────────────────────────────────────────

	/**
	 * Update a Yelp business listing.
	 *
	 * Yelp allows updating: hours, phone, website, and special hours.
	 * Name, address, and categories are NOT updateable via the API —
	 * those require manual submission through the Yelp for Business portal.
	 */
	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		const token = this.bearerToken(credentials);
		if (!token) return { success: false, error: 'Missing Yelp credential' };

		const businessId = credentials.externalAccountId ?? null;
		if (!businessId) {
			return {
				success: false,
				error: 'Yelp business ID required (externalAccountId). Claim your business on Yelp first.'
			};
		}

		const payload = this.locationToYelp(location);

		try {
			const resp = await fetch(`${YELP_API_BASE}/businesses/${encodeURIComponent(businessId)}`, {
				method: 'PUT',
				headers: this.jsonHeaders(token),
				body: JSON.stringify(payload)
			});

			if (!resp.ok) {
				// Log full error server-side; return a sanitised message to callers.
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				console.error('[Yelp] upsertLocation failed:', resp.status, err);
				if (resp.status === 429) {
					return { success: false, error: 'Yelp rate limit exceeded. Retry after a delay.' };
				}
				return { success: false, error: `Yelp update failed (HTTP ${resp.status})` };
			}

			const updated = await resp.json();
			const id = (updated.id as string) ?? businessId;

			return {
				success: true,
				externalId: id,
				listingUrl: (updated.url as string) ?? `https://www.yelp.com/biz/${id}`,
				platformMetadata: { businessId: id }
			};
		} catch (err) {
			return { success: false, error: 'Yelp adapter error: network or parse failure' };
		}
	}

	/**
	 * Yelp does not support deleting business listings via the API.
	 * Owners must manage closures through the Yelp for Business portal.
	 */
	async deleteLocation(
		_externalId: string,
		_credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		return {
			success: false,
			error:
				'Yelp does not support deleting or closing listings via the API. ' +
				'Manage business status at https://biz.yelp.com'
		};
	}

	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		const token = this.bearerToken(credentials);
		if (!token) return null;

		try {
			const resp = await fetch(
				`${YELP_API_BASE}/businesses/${encodeURIComponent(externalId)}`,
				{ headers: { Authorization: `Bearer ${token}` } }
			);

			if (!resp.ok) return null;

			const data = await resp.json();
			return this.yelpToLocation(data);
		} catch {
			return null;
		}
	}

	// ─── Reviews ─────────────────────────────────────────────────────────────

	/**
	 * Fetch reviews for a business.
	 * Yelp returns up to 20 reviews per request (pagination not available in all tiers).
	 */
	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		const token = this.bearerToken(credentials);
		if (!token) return [];

		try {
			const params = new URLSearchParams({ limit: '20', sort_by: 'yelp_sort' });
			const resp = await fetch(
				`${YELP_API_BASE}/businesses/${encodeURIComponent(externalId)}/reviews?${params}`,
				{ headers: { Authorization: `Bearer ${token}` } }
			);

			if (!resp.ok) return [];

			const data = await resp.json();
			const reviews = (data.reviews ?? []) as Record<string, unknown>[];

			return reviews.map((r) => {
				const user = r.user as Record<string, unknown> | undefined;
				return {
					externalId: (r.id as string) ?? `${externalId}_${r.time_created}`,
					reviewerName: (user?.name as string) ?? undefined,
					reviewerPhotoUrl: (user?.image_url as string) ?? undefined,
					rating: typeof r.rating === 'number' ? r.rating : undefined,
					body: (r.text as string) ?? undefined,
					isVerified: false,
					reviewedAt: r.time_created ? new Date(r.time_created as string) : undefined
				};
			});
		} catch {
			return [];
		}
	}

	async replyToReview(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		const token = this.bearerToken(credentials);
		if (!token) return { success: false, error: 'Missing Yelp credential' };
		const { externalAccountId } = credentials;
		if (!externalAccountId) {
			return { success: false, error: 'Yelp business ID required (externalAccountId)' };
		}

		try {
			const resp = await fetch(
				`${YELP_API_BASE}/businesses/${encodeURIComponent(externalAccountId)}/reviews/${encodeURIComponent(reviewExternalId)}/response`,
				{
					method: 'POST',
					headers: this.jsonHeaders(token),
					body: JSON.stringify({ text: replyText })
				}
			);

			if (!resp.ok) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				console.error('[Yelp] replyToReview failed:', resp.status, err);
				return { success: false, error: `Yelp review reply failed (HTTP ${resp.status})` };
			}

			return { success: true };
		} catch (err) {
			console.error('[Yelp] replyToReview exception:', err);
			return { success: false, error: 'Yelp review reply failed: network or parse error' };
		}
	}

	async updateReply(
		reviewExternalId: string,
		replyText: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		const token = this.bearerToken(credentials);
		if (!token) return { success: false, error: 'Missing Yelp credential' };
		const { externalAccountId } = credentials;
		if (!externalAccountId) {
			return { success: false, error: 'Yelp business ID required (externalAccountId)' };
		}

		try {
			const resp = await fetch(
				`${YELP_API_BASE}/businesses/${encodeURIComponent(externalAccountId)}/reviews/${encodeURIComponent(reviewExternalId)}/response`,
				{
					method: 'PUT',
					headers: this.jsonHeaders(token),
					body: JSON.stringify({ text: replyText })
				}
			);

			if (!resp.ok) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				console.error('[Yelp] updateReply failed:', resp.status, err);
				return { success: false, error: `Yelp update reply failed (HTTP ${resp.status})` };
			}

			return { success: true };
		} catch (err) {
			console.error('[Yelp] updateReply exception:', err);
			return { success: false, error: 'Yelp update reply failed: network or parse error' };
		}
	}

	async deleteReply(
		reviewExternalId: string,
		credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		const token = this.bearerToken(credentials);
		if (!token) return { success: false, error: 'Missing Yelp credential' };
		const { externalAccountId } = credentials;
		if (!externalAccountId) {
			return { success: false, error: 'Yelp business ID required (externalAccountId)' };
		}

		try {
			const resp = await fetch(
				`${YELP_API_BASE}/businesses/${encodeURIComponent(externalAccountId)}/reviews/${encodeURIComponent(reviewExternalId)}/response`,
				{
					method: 'DELETE',
					headers: { Authorization: `Bearer ${token}` }
				}
			);

			if (!resp.ok) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				console.error('[Yelp] deleteReply failed:', resp.status, err);
				return { success: false, error: `Yelp delete reply failed (HTTP ${resp.status})` };
			}

			return { success: true };
		} catch (err) {
			console.error('[Yelp] deleteReply exception:', err);
			return { success: false, error: 'Yelp delete reply failed: network or parse error' };
		}
	}

	// ─── Import / Pull ────────────────────────────────────────────────────────

	/**
	 * List all businesses managed by the authenticated Yelp account.
	 * Uses GET /v3/businesses/self/managed with pagination.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		const token = this.bearerToken(credentials);
		if (!token) return [];

		const results: AdapterListedLocation[] = [];
		let offset = 0;
		const limit = 50;
		const maxPages = 100;
		let page = 0;

		do {
			try {
				const params = new URLSearchParams({
					limit: String(limit),
					offset: String(offset)
				});
				const resp = await fetch(`${YELP_API_BASE}/businesses/self/managed?${params}`, {
					headers: { Authorization: `Bearer ${token}` }
				});

				if (!resp.ok) break;

				const data = await resp.json();
				const businesses = (data.businesses ?? []) as Record<string, unknown>[];

				if (businesses.length === 0) break;

				for (const biz of businesses) {
					const id = biz.id as string | undefined;
					if (!id) continue;
					const mapped = this.yelpToLocation(biz);
					results.push({ ...mapped, externalId: id });
				}

				if (businesses.length < limit) break;
				offset += limit;
				page++;
			} catch {
				break;
			}
		} while (page < maxPages);

		return results;
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────

	/**
	 * Map our unified location to the Yelp API update payload.
	 * Only fields Yelp accepts via PUT are included.
	 */
	locationToYelp(loc: AdapterLocation): Record<string, unknown> {
		const payload: Record<string, unknown> = {};

		if (loc.phone) payload.phone = loc.phone;
		if (loc.website) payload.url = loc.website;

		// Opening hours — Yelp format:
		// { open: [{ is_overnight: false, start: "0900", end: "1700", day: 0 }] }
		if (loc.openingHours?.length) {
			const open: Record<string, unknown>[] = [];

			for (const h of loc.openingHours) {
				if (h.isClosed) continue; // Omit closed days (absence = closed)

				const yelpDay = DOW_TO_YELP_DAY[h.dayOfWeek];
				if (yelpDay == null) continue;

				if (h.is24Hours) {
					open.push({ day: yelpDay, start: '0000', end: '0000', is_overnight: true });
				} else {
					const start = h.openTime.replace(':', '');
					const end = h.closeTime.replace(':', '');
					const isOvernight = h.closeTime < h.openTime;
					open.push({ day: yelpDay, start, end, is_overnight: isOvernight });
				}
			}

			payload.hours = [{ open, hours_type: 'REGULAR' }];
		}

		return payload;
	}

	/**
	 * Map a Yelp API business response to our unified location shape.
	 */
	yelpToLocation(data: Record<string, unknown>): AdapterLocation {
		const loc = data.location as Record<string, unknown> | undefined;
		const coords = data.coordinates as Record<string, number> | undefined;
		const hoursArr = data.hours as Record<string, unknown>[] | undefined;

		// Parse hours — look for REGULAR hours block
		const openingHours: AdapterLocation['openingHours'] = [];
		if (hoursArr) {
			const regularBlock = hoursArr.find((h) => h.hours_type === 'REGULAR');
			const openSlots = regularBlock?.open as Record<string, unknown>[] | undefined;
			if (openSlots) {
				for (const slot of openSlots) {
					const yelpDay = slot.day as number;
					const dayOfWeek = YELP_DAY_TO_DOW[yelpDay];
					if (dayOfWeek == null) continue;

					const startStr = (slot.start as string) ?? '0000';
					const endStr = (slot.end as string) ?? '0000';
					const openTime = `${startStr.slice(0, 2)}:${startStr.slice(2)}`;
					const closeTime = `${endStr.slice(0, 2)}:${endStr.slice(2)}`;
					const is24Hours = slot.is_overnight === true && startStr === '0000' && endStr === '0000';

					openingHours.push({
						dayOfWeek,
						openTime,
						closeTime,
						isClosed: false,
						is24Hours
					});
				}
			}
		}

		// Phone — strip display formatting
		const displayPhone = (data.display_phone as string) ?? null;
		const phone = (data.phone as string) ?? displayPhone;

		// Address lines
		const displayAddress = loc?.display_address as string[] | undefined;
		const streetAddress =
			(loc?.address1 as string) ??
			(displayAddress?.[0] ?? null);

		return {
			id: '',
			name: (data.name as string) ?? '',
			description: null, // Yelp does not return a description field
			streetAddress,
			addressLine2: (loc?.address2 as string) ?? null,
			city: (loc?.city as string) ?? null,
			state: (loc?.state as string) ?? null,
			postalCode: (loc?.zip_code as string) ?? null,
			countryCode: (loc?.country as string) ?? 'US',
			latitude: coords?.latitude ?? null,
			longitude: coords?.longitude ?? null,
			phone: phone ?? null,
			website: (data.url as string) ?? null,
			timezone: 'UTC', // Yelp API does not return timezone
			isServiceAreaBusiness: false,
			openingHours: openingHours.length > 0 ? openingHours : undefined
		};
	}

	// ─── Private helpers ──────────────────────────────────────────────────────

	/** Common JSON request headers. */
	private jsonHeaders(accessToken: string): Record<string, string> {
		return {
			Authorization: `Bearer ${accessToken}`,
			'Content-Type': 'application/json',
			Accept: 'application/json'
		};
	}
}

/** Singleton — instantiated lazily to defer env-var check to first use. */
let _instance: YelpAdapter | null = null;
export function getYelpAdapter(): YelpAdapter {
	if (!_instance) _instance = new YelpAdapter();
	return _instance;
}
