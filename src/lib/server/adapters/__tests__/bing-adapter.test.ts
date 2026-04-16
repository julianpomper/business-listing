/**
 * Bing Places adapter — unit tests
 *
 * Tests cover:
 *   - Authorization URL construction
 *   - Location → Bing payload mapping (locationToBing)
 *   - Bing response → Location mapping (bingToLocation)
 *   - Round-trip mapping
 *   - Review fetch returns empty array
 *   - replyToReview returns "not supported" error
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AdapterLocation } from '../types.js';

// ─── Helpers: extract mapping functions without constructing the adapter ───────
// We import the BingAdapter class with env vars mocked so we can test the mapping
// methods directly.

const ENV_BACKUP = { ...process.env };

function setEnv() {
	process.env.BING_CLIENT_ID = 'test-client-id';
	process.env.BING_CLIENT_SECRET = 'test-client-secret';
	process.env.BING_TENANT_ID = 'test-tenant';
}

function restoreEnv() {
	// Remove keys added by setEnv
	delete process.env.BING_CLIENT_ID;
	delete process.env.BING_CLIENT_SECRET;
	delete process.env.BING_TENANT_ID;
	Object.assign(process.env, ENV_BACKUP);
}

// ─── Base location fixture ────────────────────────────────────────────────────

const BASE_LOCATION: AdapterLocation = {
	id: 'loc-bing-1',
	name: 'Bing Test Café',
	countryCode: 'US',
	timezone: 'America/Chicago',
	isServiceAreaBusiness: false
};

// ─── Authorization URL tests ──────────────────────────────────────────────────

describe('Bing authorization URL construction', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('builds a valid Microsoft OAuth authorization URL', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		const adapter = new BingAdapter();

		const url = new URL(
			adapter.getAuthorizationUrl({
				redirectUri: 'https://app.example.com/callback/bing',
				state: 'state-xyz-789'
			})
		);

		expect(url.hostname).toBe('login.microsoftonline.com');
		expect(url.pathname).toContain('/oauth2/v2.0/authorize');
		expect(url.searchParams.get('client_id')).toBe('test-client-id');
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('state')).toBe('state-xyz-789');
		expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.com/callback/bing');
		expect(url.searchParams.get('scope')).toContain('https://bingplaces.com/.default');
	});

	it('uses the configured tenant ID in the auth URL', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		const adapter = new BingAdapter();

		const url = adapter.getAuthorizationUrl({
			redirectUri: 'https://example.com/cb',
			state: 'st'
		});

		expect(url).toContain('test-tenant');
	});

	it('defaults to "common" tenant when BING_TENANT_ID is not set', async () => {
		delete process.env.BING_TENANT_ID;
		const { BingAdapter } = await import('../bing/index.js');
		const adapter = new BingAdapter();

		const url = adapter.getAuthorizationUrl({
			redirectUri: 'https://example.com/cb',
			state: 'st'
		});

		expect(url).toContain('common');
	});

	it('throws when required env vars are missing', async () => {
		delete process.env.BING_CLIENT_ID;
		const { BingAdapter } = await import('../bing/index.js');

		expect(() => new BingAdapter()).toThrow(/BING_CLIENT_ID/);
	});
});

// ─── locationToBing tests ─────────────────────────────────────────────────────

describe('Bing location mapping — locationToBing', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	async function getAdapter() {
		const { BingAdapter } = await import('../bing/index.js');
		return new BingAdapter();
	}

	it('maps business name correctly', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing(BASE_LOCATION);
		expect(result.businessName).toBe('Bing Test Café');
	});

	it('maps phone and website', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			phone: '+1-800-555-0100',
			website: 'https://bingcafe.example.com'
		});
		expect(result.phone).toBe('+1-800-555-0100');
		expect(result.websiteUrl).toBe('https://bingcafe.example.com');
	});

	it('maps description', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			description: 'A great place for coffee and code'
		});
		expect(result.description).toBe('A great place for coffee and code');
	});

	it('maps full address into the address block', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			streetAddress: '500 N Michigan Ave',
			addressLine2: 'Suite 100',
			city: 'Chicago',
			state: 'IL',
			postalCode: '60611'
		});

		const addr = result.address as Record<string, unknown>;
		expect(addr.addressLine1).toBe('500 N Michigan Ave');
		expect(addr.addressLine2).toBe('Suite 100');
		expect(addr.city).toBe('Chicago');
		expect(addr.stateOrProvince).toBe('IL');
		expect(addr.postalCode).toBe('60611');
		expect(addr.countryOrRegion).toBe('US');
	});

	it('omits address when no streetAddress provided', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({ ...BASE_LOCATION, city: 'Seattle' });
		expect(result.address).toBeUndefined();
	});

	it('maps lat/lng into geoCoordinates', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			latitude: 41.8781,
			longitude: -87.6298
		});

		const coords = result.geoCoordinates as Record<string, number>;
		expect(coords.latitude).toBe(41.8781);
		expect(coords.longitude).toBe(-87.6298);
	});

	it('omits geoCoordinates when lat/lng are null', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({ ...BASE_LOCATION, latitude: null, longitude: null });
		expect(result.geoCoordinates).toBeUndefined();
	});

	it('maps open days into businessHours using day names', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 6, openTime: '10:00', closeTime: '14:00', isClosed: false, is24Hours: false }
			]
		});

		const hours = result.businessHours as Record<string, Record<string, unknown>>;
		expect(hours.MONDAY).toEqual({ openTime: '09:00', closeTime: '17:00' });
		expect(hours.SATURDAY).toEqual({ openTime: '10:00', closeTime: '14:00' });
	});

	it('marks closed days with isClosed flag', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false }
			]
		});

		const hours = result.businessHours as Record<string, Record<string, unknown>>;
		expect(hours.SUNDAY).toEqual({ isClosed: true });
	});

	it('marks 24-hour days with is24Hours flag', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 3, openTime: '00:00', closeTime: '23:59', isClosed: false, is24Hours: true }
			]
		});

		const hours = result.businessHours as Record<string, Record<string, unknown>>;
		expect(hours.WEDNESDAY).toEqual({ is24Hours: true });
	});

	it('omits businessHours when no openingHours provided', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToBing(BASE_LOCATION);
		expect(result.businessHours).toBeUndefined();
	});
});

// ─── bingToLocation tests ─────────────────────────────────────────────────────

describe('Bing location mapping — bingToLocation', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	async function getAdapter() {
		const { BingAdapter } = await import('../bing/index.js');
		return new BingAdapter();
	}

	it('maps a full Bing API location response', async () => {
		const adapter = await getAdapter();
		const loc = adapter.bingToLocation({
			businessName: 'Lakeview Diner',
			description: 'Classic American diner',
			phone: '+1-312-555-0150',
			websiteUrl: 'https://lakeviewdiner.example.com',
			address: {
				addressLine1: '2100 N Clark St',
				addressLine2: 'Unit B',
				city: 'Chicago',
				stateOrProvince: 'IL',
				postalCode: '60614',
				countryOrRegion: 'US'
			},
			geoCoordinates: { latitude: 41.9225, longitude: -87.6389 },
			businessHours: {
				MONDAY: { openTime: '07:00', closeTime: '22:00' },
				TUESDAY: { openTime: '07:00', closeTime: '22:00' }
			}
		});

		expect(loc.name).toBe('Lakeview Diner');
		expect(loc.description).toBe('Classic American diner');
		expect(loc.phone).toBe('+1-312-555-0150');
		expect(loc.website).toBe('https://lakeviewdiner.example.com');
		expect(loc.streetAddress).toBe('2100 N Clark St');
		expect(loc.addressLine2).toBe('Unit B');
		expect(loc.city).toBe('Chicago');
		expect(loc.state).toBe('IL');
		expect(loc.postalCode).toBe('60614');
		expect(loc.countryCode).toBe('US');
		expect(loc.latitude).toBe(41.9225);
		expect(loc.longitude).toBe(-87.6389);
		expect(loc.openingHours).toHaveLength(2);
		expect(loc.openingHours![0].dayOfWeek).toBe(1); // MONDAY
	});

	it('handles missing optional fields gracefully', async () => {
		const adapter = await getAdapter();
		const loc = adapter.bingToLocation({ businessName: 'Minimal Biz' });

		expect(loc.name).toBe('Minimal Biz');
		expect(loc.description).toBeNull();
		expect(loc.phone).toBeNull();
		expect(loc.website).toBeNull();
		expect(loc.streetAddress).toBeNull();
		expect(loc.countryCode).toBe('US'); // default
		expect(loc.latitude).toBeNull();
		expect(loc.longitude).toBeNull();
		expect(loc.openingHours).toBeUndefined();
	});

	it('maps all seven days correctly', async () => {
		const adapter = await getAdapter();
		const loc = adapter.bingToLocation({
			businessName: 'Seven Days',
			businessHours: {
				SUNDAY: { openTime: '10:00', closeTime: '18:00' },
				MONDAY: { openTime: '09:00', closeTime: '17:00' },
				TUESDAY: { openTime: '09:00', closeTime: '17:00' },
				WEDNESDAY: { openTime: '09:00', closeTime: '17:00' },
				THURSDAY: { openTime: '09:00', closeTime: '17:00' },
				FRIDAY: { openTime: '09:00', closeTime: '20:00' },
				SATURDAY: { openTime: '10:00', closeTime: '18:00' }
			}
		});

		expect(loc.openingHours).toHaveLength(7);
		const days = loc.openingHours!.map((h) => h.dayOfWeek).sort((a, b) => a - b);
		expect(days).toEqual([0, 1, 2, 3, 4, 5, 6]);
	});

	it('round-trips a full location through both mappers', async () => {
		const adapter = await getAdapter();

		const original: AdapterLocation = {
			id: 'rt-bing-01',
			name: 'Round-Trip Bistro',
			description: 'From Bing to Bing',
			streetAddress: '99 Wacker Dr',
			addressLine2: null,
			city: 'Chicago',
			state: 'IL',
			postalCode: '60606',
			countryCode: 'US',
			phone: '+1-312-555-9999',
			website: 'https://bistro.example.com',
			timezone: 'America/Chicago',
			isServiceAreaBusiness: false,
			latitude: 41.8858,
			longitude: -87.6363,
			openingHours: [
				{ dayOfWeek: 1, openTime: '11:00', closeTime: '21:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 2, openTime: '11:00', closeTime: '21:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false }
			]
		};

		const bingPayload = adapter.locationToBing(original);
		const roundTripped = adapter.bingToLocation(bingPayload);

		expect(roundTripped.name).toBe(original.name);
		expect(roundTripped.phone).toBe(original.phone);
		expect(roundTripped.website).toBe(original.website);
		expect(roundTripped.streetAddress).toBe(original.streetAddress);
		expect(roundTripped.city).toBe(original.city);
		expect(roundTripped.postalCode).toBe(original.postalCode);
		expect(roundTripped.countryCode).toBe(original.countryCode);
		expect(roundTripped.latitude).toBe(original.latitude);
		expect(roundTripped.longitude).toBe(original.longitude);
		// 3 days mapped (including 1 closed)
		expect(roundTripped.openingHours).toHaveLength(3);
	});
});

// ─── Reviews — not supported ──────────────────────────────────────────────────

describe('Bing fetchReviews — not supported', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns an empty array', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		const adapter = new BingAdapter();

		const reviews = await adapter.fetchReviews('accounts/123/locations/456', {
			accessToken: 'tok'
		});

		expect(reviews).toEqual([]);
	});
});

// ─── replyToReview — not supported ───────────────────────────────────────────

describe('Bing replyToReview — not supported', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success=false with an explanatory message', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		const adapter = new BingAdapter();

		const result = await adapter.replyToReview('rev-001', 'Thank you!', { accessToken: 'tok' });

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Bing/i);
		expect(result.error).toMatch(/review replies/i);
	});
});

// ─── Registry integration ─────────────────────────────────────────────────────

describe('Bing adapter registry registration', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('is registered under the "bing" platform slug', async () => {
		const { getRegisteredPlatforms, resetAdapterInstances } = await import('../registry.js');
		resetAdapterInstances();
		expect(getRegisteredPlatforms()).toContain('bing');
	});
});

// ─── Fetch-mocked integration tests ──────────────────────────────────────────
// These construct a real BingAdapter with test env vars and stub global fetch.

function setupBingEnv() {
	process.env.BING_CLIENT_ID = 'test-client-id';
	process.env.BING_CLIENT_SECRET = 'test-client-secret';
	process.env.BING_TENANT_ID = 'test-tenant';
}

function teardownBingEnv() {
	delete process.env.BING_CLIENT_ID;
	delete process.env.BING_CLIENT_SECRET;
	delete process.env.BING_TENANT_ID;
	vi.restoreAllMocks();
}

function makeBingLocation(overrides: Partial<AdapterLocation> = {}): AdapterLocation {
	return {
		id: 'loc-bing-int-1',
		name: 'Integration Café',
		countryCode: 'US',
		timezone: 'America/Chicago',
		isServiceAreaBusiness: false,
		...overrides
	};
}

// ─── exchangeCode ─────────────────────────────────────────────────────────────

describe('BingAdapter — exchangeCode (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('exchanges an auth code for tokens and parses the response', async () => {
		const expiresIn = 3600;
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					access_token: 'ms-access-token',
					refresh_token: 'ms-refresh-token',
					expires_in: expiresIn,
					token_type: 'Bearer'
				}),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore — dynamic import
		const adapter = new BingAdapter();
		const tokens = await adapter.exchangeCode({ code: 'auth-code-xyz', redirectUri: 'https://app.example.com/cb' });

		expect(tokens.accessToken).toBe('ms-access-token');
		expect(tokens.refreshToken).toBe('ms-refresh-token');
		expect(tokens.expiresAt).toBeInstanceOf(Date);
		// expiresAt should be roughly now + 3600s
		const diffMs = tokens.expiresAt!.getTime() - Date.now();
		expect(diffMs).toBeGreaterThan((expiresIn - 10) * 1000);
		expect(diffMs).toBeLessThan((expiresIn + 10) * 1000);
	});

	it('does NOT parse id_token claims — externalAccountId and externalAccountName are left unset', async () => {
		// Security fix: id_token payload must not be decoded without signature verification.
		// Even when Microsoft returns an id_token, the adapter must ignore it to prevent
		// a forged token from injecting arbitrary oid/name claims. externalAccountId is
		// resolved later via an authenticated API call (fetchAccountId).
		const claims = { oid: 'user-oid-001', name: 'Test User' };
		const payloadB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
		const fakeIdToken = `header.${payloadB64}.signature`;

		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					access_token: 'at',
					refresh_token: 'rt',
					expires_in: 1800,
					id_token: fakeIdToken
				}),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const tokens = await adapter.exchangeCode({ code: 'code-oid', redirectUri: 'https://app.example.com/cb' });

		expect(tokens.externalAccountId).toBeUndefined();
		expect(tokens.externalAccountName).toBeUndefined();
	});

	it('throws on non-OK token response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('invalid_grant', { status: 400 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		await expect(
			adapter.exchangeCode({ code: 'bad-code', redirectUri: 'https://app.example.com/cb' })
		).rejects.toThrow(/token exchange failed/i);
	});
});

// ─── refreshAccessToken ───────────────────────────────────────────────────────

describe('BingAdapter — refreshAccessToken (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('returns a new accessToken and expiresAt', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({ access_token: 'new-access-token', expires_in: 7200 }),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.refreshAccessToken('old-refresh-token');

		expect(result.accessToken).toBe('new-access-token');
		expect(result.expiresAt).toBeInstanceOf(Date);
	});

	it('throws on non-OK refresh response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('invalid_grant', { status: 401 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		await expect(adapter.refreshAccessToken('expired-token')).rejects.toThrow(/token refresh failed/i);
	});
});

// ─── upsertLocation ───────────────────────────────────────────────────────────

describe('BingAdapter — upsertLocation (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('POSTs to create a new listing when no existing path', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({ locationId: 'new-loc-id-abc' }),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-create', externalAccountId: 'acct-001' }
		);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('POST');
		expect(url).toContain('/accounts/acct-001/locations');

		expect(result.success).toBe(true);
		expect(result.externalId).toBe('accounts/acct-001/locations/new-loc-id-abc');
		expect(result.platformMetadata).toMatchObject({ accountId: 'acct-001', locationId: 'new-loc-id-abc' });
	});

	it('PUTs to update when googlePlaceId is an existing resource path', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({ locationId: 'existing-loc-id' }),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: 'accounts/acct-001/locations/existing-loc-id' }),
			{ accessToken: 'tok-update', externalAccountId: 'acct-001' }
		);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('PUT');
		expect(url).toContain('accounts/acct-001/locations/existing-loc-id');

		expect(result.success).toBe(true);
	});

	it('fetches accountId from /accounts when externalAccountId is absent', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			// First call: fetchAccountId
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ accounts: [{ accountId: 'fetched-acct-id' }] }),
					{ status: 200 }
				)
			)
			// Second call: create location
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ locationId: 'fresh-loc-id' }),
					{ status: 200 }
				)
			);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-noacct' } // no externalAccountId
		);

		expect(fetchSpy).toHaveBeenCalledTimes(2);
		// First call must be to /accounts endpoint
		const [firstUrl] = fetchSpy.mock.calls[0];
		expect(firstUrl).toContain('/accounts');

		expect(result.success).toBe(true);
		expect(result.externalId).toBe('accounts/fetched-acct-id/locations/fresh-loc-id');
	});

	it('returns success=false when accessToken is missing', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(makeBingLocation(), { accessToken: undefined });
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/access token/i);
	});

	it('returns success=false when accountId cannot be resolved', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Unauthorized', { status: 401 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-bad' } // no externalAccountId → will try to fetch
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/account ID/i);
	});

	it('returns success=false on non-OK create response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ message: 'Bad Request' }), { status: 400 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-err', externalAccountId: 'acct-001' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Bing create failed/i);
	});

	it('returns success=false on non-OK update response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ message: 'Conflict' }), { status: 409 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.upsertLocation(
			makeBingLocation({ googlePlaceId: 'accounts/acct-001/locations/loc-id' }),
			{ accessToken: 'tok-err', externalAccountId: 'acct-001' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Bing update failed/i);
	});

	it('sends business name and address in the request body', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ locationId: 'loc-payload-check' }), { status: 200 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		await adapter.upsertLocation(
			makeBingLocation({
				googlePlaceId: null,
				streetAddress: '123 Test St',
				city: 'Testville',
				state: 'TX',
				postalCode: '78701'
			}),
			{ accessToken: 'tok-body', externalAccountId: 'acct-001' }
		);

		const [, init] = fetchSpy.mock.calls[0];
		const body = JSON.parse((init as RequestInit).body as string);
		expect(body.businessName).toBe('Integration Café');
		expect(body.address.addressLine1).toBe('123 Test St');
		expect(body.address.city).toBe('Testville');
	});
});

// ─── deleteLocation ───────────────────────────────────────────────────────────

describe('BingAdapter — deleteLocation (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('PUTs CLOSED_PERMANENTLY to soft-delete a listing', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('{}', { status: 200 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.deleteLocation(
			'accounts/acct-001/locations/loc-del-001',
			{ accessToken: 'tok-del' }
		);

		expect(result.success).toBe(true);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('PUT');
		expect(url).toContain('accounts/acct-001/locations/loc-del-001');
		const body = JSON.parse((init as RequestInit).body as string);
		expect(body.status).toBe('CLOSED_PERMANENTLY');
	});

	it('treats 404 as success (listing already removed)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Not Found', { status: 404 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.deleteLocation(
			'accounts/acct-001/locations/loc-gone',
			{ accessToken: 'tok-del' }
		);

		expect(result.success).toBe(true);
	});

	it('returns success=false when accessToken is missing', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.deleteLocation(
			'accounts/acct-001/locations/loc-001',
			{ accessToken: undefined }
		);
		expect(result.success).toBe(false);
	});

	it('returns success=false on non-OK non-404 response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ message: 'Internal Server Error' }), { status: 500 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const result = await adapter.deleteLocation(
			'accounts/acct-001/locations/loc-err',
			{ accessToken: 'tok-del' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Bing close failed/i);
	});
});

// ─── fetchListing ─────────────────────────────────────────────────────────────

describe('BingAdapter — fetchListing (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('fetches and maps a location from the Bing API', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					businessName: 'Fetched Bistro',
					phone: '+1-312-555-0101',
					websiteUrl: 'https://fetched.example.com',
					address: {
						addressLine1: '500 W Madison St',
						city: 'Chicago',
						stateOrProvince: 'IL',
						postalCode: '60661',
						countryOrRegion: 'US'
					},
					geoCoordinates: { latitude: 41.8827, longitude: -87.6411 }
				}),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const loc = await adapter.fetchListing(
			'accounts/acct-001/locations/loc-fetch-01',
			{ accessToken: 'tok-fetch' }
		);

		expect(loc).not.toBeNull();
		expect(loc!.name).toBe('Fetched Bistro');
		expect(loc!.phone).toBe('+1-312-555-0101');
		expect(loc!.website).toBe('https://fetched.example.com');
		expect(loc!.streetAddress).toBe('500 W Madison St');
		expect(loc!.city).toBe('Chicago');
		expect(loc!.state).toBe('IL');
		expect(loc!.postalCode).toBe('60661');
		expect(loc!.countryCode).toBe('US');
		expect(loc!.latitude).toBe(41.8827);
		expect(loc!.longitude).toBe(-87.6411);
	});

	it('returns null on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Not Found', { status: 404 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const loc = await adapter.fetchListing(
			'accounts/acct-001/locations/loc-missing',
			{ accessToken: 'tok-fetch' }
		);
		expect(loc).toBeNull();
	});

	it('returns null when accessToken is missing', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const loc = await adapter.fetchListing(
			'accounts/acct-001/locations/loc-001',
			{ accessToken: undefined }
		);
		expect(loc).toBeNull();
	});

	it('returns null on fetch error (network failure)', async () => {
		vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const loc = await adapter.fetchListing(
			'accounts/acct-001/locations/loc-001',
			{ accessToken: 'tok-fetch' }
		);
		expect(loc).toBeNull();
	});
});

// ─── listLocations ────────────────────────────────────────────────────────────

describe('BingAdapter — listLocations (fetch-mocked)', () => {
	beforeEach(() => { setupBingEnv(); vi.resetModules(); });
	afterEach(teardownBingEnv);

	it('paginates through all locations', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			// Page 1: full page of 100 (simulate with 2 for test brevity, but use <100 to stop)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						locations: [
							{ locationId: 'loc-001', businessName: 'Place One', address: { countryOrRegion: 'US' } },
							{ locationId: 'loc-002', businessName: 'Place Two', address: { countryOrRegion: 'US' } }
						]
					}),
					{ status: 200 }
				)
			);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({
			accessToken: 'tok-list',
			externalAccountId: 'acct-001'
		});

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(results).toHaveLength(2);
		expect(results[0].externalId).toBe('accounts/acct-001/locations/loc-001');
		expect(results[0].name).toBe('Place One');
		expect(results[1].externalId).toBe('accounts/acct-001/locations/loc-002');
	});

	it('fetches accountId when externalAccountId is absent', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			// fetchAccountId call
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ accounts: [{ accountId: 'auto-acct-id' }] }),
					{ status: 200 }
				)
			)
			// listLocations call
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						locations: [{ locationId: 'loc-x', businessName: 'Auto Acct Place' }]
					}),
					{ status: 200 }
				)
			);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({ accessToken: 'tok-list' });

		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(results).toHaveLength(1);
		expect(results[0].externalId).toBe('accounts/auto-acct-id/locations/loc-x');
	});

	it('handles both "locations" and "value" response shapes', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					value: [
						{ locationId: 'loc-v1', businessName: 'Value Shape Place' }
					]
				}),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({
			accessToken: 'tok-list',
			externalAccountId: 'acct-001'
		});

		expect(results).toHaveLength(1);
		expect(results[0].name).toBe('Value Shape Place');
	});

	it('returns empty array when accessToken is missing', async () => {
		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({ accessToken: undefined });
		expect(results).toEqual([]);
	});

	it('returns empty array when accountId cannot be resolved', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Unauthorized', { status: 401 })
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({ accessToken: 'tok-bad' });
		expect(results).toEqual([]);
	});

	it('stops early on non-OK page response', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ accounts: [{ accountId: 'acct-001' }] }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response('Server Error', { status: 500 })
			);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		// No externalAccountId → will fetch account first, then fail on listLocations
		const results = await adapter.listLocations({ accessToken: 'tok-list' });
		expect(results).toEqual([]);
	});

	it('skips locations without a locationId', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					locations: [
						{ businessName: 'No ID Place' }, // missing locationId
						{ locationId: 'loc-valid', businessName: 'Valid Place' }
					]
				}),
				{ status: 200 }
			)
		);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({
			accessToken: 'tok-list',
			externalAccountId: 'acct-001'
		});

		expect(results).toHaveLength(1);
		expect(results[0].externalId).toBe('accounts/acct-001/locations/loc-valid');
	});

	it('uses $top and $skip pagination params in requests', async () => {
		// Return exactly 100 items on page 1 (triggers a second page request), then empty
		const page1Locations = Array.from({ length: 100 }, (_, i) => ({
			locationId: `loc-${i}`,
			businessName: `Place ${i}`
		}));

		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ locations: page1Locations }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ locations: [] }), { status: 200 })
			);

		const { BingAdapter } = await import('../bing/index.js');
		// @ts-ignore
		const adapter = new BingAdapter();
		const results = await adapter.listLocations({
			accessToken: 'tok-list',
			externalAccountId: 'acct-001'
		});

		expect(fetchSpy).toHaveBeenCalledTimes(2);

		// First request: $skip=0, $top=100 (URL encodes $ as %24)
		const firstUrl = fetchSpy.mock.calls[0][0] as string;
		const firstDecoded = decodeURIComponent(firstUrl);
		expect(firstDecoded).toContain('$top=100');
		expect(firstDecoded).toContain('$skip=0');

		// Second request: $skip=100
		const secondUrl = fetchSpy.mock.calls[1][0] as string;
		const secondDecoded = decodeURIComponent(secondUrl);
		expect(secondDecoded).toContain('$skip=100');

		expect(results).toHaveLength(100);
	});
});
