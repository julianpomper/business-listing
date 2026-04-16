/**
 * Yelp adapter — unit tests
 *
 * Tests cover:
 *   - Authorization URL construction
 *   - Location → Yelp payload mapping (locationToYelp)
 *   - Yelp response → Location mapping (yelpToLocation)
 *   - Round-trip mapping
 *   - fetchReviews response parsing
 *   - replyToReview HTTP call
 *   - deleteLocation — not supported (returns success)
 *   - Registry registration
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AdapterLocation } from '../types.js';

// ─── Env helpers ──────────────────────────────────────────────────────────────

function setEnv() {
	process.env.YELP_CLIENT_ID = 'test-yelp-client-id';
	process.env.YELP_CLIENT_SECRET = 'test-yelp-client-secret';
}

function restoreEnv() {
	delete process.env.YELP_CLIENT_ID;
	delete process.env.YELP_CLIENT_SECRET;
}

// ─── Base location fixture ────────────────────────────────────────────────────

const BASE_LOCATION: AdapterLocation = {
	id: 'loc-yelp-1',
	name: 'Yelp Test Café',
	countryCode: 'US',
	timezone: 'America/Los_Angeles',
	isServiceAreaBusiness: false
};

// ─── Authorization URL tests ──────────────────────────────────────────────────

describe('Yelp authorization URL construction', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('builds a valid Yelp OAuth authorization URL', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const url = new URL(
			adapter.getAuthorizationUrl({
				redirectUri: 'https://app.example.com/callback/yelp',
				state: 'state-abc-123'
			})
		);

		expect(url.hostname).toBe('www.yelp.com');
		expect(url.pathname).toBe('/oauth2/authorize');
		expect(url.searchParams.get('client_id')).toBe('test-yelp-client-id');
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('state')).toBe('state-abc-123');
		expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.com/callback/yelp');
		expect(url.searchParams.get('scope')).toContain('r_business_admin');
	});

	it('throws on getAuthorizationUrl when YELP_CLIENT_ID is missing', async () => {
		delete process.env.YELP_CLIENT_ID;
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		expect(() =>
			adapter.getAuthorizationUrl({ redirectUri: 'https://example.com/cb', state: 'st' })
		).toThrow(/YELP_CLIENT_ID/);
	});

	it('throws on exchangeCode when YELP_CLIENT_SECRET is missing', async () => {
		delete process.env.YELP_CLIENT_SECRET;
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		// clientId is still set; exchangeCode requires both credentials.
		await expect(
			adapter.exchangeCode({ code: 'code', redirectUri: 'https://example.com/cb' })
		).rejects.toThrow(/YELP_CLIENT_SECRET|required/i);
	});
});

// ─── locationToYelp mapping tests ────────────────────────────────────────────

describe('Yelp location mapping — locationToYelp', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	async function getAdapter() {
		const { YelpAdapter } = await import('../yelp/index.js');
		return new YelpAdapter();
	}

	it('maps phone correctly', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({ ...BASE_LOCATION, phone: '+1-415-555-0100' });
		expect(result.phone).toBe('+1-415-555-0100');
	});

	it('maps website to url field', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({
			...BASE_LOCATION,
			website: 'https://yelptest.example.com'
		});
		expect(result.url).toBe('https://yelptest.example.com');
	});

	it('omits phone and url when not provided', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp(BASE_LOCATION);
		expect(result.phone).toBeUndefined();
		expect(result.url).toBeUndefined();
	});

	it('maps open days into Yelp hours format', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false }, // Mon
				{ dayOfWeek: 6, openTime: '10:00', closeTime: '14:00', isClosed: false, is24Hours: false }  // Sat
			]
		});

		const hoursBlock = (result.hours as Record<string, unknown>[])?.[0];
		expect(hoursBlock).toBeDefined();
		expect(hoursBlock.hours_type).toBe('REGULAR');

		const open = hoursBlock.open as Record<string, unknown>[];
		expect(open).toHaveLength(2);

		// Monday (DOW 1 → Yelp day 0)
		const mon = open.find((s) => s.day === 0);
		expect(mon).toBeDefined();
		expect(mon!.start).toBe('0900');
		expect(mon!.end).toBe('1700');
		expect(mon!.is_overnight).toBe(false);

		// Saturday (DOW 6 → Yelp day 5)
		const sat = open.find((s) => s.day === 5);
		expect(sat).toBeDefined();
		expect(sat!.start).toBe('1000');
		expect(sat!.end).toBe('1400');
	});

	it('skips closed days in hours payload', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false },
				{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false }
			]
		});

		const hoursBlock = (result.hours as Record<string, unknown>[])?.[0];
		const open = hoursBlock.open as Record<string, unknown>[];
		// Only Monday should be present — Sunday (closed) is omitted
		expect(open).toHaveLength(1);
	});

	it('marks 24-hour days with is_overnight and 0000/0000', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({
			...BASE_LOCATION,
			openingHours: [
				{ dayOfWeek: 2, openTime: '00:00', closeTime: '23:59', isClosed: false, is24Hours: true }
			]
		});

		const hoursBlock = (result.hours as Record<string, unknown>[])?.[0];
		const open = hoursBlock.open as Record<string, unknown>[];
		expect(open[0].is_overnight).toBe(true);
		expect(open[0].start).toBe('0000');
		expect(open[0].end).toBe('0000');
	});

	it('sets is_overnight for overnight shifts', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp({
			...BASE_LOCATION,
			openingHours: [
				// Close at 02:00 next day
				{ dayOfWeek: 5, openTime: '22:00', closeTime: '02:00', isClosed: false, is24Hours: false }
			]
		});

		const hoursBlock = (result.hours as Record<string, unknown>[])?.[0];
		const open = hoursBlock.open as Record<string, unknown>[];
		expect(open[0].is_overnight).toBe(true);
	});

	it('omits hours when no openingHours provided', async () => {
		const adapter = await getAdapter();
		const result = adapter.locationToYelp(BASE_LOCATION);
		expect(result.hours).toBeUndefined();
	});
});

// ─── yelpToLocation mapping tests ────────────────────────────────────────────

describe('Yelp location mapping — yelpToLocation', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	async function getAdapter() {
		const { YelpAdapter } = await import('../yelp/index.js');
		return new YelpAdapter();
	}

	it('maps a full Yelp API business response', async () => {
		const adapter = await getAdapter();
		const loc = adapter.yelpToLocation({
			id: 'mission-coffee-sf',
			name: 'Mission Coffee',
			phone: '+14155550190',
			url: 'https://www.yelp.com/biz/mission-coffee-sf',
			location: {
				address1: '3000 Mission St',
				address2: 'Suite A',
				city: 'San Francisco',
				state: 'CA',
				zip_code: '94110',
				country: 'US'
			},
			coordinates: { latitude: 37.7499, longitude: -122.4194 },
			hours: [
				{
					hours_type: 'REGULAR',
					open: [
						{ day: 0, start: '0700', end: '1800', is_overnight: false }, // Mon
						{ day: 6, start: '0900', end: '1500', is_overnight: false }  // Sun
					]
				}
			]
		});

		expect(loc.name).toBe('Mission Coffee');
		expect(loc.phone).toBe('+14155550190');
		expect(loc.website).toBe('https://www.yelp.com/biz/mission-coffee-sf');
		expect(loc.streetAddress).toBe('3000 Mission St');
		expect(loc.addressLine2).toBe('Suite A');
		expect(loc.city).toBe('San Francisco');
		expect(loc.state).toBe('CA');
		expect(loc.postalCode).toBe('94110');
		expect(loc.countryCode).toBe('US');
		expect(loc.latitude).toBe(37.7499);
		expect(loc.longitude).toBe(-122.4194);
		expect(loc.openingHours).toHaveLength(2);

		// Yelp day 0 = Monday → DOW 1
		const mon = loc.openingHours!.find((h) => h.dayOfWeek === 1);
		expect(mon).toBeDefined();
		expect(mon!.openTime).toBe('07:00');
		expect(mon!.closeTime).toBe('18:00');

		// Yelp day 6 = Sunday → DOW 0
		const sun = loc.openingHours!.find((h) => h.dayOfWeek === 0);
		expect(sun).toBeDefined();
	});

	it('handles missing optional fields gracefully', async () => {
		const adapter = await getAdapter();
		const loc = adapter.yelpToLocation({ id: 'bare-biz', name: 'Bare Biz' });

		expect(loc.name).toBe('Bare Biz');
		expect(loc.phone).toBeNull();
		expect(loc.website).toBeNull();
		expect(loc.streetAddress).toBeNull();
		expect(loc.city).toBeNull();
		expect(loc.countryCode).toBe('US');
		expect(loc.latitude).toBeNull();
		expect(loc.longitude).toBeNull();
		expect(loc.description).toBeNull();
		expect(loc.openingHours).toBeUndefined();
	});

	it('only uses REGULAR hours block when multiple hour types exist', async () => {
		const adapter = await getAdapter();
		const loc = adapter.yelpToLocation({
			name: 'Hours Test',
			hours: [
				{ hours_type: 'HAPPY_HOUR', open: [{ day: 1, start: '1500', end: '1800', is_overnight: false }] },
				{ hours_type: 'REGULAR', open: [{ day: 0, start: '0900', end: '1700', is_overnight: false }] }
			]
		});

		// Should only contain the REGULAR block's day (Mon)
		expect(loc.openingHours).toHaveLength(1);
		expect(loc.openingHours![0].dayOfWeek).toBe(1); // Yelp day 0 → DOW 1
	});

	it('round-trips phone and website through both mappers', async () => {
		const adapter = await getAdapter();

		const original: AdapterLocation = {
			id: 'rt-yelp-01',
			name: 'Round-Trip Roastery',
			countryCode: 'US',
			timezone: 'America/Los_Angeles',
			isServiceAreaBusiness: false,
			phone: '+1-415-555-0199',
			website: 'https://roastery.example.com',
			openingHours: [
				{ dayOfWeek: 1, openTime: '07:00', closeTime: '19:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 2, openTime: '07:00', closeTime: '19:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false }
			]
		};

		const yelpPayload = adapter.locationToYelp(original);

		// Simulate a Yelp API response with those hours returned
		const fakeApiResponse: Record<string, unknown> = {
			id: 'yelp-rt-id',
			name: original.name,
			phone: original.phone,
			url: original.website,
			hours: yelpPayload.hours
		};

		const roundTripped = adapter.yelpToLocation(fakeApiResponse);

		expect(roundTripped.name).toBe(original.name);
		expect(roundTripped.phone).toBe(original.phone);
		expect(roundTripped.website).toBe(original.website);
		// Closed day is omitted in Yelp format, so only 2 open days come back
		expect(roundTripped.openingHours).toHaveLength(2);
	});
});

// ─── fetchReviews tests ───────────────────────────────────────────────────────

describe('Yelp fetchReviews', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns parsed reviews on success', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({
				reviews: [
					{
						id: 'rev-001',
						rating: 5,
						text: 'Great coffee!',
						time_created: '2024-03-01 10:00:00',
						user: { name: 'Alice', image_url: 'https://example.com/alice.jpg' }
					},
					{
						id: 'rev-002',
						rating: 4,
						text: 'Good vibes.',
						time_created: '2024-02-15 09:00:00',
						user: { name: 'Bob', image_url: null }
					}
				]
			})
		});
		vi.stubGlobal('fetch', mockFetch);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const reviews = await adapter.fetchReviews('mission-coffee-sf', { accessToken: 'tok-abc' });

		expect(reviews).toHaveLength(2);
		expect(reviews[0].externalId).toBe('rev-001');
		expect(reviews[0].rating).toBe(5);
		expect(reviews[0].body).toBe('Great coffee!');
		expect(reviews[0].reviewerName).toBe('Alice');
		expect(reviews[0].reviewerPhotoUrl).toBe('https://example.com/alice.jpg');
		expect(reviews[0].isVerified).toBe(false);
		expect(reviews[0].reviewedAt).toBeInstanceOf(Date);

		expect(reviews[1].reviewerPhotoUrl).toBeUndefined();

		vi.unstubAllGlobals();
	});

	it('returns empty array when fetch fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const reviews = await adapter.fetchReviews('biz-id', { accessToken: 'tok' });
		expect(reviews).toEqual([]);

		vi.unstubAllGlobals();
	});

	it('returns empty array when accessToken is missing', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const reviews = await adapter.fetchReviews('biz-id', {});
		expect(reviews).toEqual([]);
	});
});

// ─── replyToReview tests ──────────────────────────────────────────────────────

describe('Yelp replyToReview', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success on 200 response', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const result = await adapter.replyToReview('rev-001', 'Thank you!', {
			accessToken: 'tok',
			externalAccountId: 'my-biz-id'
		});

		expect(result.success).toBe(true);
		vi.unstubAllGlobals();
	});

	it('returns error when externalAccountId is missing', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const result = await adapter.replyToReview('rev-001', 'Thanks!', { accessToken: 'tok' });
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/business ID/i);
	});

	it('returns error on non-2xx response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 403,
				json: async () => ({ error: { code: 'ACCESS_DENIED', description: 'Not allowed' } })
			})
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const result = await adapter.replyToReview('rev-001', 'Thanks!', {
			accessToken: 'tok',
			externalAccountId: 'biz-id'
		});

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Yelp review reply failed/i);
		vi.unstubAllGlobals();
	});
});

// ─── deleteLocation — not supported ──────────────────────────────────────────

describe('Yelp deleteLocation — not supported', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success=false with a portal redirect message', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const result = await adapter.deleteLocation('some-biz-id', { accessToken: 'tok' });

		// Yelp does not support deletion via API — adapter signals this with success=false
		// and an explanatory message pointing to the Yelp for Business portal.
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Yelp/i);
		expect(result.error).toMatch(/biz\.yelp\.com/i);
	});
});

// ─── Registry registration ────────────────────────────────────────────────────

describe('Yelp adapter registry registration', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('is registered under the "yelp" platform slug', async () => {
		const { getRegisteredPlatforms, resetAdapterInstances } = await import('../registry.js');
		resetAdapterInstances();
		expect(getRegisteredPlatforms()).toContain('yelp');
	});
});

// ─── Fetch-mocked integration tests ──────────────────────────────────────────
// These construct a real YelpAdapter with test env vars and stub global fetch.

function setupYelpEnv() {
	process.env.YELP_CLIENT_ID = 'test-yelp-client-id';
	process.env.YELP_CLIENT_SECRET = 'test-yelp-client-secret';
}

function teardownYelpEnv() {
	delete process.env.YELP_CLIENT_ID;
	delete process.env.YELP_CLIENT_SECRET;
	vi.restoreAllMocks();
}

function makeYelpLocation(overrides: Partial<AdapterLocation> = {}): AdapterLocation {
	return {
		id: 'loc-yelp-int-1',
		name: 'Integration Café',
		countryCode: 'US',
		timezone: 'America/Los_Angeles',
		isServiceAreaBusiness: false,
		...overrides
	};
}

// ─── exchangeCode ─────────────────────────────────────────────────────────────

describe('YelpAdapter — exchangeCode (fetch-mocked)', () => {
	beforeEach(() => { setupYelpEnv(); vi.resetModules(); });
	afterEach(teardownYelpEnv);

	it('exchanges an auth code for tokens and parses the response', async () => {
		const expiresIn = 3600;
		vi.spyOn(globalThis, 'fetch')
			// First call: token exchange
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						access_token: 'yelp-access-token',
						refresh_token: 'yelp-refresh-token',
						expires_in: expiresIn,
						token_type: 'Bearer'
					}),
					{ status: 200 }
				)
			)
			// Second call: /businesses/self for account info
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ id: 'biz-owner-id', name: 'Yelp Business Owner' }),
					{ status: 200 }
				)
			);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const tokens = await adapter.exchangeCode({
			code: 'auth-code-xyz',
			redirectUri: 'https://app.example.com/callback/yelp'
		});

		expect(tokens.accessToken).toBe('yelp-access-token');
		expect(tokens.refreshToken).toBe('yelp-refresh-token');
		expect(tokens.expiresAt).toBeInstanceOf(Date);
		const diffMs = tokens.expiresAt!.getTime() - Date.now();
		expect(diffMs).toBeGreaterThan((expiresIn - 10) * 1000);
		expect(diffMs).toBeLessThan((expiresIn + 10) * 1000);
		expect(tokens.externalAccountId).toBe('biz-owner-id');
		expect(tokens.externalAccountName).toBe('Yelp Business Owner');
		expect(tokens.scopes).toContain('r_business_admin');
	});

	it('succeeds even when the /businesses/self call fails (non-fatal)', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ access_token: 'at-noaccount', expires_in: 1800 }),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const tokens = await adapter.exchangeCode({
			code: 'code-noacct',
			redirectUri: 'https://app.example.com/cb'
		});

		expect(tokens.accessToken).toBe('at-noaccount');
		expect(tokens.externalAccountId).toBeUndefined();
		expect(tokens.externalAccountName).toBeUndefined();
	});

	it('handles missing expires_in gracefully (no expiresAt)', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ access_token: 'at-noexpiry' }),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(new Response('{}', { status: 200 }));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const tokens = await adapter.exchangeCode({
			code: 'code-noexpiry',
			redirectUri: 'https://app.example.com/cb'
		});

		expect(tokens.accessToken).toBe('at-noexpiry');
		expect(tokens.expiresAt).toBeUndefined();
	});

	it('throws on non-OK token response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('invalid_grant', { status: 400 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		await expect(
			adapter.exchangeCode({ code: 'bad-code', redirectUri: 'https://app.example.com/cb' })
		).rejects.toThrow(/token exchange failed/i);
	});
});

// ─── refreshAccessToken ───────────────────────────────────────────────────────

describe('YelpAdapter — refreshAccessToken (fetch-mocked)', () => {
	beforeEach(() => { setupYelpEnv(); vi.resetModules(); });
	afterEach(teardownYelpEnv);

	it('returns a new accessToken and expiresAt', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({ access_token: 'new-yelp-token', expires_in: 7200 }),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.refreshAccessToken('old-refresh-token');

		expect(result.accessToken).toBe('new-yelp-token');
		expect(result.expiresAt).toBeInstanceOf(Date);
		const diffMs = result.expiresAt!.getTime() - Date.now();
		expect(diffMs).toBeGreaterThan((7200 - 10) * 1000);
	});

	it('handles missing expires_in (no expiresAt returned)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ access_token: 'no-expiry-token' }), { status: 200 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.refreshAccessToken('some-refresh-token');

		expect(result.accessToken).toBe('no-expiry-token');
		expect(result.expiresAt).toBeUndefined();
	});

	it('throws on non-OK refresh response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('invalid_grant', { status: 401 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		await expect(adapter.refreshAccessToken('expired-token')).rejects.toThrow(/token refresh failed/i);
	});
});

// ─── upsertLocation ───────────────────────────────────────────────────────────

describe('YelpAdapter — upsertLocation (fetch-mocked)', () => {
	beforeEach(() => { setupYelpEnv(); vi.resetModules(); });
	afterEach(teardownYelpEnv);

	it('PUTs to update a Yelp business and returns the listing URL', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					id: 'mission-coffee-sf',
					url: 'https://www.yelp.com/biz/mission-coffee-sf'
				}),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation({ phone: '+1-415-555-0100' }),
			{ accessToken: 'tok-upsert', externalAccountId: 'mission-coffee-sf' }
		);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('PUT');
		expect(url).toContain('/businesses/mission-coffee-sf');

		expect(result.success).toBe(true);
		expect(result.externalId).toBe('mission-coffee-sf');
		expect(result.listingUrl).toBe('https://www.yelp.com/biz/mission-coffee-sf');
		expect(result.platformMetadata).toMatchObject({ businessId: 'mission-coffee-sf' });
	});

	it('falls back to listing URL from id when url not in response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ id: 'biz-no-url' }), { status: 200 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation(),
			{ accessToken: 'tok', externalAccountId: 'biz-no-url' }
		);

		expect(result.success).toBe(true);
		expect(result.listingUrl).toBe('https://www.yelp.com/biz/biz-no-url');
	});

	it('returns success=false when externalAccountId is absent (googlePlaceId not used as fallback)', async () => {
		// The Yelp adapter requires externalAccountId explicitly.
		// Unlike Bing, it does not fall back to googlePlaceId for the business ID.
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation({ googlePlaceId: 'biz-from-place-id' }),
			{ accessToken: 'tok' }
			// Note: no externalAccountId
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/externalAccountId/i);
	});

	it('returns success=false when no credential is provided', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		// Neither accessToken nor apiKey provided
		const result = await adapter.upsertLocation(makeYelpLocation(), {});
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/credential|token/i);
	});

	it('returns success=false when no businessId can be resolved', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation({ googlePlaceId: null }),
			{ accessToken: 'tok' }
		);
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/business ID/i);
	});

	it('returns success=false with rate-limit message on 429', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ error: { code: 'TOO_MANY_REQUESTS' } }), { status: 429 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation(),
			{ accessToken: 'tok', externalAccountId: 'biz-id' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/rate limit/i);
	});

	it('returns success=false on generic non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ error: { code: 'BUSINESS_NOT_FOUND' } }), { status: 404 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation(),
			{ accessToken: 'tok', externalAccountId: 'missing-biz' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Yelp update failed/i);
	});

	it('returns success=false on network failure', async () => {
		vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network failure'));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const result = await adapter.upsertLocation(
			makeYelpLocation(),
			{ accessToken: 'tok', externalAccountId: 'biz-id' }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/adapter error/i);
	});

	it('sends phone and hours in the PUT body', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ id: 'biz-body-check' }), { status: 200 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		await adapter.upsertLocation(
			makeYelpLocation({
				phone: '+1-415-555-9999',
				openingHours: [
					{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false }
				]
			}),
			{ accessToken: 'tok', externalAccountId: 'biz-body-check' }
		);

		const [, init] = fetchSpy.mock.calls[0];
		const body = JSON.parse((init as RequestInit).body as string);
		expect(body.phone).toBe('+1-415-555-9999');
		expect(body.hours).toBeDefined();
		expect(body.hours[0].hours_type).toBe('REGULAR');
	});
});

// ─── fetchListing ─────────────────────────────────────────────────────────────

describe('YelpAdapter — fetchListing (fetch-mocked)', () => {
	beforeEach(() => { setupYelpEnv(); vi.resetModules(); });
	afterEach(teardownYelpEnv);

	it('fetches and maps a Yelp business to AdapterLocation', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					id: 'harbor-diner-sf',
					name: 'Harbor Diner',
					phone: '+14155550200',
					url: 'https://www.yelp.com/biz/harbor-diner-sf',
					location: {
						address1: '100 Harbor Blvd',
						address2: null,
						city: 'San Francisco',
						state: 'CA',
						zip_code: '94107',
						country: 'US'
					},
					coordinates: { latitude: 37.7786, longitude: -122.3893 }
				}),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const loc = await adapter.fetchListing('harbor-diner-sf', { accessToken: 'tok-fetch' });

		expect(loc).not.toBeNull();
		expect(loc!.name).toBe('Harbor Diner');
		expect(loc!.phone).toBe('+14155550200');
		expect(loc!.website).toBe('https://www.yelp.com/biz/harbor-diner-sf');
		expect(loc!.streetAddress).toBe('100 Harbor Blvd');
		expect(loc!.city).toBe('San Francisco');
		expect(loc!.state).toBe('CA');
		expect(loc!.postalCode).toBe('94107');
		expect(loc!.countryCode).toBe('US');
		expect(loc!.latitude).toBe(37.7786);
		expect(loc!.longitude).toBe(-122.3893);
	});

	it('returns null on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Not Found', { status: 404 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const loc = await adapter.fetchListing('missing-biz', { accessToken: 'tok-fetch' });
		expect(loc).toBeNull();
	});

	it('returns null when accessToken is missing', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const loc = await adapter.fetchListing('biz-id', {});
		expect(loc).toBeNull();
	});

	it('returns null on network failure', async () => {
		vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const loc = await adapter.fetchListing('biz-id', { accessToken: 'tok-fetch' });
		expect(loc).toBeNull();
	});

	it('URL-encodes the business ID in the request', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ id: 'biz/with/slashes', name: 'Slashed Biz' }), { status: 200 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		await adapter.fetchListing('biz/with/slashes', { accessToken: 'tok' });

		const [url] = fetchSpy.mock.calls[0];
		expect(url).toContain('biz%2Fwith%2Fslashes');
	});
});

// ─── listLocations ────────────────────────────────────────────────────────────

describe('YelpAdapter — listLocations (fetch-mocked)', () => {
	beforeEach(() => { setupYelpEnv(); vi.resetModules(); });
	afterEach(teardownYelpEnv);

	it('returns mapped locations for a single page', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					businesses: [
						{
							id: 'biz-list-1',
							name: 'Listed Place One',
							location: { city: 'Oakland', country: 'US' }
						},
						{
							id: 'biz-list-2',
							name: 'Listed Place Two',
							location: { city: 'Berkeley', country: 'US' }
						}
					]
				}),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-list' });

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(results).toHaveLength(2);
		expect(results[0].externalId).toBe('biz-list-1');
		expect(results[0].name).toBe('Listed Place One');
		expect(results[1].externalId).toBe('biz-list-2');
	});

	it('paginates when the first page returns a full page of 50', async () => {
		const page1Businesses = Array.from({ length: 50 }, (_, i) => ({
			id: `biz-${i}`,
			name: `Place ${i}`
		}));

		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ businesses: page1Businesses }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						businesses: [{ id: 'biz-50', name: 'Place 50' }]
					}),
					{ status: 200 }
				)
			);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-list' });

		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(results).toHaveLength(51);

		// Verify second page used offset=50
		const secondUrl = fetchSpy.mock.calls[1][0] as string;
		expect(secondUrl).toContain('offset=50');
	});

	it('stops pagination when a page returns fewer than the limit', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({ businesses: [{ id: 'only-one', name: 'Only One' }] }),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-list' });
		expect(results).toHaveLength(1);
	});

	it('returns empty array when accessToken is missing', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({});
		expect(results).toEqual([]);
	});

	it('stops early on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Unauthorized', { status: 401 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-bad' });
		expect(results).toEqual([]);
	});

	it('skips businesses without an id', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					businesses: [
						{ name: 'No ID Place' }, // missing id
						{ id: 'valid-biz', name: 'Valid Place' }
					]
				}),
				{ status: 200 }
			)
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-list' });
		expect(results).toHaveLength(1);
		expect(results[0].externalId).toBe('valid-biz');
	});

	it('stops early on network failure', async () => {
		vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network failure'));

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		const results = await adapter.listLocations!({ accessToken: 'tok-list' });
		expect(results).toEqual([]);
	});

	it('uses limit and offset query params in requests', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ businesses: [] }), { status: 200 })
		);

		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();
		await adapter.listLocations!({ accessToken: 'tok-list' });

		const [firstUrl] = fetchSpy.mock.calls[0];
		expect(firstUrl).toContain('limit=50');
		expect(firstUrl).toContain('offset=0');
	});
});
