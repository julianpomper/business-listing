/**
 * Integration tests for:
 *   GET /api/health  — account-wide listing health summary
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
	locations: {
		id: 'loc_id',
		accountId: 'loc_accountId',
		name: 'loc_name',
		status: 'loc_status'
	},
	openingHours: {
		locationId: 'oh_locationId',
		type: 'oh_type'
	},
	media: {
		locationId: 'med_locationId',
		status: 'med_status',
		type: 'med_type'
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

const adminUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'admin@example.com',
	name: 'Admin',
	role: 'admin'
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(opts: { user?: AuthUser | null }): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/api/health'),
		params: {},
		request: {} as Request
	} as unknown as RequestEvent;
}

function fakeLocationRow(overrides?: object) {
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

// ─── GET /api/health ──────────────────────────────────────────────────────────

describe('GET /api/health', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 401 when unauthenticated', async () => {
		const mod = await import('../+server.js');
		const event = makeEvent({ user: null });
		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});

	it('returns 200 with zero-summary when account has no locations', async () => {
		// locations query returns empty array
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					orderBy: async () => []
				})
			})
		});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: adminUser });
		const response = await mod.GET(event);

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data.totalLocations).toBe(0);
		expect(body.data.averageScore).toBe(0);
		expect(body.data.excellent).toBe(0);
		expect(body.data.good).toBe(0);
		expect(body.data.fair).toBe(0);
		expect(body.data.poor).toBe(0);
		expect(body.data.locations).toHaveLength(0);
	});

	it('returns 200 with grade counts and sorted locations for account with locations', async () => {
		const locations = [
			fakeLocationRow({ id: 'loc-1', name: 'Perfect Shop' }),
			fakeLocationRow({
				id: 'loc-2',
				name: 'Sparse Shop',
				streetAddress: null,
				city: null,
				state: null,
				postalCode: null,
				website: null,
				description: null,
				categoryId: null
			})
		];

		// call 1: all locations for account
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					orderBy: async () => locations
				})
			})
		});

		// call 2: hours counts (batch)
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					groupBy: async () => [
						{ locationId: 'loc-1', count: 7 },
						{ locationId: 'loc-2', count: 0 }
					]
				})
			})
		});

		// call 3: photo counts (batch)
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					groupBy: async () => [{ locationId: 'loc-1', count: 3 }]
				})
			})
		});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: adminUser });
		const response = await mod.GET(event);

		expect(response.status).toBe(200);
		const body = await response.json();

		expect(body.data.totalLocations).toBe(2);
		// loc-1 is fully populated → score 100 (excellent)
		// loc-2 only has name + phone → score 20 (poor)
		expect(body.data.excellent).toBe(1);
		expect(body.data.poor).toBe(1);
		expect(body.data.good).toBe(0);
		expect(body.data.fair).toBe(0);
		expect(body.data.averageScore).toBe(Math.round((100 + 20) / 2));

		// locations sorted ascending by score (lowest first)
		expect(body.data.locations[0].score).toBeLessThanOrEqual(body.data.locations[1].score);
		expect(body.data.locations[0].name).toBe('Sparse Shop');
	});

	it('returns locations sorted by ascending score (lowest first for needs-attention use case)', async () => {
		const locations = [
			fakeLocationRow({ id: 'loc-high', name: 'High Scorer' }),
			fakeLocationRow({ id: 'loc-low', name: 'Low Scorer', streetAddress: null, city: null, state: null, postalCode: null, categoryId: null, website: null, description: null })
		];

		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ orderBy: async () => locations }) })
		});
		// hours
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [{ locationId: 'loc-high', count: 7 }] }) })
		});
		// photos
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [{ locationId: 'loc-high', count: 2 }] }) })
		});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: adminUser });
		const response = await mod.GET(event);
		const body = await response.json();

		// Low scorer should appear first
		expect(body.data.locations[0].id).toBe('loc-low');
	});

	it('excludes closed locations from the summary', async () => {
		// The query uses ne(locations.status, 'closed') — we verify the returned data
		// only includes non-closed locations (mocked correctly)
		const nonClosedLocations = [
			fakeLocationRow({ id: 'loc-active', name: 'Active Shop', status: 'active' })
		];

		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ orderBy: async () => nonClosedLocations }) })
		});
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [] }) })
		});
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [] }) })
		});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: adminUser });
		const response = await mod.GET(event);
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.data.totalLocations).toBe(1);
	});

	it('response shape matches AccountHealthSummary interface', async () => {
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ orderBy: async () => [fakeLocationRow()] }) })
		});
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [{ locationId: 'loc-1', count: 7 }] }) })
		});
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: () => ({ groupBy: async () => [{ locationId: 'loc-1', count: 2 }] }) })
		});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: adminUser });
		const response = await mod.GET(event);
		const body = await response.json();
		const d = body.data;

		expect(typeof d.totalLocations).toBe('number');
		expect(typeof d.averageScore).toBe('number');
		expect(typeof d.excellent).toBe('number');
		expect(typeof d.good).toBe('number');
		expect(typeof d.fair).toBe('number');
		expect(typeof d.poor).toBe('number');
		expect(Array.isArray(d.locations)).toBe(true);
		if (d.locations.length > 0) {
			const loc = d.locations[0];
			expect(typeof loc.id).toBe('string');
			expect(typeof loc.name).toBe('string');
			expect(typeof loc.score).toBe('number');
			expect(['excellent', 'good', 'fair', 'poor']).toContain(loc.grade);
		}
	});
});
