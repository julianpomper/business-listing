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
