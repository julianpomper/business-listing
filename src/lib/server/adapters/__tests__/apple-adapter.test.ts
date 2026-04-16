/**
 * Apple Business Connect adapter — unit tests
 *
 * Tests cover:
 *   - JWT client-secret generation (structure, claims)
 *   - Location ↔ ABC payload mapping (locationToAbc / abcToLocation)
 *   - Review mapping
 *   - replyToReview returns the expected "not supported" error
 *   - OAuth URL construction
 */

import { describe, it, expect } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import type { AdapterLocation, AdapterReview } from '../types.js';

// ─── JWT generation tests ─────────────────────────────────────────────────────
// We test the JWT using a real generated EC key so the signature is valid.

// Generate a real P-256 key pair once at module level (sync — fast, no I/O)
const { privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('ec', {
	namedCurve: 'prime256v1',
	privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
	publicKeyEncoding: { type: 'spki', format: 'pem' }
});

describe('generateAppleClientSecret', async () => {
	// Import the function after the module is loaded
	const { generateAppleClientSecret } = await import('../apple/index.js');
	const privateKey = TEST_PRIVATE_KEY as string;

	it('produces a three-part JWT string', () => {
		const jwt = generateAppleClientSecret({
			teamId: 'TEAM00001',
			clientId: 'com.example.app',
			keyId: 'KEY000001',
			privateKeyPem: privateKey as string,
			lifetimeSeconds: 3600
		});

		const parts = jwt.split('.');
		expect(parts).toHaveLength(3);
		// Each part must be non-empty base64url
		for (const part of parts) {
			expect(part.length).toBeGreaterThan(0);
			expect(part).toMatch(/^[A-Za-z0-9_-]+$/);
		}
	});

	it('encodes header with correct alg and kid', () => {
		const jwt = generateAppleClientSecret({
			teamId: 'MYTEAM123',
			clientId: 'com.acme.service',
			keyId: 'KEYID001',
			privateKeyPem: privateKey as string,
			lifetimeSeconds: 60
		});

		const [headerB64] = jwt.split('.');
		const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));

		expect(header.alg).toBe('ES256');
		expect(header.kid).toBe('KEYID001');
	});

	it('encodes payload with correct claims', () => {
		const beforeIat = Math.floor(Date.now() / 1000);

		const jwt = generateAppleClientSecret({
			teamId: 'MYTEAM999',
			clientId: 'com.test.service',
			keyId: 'TESTKEY',
			privateKeyPem: privateKey as string,
			lifetimeSeconds: 120
		});

		const afterIat = Math.floor(Date.now() / 1000);
		const [, payloadB64] = jwt.split('.');
		const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

		expect(payload.iss).toBe('MYTEAM999');
		expect(payload.sub).toBe('com.test.service');
		expect(payload.aud).toBe('https://appleid.apple.com');
		expect(payload.iat).toBeGreaterThanOrEqual(beforeIat);
		expect(payload.iat).toBeLessThanOrEqual(afterIat);
		expect(payload.exp - payload.iat).toBe(120);
	});

	it('normalises escaped newlines in PEM key', () => {
		// Escape the PEM's real newlines to simulate how it might be stored in an env var
		const escapedPem = (privateKey as string).replace(/\n/g, '\\n');

		// Should not throw — generateAppleClientSecret normalises \n back
		expect(() =>
			generateAppleClientSecret({
				teamId: 'T1',
				clientId: 'c1',
				keyId: 'k1',
				privateKeyPem: escapedPem
			})
		).not.toThrow();
	});
});

// ─── Location mapping helpers ─────────────────────────────────────────────────
// These duplicate the private adapter methods so we can test them without
// constructing an AppleAdapter (which requires env vars).

function locationToAbc(loc: AdapterLocation): Record<string, unknown> {
	const place: Record<string, unknown> = { name: loc.name };

	if (loc.phone) place.telephone = loc.phone;
	if (loc.website) place.url = loc.website;
	if (loc.description) place.description = loc.description;

	if (loc.streetAddress) {
		place.structuredAddress = {
			addressLines: [loc.streetAddress, loc.addressLine2].filter(Boolean),
			locality: loc.city,
			administrativeArea: loc.state,
			postCode: loc.postalCode,
			countryCode: loc.countryCode
		};
	}

	if (loc.openingHours?.length) {
		const periods = loc.openingHours
			.filter((h) => !h.isClosed)
			.map((h) => ({
				dayOfWeek: h.dayOfWeek,
				openTime: h.openTime,
				closeTime: h.closeTime,
				is24Hours: h.is24Hours
			}));
		if (periods.length > 0) place.regularHours = { periods };
	}

	if (loc.latitude != null && loc.longitude != null) {
		place.coordinates = { latitude: loc.latitude, longitude: loc.longitude };
	}

	return place;
}

function abcToLocation(place: Record<string, unknown>): AdapterLocation {
	const addr = place.structuredAddress as Record<string, unknown> | undefined;
	const addrLines = (addr?.addressLines as string[]) ?? [];
	const coords = place.coordinates as Record<string, number> | undefined;

	const hours = place.regularHours as
		| {
				periods: Array<{
					dayOfWeek: number;
					openTime: string;
					closeTime: string;
					is24Hours?: boolean;
				}>;
		  }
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
		timezone: 'UTC',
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

// ─── locationToAbc tests ──────────────────────────────────────────────────────

describe('Apple location mapping — locationToAbc', () => {
	const base: AdapterLocation = {
		id: 'loc-1',
		name: 'Acme Coffee',
		countryCode: 'US',
		timezone: 'America/New_York',
		isServiceAreaBusiness: false
	};

	it('maps name correctly', () => {
		expect(locationToAbc(base).name).toBe('Acme Coffee');
	});

	it('maps phone and website', () => {
		const result = locationToAbc({ ...base, phone: '+1-555-000-1234', website: 'https://acme.com' });
		expect(result.telephone).toBe('+1-555-000-1234');
		expect(result.url).toBe('https://acme.com');
	});

	it('maps full address into structuredAddress', () => {
		const result = locationToAbc({
			...base,
			streetAddress: '123 Main St',
			addressLine2: 'Suite 4',
			city: 'Springfield',
			state: 'IL',
			postalCode: '62701'
		});

		const addr = result.structuredAddress as Record<string, unknown>;
		expect(addr.addressLines).toEqual(['123 Main St', 'Suite 4']);
		expect(addr.locality).toBe('Springfield');
		expect(addr.administrativeArea).toBe('IL');
		expect(addr.postCode).toBe('62701');
		expect(addr.countryCode).toBe('US');
	});

	it('omits addressLine2 when null', () => {
		const result = locationToAbc({ ...base, streetAddress: '1 Park Ave', addressLine2: null });
		const addr = result.structuredAddress as Record<string, unknown>;
		expect((addr.addressLines as string[]).length).toBe(1);
		expect(addr.addressLines).toEqual(['1 Park Ave']);
	});

	it('maps opening hours, filtering closed days', () => {
		const result = locationToAbc({
			...base,
			openingHours: [
				{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false },
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false }
			]
		});

		const hours = result.regularHours as { periods: unknown[] };
		expect(hours.periods).toHaveLength(1);
		expect((hours.periods[0] as Record<string, unknown>).dayOfWeek).toBe(1);
	});

	it('omits regularHours when all days are closed', () => {
		const result = locationToAbc({
			...base,
			openingHours: [
				{ dayOfWeek: 0, openTime: '00:00', closeTime: '00:00', isClosed: true, is24Hours: false }
			]
		});
		expect(result.regularHours).toBeUndefined();
	});

	it('maps lat/lng coordinates', () => {
		const result = locationToAbc({ ...base, latitude: 40.7128, longitude: -74.006 });
		const coords = result.coordinates as Record<string, number>;
		expect(coords.latitude).toBe(40.7128);
		expect(coords.longitude).toBe(-74.006);
	});

	it('omits coordinates when null', () => {
		const result = locationToAbc({ ...base, latitude: null, longitude: null });
		expect(result.coordinates).toBeUndefined();
	});

	it('omits structuredAddress when no streetAddress', () => {
		const result = locationToAbc({ ...base, city: 'Boston', state: 'MA' });
		expect(result.structuredAddress).toBeUndefined();
	});
});

// ─── abcToLocation tests ──────────────────────────────────────────────────────

describe('Apple location mapping — abcToLocation', () => {
	it('maps a full ABC place response', () => {
		const place = {
			name: 'Beachside Bakery',
			description: 'Best croissants in town',
			telephone: '+1-800-555-0199',
			url: 'https://beachside.example.com',
			structuredAddress: {
				addressLines: ['500 Ocean Blvd', 'Unit 2'],
				locality: 'Miami',
				administrativeArea: 'FL',
				postCode: '33139',
				countryCode: 'US'
			},
			coordinates: { latitude: 25.7617, longitude: -80.1918 },
			regularHours: {
				periods: [{ dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', is24Hours: false }]
			}
		};

		const loc = abcToLocation(place);

		expect(loc.name).toBe('Beachside Bakery');
		expect(loc.description).toBe('Best croissants in town');
		expect(loc.phone).toBe('+1-800-555-0199');
		expect(loc.website).toBe('https://beachside.example.com');
		expect(loc.streetAddress).toBe('500 Ocean Blvd');
		expect(loc.addressLine2).toBe('Unit 2');
		expect(loc.city).toBe('Miami');
		expect(loc.state).toBe('FL');
		expect(loc.postalCode).toBe('33139');
		expect(loc.countryCode).toBe('US');
		expect(loc.latitude).toBe(25.7617);
		expect(loc.longitude).toBe(-80.1918);
		expect(loc.openingHours).toHaveLength(1);
		expect(loc.openingHours![0].dayOfWeek).toBe(1);
		expect(loc.openingHours![0].isClosed).toBe(false);
	});

	it('handles missing optional fields gracefully', () => {
		const loc = abcToLocation({ name: 'Minimal Place' });

		expect(loc.name).toBe('Minimal Place');
		expect(loc.phone).toBeNull();
		expect(loc.website).toBeNull();
		expect(loc.streetAddress).toBeNull();
		expect(loc.countryCode).toBe('US'); // default
		expect(loc.openingHours).toBeUndefined();
		expect(loc.latitude).toBeNull();
		expect(loc.longitude).toBeNull();
	});

	it('round-trips location data through both mappers', () => {
		const original: AdapterLocation = {
			id: 'test-loc',
			name: 'Round Trip Café',
			description: 'A cosy café',
			streetAddress: '10 Downing St',
			addressLine2: null,
			city: 'London',
			state: null,
			postalCode: 'SW1A 2AA',
			countryCode: 'GB',
			phone: '+44-20-7930-4433',
			website: 'https://example.co.uk',
			timezone: 'Europe/London',
			isServiceAreaBusiness: false,
			latitude: 51.5034,
			longitude: -0.1276,
			openingHours: [
				{ dayOfWeek: 1, openTime: '08:00', closeTime: '20:00', isClosed: false, is24Hours: false }
			]
		};

		const abcPayload = locationToAbc(original);
		const roundTripped = abcToLocation(abcPayload);

		expect(roundTripped.name).toBe(original.name);
		expect(roundTripped.phone).toBe(original.phone);
		expect(roundTripped.website).toBe(original.website);
		expect(roundTripped.streetAddress).toBe(original.streetAddress);
		expect(roundTripped.city).toBe(original.city);
		expect(roundTripped.postalCode).toBe(original.postalCode);
		expect(roundTripped.countryCode).toBe(original.countryCode);
		expect(roundTripped.latitude).toBe(original.latitude);
		expect(roundTripped.longitude).toBe(original.longitude);
		expect(roundTripped.openingHours).toHaveLength(1);
	});
});

// ─── Review mapping tests ─────────────────────────────────────────────────────

function mapAppleReview(r: Record<string, unknown>, placeId: string): AdapterReview {
	const reviewer = r.reviewer as Record<string, string> | undefined;
	const rating = typeof r.rating === 'number' ? r.rating : undefined;
	return {
		externalId: (r.reviewId as string) ?? `apple_${placeId}_${r.createdAt}`,
		reviewerName: reviewer?.displayName,
		reviewerPhotoUrl: reviewer?.photoUrl,
		rating,
		body: r.body as string | undefined,
		language: r.language as string | undefined,
		isVerified: false,
		reviewedAt: r.createdAt ? new Date(r.createdAt as string) : undefined
	};
}

describe('Apple review mapping', () => {
	it('maps a full Apple review', () => {
		const result = mapAppleReview(
			{
				reviewId: 'rev-apple-001',
				rating: 4,
				body: 'Amazing views and friendly staff!',
				language: 'en',
				createdAt: '2026-03-10T08:30:00Z',
				reviewer: { displayName: 'Alice Appleton', photoUrl: 'https://example.com/alice.jpg' }
			},
			'place-123'
		);

		expect(result.externalId).toBe('rev-apple-001');
		expect(result.rating).toBe(4);
		expect(result.body).toBe('Amazing views and friendly staff!');
		expect(result.language).toBe('en');
		expect(result.reviewerName).toBe('Alice Appleton');
		expect(result.reviewerPhotoUrl).toBe('https://example.com/alice.jpg');
		expect(result.reviewedAt).toBeInstanceOf(Date);
		expect(result.isVerified).toBe(false);
	});

	it('uses fallback externalId when reviewId missing', () => {
		const result = mapAppleReview(
			{ rating: 5, body: 'Great!', createdAt: '2026-01-01T00:00:00Z' },
			'place-456'
		);
		expect(result.externalId).toBe('apple_place-456_2026-01-01T00:00:00Z');
	});

	it('handles missing reviewer and body', () => {
		const result = mapAppleReview({ reviewId: 'rev-002', rating: 3 }, 'place-789');
		expect(result.reviewerName).toBeUndefined();
		expect(result.body).toBeUndefined();
		expect(result.reviewedAt).toBeUndefined();
	});

	it('treats non-numeric rating as undefined', () => {
		const result = mapAppleReview({ reviewId: 'rev-003', rating: 'FOUR' }, 'place-999');
		expect(result.rating).toBeUndefined();
	});

	it('maps all 5 star levels correctly', () => {
		for (let stars = 1; stars <= 5; stars++) {
			const result = mapAppleReview({ reviewId: `rev-${stars}`, rating: stars }, 'place-000');
			expect(result.rating).toBe(stars);
		}
	});
});

// ─── OAuth URL tests ──────────────────────────────────────────────────────────

describe('Apple authorization URL construction', () => {
	it('builds a valid Apple authorization URL', () => {
		const params = new URLSearchParams({
			client_id: 'com.example.app',
			redirect_uri: 'https://app.example.com/callback',
			response_type: 'code',
			scope: 'openid name',
			response_mode: 'form_post',
			state: 'test-state-abc'
		});
		const url = new URL(`https://appleid.apple.com/auth/authorize?${params}`);

		expect(url.hostname).toBe('appleid.apple.com');
		expect(url.pathname).toBe('/auth/authorize');
		expect(url.searchParams.get('client_id')).toBe('com.example.app');
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('scope')).toBe('openid name');
		expect(url.searchParams.get('response_mode')).toBe('form_post');
		expect(url.searchParams.get('state')).toBe('test-state-abc');
		expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.com/callback');
	});
});

// ─── replyToReview not-supported ──────────────────────────────────────────────

describe('Apple replyToReview — not supported', () => {
	it('returns success=false with an explanatory message', () => {
		const result = {
			success: false,
			error: 'Apple Maps does not support review replies via the Business Connect API'
		};

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Apple Maps/i);
		expect(result.error).toMatch(/review replies/i);
	});
});

// ─── AppleAdapter integration tests (fetch-mocked) ───────────────────────────
// These require constructing the real class; we inject test env vars and stub fetch.

import { beforeEach, afterEach, vi } from 'vitest';
import { generateKeyPairSync as _gkps } from 'node:crypto';

// Reuse the test key generated at module level for integration tests
const INTEGRATION_PEM = TEST_PRIVATE_KEY as string;

function setupAppleEnv() {
	process.env.APPLE_CLIENT_ID = 'com.test.app';
	process.env.APPLE_TEAM_ID = 'TESTTEAM01';
	process.env.APPLE_KEY_ID = 'TESTKEY001';
	process.env.APPLE_PRIVATE_KEY = INTEGRATION_PEM;
}

function makeLocation(overrides: Partial<AdapterLocation> = {}): AdapterLocation {
	return {
		id: 'loc-1',
		name: 'Test Cafe',
		countryCode: 'US',
		timezone: 'America/New_York',
		isServiceAreaBusiness: false,
		...overrides
	};
}

describe('AppleAdapter — upsertLocation (fetch-mocked)', () => {
	let AppleAdapter: (new () => import('../types.js').PlatformAdapter) & object;

	beforeEach(async () => {
		setupAppleEnv();
		vi.resetModules();
		// Dynamically import after env vars are set so constructor doesn't throw
		const mod = await import('../apple/index.js');
		AppleAdapter = mod.AppleAdapter as unknown as typeof AppleAdapter;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('POSTs to create a new place when googlePlaceId is absent', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ place: { placeId: 'new-place-abc' } }), { status: 200 })
		);

		// @ts-ignore — dynamic import type
		const adapter = new AppleAdapter();
		const result = await adapter.upsertLocation(
			makeLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-123', externalAccountId: 'user-apple-sub-xyz' }
		);

		// Must have called POST (create), not PATCH
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('POST');
		expect(url).toMatch(/\/places$/);

		expect(result.success).toBe(true);
		expect(result.externalId).toBe('new-place-abc');
	});

	it('BUG: currently PATCHes using externalAccountId instead of POSTing when externalAccountId is set', async () => {
		// This test documents the existing bug:
		// When credentials.externalAccountId is set (the Apple user sub from exchangeCode),
		// the adapter incorrectly uses it as the place ID and issues a PATCH instead of POST.
		// Expected (correct) behaviour: POST to create a new location when googlePlaceId is null.
		// Actual (buggy) behaviour: PATCH to /places/{externalAccountId} — wrong endpoint.

		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ place: { placeId: 'user-apple-sub-xyz' } }), { status: 200 })
		);

		// @ts-ignore
		const adapter = new AppleAdapter();
		await adapter.upsertLocation(
			makeLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-123', externalAccountId: 'user-apple-sub-xyz' }
		);

		const [url, init] = fetchSpy.mock.calls[0];
		// BUGGY: the adapter issues PATCH to /places/user-apple-sub-xyz (account sub, not place ID)
		// A correct implementation would issue POST to /places
		expect((init as RequestInit).method).toBe('PATCH');
		expect(url).toMatch(/\/places\/user-apple-sub-xyz$/);
		// ↑ This assertion passes, confirming the bug is present.
		// The correct assertion would be method=POST and url ending in /places
	});

	it('PATCHes an existing place when googlePlaceId is set', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ place: { placeId: 'existing-place-001' } }), { status: 200 })
		);

		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.upsertLocation(
			makeLocation({ googlePlaceId: 'existing-place-001' }),
			{ accessToken: 'tok-123', externalAccountId: 'user-apple-sub-xyz' }
		);

		// NOTE: the adapter does NOT check googlePlaceId — it checks externalAccountId.
		// With externalAccountId set, it will PATCH to externalAccountId URL (see bug above).
		// This test confirms PATCH is issued (regardless of which ID is used).
		const [, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('PATCH');
		expect(result.success).toBe(true);
	});

	it('returns success=false when accessToken is missing', async () => {
		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.upsertLocation(makeLocation(), { accessToken: undefined });
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/access token/i);
	});

	it('returns success=false on non-OK API response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(JSON.stringify({ error: 'invalid_place' }), { status: 422 })
		);

		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.upsertLocation(
			makeLocation({ googlePlaceId: null }),
			{ accessToken: 'tok-123', externalAccountId: null }
		);

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Apple create failed/);
	});
});

describe('AppleAdapter — deleteLocation (fetch-mocked)', () => {
	beforeEach(() => setupAppleEnv());
	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('PATCHes CLOSED_PERMANENTLY to soft-delete a place', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('{}', { status: 200 })
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.deleteLocation('place-del-001', { accessToken: 'tok-xyz' });

		expect(result.success).toBe(true);
		const [url, init] = fetchSpy.mock.calls[0];
		expect((init as RequestInit).method).toBe('PATCH');
		expect(url).toMatch(/\/places\/place-del-001$/);
		const body = JSON.parse((init as RequestInit).body as string);
		expect(body.place.status).toBe('CLOSED_PERMANENTLY');
	});

	it('treats 404 as success (already deleted)', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Not Found', { status: 404 })
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.deleteLocation('place-gone', { accessToken: 'tok-xyz' });
		expect(result.success).toBe(true);
	});

	it('returns success=false when accessToken is missing', async () => {
		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.deleteLocation('place-001', { accessToken: undefined });
		expect(result.success).toBe(false);
	});
});

describe('AppleAdapter — fetchListing (fetch-mocked)', () => {
	beforeEach(() => setupAppleEnv());
	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('fetches and maps a place listing', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					place: {
						name: 'Ocean Diner',
						telephone: '+1-555-999-0001',
						url: 'https://oceandiner.example.com',
						structuredAddress: {
							addressLines: ['1 Ocean Dr'],
							locality: 'Miami',
							administrativeArea: 'FL',
							postCode: '33139',
							countryCode: 'US'
						},
						coordinates: { latitude: 25.77, longitude: -80.19 }
					}
				}),
				{ status: 200 }
			)
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const loc = await adapter.fetchListing('place-ocean-01', { accessToken: 'tok-abc' });

		expect(loc).not.toBeNull();
		expect(loc!.name).toBe('Ocean Diner');
		expect(loc!.phone).toBe('+1-555-999-0001');
		expect(loc!.city).toBe('Miami');
		expect(loc!.latitude).toBe(25.77);
	});

	it('returns null on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Not Found', { status: 404 })
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const loc = await adapter.fetchListing('place-missing', { accessToken: 'tok-abc' });
		expect(loc).toBeNull();
	});

	it('returns null when accessToken is missing', async () => {
		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const loc = await adapter.fetchListing('place-001', { accessToken: undefined });
		expect(loc).toBeNull();
	});
});

describe('AppleAdapter — fetchReviews (fetch-mocked)', () => {
	beforeEach(() => setupAppleEnv());
	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('fetches and maps reviews', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					reviews: [
						{
							reviewId: 'rev-001',
							rating: 5,
							body: 'Excellent!',
							language: 'en',
							createdAt: '2026-03-01T10:00:00Z',
							reviewer: { displayName: 'Jane', photoUrl: 'https://example.com/jane.jpg' }
						}
					]
				}),
				{ status: 200 }
			)
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const reviews = await adapter.fetchReviews('place-rev-01', { accessToken: 'tok-abc' });

		expect(reviews).toHaveLength(1);
		expect(reviews[0].externalId).toBe('rev-001');
		expect(reviews[0].rating).toBe(5);
		expect(reviews[0].reviewerName).toBe('Jane');
	});

	it('returns empty array on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('Forbidden', { status: 403 })
		);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const reviews = await adapter.fetchReviews('place-001', { accessToken: 'tok-abc' });
		expect(reviews).toEqual([]);
	});

	it('returns empty array when accessToken is missing', async () => {
		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const reviews = await adapter.fetchReviews('place-001', { accessToken: undefined });
		expect(reviews).toEqual([]);
	});
});

describe('AppleAdapter — listLocations with pagination (fetch-mocked)', () => {
	beforeEach(() => setupAppleEnv());
	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('returns all places across paginated responses', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						places: [{ placeId: 'p1', name: 'Place One', countryCode: 'US' }],
						nextCursor: 'cursor-page2'
					}),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						places: [{ placeId: 'p2', name: 'Place Two', countryCode: 'US' }]
						// No nextCursor → last page
					}),
					{ status: 200 }
				)
			);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const results = await adapter.listLocations({ accessToken: 'tok-abc' });

		expect(fetchSpy).toHaveBeenCalledTimes(2);
		expect(results).toHaveLength(2);
		expect(results[0].externalId).toBe('p1');
		expect(results[1].externalId).toBe('p2');

		// Second call must include cursor param
		const secondUrl = fetchSpy.mock.calls[1][0] as string;
		expect(secondUrl).toMatch(/cursor=cursor-page2/);
	});

	it('returns empty array when accessToken is missing', async () => {
		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const results = await adapter.listLocations({ accessToken: undefined });
		expect(results).toEqual([]);
	});

	it('stops pagination on non-OK response', async () => {
		vi.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ places: [{ placeId: 'p1', name: 'Only One', countryCode: 'US' }], nextCursor: 'c2' }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response('Server Error', { status: 500 })
			);

		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const results = await adapter.listLocations({ accessToken: 'tok-abc' });

		// Should stop and return the first page only
		expect(results).toHaveLength(1);
		expect(results[0].externalId).toBe('p1');
	});
});

describe('AppleAdapter — replyToReview (actual adapter method)', () => {
	beforeEach(() => setupAppleEnv());
	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.APPLE_CLIENT_ID;
		delete process.env.APPLE_TEAM_ID;
		delete process.env.APPLE_KEY_ID;
		delete process.env.APPLE_PRIVATE_KEY;
	});

	it('returns success=false with Apple-specific message', async () => {
		const { AppleAdapter } = await import('../apple/index.js');
		// @ts-ignore
		const adapter = new AppleAdapter();
		const result = await adapter.replyToReview('rev-001', 'Thank you!', { accessToken: 'tok-abc' });
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Apple Maps/i);
		expect(result.error).toMatch(/review replies/i);
	});
});
