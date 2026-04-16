/**
 * Foursquare adapter — unit tests
 *
 * Tests cover:
 *   - fetchListing: successful response mapping (geocodes, address, hours)
 *   - fetchListing: non-OK response returns null
 *   - fetchReviews: tips parsed with author photo URL construction
 *   - fetchReviews: non-OK response returns []
 *   - searchPlaces: maps results correctly with fsqId filter
 *   - listLocations: always returns []
 *   - Write stubs: upsertLocation, deleteLocation, replyToReview all return not-supported
 *   - OAuth stubs: getAuthorizationUrl, exchangeCode, refreshAccessToken all throw
 *   - Missing env var: constructor throws
 *   - Hours mapping: FSQ day 7 (Sun) → dayOfWeek 0; time string formatting
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Env helpers ──────────────────────────────────────────────────────────────

function setEnv() {
	process.env.FOURSQUARE_API_KEY = 'test-fsq-key-abc';
}

function restoreEnv() {
	delete process.env.FOURSQUARE_API_KEY;
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const FSQ_PLACE_RESPONSE = {
	fsq_id: 'abc123xyz',
	name: "Joe's Diner",
	description: 'Classic American diner.',
	geocodes: { main: { latitude: 40.7128, longitude: -74.006 } },
	location: {
		address: '10 Main St',
		city: 'New York',
		region: 'NY',
		postcode: '10001',
		country: 'US'
	},
	tel: '+12125559999',
	website: 'https://joesdiner.example.com',
	hours: {
		regular: [
			{ day: 1, open: '0800', close: '2000' }, // Mon
			{ day: 7, open: '0900', close: '1500' }, // Sun (FSQ 7 → dayOfWeek 0)
			{ day: 2, open: '0000', close: '2400' }  // Tue 24h
		]
	}
};

const FSQ_TIPS_RESPONSE = [
	{
		id: 'tip-001',
		text: 'Great pancakes!',
		agree_count: 10,
		created_at: 1672531200, // 2023-01-01T00:00:00Z
		author: {
			name: 'pancake_fan',
			photo: {
				prefix: 'https://photos.foursquare.com/u/1234/',
				suffix: '.jpg'
			}
		}
	},
	{
		id: 'tip-002',
		text: 'Coffee is mediocre.',
		agree_count: 2,
		created_at: 1675209600, // 2023-02-01T00:00:00Z
		author: { name: 'coffee_critic' } // no photo
	}
];

const FSQ_SEARCH_RESPONSE = {
	results: [
		{
			fsq_id: 'abc123xyz',
			name: "Joe's Diner",
			location: { formatted_address: '10 Main St, New York, NY 10001' }
		},
		{
			fsq_id: 'def456uvw',
			name: "Joe's Annex",
			location: { formatted_address: '20 Second Ave, New York, NY 10002' }
		},
		{
			// Missing fsq_id — should be filtered out
			name: 'Unnamed Place',
			location: { formatted_address: '?' }
		}
	]
};

// ─── fetchListing ──────────────────────────────────────────────────────────────

describe('FoursquareAdapter.fetchListing', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('maps a successful place detail response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(FSQ_PLACE_RESPONSE)
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('abc123xyz', {} as never);

		expect(loc).not.toBeNull();
		expect(loc?.name).toBe("Joe's Diner");
		expect(loc?.description).toBe('Classic American diner.');
		expect(loc?.streetAddress).toBe('10 Main St');
		expect(loc?.city).toBe('New York');
		expect(loc?.state).toBe('NY');
		expect(loc?.postalCode).toBe('10001');
		expect(loc?.countryCode).toBe('US');
		expect(loc?.latitude).toBeCloseTo(40.7128);
		expect(loc?.longitude).toBeCloseTo(-74.006);
		expect(loc?.phone).toBe('+12125559999');
		expect(loc?.website).toBe('https://joesdiner.example.com');
	});

	it('uses Authorization: fsq header', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve(FSQ_PLACE_RESPONSE)
		});
		vi.stubGlobal('fetch', mockFetch);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		await adapter.fetchListing('abc123xyz', {} as never);

		const init = mockFetch.mock.calls[0][1] as RequestInit;
		const headers = init.headers as Record<string, string>;
		expect(headers.Authorization).toBe('fsq test-fsq-key-abc');
	});

	it('maps opening hours with correct day-of-week translation', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(FSQ_PLACE_RESPONSE)
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('abc123xyz', {} as never);

		const hours = loc?.openingHours;
		expect(hours).toHaveLength(3);

		// Mon: FSQ day 1 stays dayOfWeek 1
		const mon = hours?.find((h) => h.openTime === '08:00');
		expect(mon?.dayOfWeek).toBe(1);
		expect(mon?.closeTime).toBe('20:00');

		// Sun: FSQ day 7 → dayOfWeek 0
		const sun = hours?.find((h) => h.dayOfWeek === 0);
		expect(sun?.openTime).toBe('09:00');
		expect(sun?.closeTime).toBe('15:00');

		// Tue: 0000–2400 → is24Hours true
		const tue = hours?.find((h) => h.openTime === '00:00');
		expect(tue?.is24Hours).toBe(true);
	});

	it('returns null for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 404 })
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('bad-id', {} as never);
		expect(loc).toBeNull();
	});

	it('returns null on fetch throw', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('abc123xyz', {} as never);
		expect(loc).toBeNull();
	});
});

// ─── fetchReviews (tips) ──────────────────────────────────────────────────────

describe('FoursquareAdapter.fetchReviews', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('maps tips with author photo URL', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(FSQ_TIPS_RESPONSE)
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const reviews = await adapter.fetchReviews('abc123xyz', {} as never);

		expect(reviews).toHaveLength(2);

		const first = reviews[0];
		expect(first.externalId).toBe('tip-001');
		expect(first.reviewerName).toBe('pancake_fan');
		// prefix + "original" + suffix
		expect(first.reviewerPhotoUrl).toBe('https://photos.foursquare.com/u/1234/original.jpg');
		expect(first.rating).toBeUndefined(); // tips have no star rating
		expect(first.body).toBe('Great pancakes!');
		expect(first.isVerified).toBe(false);
		expect(first.reviewedAt).toEqual(new Date(1672531200 * 1000));
	});

	it('maps tip with no photo as undefined photoUrl', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(FSQ_TIPS_RESPONSE)
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const reviews = await adapter.fetchReviews('abc123xyz', {} as never);

		const second = reviews[1];
		expect(second.reviewerName).toBe('coffee_critic');
		expect(second.reviewerPhotoUrl).toBeUndefined();
	});

	it('returns empty array for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 403 })
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const reviews = await adapter.fetchReviews('abc123xyz', {} as never);
		expect(reviews).toEqual([]);
	});

	it('returns empty array on fetch throw', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const reviews = await adapter.fetchReviews('abc123xyz', {} as never);
		expect(reviews).toEqual([]);
	});
});

// ─── searchPlaces ──────────────────────────────────────────────────────────────

describe('FoursquareAdapter.searchPlaces', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('returns mapped results and filters entries without fsqId', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(FSQ_SEARCH_RESPONSE)
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const results = await adapter.searchPlaces({
			query: "Joe's",
			latitude: 40.7128,
			longitude: -74.006
		});

		// 3 results from API, 1 filtered (no fsq_id)
		expect(results).toHaveLength(2);
		expect(results[0].fsqId).toBe('abc123xyz');
		expect(results[0].name).toBe("Joe's Diner");
		expect(results[0].address).toBe('10 Main St, New York, NY 10001');
		expect(results[1].fsqId).toBe('def456uvw');
	});

	it('includes ll and radius in request URL', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ results: [] })
		});
		vi.stubGlobal('fetch', mockFetch);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		await adapter.searchPlaces({
			query: 'test',
			latitude: 51.5074,
			longitude: -0.1278,
			radiusMeters: 1000
		});

		const url = mockFetch.mock.calls[0][0] as string;
		expect(url).toContain('ll=51.5074%2C-0.1278');
		expect(url).toContain('radius=1000');
	});

	it('defaults radius to 500m when not provided', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ results: [] })
		});
		vi.stubGlobal('fetch', mockFetch);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		await adapter.searchPlaces({ query: 'test', latitude: 0, longitude: 0 });

		const url = mockFetch.mock.calls[0][0] as string;
		expect(url).toContain('radius=500');
	});

	it('returns empty array for non-OK response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: false, status: 429 })
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const results = await adapter.searchPlaces({ query: 'test', latitude: 0, longitude: 0 });
		expect(results).toEqual([]);
	});
});

// ─── listLocations ────────────────────────────────────────────────────────────

describe('FoursquareAdapter.listLocations', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('always returns empty array (search API — no credential enumeration)', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const result = await adapter.listLocations({} as never);
		expect(result).toEqual([]);
	});
});

// ─── Write stubs ──────────────────────────────────────────────────────────────

describe('FoursquareAdapter write stubs', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('upsertLocation returns not-supported error', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const result = await adapter.upsertLocation({} as never, {} as never);
		expect(result.success).toBe(false);
		expect(result.error).toContain('Foursquare');
	});

	it('deleteLocation returns not-supported error', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const result = await adapter.deleteLocation('loc-1', {} as never);
		expect(result.success).toBe(false);
	});

	it('replyToReview returns not-supported error', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const result = await adapter.replyToReview('tip-1', 'Thanks!', {} as never);
		expect(result.success).toBe(false);
	});
});

// ─── OAuth stubs ──────────────────────────────────────────────────────────────

describe('FoursquareAdapter OAuth stubs', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('getAuthorizationUrl throws', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		expect(() => adapter.getAuthorizationUrl({ redirectUri: '', state: '' })).toThrow();
	});

	it('exchangeCode throws', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		await expect(adapter.exchangeCode({ code: 'x', redirectUri: '' })).rejects.toThrow();
	});

	it('refreshAccessToken throws', async () => {
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		await expect(adapter.refreshAccessToken('tok')).rejects.toThrow();
	});
});

// ─── Missing env var ─────────────────────────────────────────────────────────

describe('FoursquareAdapter constructor guard', () => {
	it('throws when FOURSQUARE_API_KEY is missing', async () => {
		delete process.env.FOURSQUARE_API_KEY;
		const { FoursquareAdapter } = await import('../foursquare/index.js');
		expect(() => new FoursquareAdapter()).toThrow('FOURSQUARE_API_KEY');
	});
});

// ─── Registry ────────────────────────────────────────────────────────────────

describe('Foursquare registry registration', () => {
	it('is registered under the foursquare slug', async () => {
		const { getRegisteredPlatforms } = await import('../registry.js');
		expect(getRegisteredPlatforms()).toContain('foursquare');
	});
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

describe('FoursquareAdapter edge cases', () => {
	beforeEach(setEnv);
	afterEach(() => {
		restoreEnv();
		vi.restoreAllMocks();
	});

	it('returns undefined openingHours when no hours in place response', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						fsq_id: 'nohours',
						name: 'No Hours Place',
						geocodes: { main: { latitude: 0, longitude: 0 } },
						location: { address: '1 Road', city: 'Town', region: 'ST', postcode: '00000', country: 'US' }
						// no hours field
					})
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('nohours', {} as never);

		expect(loc).not.toBeNull();
		expect(loc?.openingHours).toBeUndefined();
	});

	it('handles missing geocodes gracefully (lat/lng null)', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						fsq_id: 'nogeo',
						name: 'No Geo Place',
						location: { address: '1 Road', city: 'Town', region: 'ST', postcode: '00000', country: 'US' }
						// no geocodes
					})
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const loc = await adapter.fetchListing('nogeo', {} as never);

		expect(loc).not.toBeNull();
		expect(loc?.latitude).toBeNull();
		expect(loc?.longitude).toBeNull();
	});

	it('filters searchPlaces results with empty string fsqId', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () =>
					Promise.resolve({
						results: [
							{ fsq_id: 'valid-id', name: 'Good Place', location: { formatted_address: '1 Main' } },
							{ fsq_id: '', name: 'Empty ID', location: { formatted_address: '2 Other' } }
						]
					})
			})
		);

		const { FoursquareAdapter } = await import('../foursquare/index.js');
		const adapter = new FoursquareAdapter();
		const results = await adapter.searchPlaces({ query: 'test', latitude: 0, longitude: 0 });

		// empty string fsqId is falsy — filtered out
		expect(results).toHaveLength(1);
		expect(results[0].fsqId).toBe('valid-id');
	});
});
