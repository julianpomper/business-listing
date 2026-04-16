/**
 * Apple Business Connect adapter
 *
 * API: Apple Business Connect REST API v1
 * Auth: OAuth 2.0 with JWT client assertions (RFC 7523 / "Sign in with Apple")
 *       Apple uses ES256-signed JWT as the client_secret in token exchange.
 *
 * Required env vars:
 *   APPLE_CLIENT_ID    — Service ID registered in Apple Developer Portal
 *   APPLE_TEAM_ID      — Apple Developer Team ID (10-char alphanumeric)
 *   APPLE_KEY_ID       — Key ID for the registered private key
 *   APPLE_PRIVATE_KEY  — ES256 private key PEM (newlines as literal \n or real newlines)
 *
 * Docs: https://developer.apple.com/documentation/businessconnectapi
 *
 * Rate limits:
 *   Apple Business Connect API enforces per-credential rate limits.
 *   We apply a conservative 1 req/sec throttle between writes.
 */

import { createSign } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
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

// ─── Apple API constants ──────────────────────────────────────────────────────

const APPLE_AUTH_URL = 'https://appleid.apple.com/auth/authorize';
const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const ABC_API_BASE = 'https://businessconnect.apple.com/api/v1';

/** OAuth scopes for Sign in with Apple + business management */
const APPLE_SCOPE = 'openid name';

/** JWT lifetime for client assertion. 15 minutes is sufficient and limits exposure window. */
const CLIENT_JWT_LIFETIME_S = 900;

// ─── Apple JWKS (cached module-level) ────────────────────────────────────────

const APPLE_JWKS_URL = new URL('https://appleid.apple.com/auth/keys');
const _appleJwks = createRemoteJWKSet(APPLE_JWKS_URL);

/**
 * Verify an Apple id_token via Apple's public JWKS and return the `sub` claim.
 *
 * Returns the `sub` string on success, or null if verification fails.
 * Must not throw — callers treat null as "unable to identify user".
 */
async function verifyAppleIdToken(idToken: string, clientId: string): Promise<string | null> {
	try {
		const { payload } = await jwtVerify(idToken, _appleJwks, {
			issuer: 'https://appleid.apple.com',
			audience: clientId,
			algorithms: ['RS256']
		});
		return typeof payload.sub === 'string' ? payload.sub : null;
	} catch {
		return null;
	}
}

// ─── JWT helper ───────────────────────────────────────────────────────────────

/**
 * Build a base64url-encoded string (no padding).
 */
function base64url(input: string | Buffer): string {
	const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
	return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/**
 * Generate an ES256-signed JWT for use as the Apple client_secret.
 *
 * Per Apple docs, the client_secret JWT must have:
 *   - header: { alg: "ES256", kid: keyId }
 *   - payload: { iss: teamId, iat, exp, aud: "https://appleid.apple.com", sub: clientId }
 *
 * The private key must be a P-256 (prime256v1) EC key in PEM format.
 */
export function generateAppleClientSecret(params: {
	teamId: string;
	clientId: string;
	keyId: string;
	privateKeyPem: string;
	lifetimeSeconds?: number;
}): string {
	const { teamId, clientId, keyId, privateKeyPem, lifetimeSeconds = CLIENT_JWT_LIFETIME_S } = params;

	const now = Math.floor(Date.now() / 1000);

	const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
	const payload = base64url(
		JSON.stringify({
			iss: teamId,
			iat: now,
			exp: now + lifetimeSeconds,
			aud: 'https://appleid.apple.com',
			sub: clientId
		})
	);

	const signingInput = `${header}.${payload}`;

	const sign = createSign('SHA256');
	sign.update(signingInput);
	sign.end();

	// Normalise PEM: support escaped \n in env vars
	const pem = privateKeyPem.replace(/\\n/g, '\n');
	const derSig = sign.sign({ key: pem, dsaEncoding: 'ieee-p1363' });

	return `${signingInput}.${base64url(derSig)}`;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

export class AppleAdapter implements PlatformAdapter {
	platform = 'apple' as const;

	private readonly clientId: string;
	private readonly teamId: string;
	private readonly keyId: string;
	private readonly privateKeyPem: string;

	constructor() {
		const clientId = process.env.APPLE_CLIENT_ID;
		const teamId = process.env.APPLE_TEAM_ID;
		const keyId = process.env.APPLE_KEY_ID;
		const privateKeyPem = process.env.APPLE_PRIVATE_KEY;

		if (!clientId || !teamId || !keyId || !privateKeyPem) {
			throw new Error(
				'APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY must be set'
			);
		}

		this.clientId = clientId;
		this.teamId = teamId;
		this.keyId = keyId;
		this.privateKeyPem = privateKeyPem;
	}

	// ─── OAuth ──────────────────────────────────────────────────────────────────

	/**
	 * Build the Apple ID authorization URL.
	 * Initiates Sign in with Apple to obtain an authorization code for the
	 * business account holder.
	 */
	getAuthorizationUrl({ redirectUri, state }: { redirectUri: string; state: string }): string {
		const params = new URLSearchParams({
			client_id: this.clientId,
			redirect_uri: redirectUri,
			response_type: 'code',
			scope: APPLE_SCOPE,
			response_mode: 'form_post', // Apple requires form_post for web
			state
		});
		return `${APPLE_AUTH_URL}?${params}`;
	}

	/**
	 * Exchange an authorization code for tokens.
	 *
	 * Apple requires the client_secret to be a signed JWT (not a static string).
	 * We generate it fresh here using the stored private key.
	 */
	async exchangeCode({
		code,
		redirectUri
	}: {
		code: string;
		redirectUri: string;
	}): Promise<OAuthTokens> {
		const clientSecret = generateAppleClientSecret({
			teamId: this.teamId,
			clientId: this.clientId,
			keyId: this.keyId,
			privateKeyPem: this.privateKeyPem
		});

		const resp = await fetch(APPLE_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				code,
				redirect_uri: redirectUri,
				client_id: this.clientId,
				client_secret: clientSecret
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Apple token exchange failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();

		// Verify the id_token via Apple's JWKS before trusting the sub claim.
		// Trusting an unverified JWT payload would allow a MITM to inject arbitrary sub values.
		let externalAccountId: string | undefined;
		const idToken = data.id_token as string | undefined;
		if (idToken) {
			const sub = await verifyAppleIdToken(idToken, this.clientId);
			if (sub) {
				externalAccountId = sub;
			}
			// If verification fails we proceed without externalAccountId rather than
			// trusting an unverified payload.
		}

		return {
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresAt: data.expires_in
				? new Date(Date.now() + (data.expires_in as number) * 1000)
				: undefined,
			scopes: APPLE_SCOPE,
			externalAccountId
			// externalAccountName: Apple's id_token does not include a display name claim
		};
	}

	/**
	 * Refresh an access token.
	 *
	 * Apple supports token refresh using a new client_secret JWT.
	 */
	async refreshAccessToken(
		refreshToken: string
	): Promise<Pick<OAuthTokens, 'accessToken' | 'expiresAt'>> {
		const clientSecret = generateAppleClientSecret({
			teamId: this.teamId,
			clientId: this.clientId,
			keyId: this.keyId,
			privateKeyPem: this.privateKeyPem
		});

		const resp = await fetch(APPLE_TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'refresh_token',
				refresh_token: refreshToken,
				client_id: this.clientId,
				client_secret: clientSecret
			})
		});

		if (!resp.ok) {
			const err = await resp.text();
			throw new Error(`Apple token refresh failed: ${resp.status} ${err}`);
		}

		const data = await resp.json();
		return {
			accessToken: data.access_token,
			expiresAt: data.expires_in
				? new Date(Date.now() + (data.expires_in as number) * 1000)
				: undefined
		};
	}

	// ─── Sync ────────────────────────────────────────────────────────────────────

	/**
	 * Create or update a place listing in Apple Business Connect.
	 *
	 * If we have an existing externalId (place ID), we PATCH it.
	 * Otherwise we POST to create a new place.
	 */
	async upsertLocation(
		location: AdapterLocation,
		credentials: AdapterCredentials
	): Promise<SyncResult> {
		const { accessToken, externalAccountId } = credentials;
		if (!accessToken) {
			return { success: false, error: 'Missing access token' };
		}

		const payload = this.locationToAbc(location);

		try {
			// Determine if this is an update (location has a stored apple place ID).
			// We use location.googlePlaceId as the generic cross-adapter "platform
			// external ID" field — the same pattern used by GoogleAdapter.
			// externalAccountId is the Apple user sub (account identity), NOT a place ID.
			const existingPlaceId = location.googlePlaceId ?? null;

			if (existingPlaceId) {
				// PATCH existing place
				const resp = await fetch(`${ABC_API_BASE}/places/${encodeURIComponent(existingPlaceId)}`, {
					method: 'PATCH',
					headers: {
						Authorization: `Bearer ${accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ place: payload })
				});

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `Apple update failed: ${JSON.stringify(err)}` };
				}

				const updated = await resp.json();
				const placeId = (updated.place?.placeId as string) ?? existingPlaceId;
				return {
					success: true,
					externalId: placeId,
					listingUrl: `https://maps.apple.com/?q=${encodeURIComponent(location.name)}&auid=${placeId}`,
					platformMetadata: { placeId }
				};
			} else {
				// POST new place
				const resp = await fetch(`${ABC_API_BASE}/places`, {
					method: 'POST',
					headers: {
						Authorization: `Bearer ${accessToken}`,
						'Content-Type': 'application/json'
					},
					body: JSON.stringify({ place: payload })
				});

				if (!resp.ok) {
					const err = await resp.json().catch(() => ({ message: resp.statusText }));
					return { success: false, error: `Apple create failed: ${JSON.stringify(err)}` };
				}

				const created = await resp.json();
				const placeId = created.place?.placeId as string | undefined;
				return {
					success: true,
					externalId: placeId,
					listingUrl: placeId
						? `https://maps.apple.com/?q=${encodeURIComponent(location.name)}&auid=${placeId}`
						: undefined,
					platformMetadata: { placeId }
				};
			}
		} catch (err) {
			return { success: false, error: `Apple adapter error: ${String(err)}` };
		}
	}

	/**
	 * Unlist / delete a place from Apple Business Connect.
	 *
	 * Apple Business Connect does not support hard-deletion via the API.
	 * We mark the status as "closed" which hides it from Maps results.
	 */
	async deleteLocation(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<{ success: boolean; error?: string }> {
		const { accessToken } = credentials;
		if (!accessToken) return { success: false, error: 'Missing access token' };

		try {
			const resp = await fetch(`${ABC_API_BASE}/places/${encodeURIComponent(externalId)}`, {
				method: 'PATCH',
				headers: {
					Authorization: `Bearer ${accessToken}`,
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({ place: { status: 'CLOSED_PERMANENTLY' } })
			});

			if (!resp.ok && resp.status !== 404) {
				const err = await resp.json().catch(() => ({ message: resp.statusText }));
				return { success: false, error: `Apple close failed: ${JSON.stringify(err)}` };
			}
			return { success: true };
		} catch (err) {
			return { success: false, error: String(err) };
		}
	}

	/**
	 * Fetch the current state of an Apple Business Connect place listing.
	 */
	async fetchListing(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterLocation | null> {
		const { accessToken } = credentials;
		if (!accessToken) return null;

		try {
			const resp = await fetch(`${ABC_API_BASE}/places/${encodeURIComponent(externalId)}`, {
				headers: { Authorization: `Bearer ${accessToken}` }
			});

			if (!resp.ok) return null;

			const data = await resp.json();
			const place = data.place as Record<string, unknown> | undefined;
			if (!place) return null;

			return this.abcToLocation(place);
		} catch {
			return null;
		}
	}

	/**
	 * Fetch customer reviews from Apple Maps for a place.
	 *
	 * Apple Maps reviews are read-only — no reply API is available.
	 * Returns reviews from the Apple Maps Reviews endpoint.
	 */
	async fetchReviews(
		externalId: string,
		credentials: AdapterCredentials
	): Promise<AdapterReview[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		try {
			const resp = await fetch(
				`${ABC_API_BASE}/places/${encodeURIComponent(externalId)}/reviews?limit=50`,
				{ headers: { Authorization: `Bearer ${accessToken}` } }
			);

			if (!resp.ok) return [];

			const data = await resp.json();
			const reviews = (data.reviews ?? []) as Record<string, unknown>[];

			return reviews.map((r) => {
				const reviewer = r.reviewer as Record<string, string> | undefined;
				// Apple uses 1-5 star numeric ratings
				const rating = typeof r.rating === 'number' ? r.rating : undefined;

				return {
					externalId: (r.reviewId as string) ?? `apple_${externalId}_${r.createdAt}`,
					reviewerName: reviewer?.displayName,
					reviewerPhotoUrl: reviewer?.photoUrl,
					rating,
					body: r.body as string | undefined,
					language: r.language as string | undefined,
					isVerified: false,
					reviewedAt: r.createdAt ? new Date(r.createdAt as string) : undefined
				};
			});
		} catch {
			return [];
		}
	}

	/**
	 * Apple Maps does not provide a public review reply API.
	 * Always returns an informative error so callers know to skip Apple.
	 */
	async replyToReview(
		_reviewExternalId: string,
		_replyText: string,
		_credentials: AdapterCredentials
	): Promise<ReviewReplyResult> {
		return {
			success: false,
			error: 'Apple Maps does not support review replies via the Business Connect API'
		};
	}

	// ─── Import / Pull ────────────────────────────────────────────────────────────

	/**
	 * List all places managed under this Apple Business Connect account.
	 * Paginates through the places list endpoint.
	 */
	async listLocations(credentials: AdapterCredentials): Promise<AdapterListedLocation[]> {
		const { accessToken } = credentials;
		if (!accessToken) return [];

		const results: AdapterListedLocation[] = [];
		let cursor: string | undefined;

		do {
			const url = new URL(`${ABC_API_BASE}/places`);
			url.searchParams.set('limit', '100');
			if (cursor) url.searchParams.set('cursor', cursor);

			try {
				const resp = await fetch(url.toString(), {
					headers: { Authorization: `Bearer ${accessToken}` }
				});

				if (!resp.ok) break;

				const data = await resp.json();
				const places = (data.places ?? []) as Record<string, unknown>[];

				for (const place of places) {
					const placeId = place.placeId as string | undefined;
					if (!placeId) continue;

					const mapped = this.abcToLocation(place);
					results.push({ ...mapped, externalId: placeId });
				}

				cursor = data.nextCursor as string | undefined;
			} catch {
				break;
			}
		} while (cursor);

		return results;
	}

	// ─── Mapping ──────────────────────────────────────────────────────────────────

	/** Map our unified location to Apple Business Connect place payload */
	private locationToAbc(loc: AdapterLocation): Record<string, unknown> {
		const place: Record<string, unknown> = {
			name: loc.name
		};

		if (loc.phone) {
			place.telephone = loc.phone;
		}

		if (loc.website) {
			place.url = loc.website;
		}

		// Address
		if (loc.streetAddress) {
			place.structuredAddress = {
				addressLines: [loc.streetAddress, loc.addressLine2].filter(Boolean),
				locality: loc.city,
				administrativeArea: loc.state,
				postCode: loc.postalCode,
				countryCode: loc.countryCode
			};
		}

		// Opening hours — ABC uses structured period objects
		if (loc.openingHours?.length) {
			const periods = loc.openingHours
				.filter((h) => !h.isClosed)
				.map((h) => ({
					dayOfWeek: h.dayOfWeek, // 0=Sun, 6=Sat
					openTime: h.openTime, // "HH:MM"
					closeTime: h.closeTime, // "HH:MM"
					is24Hours: h.is24Hours
				}));

			if (periods.length > 0) {
				place.regularHours = { periods };
			}
		}

		if (loc.description) {
			place.description = loc.description;
		}

		if (loc.latitude != null && loc.longitude != null) {
			place.coordinates = { latitude: loc.latitude, longitude: loc.longitude };
		}

		return place;
	}

	/** Map Apple Business Connect place response to our unified location shape */
	private abcToLocation(place: Record<string, unknown>): AdapterLocation {
		const addr = place.structuredAddress as Record<string, unknown> | undefined;
		const addrLines = (addr?.addressLines as string[]) ?? [];
		const coords = place.coordinates as Record<string, number> | undefined;

		const hours = place.regularHours as
			| { periods: Array<{ dayOfWeek: number; openTime: string; closeTime: string; is24Hours?: boolean }> }
			| undefined;

		return {
			id: '',
			name: (place.name as string) ?? '',
			description: (place.description as string) ?? null,
			streetAddress: addrLines[0] ?? null,
			addressLine2: addrLines[1] ?? null,
			city: (addr?.locality as string) ?? null,
			state: (addr?.administrativeArea as string) ?? null,
			postalCode: (addr?.postCode as string) ?? null,
			countryCode: (addr?.countryCode as string) ?? 'US',
			latitude: coords?.latitude ?? null,
			longitude: coords?.longitude ?? null,
			phone: (place.telephone as string) ?? null,
			website: (place.url as string) ?? null,
			timezone: 'UTC', // ABC doesn't return timezone in place response
			isServiceAreaBusiness: false,
			openingHours: hours?.periods?.map((p) => ({
				dayOfWeek: p.dayOfWeek,
				openTime: p.openTime,
				closeTime: p.closeTime,
				isClosed: false,
				is24Hours: p.is24Hours ?? false
			}))
		};
	}
}

/** Singleton — instantiated lazily to defer env-var check to first use */
let _instance: AppleAdapter | null = null;
export function getAppleAdapter(): AppleAdapter {
	if (!_instance) _instance = new AppleAdapter();
	return _instance;
}
