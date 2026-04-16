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
