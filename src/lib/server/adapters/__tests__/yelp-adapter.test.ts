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

	it('throws when required env vars are missing', async () => {
		delete process.env.YELP_CLIENT_ID;
		const { YelpAdapter } = await import('../yelp/index.js');
		expect(() => new YelpAdapter()).toThrow(/YELP_CLIENT_ID/);
	});

	it('throws when YELP_CLIENT_SECRET is missing', async () => {
		delete process.env.YELP_CLIENT_SECRET;
		const { YelpAdapter } = await import('../yelp/index.js');
		expect(() => new YelpAdapter()).toThrow(/YELP_CLIENT_SECRET/);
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

	it('returns success with an informational message', async () => {
		const { YelpAdapter } = await import('../yelp/index.js');
		const adapter = new YelpAdapter();

		const result = await adapter.deleteLocation('some-biz-id', { accessToken: 'tok' });

		expect(result.success).toBe(true);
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
