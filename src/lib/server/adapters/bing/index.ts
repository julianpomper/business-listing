/**
 * Bing Places for Business adapter
 *
 * API: Bing Places for Business REST API v2
 * Auth: Microsoft Identity Platform (Azure AD) OAuth 2.0
 *       Scopes: https://bingplaces.com/.default offline_access
 *
 * Required env vars:
 *   BING_CLIENT_ID     — Azure AD application (client) ID
 *   BING_CLIENT_SECRET — Azure AD client secret
 *   BING_TENANT_ID     — Azure AD tenant ID (use "common" for multi-tenant)
 *
 * Docs: https://bingplaces.com/api/docs
 *
 * Notes:
 *   - Bing Places does not expose a public reviews API; fetchReviews returns [].
 *   - Review replies are not supported; replyToReview returns an error.
 *   - "Deleting" a listing marks it as CLOSED — Bing does not support hard delete.
 *   - listLocations paginates through all locations in the connected account.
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

const BING_API_BASE = 'https://bingplaces.com/api/v2';

/**
 * Valid Bing listing path format: accounts/{accountId}/locations/{locationId}
 * Both IDs must be non-empty and contain only word characters and hyphens —
 * no slashes, dots, or other path-traversal characters are allowed.
 */
const LISTING_PATH_RE = /^accounts\/[\w-]+\/locations\/[\w-]+$/;

/**
 * Validate that a listing path matches the expected format before use in a URL.
 * Returns the path unchanged if valid, or null if it is malformed.
 */
function validateListingPath(path: string): string | null {
	return LISTING_PATH_RE.test(path) ? path : null;
}

/** Microsoft Identity Platform base — uses the configured tenant */
function msAuthBase(tenantId: string) {
	return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0`;
}

/** OAuth scopes */
const BING_SCOPE = 'https://bingplaces.com/.default offline_access';

/** Day-of-week mapping: 0=Sun…6=Sat → Bing "MONDAY" etc. */
const DAY_MAP: Record<number, string> = {
	0: 'SUNDAY',
	1: 'MONDAY',
	2: 'TUESDAY',
	3: 'WEDNESDAY',
	4: 'THURSDAY',
	5: 'FRIDAY',
	6: 'SATURDAY'
};

const DAY_MAP_REVERSE: Record<string, number> = Object.fromEntries(
	Object.entries(DAY_MAP).map(([k, v]) => [v, Number(k)])
);

// ─── Adapter ──────────────────────────────────────────────────────────────────

export class BingAdapter implements PlatformAdapter {
	platform = 'bing' as const;

	private readonly clientId: string;
	private readonly clientSecret: string;
	private readonly tenantId: string;

	constructor() {
		const clientId = process.env.BING_CLIENT_ID;
		const clientSecret = process.env.BING_CLIENT_SECRET;
		const tenantId = process.env.BING_TENANT_ID ?? 'common';

		if (!clientId || !clientSecret) {
			throw new Error('BING_CLIENT_ID and BING_CLIENT_SECRET must be set');
		}

		this.clientId = clientId;
		this.clientSecret = clientSecret;
		this.tenantId = tenantId;
	}

	// ─── OAuth ────────────────────────────────────────────────────────────────

	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		const params = new URLSearchParams({
			client_id: this.clientId,
			response_type: 'code',
			redirect_uri: redirectUri,
			scope: BING_SCOPE,
			state,
			response_mode: 'query',
			access_type: 'offline',
			prompt: 'consent'
		});
		return `${msAuthBase(this.tenantId)}/authorize?${params}`;
	}

	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		const resp = await fetch(`${msAuthBase(this.tenantId)}/token`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				code,
				redirect_uri: redirectUri,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				scope: BING_SCOPE
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Bing/Microsoft token exchange failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();
		return this.parseTokenResponse(data);
	}

	async refreshAccessToken(
		refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		const resp = await fetch(`${msAuthBase(this.tenantId)}/token`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'refresh_token',
				refresh_token: refreshToken,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				scope: BING_SCOPE
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Bing/Microsoft token refresh failed: ${resp.status} ${err}`);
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

	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) {
			return { success: false, error: 'Missing access token' };
		}

		// Resolve the account ID: use stored externalAccountId or fetch from /me
		let accountId = externalAccountId ?? null;
		if (!accountId) {
			accountId = await this.fetchAccountId(accessToken);
			if (!accountId) {
				return { success: false, error: 'Could not resolve Bing account ID' };
			}
		}

		const payload = this.locationToBing(location);

		try {
			// If the location has an external listing ID, this is an update
			// The externalId for the listing comes from a previously successful upsert or import.
			// We distinguish account vs. location IDs by convention: listing records store the
			// full path "accounts/{accountId}/locations/{locationId}" as the external ID.
			const existingPath = this.resolveListingPath(location);

			if (existingPath) {
				const resp = await fetch(`${BING_API_BASE}/${existingPath}`, {
					method: 'PUT',
					headers: this.jsonHeaders(accessToken),
					body: JSON.stringify(payload)
				});

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `Bing update failed: ${JSON.stringify(err)}` };
				}

				const updated = await resp.json();
				const locationId = (updated.locationId as string) ?? existingPath.split('/').pop()!;
				const fullPath = `accounts/${accountId}/locations/${locationId}`;

				return {
					success: true,
					externalId: fullPath,
					listingUrl: this.buildListingUrl(updated),
					platformMetadata: { accountId, locationId }
				};
			} else {
				const resp = await fetch(`${BING_API_BASE}/accounts/${accountId}/locations`, {
					method: 'POST',
					headers: this.jsonHeaders(accessToken),
					body: JSON.stringify(payload)
				});

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `Bing create failed: ${JSON.stringify(err)}` };
				}

				const created = await resp.json();
				const locationId = created.locationId as string | undefined;
				const fullPath = locationId ? `accounts/${accountId}/locations/${locationId}` : undefined;

				return {
					success: true,
					externalId: fullPath,
					listingUrl: this.buildListingUrl(created),
					platformMetadata: { accountId, locationId }
				};
			}
		} catch (err) {
			return { success: false, error: `Bing adapter error: ${String(err)}` };
		}
	}

	/**
	 * Mark a Bing listing as permanently closed.
	 * Bing Places does not support hard-deletion via the API.
	 */
	async deleteLocation(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		const safePath = validateListingPath(externalId);
		if (!safePath) {
			return { success: false, error: 'Invalid externalId format' };
		}

		try {
			const resp = await fetch(`${BING_API_BASE}/${safePath}`, {
				method: 'PUT',
				headers: this.jsonHeaders(accessToken),
				body: JSON.stringify({ status: 'CLOSED_PERMANENTLY' })
			});

			if (!resp.ok && resp.status !== 404) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				return { success: false, error: `Bing close failed: ${JSON.stringify(err)}` };
			}

			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		const { accessToken } = credentials;
		if (!accessToken) return null;

		const safePath = validateListingPath(externalId);
		if (!safePath) return null;

		try {
			const resp = await fetch(`${BING_API_BASE}/${safePath}`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok) return null;

			const data = await resp.json();
			return this.bingToLocation(data);
		} catch {
			return null;
		}
	}

	/**
	 * Bing Places does not expose a public reviews API.
	 * Returns an empty array; callers should treat Bing as read-only for reviews.
	 */
	async fetchReviews(
		_externalId: string,
		_credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		return [];
	}

	/**
	 * Bing Places does not support review replies.
	 */
	async replyToReview(
		_reviewExternalId: string,
		_replyText: string,
		_credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		return {
			success: false,
			error: 'Bing Places does not support review replies via the API'
		};
	}

	// ─── Import / Pull ────────────────────────────────────────────────────────

	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) return [];

		let accountId = externalAccountId ?? null;
		if (!accountId) {
			accountId = await this.fetchAccountId(accessToken);
			if (!accountId) return [];
		}

		const results: AdapterListedLocation[] = [];
		let skip = 0;
		const pageSize = 100;

		do {
			const url = new URL(`${BING_API_BASE}/accounts/${accountId}/locations`);
			url.searchParams.set('$top', String(pageSize));
			url.searchParams.set('$skip', String(skip));

			try {
				const resp = await fetch(url.toString(), {
					headers: { Authorization: `Bearer ${accessToken}` }
				});

				if (!resp.ok) break;

				const data = await resp.json();
				const locations = (data.locations ?? data.value ?? []) as Record<string, unknown>[];

				if (locations.length === 0) break;

				for (const loc of locations) {
					const locationId = loc.locationId as string | undefined;
					if (!locationId) continue;

					const mapped = this.bingToLocation(loc);
					results.push({
						...mapped,
						externalId: `accounts/${accountId}/locations/${locationId}`
					});
				}

				if (locations.length < pageSize) break;
				skip += pageSize;
			} catch {
				break;
			}
		} while (true);

		return results;
	}

	// ─── Private helpers ──────────────────────────────────────────────────────

	/**
	 * Fetch the primary account ID for the authenticated user.
	 * Returns null if unavailable.
	 */
	private async fetchAccountId(accessToken: string): Promise<string | null> {
		try {
			const resp = await fetch(`${BING_API_BASE}/accounts`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok) return null;

			const data = await resp.json();
			const accounts = (data.accounts ?? data.value ?? []) as Record<string, unknown>[];
			const first = accounts[0];
			return (first?.accountId as string) ?? null;
		} catch {
			return null;
		}
	}

	/**
	 * Resolve the existing listing resource path from a location.
	 * The Bing adapter stores the full resource path as the external ID in the
	 * platform_listings table via the sync worker. This helper extracts it.
	 *
	 * In practice, `googlePlaceId` is repurposed here as a generic "external ref"
	 * hint until the platform_listings table is used directly by the sync worker.
	 */
	private resolveListingPath(location: AdapterLocation): string | null {
		// The sync worker injects the stored external ID via the `googlePlaceId` field
		// as a temporary bridge. A full listing path looks like:
		//   accounts/{accountId}/locations/{locationId}
		const ref = location.googlePlaceId;
		if (!ref) return null;
		return validateListingPath(ref);
	}

	/** Build a Bing Maps listing URL from the API response. */
	private buildListingUrl(data: Record<string, unknown>): string | undefined {
		const locationId = data.locationId as string | undefined;
		if (!locationId) return undefined;
		return `https://bingplaces.com/Listing/${encodeURIComponent(locationId)}`;
	}

	/** Common JSON request headers. */
	private jsonHeaders(accessToken: string): Record<string, string> {
		return {
			Authorization: `Bearer ${accessToken}`,
			'Content-Type': 'application/json',
			Accept: 'application/json'
		};
	}

	/** Parse a Microsoft token response into our OAuthTokens shape. */
	private parseTokenResponse(data: Record<string, unknown>): OAuthTokens {
		// NOTE: We intentionally do NOT parse the id_token JWT here.
		// Decoding the payload without verifying the RS256 signature would allow a
		// forged id_token to inject arbitrary oid/name claims. The externalAccountId
		// is resolved securely via fetchAccountId() (an authenticated Bing API call)
		// on the first operation that requires it. externalAccountName is cosmetic and
		// left unset; it can be populated in a future authenticated Graph API call.

		return {
			accessToken: data.access_token as string,
			refreshToken: data.refresh_token as string | undefined,
			expiresAt: data.expires_in
				? new Date(Date.now() + (data.expires_in as number) * 1000)
				: undefined,
			scopes: BING_SCOPE
		};
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────

	/** Map our unified location to the Bing Places API payload. */
	locationToBing(loc: AdapterLocation): Record<string, unknown> {
		const payload: Record<string, unknown> = {
			businessName: loc.name
		};

		if (loc.phone) {
			payload.phone = loc.phone;
		}

		if (loc.website) {
			payload.websiteUrl = loc.website;
		}

		if (loc.description) {
			payload.description = loc.description;
		}

		// Address
		if (loc.streetAddress) {
			payload.address = {
				addressLine1: loc.streetAddress,
				addressLine2: loc.addressLine2 ?? undefined,
				city: loc.city ?? undefined,
				stateOrProvince: loc.state ?? undefined,
				postalCode: loc.postalCode ?? undefined,
				countryOrRegion: loc.countryCode
			};
		}

		// Coordinates
		if (loc.latitude != null && loc.longitude != null) {
			payload.geoCoordinates = {
				latitude: loc.latitude,
				longitude: loc.longitude
			};
		}

		// Opening hours — Bing uses a week-level structure with day names
		if (loc.openingHours?.length) {
			const hours: Record<string, unknown> = {};

			for (const h of loc.openingHours) {
				const dayName = DAY_MAP[h.dayOfWeek];
				if (!dayName) continue;

				if (h.isClosed) {
					hours[dayName] = { isClosed: true };
				} else if (h.is24Hours) {
					hours[dayName] = { is24Hours: true };
				} else {
					hours[dayName] = { openTime: h.openTime, closeTime: h.closeTime };
				}
			}

			if (Object.keys(hours).length > 0) {
				payload.businessHours = hours;
			}
		}

		return payload;
	}

	/** Map a Bing API location response to our unified location shape. */
	bingToLocation(data: Record<string, unknown>): AdapterLocation {
		const addr = data.address as Record<string, unknown> | undefined;
		const coords = data.geoCoordinates as Record<string, number> | undefined;
		const businessHours = data.businessHours as Record<string, unknown> | undefined;

		const openingHours: AdapterLocation['openingHours'] = [];
		if (businessHours) {
			for (const [dayName, dayData] of Object.entries(businessHours)) {
				const dayOfWeek = DAY_MAP_REVERSE[dayName.toUpperCase()];
				if (dayOfWeek == null) continue;

				const d = dayData as Record<string, unknown>;
				openingHours.push({
					dayOfWeek,
					openTime: (d.openTime as string) ?? '00:00',
					closeTime: (d.closeTime as string) ?? '00:00',
					isClosed: (d.isClosed as boolean) ?? false,
					is24Hours: (d.is24Hours as boolean) ?? false
				});
			}
		}

		return {
			id: '',
			name: (data.businessName as string) ?? '',
			description: (data.description as string) ?? null,
			streetAddress: (addr?.addressLine1 as string) ?? null,
			addressLine2: (addr?.addressLine2 as string) ?? null,
			city: (addr?.city as string) ?? null,
			state: (addr?.stateOrProvince as string) ?? null,
			postalCode: (addr?.postalCode as string) ?? null,
			countryCode: (addr?.countryOrRegion as string) ?? 'US',
			latitude: coords?.latitude ?? null,
			longitude: coords?.longitude ?? null,
			phone: (data.phone as string) ?? null,
			website: (data.websiteUrl as string) ?? null,
			timezone: 'UTC', // Bing API does not return timezone
			isServiceAreaBusiness: false,
			openingHours: openingHours.length > 0 ? openingHours : undefined
		};
	}
}

/** Singleton — instantiated lazily to defer env-var check to first use. */
let _instance: BingAdapter | null = null;
export function getBingAdapter(): BingAdapter {
	if (!_instance) _instance = new BingAdapter();
	return _instance;
}
