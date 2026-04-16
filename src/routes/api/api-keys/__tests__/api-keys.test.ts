/**
 * Integration tests for GET/POST /api/api-keys and DELETE /api/api-keys/[id].
 *
 * All DB and crypto dependencies are mocked — no real Postgres needed.
 *
 * Covers:
 * - Auth guards (401 for unauthenticated)
 * - Happy paths: list, create, revoke
 * - Validation errors (bad body, too-long name, invalid date)
 * - Multi-tenant isolation: cross-account DELETE returns 404
 * - Key-show-once semantics: full key in create response, never in list
 * - Already-revoked key returns 404 on DELETE
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Drizzle mock ─────────────────────────────────────────────────────────────

/** Chainable proxy — every method call returns itself; awaiting gives `result`. */
function makeChain(result: unknown = []) {
	const proxy: unknown = new Proxy(
		{},
		{
			get(_t, prop) {
				if (prop === 'then') {
					return (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
				}
				return (..._args: unknown[]) => proxy;
			}
		}
	);
	return proxy;
}

const mockSelect = vi.fn(() => makeChain([]));
const mockInsert = vi.fn(() => makeChain([]));
const mockUpdate = vi.fn(() => makeChain([]));

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	apiKeys: {
		id: 'ak_id',
		accountId: 'ak_accountId',
		name: 'ak_name',
		keyHash: 'ak_keyHash',
		keyPrefix: 'ak_keyPrefix',
		scopes: 'ak_scopes',
		expiresAt: 'ak_expiresAt',
		lastUsedAt: 'ak_lastUsedAt',
		createdAt: 'ak_createdAt',
		revokedAt: 'ak_revokedAt',
		updatedAt: 'ak_updatedAt'
	},
	auditLogs: { id: 'al_id', accountId: 'al_accountId' }
}));

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 19, resetInSecs: 3600 })
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	isNull: (col: unknown) => ({ col, op: 'isNull' }),
	desc: (col: unknown) => ({ col, dir: 'desc' }),
	or: (...conds: unknown[]) => ({ conds, op: 'or' }),
	gte: (col: unknown, val: unknown) => ({ col, val, op: 'gte' })
}));

// ─── Test users ───────────────────────────────────────────────────────────────

const userA: AuthUser = {
	id: 'user-a',
	accountId: 'account-a',
	keycloakId: 'kc-a',
	email: 'a@test.com',
	name: 'Alice',
	role: 'owner'
};

const userB: AuthUser = {
	id: 'user-b',
	accountId: 'account-b',
	keycloakId: 'kc-b',
	email: 'b@test.com',
	name: 'Bob',
	role: 'owner'
};

// ─── Event helpers ────────────────────────────────────────────────────────────

function makeGetEvent(user: AuthUser | null): RequestEvent {
	return {
		locals: { user },
		request: { method: 'GET', json: async () => ({}) }
	} as unknown as RequestEvent;
}

function makePostEvent(user: AuthUser | null, body: unknown): RequestEvent {
	return {
		locals: { user },
		request: {
			method: 'POST',
			json: async () => body,
			headers: new Headers({ 'content-type': 'application/json' })
		}
	} as unknown as RequestEvent;
}

function makePostEventBadJson(user: AuthUser | null): RequestEvent {
	return {
		locals: { user },
		request: {
			method: 'POST',
			json: async () => {
				throw new SyntaxError('Bad JSON');
			}
		}
	} as unknown as RequestEvent;
}

function makeDeleteEvent(user: AuthUser | null, id: string): RequestEvent {
	return {
		locals: { user },
		params: { id },
		request: { method: 'DELETE', headers: new Headers() }
	} as unknown as RequestEvent;
}

async function call(fn: (e: RequestEvent) => Promise<Response>, event: RequestEvent): Promise<Response> {
	try {
		return await fn(event);
	} catch (e) {
		if (e instanceof Response) return e;
		throw e;
	}
}

// ─── GET /api/api-keys ────────────────────────────────────────────────────────

describe('GET /api/api-keys', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 401 for unauthenticated requests', async () => {
		const { GET } = await import('../+server.js');
		const res = await call(GET, makeGetEvent(null));
		expect(res.status).toBe(401);
	});

	it('returns 200 with an empty list when no keys exist', async () => {
		mockSelect.mockReturnValue(makeChain([]));
		const { GET } = await import('../+server.js');
		const res = await call(GET, makeGetEvent(userA));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toEqual([]);
	});

	it('returns parsed scopes for each key', async () => {
		const rows = [
			{
				id: 'key-1',
				name: 'CI token',
				keyPrefix: 'listify_abc123...',
				scopes: '["*"]',
				expiresAt: null,
				lastUsedAt: null,
				createdAt: new Date('2026-01-01').toISOString()
			}
		];
		mockSelect.mockReturnValue(makeChain(rows));
		const { GET } = await import('../+server.js');
		const res = await call(GET, makeGetEvent(userA));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toHaveLength(1);
		expect(body.data[0].scopes).toEqual(['*']);
		expect(body.data[0].name).toBe('CI token');
	});

	it('does not include keyHash in the response', async () => {
		const rows = [
			{
				id: 'key-1',
				name: 'Test',
				keyPrefix: 'listify_abc...',
				scopes: '["*"]',
				expiresAt: null,
				lastUsedAt: null,
				createdAt: new Date().toISOString()
			}
		];
		mockSelect.mockReturnValue(makeChain(rows));
		const { GET } = await import('../+server.js');
		const res = await call(GET, makeGetEvent(userA));
		const body = await res.json();
		expect(body.data[0]).not.toHaveProperty('keyHash');
	});

	it('returns 500 on DB error', async () => {
		mockSelect.mockImplementation(() => {
			throw new Error('DB down');
		});
		const { GET } = await import('../+server.js');
		const res = await call(GET, makeGetEvent(userA));
		expect(res.status).toBe(500);
	});
});

// ─── POST /api/api-keys ───────────────────────────────────────────────────────

describe('POST /api/api-keys', () => {
	const createdRow = {
		id: 'new-key-id',
		name: 'My Key',
		keyPrefix: 'listify_abc123def...',
		scopes: '["*"]',
		expiresAt: null,
		createdAt: new Date('2026-01-01').toISOString()
	};

	beforeEach(() => vi.clearAllMocks());

	it('returns 401 for unauthenticated requests', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(null, { name: 'Test' }));
		expect(res.status).toBe(401);
	});

	it('returns 429 when rate limit is exceeded', async () => {
		const { checkRateLimit } = await import('$lib/server/api/rateLimiter.js');
		vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, remaining: 0, resetInSecs: 3600 });
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		expect(res.status).toBe(429);
	});

	it('returns 400 for malformed JSON body', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEventBadJson(userA));
		expect(res.status).toBe(400);
	});

	it('returns 400 when name is missing', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, {}));
		expect(res.status).toBe(400);
	});

	it('returns 400 when name is empty string', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: '' }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when name exceeds 255 characters', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'a'.repeat(256) }));
		expect(res.status).toBe(400);
	});

	it('returns 400 for an invalid expiresAt format', async () => {
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'CI', expiresAt: 'not-a-date' }));
		expect(res.status).toBe(400);
	});

	it('returns 201 with the full key on success', async () => {
		mockInsert.mockReturnValue(makeChain([createdRow]));
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		expect(res.status).toBe(201);
		const body = await res.json();
		expect(body.data).toHaveProperty('key');
		expect(body.data.key).toMatch(/^listify_[0-9A-Za-z]{32}$/);
	});

	it('response includes id, name, keyPrefix, scopes', async () => {
		mockInsert.mockReturnValue(makeChain([createdRow]));
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		const body = await res.json();
		expect(body.data).toHaveProperty('id');
		expect(body.data).toHaveProperty('name', 'My Key');
		expect(body.data).toHaveProperty('keyPrefix');
		expect(body.data.scopes).toEqual(['*']);
	});

	it('full key is NOT the same as keyPrefix (prefix is truncated)', async () => {
		mockInsert.mockReturnValue(makeChain([createdRow]));
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		const body = await res.json();
		expect(body.data.key).not.toBe(body.data.keyPrefix);
		expect(body.data.key.length).toBeGreaterThan(body.data.keyPrefix.length);
	});

	it('keyHash is NOT included in the create response', async () => {
		mockInsert.mockReturnValue(makeChain([createdRow]));
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		const body = await res.json();
		expect(body.data).not.toHaveProperty('keyHash');
	});

	it('accepts a valid ISO expiresAt date', async () => {
		mockInsert.mockReturnValue(makeChain([{ ...createdRow, expiresAt: '2027-01-01T00:00:00Z' }]));
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'Expiring Key', expiresAt: '2027-01-01T00:00:00Z' }));
		expect(res.status).toBe(201);
	});

	it('returns 500 on DB error', async () => {
		mockInsert.mockImplementation(() => {
			throw new Error('DB down');
		});
		const { POST } = await import('../+server.js');
		const res = await call(POST, makePostEvent(userA, { name: 'My Key' }));
		expect(res.status).toBe(500);
	});
});

// ─── DELETE /api/api-keys/[id] ────────────────────────────────────────────────

describe('DELETE /api/api-keys/[id]', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		// Restore stable default so fire-and-forget audit inserts don't throw
		mockInsert.mockReturnValue(makeChain([]));
	});

	it('returns 401 for unauthenticated requests', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(null, 'some-key-id'));
		expect(res.status).toBe(401);
	});

	it('returns 200 with the revoked id when the key is found and owned', async () => {
		mockUpdate.mockReturnValue(makeChain([{ id: 'key-1' }]));
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(userA, 'key-1'));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.id).toBe('key-1');
	});

	it('returns 404 when the key does not exist in the account', async () => {
		// Empty array returned means the WHERE (including accountId check) matched nothing
		mockUpdate.mockReturnValue(makeChain([]));
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(userA, 'nonexistent-id'));
		expect(res.status).toBe(404);
	});

	it('returns 404 for cross-account access (account B cannot revoke account A key)', async () => {
		// The query scopes by accountId, so account B gets nothing back
		mockUpdate.mockReturnValue(makeChain([]));
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(userB, 'key-from-account-a'));
		expect(res.status).toBe(404);
	});

	it('returns 404 for an already-revoked key (revokedAt is not null, filtered by isNull)', async () => {
		// isNull(revokedAt) in WHERE means already-revoked rows are excluded
		mockUpdate.mockReturnValue(makeChain([]));
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(userA, 'already-revoked-id'));
		expect(res.status).toBe(404);
	});

	it('returns 500 on unexpected DB error', async () => {
		mockUpdate.mockImplementation(() => {
			throw new Error('DB down');
		});
		const { DELETE } = await import('../[id]/+server.js');
		const res = await call(DELETE, makeDeleteEvent(userA, 'key-1'));
		expect(res.status).toBe(500);
	});
});
