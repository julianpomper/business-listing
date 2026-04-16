/**
 * Google Business Profile adapter
 *
 * API: Business Profile Performance API v1 / My Business Account Management API v1
 * OAuth2 scope: https://www.googleapis.com/auth/business.manage
 *
 * Rate limits:
 * - Write operations: 10/min per location (enforced via token bucket)
 * - Read operations: 10,000/day per project
 *
 * Docs: https://developers.google.com/my-business/reference/rest
 */

import type {
	PlatformAdapter,
	AdapterLocation,
	AdapterCredentials,
	OAuthTokens,
	SyncResult
} from '../types.js';
import { RateLimiter } from './rate-limiter.js';

// GBP API base URLs
const GBP_OAUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GBP_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GBP_ACCOUNT_MGMT_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const GBP_INFO_URL = 'https://mybusinessinformation.googleapis.com/v1';

const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';

// Day-of-week mapping: our 0=Sun…6=Sat → GBP SUNDAY…SATURDAY
const DAY_MAP: Record<number, string> = {
	0: 'SUNDAY',
	1: 'MONDAY',
	2: 'TUESDAY',
	3: 'WEDNESDAY',
	4: 'THURSDAY',
	5: 'FRIDAY',
	6: 'SATURDAY'
};

export class GoogleAdapter implements PlatformAdapter {
	platform = 'google' as const;

	private readonly clientId: string;
	private readonly clientSecret: string;
	// Token bucket rate limiter: 10 writes/min per location
	private readonly rateLimiter = new RateLimiter({ tokensPerSecond: 10 / 60, burst: 10 });

	constructor() {
		const clientId = process.env.GOOGLE_CLIENT_ID;
		const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
		if (!clientId || !clientSecret) {
			throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set');
		}
		this.clientId = clientId;
		this.clientSecret = clientSecret;
	}

	// ─── OAuth ────────────────────────────────────────────────────────────────

	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		const params = new URLSearchParams({
			client_id: this.clientId,
			redirect_uri: redirectUri,
			response_type: 'code',
			scope: GBP_SCOPE,
			access_type: 'offline',
			prompt: 'consent', // force refresh_token issuance
			state
		});
		return `${GBP_OAUTH_URL}?${params}`;
	}

	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		const resp = await fetch(GBP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				code,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				redirect_uri: redirectUri,
				grant_type: 'authorization_code'
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Google token exchange failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();

		// Fetch the account name for the token
		let externalAccountId: string | undefined;
		let externalAccountName: string | undefined;
		try {
			const accountResp = await fetch(`${GBP_ACCOUNT_MGMT_URL}/accounts`, {
				headers: { Authorization: `Bearer ${data.access_token}` }
			});
			if (accountResp.ok) {
				const accountData = await accountResp.json();
				const firstAccount = accountData.accounts?.[0];
				if (firstAccount) {
					externalAccountId = firstAccount.name; // e.g. "accounts/123"
					externalAccountName = firstAccount.accountName;
				}
			}
		} catch {
			// Non-fatal: proceed without account info
		}

		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined,
			scopes: data.scope,
			externalAccountId,
			externalAccountName
		};
	}

	async refreshAccessToken(
		refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		const resp = await fetch(GBP_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				refresh_token: refreshToken,
				client_id: this.clientId,
				client_secret: this.clientSecret,
				grant_type: 'refresh_token'
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Google token refresh failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();
		return {
			accessToken: data.access_token,
			expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : undefined
		};
	}

	// ─── Sync ─────────────────────────────────────────────────────────────────

	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		await this.rateLimiter.consume(location.id);

		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) {
			return { success: false, error: 'Missing access token' };
		}

		const gbpPayload = this.locationToGbp(location);

		try {
			if (location.googlePlaceId) {
				// UPDATE existing location
				// GBP uses PATCH with updateMask
				const locationName = location.googlePlaceId; // "accounts/{id}/locations/{id}"
				const updateMask = [
					'title',
					'phoneNumbers',
					'websiteUri',
					'regularHours',
					'storefrontAddress',
					'categories',
					'profile'
				].join(',');

				const resp = await fetch(
					`${GBP_INFO_URL}/${locationName}?updateMask=${updateMask}`,
					{
						method: 'PATCH',
						headers: {
							Authorization: `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(gbpPayload)
					}
				);

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `GBP update failed: ${JSON.stringify(err)}` };
				}

				const updated = await resp.json();
				return {
					success: true,
					externalId: updated.name,
					listingUrl: updated.metadata?.mapsUri,
					platformMetadata: { mapsUri: updated.metadata?.mapsUri, placeId: updated.metadata?.placeId }
				};
			} else {
				// CREATE new location
				if (!externalAccountId) {
					return { success: false, error: 'externalAccountId required to create GBP location' };
				}

				const resp = await fetch(
					`${GBP_INFO_URL}/${externalAccountId}/locations?validateOnly=false`,
					{
						method: 'POST',
						headers: {
							Authorization: `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(gbpPayload)
					}
				);

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `GBP create failed: ${JSON.stringify(err)}` };
				}

				const created = await resp.json();
				return {
					success: true,
					externalId: created.name,
					listingUrl: created.metadata?.mapsUri,
					platformMetadata: { mapsUri: created.metadata?.mapsUri, placeId: created.metadata?.placeId }
				};
			}
		} catch (err) {
			return { success: false, error: `GBP adapter error: ${String(err)}` };
		}
	}

	async deleteLocation(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		await this.rateLimiter.consume(externalId);
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(`${GBP_INFO_URL}/${externalId}`, {
				method: 'DELETE',
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok && resp.status !== 404) {
				return { success: false, error: `GBP delete failed: ${resp.status}` };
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

		try {
			const resp = await fetch(`${GBP_INFO_URL}/${externalId}?readMask=*`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok) return null;

			const data = await resp.json();
			return this.gbpToLocation(data);
		} catch {
			return null;
		}
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────

	/** Map our unified location to GBP API payload */
	private locationToGbp(loc: AdapterLocation): Record<string, unknown> {
		const payload: Record<string, unknown> = {
			title: loc.name
		};

		if (loc.phone) {
			payload.phoneNumbers = { primaryPhone: loc.phone };
		}

		if (loc.website) {
			payload.websiteUri = loc.website;
		}

		if (loc.streetAddress) {
			payload.storefrontAddress = {
				addressLines: [loc.streetAddress, loc.addressLine2].filter(Boolean),
				locality: loc.city,
				administrativeArea: loc.state,
				postalCode: loc.postalCode,
				regionCode: loc.countryCode
			};
		}

		if (loc.description) {
			payload.profile = { description: loc.description };
		}

		if (loc.categoryGoogleId) {
			payload.categories = {
				primaryCategory: { name: loc.categoryGoogleId }
			};
		}

		// Regular opening hours
		if (loc.openingHours?.length) {
			payload.regularHours = {
				periods: loc.openingHours
					.filter((h) => !h.isClosed)
					.map((h) => ({
						openDay: DAY_MAP[h.dayOfWeek],
						closeDay: DAY_MAP[h.dayOfWeek],
						openTime: { hours: parseInt(h.openTime.split(':')[0]), minutes: parseInt(h.openTime.split(':')[1]) },
						closeTime: { hours: parseInt(h.closeTime.split(':')[0]), minutes: parseInt(h.closeTime.split(':')[1]) }
					}))
			};
		}

		return payload;
	}

	/** Map GBP API response back to our unified location shape */
	private gbpToLocation(gbp: Record<string, unknown>): AdapterLocation {
		const addr = gbp.storefrontAddress as Record<string, unknown> | undefined;
		const addrLines = (addr?.addressLines as string[]) ?? [];
		const phone = gbp.phoneNumbers as Record<string, string> | undefined;

		return {
			id: '', // caller fills in
			name: (gbp.title as string) ?? '',
			description: (gbp.profile as Record<string, string> | undefined)?.description ?? null,
			streetAddress: addrLines[0] ?? null,
			addressLine2: addrLines[1] ?? null,
			city: (addr?.locality as string) ?? null,
			state: (addr?.administrativeArea as string) ?? null,
			postalCode: (addr?.postalCode as string) ?? null,
			countryCode: (addr?.regionCode as string) ?? 'US',
			phone: phone?.primaryPhone ?? null,
			website: (gbp.websiteUri as string) ?? null,
			timezone: 'America/New_York', // GBP doesn't return timezone in location
			isServiceAreaBusiness: false,
			googlePlaceId: (gbp.name as string) ?? null
		};
	}
}

/** Singleton — instantiated lazily to defer env-var check to first use */
let _instance: GoogleAdapter | null = null;
export function getGoogleAdapter(): GoogleAdapter {
	if (!_instance) _instance = new GoogleAdapter();
	return _instance;
}
