/**
 * Unit tests for BingAdapter — focusing on externalId / listing path validation
 * to guard against URL path traversal in deleteLocation, fetchListing, and
 * the resolveListingPath helper (via upsertLocation).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Env setup ────────────────────────────────────────────────────────────────

vi.stubEnv('BING_CLIENT_ID', 'test-client-id');
vi.stubEnv('BING_CLIENT_SECRET', 'test-client-secret');
vi.stubEnv('BING_TENANT_ID', 'common');

// ─── fetch mock ───────────────────────────────────────────────────────────────

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeOkJson(body: unknown) {
	return {
		ok: true,
		status: 200,
		json: async () => body,
		text: async () => JSON.stringify(body)
	};
}

function makeErrorResponse(status: number) {
	return {
		ok: false,
		status,
		statusText: 'Error',
		json: async () => ({ message: 'error' }),
		text: async () => 'error'
	};
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('BingAdapter — externalId validation', () => {
	let adapter: import('../index.js').BingAdapter;

	beforeEach(async () => {
		vi.clearAllMocks();
		const { BingAdapter } = await import('../index.js');
		adapter = new BingAdapter();
	});

	// ── deleteLocation ────────────────────────────────────────────────────────

	describe('deleteLocation', () => {
		const credentials = { accessToken: 'tok', externalAccountId: null };

		it('accepts a valid listing path and calls the API', async () => {
			mockFetch.mockResolvedValueOnce(makeOkJson({ status: 'CLOSED_PERMANENTLY' }));

			const result = await adapter.deleteLocation(
				'accounts/acc-123/locations/loc-456',
				credentials
			);

			expect(result.success).toBe(true);
			expect(mockFetch).toHaveBeenCalledOnce();
			const [url] = mockFetch.mock.calls[0] as [string, ...unknown[]];
			expect(url).toBe(
				'https://bingplaces.com/api/v2/accounts/acc-123/locations/loc-456'
			);
		});

		it('rejects a path traversal externalId without calling fetch', async () => {
			const result = await adapter.deleteLocation(
				'accounts/../../../admin',
				credentials
			);

			expect(result.success).toBe(false);
			expect(result.error).toMatch(/invalid externalid format/i);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('rejects a double-slash traversal without calling fetch', async () => {
			const result = await adapter.deleteLocation(
				'accounts/acc/locations/../locations/evil',
				credentials
			);

			expect(result.success).toBe(false);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('rejects a bare account ID with no location segment', async () => {
			const result = await adapter.deleteLocation('accounts/acc-123', credentials);

			expect(result.success).toBe(false);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('rejects an empty externalId', async () => {
			const result = await adapter.deleteLocation('', credentials);

			expect(result.success).toBe(false);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('rejects an externalId with encoded slash (%2F)', async () => {
			const result = await adapter.deleteLocation(
				'accounts/acc%2F..%2Fevil/locations/loc',
				credentials
			);

			// %2F is not a word character — regex rejects it
			expect(result.success).toBe(false);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('accepts IDs containing underscores and hyphens', async () => {
			mockFetch.mockResolvedValueOnce(makeOkJson({}));

			const result = await adapter.deleteLocation(
				'accounts/my_account-id/locations/my_location-id',
				credentials
			);

			expect(result.success).toBe(true);
		});

		it('returns error without fetch when accessToken is missing', async () => {
			const result = await adapter.deleteLocation('accounts/a/locations/b', {
				accessToken: undefined as unknown as string,
				externalAccountId: null
			});

			expect(result.success).toBe(false);
			expect(result.error).toMatch(/missing access token/i);
			expect(mockFetch).not.toHaveBeenCalled();
		});
	});

	// ── fetchListing ──────────────────────────────────────────────────────────

	describe('fetchListing', () => {
		const credentials = { accessToken: 'tok', externalAccountId: null };

		it('returns null for a path traversal externalId without calling fetch', async () => {
			const result = await adapter.fetchListing(
				'accounts/acc/locations/../../secret',
				credentials
			);

			expect(result).toBeNull();
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('calls the API for a valid externalId', async () => {
			mockFetch.mockResolvedValueOnce(
				makeOkJson({ businessName: 'Acme', locationId: 'loc-1' })
			);

			const result = await adapter.fetchListing(
				'accounts/acc-1/locations/loc-1',
				credentials
			);

			expect(result).not.toBeNull();
			expect(result?.name).toBe('Acme');
			expect(mockFetch).toHaveBeenCalledOnce();
			const [url] = mockFetch.mock.calls[0] as [string, ...unknown[]];
			expect(url).toBe('https://bingplaces.com/api/v2/accounts/acc-1/locations/loc-1');
		});

		it('returns null for an empty externalId', async () => {
			const result = await adapter.fetchListing('', credentials);
			expect(result).toBeNull();
			expect(mockFetch).not.toHaveBeenCalled();
		});
	});

	// ── upsertLocation (resolveListingPath validation) ────────────────────────

	describe('upsertLocation — listing path validation via resolveListingPath', () => {
		const credentials = {
			accessToken: 'tok',
			externalAccountId: 'acc-123'
		};

		it('treats a traversal googlePlaceId as a create (no existing path)', async () => {
			// POST to /accounts/.../locations should be called for create
			mockFetch.mockResolvedValueOnce(
				makeOkJson({ locationId: 'new-loc' })
			);

			const result = await adapter.upsertLocation(
				{
					id: 'loc-1',
					name: 'Test',
					googlePlaceId: 'accounts/../admin', // malformed — should be ignored
					streetAddress: null,
					addressLine2: null,
					city: null,
					state: null,
					postalCode: null,
					countryCode: 'US',
					latitude: null,
					longitude: null,
					phone: null,
					website: null,
					description: null,
					timezone: 'UTC',
					isServiceAreaBusiness: false
				} as unknown as import('../../types.js').AdapterLocation,
				credentials
			);

			expect(result.success).toBe(true);
			// Should have used POST (create), not PUT (update)
			const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
			expect((init as RequestInit).method).toBe('POST');
			expect(url).toContain('/accounts/acc-123/locations');
		});

		it('uses PUT with the validated path when googlePlaceId is a valid listing path', async () => {
			mockFetch.mockResolvedValueOnce(
				makeOkJson({ locationId: 'loc-456' })
			);

			const result = await adapter.upsertLocation(
				{
					id: 'loc-1',
					name: 'Test',
					googlePlaceId: 'accounts/acc-123/locations/loc-456',
					streetAddress: null,
					addressLine2: null,
					city: null,
					state: null,
					postalCode: null,
					countryCode: 'US',
					latitude: null,
					longitude: null,
					phone: null,
					website: null,
					description: null,
					timezone: 'UTC',
					isServiceAreaBusiness: false
				} as unknown as import('../../types.js').AdapterLocation,
				credentials
			);

			expect(result.success).toBe(true);
			const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
			expect((init as RequestInit).method).toBe('PUT');
			expect(url).toBe(
				'https://bingplaces.com/api/v2/accounts/acc-123/locations/loc-456'
			);
		});
	});
});
