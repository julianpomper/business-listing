/**
 * TripAdvisor adapter — unit tests
 *
 * Tests cover:
 *   - fetchListing: successful response mapping
 *   - fetchListing: non-OK response returns null
 *   - fetchReviews: maps reviews array with ratings
 *   - fetchReviews: non-OK response returns []
 *   - searchLocations: maps results correctly
 *   - listLocations: always returns []
 *   - Write stubs: upsertLocation, deleteLocation, replyToReview all return not-supported
 *   - OAuth stubs: getAuthorizationUrl, exchangeCode, refreshAccessToken all throw
 *   - Registry: adapter is registered under 'tripadvisor'
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Env helpers ──────────────────────────────────────────────────────────────

function setEnv() {
	process.env.TRIPADVISOR_API_KEY = 'test-ta-key-123';
}

function restoreEnv() {
	delete process.env.TRIPADVISOR_API_KEY;
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const TA_DETAILS_RESPONSE = {
	location_id: '99001',
	name: 'The Grand Hotel',
	description: 'Luxury hotel in the heart of the city.',
	address_obj: {
		address1: '1 Grand Avenue',
		address2: 'Suite 100',
		city: 'New York',
		state: 'NY',
		postalcode: '10001',
		country: 'US'
	},
	latitude: '40.7484',
	longitude: '-73.9967',
	phone: '+12125550100',
	website: 'https://thegrandhotel.example.com',
	timezone: 'America/New_York'
};

const TA_REVIEWS_RESPONSE = {
	data: [
		{
			id: 'rev-1',
			rating: 5,
			text: 'Absolutely wonderful stay!',
			lang: 'en',
			published_date: '2026-01-15T10:30:00Z',
			user: { username: 'happy_traveler' }
		},
		{
			id: 'rev-2',
			rating: 2,
			text: 'Disappointing breakfast.',
			lang: 'en',
			published_date: '2026-01-10T08:00:00Z',
			user: { username: 'critic_101' }
		}
	]
};

const TA_SEARCH_RESPONSE = {
	data: [
		{
			location_id: '99001',
			name: 'The Grand Hotel',
			address_obj: { address_string: '1 Grand Avenue, New York, NY 10001' }
		},
		{
			location_id: '99002',
			name: 'Grand Boutique Inn',
			address_obj: { address_string: '5 Park Row, New York, NY 10007' }
		}
	]
};

// ─── fetchListing ──────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter.fetchListing', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('maps a successful location detail response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(TA_DETAILS_RESPONSE)
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const loc = await adapter.fetchListing('99001', {} as never);

		expect(loc).not.toBeNull();
		expect(loc?.name).toBe('The Grand Hotel');
		expect(loc?.streetAddress).toBe('1 Grand Avenue');
		expect(loc?.addressLine2).toBe('Suite 100');
		expect(loc?.city).toBe('New York');
		expect(loc?.state).toBe('NY');
		expect(loc?.postalCode).toBe('10001');
		expect(loc?.countryCode).toBe('US');
		expect(loc?.latitude).toBeCloseTo(40.7484);
		expect(loc?.longitude).toBeCloseTo(-73.9967);
		expect(loc?.phone).toBe('+12125550100');
		expect(loc?.website).toBe('https://thegrandhotel.example.com');
		expect(loc?.timezone).toBe('America/New_York');
	});

	it('includes the API key in the request URL', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(TA_DETAILS_RESPONSE)
		});
		vi.stubGlobal('fetch', mockFetch);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		await adapter.fetchListing('99001', {} as never);

		const calledUrl = mockFetch.mock.calls[0][0] as string;
		expect(calledUrl).toContain('key=test-ta-key-123');
		expect(calledUrl).toContain('/location/99001/details');
	});

	it('returns null for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 404 })
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const loc = await adapter.fetchListing('bad-id', {} as never);
		expect(loc).toBeNull();
	});

	it('returns null on fetch throw', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const loc = await adapter.fetchListing('99001', {} as never);
		expect(loc).toBeNull();
	});
});

// ─── fetchReviews ─────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter.fetchReviews', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('maps reviews with rating and reviewer name', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(TA_REVIEWS_RESPONSE)
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const reviews = await adapter.fetchReviews('99001', {} as never);

		expect(reviews).toHaveLength(2);
		expect(reviews[0].externalId).toBe('rev-1');
		expect(reviews[0].rating).toBe(5);
		expect(reviews[0].body).toBe('Absolutely wonderful stay!');
		expect(reviews[0].reviewerName).toBe('happy_traveler');
		expect(reviews[0].language).toBe('en');
		expect(reviews[0].isVerified).toBe(false);
		expect(reviews[0].reviewedAt).toEqual(new Date('2026-01-15T10:30:00Z'));
		expect(reviews[1].rating).toBe(2);
	});

	it('returns empty array for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 403 })
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const reviews = await adapter.fetchReviews('99001', {} as never);
		expect(reviews).toEqual([]);
	});

	it('returns empty array on fetch throw', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const reviews = await adapter.fetchReviews('99001', {} as never);
		expect(reviews).toEqual([]);
	});
});

// ─── searchLocations ──────────────────────────────────────────────────────────

describe('TripAdvisorAdapter.searchLocations', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('returns mapped results with locationId and address', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(TA_SEARCH_RESPONSE)
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const results = await adapter.searchLocations({ query: 'Grand Hotel' });

		expect(results).toHaveLength(2);
		expect(results[0].locationId).toBe('99001');
		expect(results[0].name).toBe('The Grand Hotel');
		expect(results[0].address).toBe('1 Grand Avenue, New York, NY 10001');
		expect(results[1].locationId).toBe('99002');
	});

	it('includes latLong param when provided', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ data: [] })
		});
		vi.stubGlobal('fetch', mockFetch);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		await adapter.searchLocations({ query: 'test', latitude: 40.7484, longitude: -73.9967 });

		const url = mockFetch.mock.calls[0][0] as string;
		expect(url).toContain('latLong=40.7484%2C-73.9967');
	});

	it('returns empty array for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 429 })
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const results = await adapter.searchLocations({ query: 'test' });
		expect(results).toEqual([]);
	});
});

// ─── listLocations ────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter.listLocations', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('always returns empty array (search API — no credential enumeration)', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const result = await adapter.listLocations({} as never);
		expect(result).toEqual([]);
	});
});

// ─── Write stubs ──────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter write stubs', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('upsertLocation returns not-supported error', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const result = await adapter.upsertLocation({} as never, {} as never);
		expect(result.success).toBe(false);
		expect(result.error).toContain('TripAdvisor');
	});

	it('deleteLocation returns not-supported error', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const result = await adapter.deleteLocation('loc-1', {} as never);
		expect(result.success).toBe(false);
	});

	it('replyToReview returns not-supported error', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const result = await adapter.replyToReview('rev-1', 'Thanks!', {} as never);
		expect(result.success).toBe(false);
	});
});

// ─── OAuth stubs ──────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter OAuth stubs', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('getAuthorizationUrl throws', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		expect(() => adapter.getAuthorizationUrl({ redirectUri: '', state: '' })).toThrow();
	});

	it('exchangeCode throws', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		await expect(adapter.exchangeCode({ code: 'x', redirectUri: '' })).rejects.toThrow();
	});

	it('refreshAccessToken throws', async () => {
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		await expect(adapter.refreshAccessToken('tok')).rejects.toThrow();
	});
});

// ─── Missing env var ─────────────────────────────────────────────────────────

describe('TripAdvisorAdapter constructor guard', () => {
	it('throws when TRIPADVISOR_API_KEY is missing', async () => {
		delete process.env.TRIPADVISOR_API_KEY;
		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		expect(() => new TripAdvisorAdapter()).toThrow('TRIPADVISOR_API_KEY');
	});
});

// ─── Registry ────────────────────────────────────────────────────────────────

describe('TripAdvisor registry registration', () => {
	it('is registered under the tripadvisor slug', async () => {
		const { getRegisteredPlatforms } = await import('../registry.js');
		expect(getRegisteredPlatforms()).toContain('tripadvisor');
	});
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

describe('TripAdvisorAdapter edge cases', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('uses fallback externalId when review has no id field', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						data: [
							{
								// no id field
								rating: 4,
								text: 'Nice place.',
								lang: 'en',
								published_date: '2026-02-01T00:00:00Z',
								user: { username: 'anon' }
							}
						]
					})
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const reviews = await adapter.fetchReviews('99001', {} as never);

		expect(reviews).toHaveLength(1);
		expect(reviews[0].externalId).toBe('ta_99001_2026-02-01T00:00:00Z');
	});

	it('handles missing address_obj gracefully in fetchListing', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						location_id: '77777',
						name: 'Bare Minimum Place'
						// no address_obj, no lat/lng
					})
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const loc = await adapter.fetchListing('77777', {} as never);

		expect(loc).not.toBeNull();
		expect(loc?.name).toBe('Bare Minimum Place');
		expect(loc?.streetAddress).toBeNull();
		expect(loc?.city).toBeNull();
		expect(loc?.countryCode).toBe('US');
		expect(loc?.latitude).toBeNull();
		expect(loc?.longitude).toBeNull();
	});

	it('filters search results that lack a location_id', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						data: [
							{
								location_id: '100',
								name: 'Valid Place',
								address_obj: { address_string: '1 Main St' }
							},
							{
								// missing location_id — should be filtered
								name: 'No ID Place',
								address_obj: { address_string: '2 Other St' }
							}
						]
					})
			})
		);

		const { TripAdvisorAdapter } = await import('../tripadvisor/index.js');
		const adapter = new TripAdvisorAdapter();
		const results = await adapter.searchLocations({ query: 'test' });

		expect(results).toHaveLength(1);
		expect(results[0].locationId).toBe('100');
	});
});
