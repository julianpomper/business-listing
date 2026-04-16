/**
 * Integration tests for GET/POST /api/locations and GET/PATCH/DELETE /api/locations/[id]
 * DB is fully mocked — no real Postgres required.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate
	}
}));

// Prevent schema imports from importing Drizzle at module load
vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId', name: 'name', status: 'status' },
	platformListings: { locationId: 'locationId' },
	syncQueue: {}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	ilike: (col: unknown, pattern: unknown) => ({ col, pattern, op: 'ilike' }),
	count: () => 'COUNT(*)',
	asc: (col: unknown) => ({ col, dir: 'asc' })
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const editorUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'editor@example.com',
	name: 'Editor',
	role: 'editor'
};

const viewerUser: AuthUser = {
	...editorUser,
	id: 'u2',
	role: 'viewer',
	email: 'viewer@example.com'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	searchParams?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	const url = new URL('http://localhost/api/locations');
	if (opts.searchParams) {
		for (const [k, v] of Object.entries(opts.searchParams)) url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

// Build a chainable mock that resolves to a value at the end
function chainable(resolve: unknown) {
	const proxy: Record<string, unknown> = {};
	const handler: ProxyHandler<object> = {
		get(_t, prop) {
			if (prop === 'then') return undefined; // not a Promise
			return () => new Proxy({}, handler);
		}
	};
	// terminal methods that return real values
	const terminal = new Proxy({}, {
		get(_t, prop) {
			// returning will return our data
			if (prop === 'then') return undefined;
			return async () => resolve;
		}
	});
	return terminal;
}

// ── GET /api/locations ────────────────────────────────────────────────────────

describe('GET /api/locations', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 401 when not authenticated', async () => {
		// Use the requireAuth helper from api/auth directly
		const { requireAuth } = await import('$lib/server/api/auth.js');
		const event = makeEvent({ user: null, searchParams: {} });
		expect(() => requireAuth(event)).toThrow();
		let thrown: unknown;
		try {
			requireAuth(event);
		} catch (e) {
			thrown = e;
		}
		// Should throw a Response (the json error utility returns a Response)
		expect(thrown).toBeInstanceOf(Response);
		const body = await (thrown as Response).json();
		expect((thrown as Response).status).toBe(401);
		expect(body.error).toBe('Unauthorized');
	});
});

// ── PATCH /api/locations/[id] — security check ────────────────────────────────

describe('PATCH /api/locations/[id]', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 403 when viewer tries to update', async () => {
		// Import the actual PATCH handler
		const mod = await import('../[id]/+server.js');
		const event = makeEvent({
			user: viewerUser,
			params: { id: 'loc-1' },
			body: { name: 'Updated Name' }
		});

		let thrown: unknown;
		try {
			await mod.PATCH(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 404 when location does not belong to the user account', async () => {
		// Mock DB: getOwnedLocation returns empty (different account)
		const selectChain = {
			from: () => ({
				where: () => ({
					limit: async () => [] // empty result → not found
				})
			})
		};
		mockSelect.mockReturnValue(selectChain);

		const mod = await import('../[id]/+server.js');
		const event = makeEvent({
			user: editorUser,
			params: { id: 'loc-other-account' },
			body: { name: 'Exploit' }
		});

		let thrown: unknown;
		try {
			await mod.PATCH(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 401 when not authenticated', async () => {
		const mod = await import('../[id]/+server.js');
		const event = makeEvent({ user: null, params: { id: 'loc-1' }, body: {} });

		let thrown: unknown;
		try {
			await mod.PATCH(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});
});

// ── DELETE /api/locations/[id] ─────────────────────────────────────────────────

describe('DELETE /api/locations/[id]', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 403 when editor tries to delete (only owner/admin allowed)', async () => {
		const mod = await import('../[id]/+server.js');
		const event = makeEvent({
			user: editorUser, // editor role
			params: { id: 'loc-1' }
		});

		let thrown: unknown;
		try {
			await mod.DELETE(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 404 when location belongs to another account', async () => {
		// Mock DB: ownership check returns empty
		const selectChain = {
			from: () => ({
				where: () => ({
					limit: async () => []
				})
			})
		};
		mockSelect.mockReturnValue(selectChain);

		const mod = await import('../[id]/+server.js');
		const ownerUser: AuthUser = { ...editorUser, role: 'owner' };
		const event = makeEvent({
			user: ownerUser,
			params: { id: 'loc-other-account' }
		});

		let thrown: unknown;
		try {
			await mod.DELETE(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});
});

// ── GET /api/locations/[id] — happy path ──────────────────────────────────────

describe('GET /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns location with platformListings for the owning account', async () => {
		const fakeLocation = { id: 'loc-1', accountId: 'acc-1', name: 'HQ' };
		const fakeListings = [{ id: 'pl-1', locationId: 'loc-1', platform: 'google' }];

		// First call: getOwnedLocation (select + where + limit)
		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: () => ({
						limit: async () => [fakeLocation]
					})
				})
			})
			// Second call: platform_listings select
			.mockReturnValueOnce({
				from: () => ({
					where: async () => fakeListings
				})
			});

		const mod = await import('../[id]/+server.js');
		const event = makeEvent({ user: editorUser, params: { id: 'loc-1' } });
		const response = await mod.GET(event);

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data.id).toBe('loc-1');
		expect(body.data.platformListings).toEqual(fakeListings);
	});
});

// ── PATCH /api/locations/[id] — happy path ────────────────────────────────────

describe('PATCH /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 200 with updated location for an editor', async () => {
		const existing = { id: 'loc-1', accountId: 'acc-1', name: 'Old Name' };
		const updated = { id: 'loc-1', accountId: 'acc-1', name: 'New Name' };

		// getOwnedLocation → finds it
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					limit: async () => [existing]
				})
			})
		});

		// update().set().where().returning() → returns updated row
		mockUpdate.mockReturnValueOnce({
			set: () => ({
				where: () => ({
					returning: async () => [updated]
				})
			})
		});

		const mod = await import('../[id]/+server.js');
		const event = makeEvent({
			user: editorUser,
			params: { id: 'loc-1' },
			body: { name: 'New Name' }
		});

		const response = await mod.PATCH(event);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data.name).toBe('New Name');
	});
});

// ── DELETE /api/locations/[id] — happy path ───────────────────────────────────

describe('DELETE /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 204 when owner soft-deletes their location', async () => {
		const existing = { id: 'loc-1', accountId: 'acc-1', name: 'HQ' };

		// getOwnedLocation → finds it
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: () => ({
					limit: async () => [existing]
				})
			})
		});

		// update().set().where() → resolves (no return needed for soft delete)
		mockUpdate.mockReturnValueOnce({
			set: () => ({
				where: async () => undefined
			})
		});

		const mod = await import('../[id]/+server.js');
		const ownerUser: AuthUser = { ...editorUser, role: 'owner' };
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });

		const response = await mod.DELETE(event);
		expect(response.status).toBe(204);
	});
});

// ── GET /api/locations — happy path ───────────────────────────────────────────

describe('GET /api/locations — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns paginated list of locations for the account', async () => {
		const fakeLocations = [
			{ id: 'loc-1', accountId: 'acc-1', name: 'Alpha' },
			{ id: 'loc-2', accountId: 'acc-1', name: 'Beta' }
		];

		// First call returns rows, second returns count
		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: () => ({
						orderBy: () => ({
							limit: () => ({
								offset: async () => fakeLocations
							})
						})
					})
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ total: 2 }]
				})
			});

		const mod = await import('../+server.js');
		const event = makeEvent({ user: editorUser, searchParams: { page: '1', pageSize: '20' } });

		const response = await mod.GET(event);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.data).toHaveLength(2);
		expect(body.meta.total).toBe(2);
	});
});

// ── POST /api/locations — happy path ──────────────────────────────────────────

describe('POST /api/locations — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 201 with the created location', async () => {
		const newLocation = {
			id: 'loc-new',
			accountId: 'acc-1',
			name: 'New Branch',
			address: '1 Main St',
			city: 'Springfield',
			country: 'US'
		};

		mockInsert.mockReturnValueOnce({
			values: () => ({
				returning: async () => [newLocation]
			})
		});

		const mod = await import('../+server.js');
		const event = makeEvent({
			user: editorUser,
			body: { name: 'New Branch', address: '1 Main St', city: 'Springfield', country: 'US' }
		});

		const response = await mod.POST(event);
		expect(response.status).toBe(201);
		const body = await response.json();
		expect(body.data.name).toBe('New Branch');
		expect(body.data.accountId).toBe('acc-1');
	});
});

// ── POST /api/locations/[id]/sync ──────────────────────────────────────────────

describe('POST /api/locations/[id]/sync', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 403 when viewer tries to sync', async () => {
		const mod = await import('../[id]/sync/+server.js');
		const event = makeEvent({
			user: viewerUser,
			params: { id: 'loc-1' }
		});

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 401 when not authenticated', async () => {
		const mod = await import('../[id]/sync/+server.js');
		const event = makeEvent({ user: null, params: { id: 'loc-1' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});

	it('returns 404 when location does not belong to the user account', async () => {
		const selectChain = {
			from: () => ({
				where: () => ({
					limit: async () => []
				})
			})
		};
		mockSelect.mockReturnValue(selectChain);

		const mod = await import('../[id]/sync/+server.js');
		const event = makeEvent({
			user: editorUser,
			params: { id: 'loc-other-account' }
		});

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});
});
