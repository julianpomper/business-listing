/**
 * Integration tests for:
 *   GET /api/locations/[id]/health
 *
 * DB is fully mocked — no real Postgres or network required.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'loc_id', accountId: 'loc_accountId' },
	openingHours: {
		locationId: 'oh_locationId',
		type: 'oh_type'
	},
	media: {
		locationId: 'med_locationId',
		status: 'med_status',
		type: 'med_type',
		accountId: 'med_accountId'
	},
	platformConnections: {
		accountId: 'pc_accountId',
		platform: 'pc_platform',
		status: 'pc_status'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	count: () => ({ fn: 'COUNT' }),
	ne: (col: unknown, val: unknown) => ({ col, val, op: 'ne' }),
	inArray: (col: unknown, vals: unknown) => ({ col, vals, op: 'inArray' })
}));

// ── Users ─────────────────────────────────────────────────────────────────────

const ownerUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'owner@example.com',
	name: 'Owner',
	role: 'owner'
};

const otherAccountUser: AuthUser = {
	...ownerUser,
	id: 'u2',
	accountId: 'acc-2',
	email: 'other@example.com'
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/api/locations/loc-1/health'),
		params: opts.params ?? { id: 'loc-1' },
		request: {} as Request
	} as unknown as RequestEvent;
}

/** Returns a full location row */
function fakeLocation(overrides?: object) {
	return {
		id: 'loc-1',
		accountId: 'acc-1',
		name: 'Acme Bakery',
		streetAddress: '123 Main St',
		city: 'Springfield',
		state: 'IL',
		postalCode: '62701',
		phone: '+1-555-123-4567',
		website: 'https://acmebakery.com',
		description: 'A wonderful bakery located in the heart of Springfield offering fresh baked goods daily and more.',
		categoryId: 'cat-123',
		status: 'active',
		...overrides
	};
}

/**
 * Build a multi-call select mock sequence:
 *  1. location ownership check → [location]
 *  2. hours count
 *  3. photo count
 *  4. platform connections
 */
function mockHealthSelectSequence(location: object | null, hoursCount = 7, photoCount = 2) {
	// call 1: ownership check (locations table)
	mockSelect.mockReturnValueOnce({
		from: () => ({
			where: () => ({
				limit: async () => (location ? [location] : [])
			})
		})
	});

	if (!location) return; // no further calls needed — 404 early return

	// call 2: opening hours count
	mockSelect.mockReturnValueOnce({
		from: () => ({
			where: async () => [{ count: hoursCount }]
		})
	});

	// call 3: photo count
	mockSelect.mockReturnValueOnce({
		from: () => ({
			where: async () => [{ count: photoCount }]
		})
	});

	// call 4: platform connections
	mockSelect.mockReturnValueOnce({
		from: () => ({
			where: async () => [{ platform: 'google' }, { platform: 'apple' }]
		})
	});
}

// ─── GET /api/locations/[id]/health ──────────────────────────────────────────

describe('GET /api/locations/[id]/health', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 401 when unauthenticated', async () => {
		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: null, params: { id: 'loc-1' } });
		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});

	it('returns 404 when location belongs to another account (multi-tenant isolation)', async () => {
		// Location not found for this account (empty result)
		mockSelect.mockReturnValue({
			from: () => ({
				where: () => ({
					limit: async () => []
				})
			})
		});

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: otherAccountUser, params: { id: 'loc-belongs-to-acc-1' } });
		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		// Must be 404, not 403 — don't reveal that the resource exists
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 200 with overall and platform health report for owned location', async () => {
		mockHealthSelectSequence(fakeLocation(), 7, 3);

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data.locationId).toBe('loc-1');
		expect(body.data.locationName).toBe('Acme Bakery');
		expect(body.data.overall.score).toBe(100);
		expect(body.data.overall.grade).toBe('excellent');
		expect(body.data.overall.maxScore).toBe(100);
		expect(Array.isArray(body.data.overall.fields)).toBe(true);
		expect(body.data.overall.fields).toHaveLength(8); // 8 fields: name, address, phone, website, description, category, hours, photos
	});

	it('returns platform-specific scores for connected platforms', async () => {
		mockHealthSelectSequence(fakeLocation(), 7, 3);

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);
		const body = await response.json();

		expect(Array.isArray(body.data.platforms)).toBe(true);
		expect(body.data.platforms).toHaveLength(2); // google + apple
		const google = body.data.platforms.find((p: { platform: string }) => p.platform === 'google');
		expect(google).toBeDefined();
		expect(google.score).toBe(100);
		expect(google.missingRequired).toHaveLength(0);
	});

	it('reflects incomplete location with low score and missing platform fields', async () => {
		// Location with only name and phone — missing address, website, description, category
		const sparse = fakeLocation({
			streetAddress: null,
			city: null,
			state: null,
			postalCode: null,
			website: null,
			description: null,
			categoryId: null
		});
		// hours=0, photos=0
		mockHealthSelectSequence(sparse, 0, 0);

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);
		const body = await response.json();

		// name(5) + phone(15) = 20
		expect(body.data.overall.score).toBe(20);
		expect(body.data.overall.grade).toBe('poor');

		// Google requires name, address, category, hours — address, category, hours are missing
		const google = body.data.platforms.find((p: { platform: string }) => p.platform === 'google');
		expect(google).toBeDefined();
		expect(google.missingRequired).toContain('address');
		expect(google.missingRequired).toContain('category');
		expect(google.missingRequired).toContain('hours');
	});

	// ─── Bug: calculateLocationHealth always returns empty missingRequired ────────
	it('BUG: overall.missingRequired is always empty even when required fields are absent', async () => {
		// Location with no address, no category, no hours
		const sparse = fakeLocation({
			streetAddress: null,
			city: null,
			state: null,
			postalCode: null,
			categoryId: null,
			website: null,
			description: null
		});
		mockHealthSelectSequence(sparse, 0, 0);

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);
		const body = await response.json();

		// Currently FAILS because calculateLocationHealth hardcodes missingRequired: []
		// The API consumer receives an empty array even though address, category are missing.
		// EXPECTED (correct behavior): missingRequired should contain 'address', 'category', etc.
		// ACTUAL (bug): missingRequired is always []
		//
		// This test documents the bug — it will fail until the scorer is fixed.
		expect(body.data.overall.missingRequired).not.toHaveLength(0);
		// At minimum, address and category should be flagged
		expect(body.data.overall.missingRequired).toContain('address');
		expect(body.data.overall.missingRequired).toContain('category');
	});

	it('returns 404 for non-existent location id', async () => {
		mockSelect.mockReturnValue({
			from: () => ({
				where: () => ({
					limit: async () => []
				})
			})
		});

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'non-existent-id' } });
		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns empty platforms array when account has no active connections', async () => {
		// call 1: ownership
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ limit: async () => [fakeLocation()] }) })
		});
		// call 2: hours
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: async () => [{ count: 7 }] })
		});
		// call 3: photos
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: async () => [{ count: 2 }] })
		});
		// call 4: connections — empty
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: async () => [] })
		});

		const mod = await import('../[id]/health/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.data.platforms).toHaveLength(0);
	});
});
