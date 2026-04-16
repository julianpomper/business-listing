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

// ── GET /api/locations — happy path ───────────────────────────────────────────

describe('GET /api/locations — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns paginated location list for authenticated user', async () => {
		const mockLocations = [
			{ id: 'loc-1', accountId: 'acc-1', name: 'Store A', status: 'active' },
			{ id: 'loc-2', accountId: 'acc-1', name: 'Store B', status: 'draft' }
		];

		// First select returns rows, second returns count
		let callCount = 0;
		const selectChain = {
			from: () => ({
				where: () => ({
					orderBy: () => ({
						limit: () => ({
							offset: async () => mockLocations
						})
					}),
					// for count select (no orderBy)
					then: undefined
				})
			})
		};
		const countChain = {
			from: () => ({
				where: async () => [{ total: 2 }]
			})
		};
		mockSelect.mockImplementation(() => {
			callCount++;
			// Promise.all calls select twice: rows then count
			return callCount % 2 !== 0 ? selectChain : countChain;
		});

		const { GET } = await import('../+server.js');
		const event = makeEvent({ user: editorUser, searchParams: { page: '1', pageSize: '20' } });
		const response = await GET(event);
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.data).toEqual(mockLocations);
		expect(body.meta.total).toBe(2);
		expect(body.meta.page).toBe(1);
	});
});

// ── POST /api/locations — happy path ──────────────────────────────────────────

describe('POST /api/locations — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('creates a location and returns 201', async () => {
		const newLocation = { id: 'loc-new', accountId: 'acc-1', name: 'New Store', status: 'draft' };

		const insertChain = {
			values: () => ({
				returning: async () => [newLocation]
			})
		};
		mockInsert.mockReturnValue(insertChain);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ user: editorUser, body: { name: 'New Store' } });
		const response = await POST(event);
		const body = await response.json();

		expect(response.status).toBe(201);
		expect(body.data).toEqual(newLocation);
		expect(mockInsert).toHaveBeenCalled();
	});
});

// ── GET /api/locations/[id] — happy path ──────────────────────────────────────

describe('GET /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns location with platform listings', async () => {
		const mockLocation = { id: 'loc-1', accountId: 'acc-1', name: 'Store A', status: 'active' };
		const mockListings = [{ id: 'pl-1', locationId: 'loc-1', platform: 'google' }];

		let callCount = 0;
		mockSelect.mockImplementation(() => {
			callCount++;
			if (callCount === 1) {
				// getOwnedLocation
				return {
					from: () => ({
						where: () => ({
							limit: async () => [mockLocation]
						})
					})
				};
			}
			// platform listings
			return {
				from: () => ({
					where: async () => mockListings
				})
			};
		});

		const { GET } = await import('../[id]/+server.js');
		const event = makeEvent({ user: editorUser, params: { id: 'loc-1' } });
		const response = await GET(event);
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.data.id).toBe('loc-1');
		expect(body.data.platformListings).toEqual(mockListings);
	});
});

// ── PATCH /api/locations/[id] — happy path ────────────────────────────────────

describe('PATCH /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('updates a location and returns the updated record', async () => {
		const existing = { id: 'loc-1', accountId: 'acc-1', name: 'Old Name', status: 'active' };
		const updated = { ...existing, name: 'New Name' };

		let selectCount = 0;
		mockSelect.mockImplementation(() => {
			selectCount++;
			return {
				from: () => ({
					where: () => ({
						limit: async () => [existing]
					})
				})
			};
		});

		mockUpdate.mockReturnValue({
			set: () => ({
				where: () => ({
					returning: async () => [updated]
				})
			})
		});

		const { PATCH } = await import('../[id]/+server.js');
		const event = makeEvent({
			user: editorUser,
			params: { id: 'loc-1' },
			body: { name: 'New Name' }
		});
		const response = await PATCH(event);
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.data.name).toBe('New Name');
	});
});

// ── DELETE /api/locations/[id] — happy path ───────────────────────────────────

describe('DELETE /api/locations/[id] — happy path', () => {
	beforeEach(() => vi.resetAllMocks());

	it('soft-deletes a location and returns 204', async () => {
		const existing = { id: 'loc-1', accountId: 'acc-1', name: 'Store A', status: 'active' };

		mockSelect.mockReturnValue({
			from: () => ({
				where: () => ({
					limit: async () => [existing]
				})
			})
		});

		mockUpdate.mockReturnValue({
			set: () => ({
				where: async () => undefined
			})
		});

		const ownerUser: AuthUser = { ...editorUser, role: 'owner' };
		const { DELETE } = await import('../[id]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { id: 'loc-1' } });
		const response = await DELETE(event);

		expect(response.status).toBe(204);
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
