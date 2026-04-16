/**
 * Tests for the platform connections settings page.
 * src/routes/settings/connections/+page.server.ts
 *
 * Covers:
 * - load: auth guard, connections scoped to authenticated account
 * - disconnect: auth guard, role check, missing id, cross-account isolation,
 *               happy path, audit log fires with correct action
 * - connectApiKey: auth guard, role check, rate limiting, validation (empty key,
 *                  too-long key, invalid platform, oauth-platform blocked),
 *                  new-connection path, update-existing path,
 *                  audit log entityId bug (uuid vs 'new')
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

/** Chainable proxy — every chained call returns itself; awaiting gives `result`. */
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
const mockDelete = vi.fn(() => makeChain([]));

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate,
		delete: mockDelete
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	platformConnections: {
		id: 'pc_id',
		accountId: 'pc_accountId',
		platform: 'pc_platform',
		status: 'pc_status',
		apiKeyEncrypted: 'pc_apiKeyEncrypted',
		apiSecretEncrypted: 'pc_apiSecretEncrypted',
		externalAccountId: 'pc_externalAccountId',
		externalAccountName: 'pc_externalAccountName',
		tokenExpiresAt: 'pc_tokenExpiresAt',
		scopes: 'pc_scopes',
		lastRefreshedAt: 'pc_lastRefreshedAt',
		lastErrorAt: 'pc_lastErrorAt',
		lastErrorMessage: 'pc_lastErrorMessage',
		createdAt: 'pc_createdAt',
		updatedAt: 'pc_updatedAt'
	},
	auditLogs: {
		accountId: 'al_accountId',
		userId: 'al_userId',
		action: 'al_action',
		entityType: 'al_entityType',
		entityId: 'al_entityId',
		ipAddress: 'al_ipAddress',
		userAgent: 'al_userAgent'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' })
}));

// ─── Crypto mock ──────────────────────────────────────────────────────────────

vi.mock('$lib/server/crypto.js', () => ({
	encryptToken: vi.fn(async (s: string) => `enc:${s}`)
}));

// ─── Rate limiter mock ────────────────────────────────────────────────────────

const mockCheckRateLimit = vi.fn(async () => ({ allowed: true, remaining: 9, resetInSecs: 3600 }));

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args)
}));

// ─── Auth mock ────────────────────────────────────────────────────────────────

const mockRequireAuth = vi.fn();

vi.mock('$lib/server/auth/guards.js', () => ({
	requireAuth: (...args: unknown[]) => mockRequireAuth(...args)
}));

// ─── Test users ───────────────────────────────────────────────────────────────

const ownerA: AuthUser = {
	id: 'user-a',
	accountId: 'account-a',
	keycloakId: 'kc-a',
	email: 'a@test.com',
	name: 'Alice',
	role: 'owner'
};

const adminA: AuthUser = {
	id: 'user-a2',
	accountId: 'account-a',
	keycloakId: 'kc-a2',
	email: 'a2@test.com',
	name: 'Admin Alice',
	role: 'admin'
};

const editorA: AuthUser = {
	id: 'user-a3',
	accountId: 'account-a',
	keycloakId: 'kc-a3',
	email: 'a3@test.com',
	name: 'Editor Alice',
	role: 'editor'
};

// ─── Event helpers ────────────────────────────────────────────────────────────

function makeLoadEvent(user: AuthUser | null): RequestEvent {
	return {
		locals: { user },
		request: { headers: { get: () => null } }
	} as unknown as RequestEvent;
}

function makeFormEvent(
	user: AuthUser | null,
	fields: Record<string, string | null>,
	headers: Record<string, string | null> = {}
): RequestEvent {
	const formData = new FormData();
	for (const [k, v] of Object.entries(fields)) {
		if (v !== null) formData.set(k, v);
	}
	return {
		locals: { user },
		request: {
			formData: async () => formData,
			headers: {
				get: (name: string) => headers[name.toLowerCase()] ?? null
			}
		}
	} as unknown as RequestEvent;
}

// ─── Load tests ───────────────────────────────────────────────────────────────

describe('load', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRequireAuth.mockReturnValue(ownerA);
		mockSelect.mockReturnValue(makeChain([]));
	});

	it('calls requireAuth and returns connections + byPlatform + user', async () => {
		const { load } = await import('../+page.server.js');

		const conn = {
			id: 'conn-1',
			platform: 'bing',
			status: 'active',
			externalAccountId: null,
			externalAccountName: null,
			tokenExpiresAt: null,
			scopes: null,
			lastRefreshedAt: null,
			lastErrorAt: null,
			lastErrorMessage: null,
			createdAt: new Date()
		};
		mockSelect.mockReturnValue(makeChain([conn]));

		const result = await load(makeLoadEvent(ownerA));

		expect(mockRequireAuth).toHaveBeenCalledOnce();
		expect(result.connections).toEqual([conn]);
		expect(result.byPlatform).toEqual({ bing: conn });
		expect(result.user).toBe(ownerA);
	});

	it('returns empty connections when account has none', async () => {
		const { load } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([]));

		const result = await load(makeLoadEvent(ownerA));

		expect(result.connections).toEqual([]);
		expect(result.byPlatform).toEqual({});
	});

	it('throws when user is not authenticated', async () => {
		const { load } = await import('../+page.server.js');
		mockRequireAuth.mockImplementation(() => {
			throw Object.assign(new Error('Unauthorized'), { status: 401 });
		});

		await expect(load(makeLoadEvent(null))).rejects.toMatchObject({ status: 401 });
	});
});

// ─── disconnect tests ─────────────────────────────────────────────────────────

describe('actions.disconnect', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRequireAuth.mockReturnValue(ownerA);
	});

	it('returns 403 for editor role', async () => {
		const { actions } = await import('../+page.server.js');
		mockRequireAuth.mockReturnValue(editorA);

		const result = await actions.disconnect(
			makeFormEvent(editorA, { id: 'conn-1' })
		);

		expect((result as any).status).toBe(403);
		expect((result as any).data.error).toMatch(/admin/i);
	});

	it('returns 400 when id is missing', async () => {
		const { actions } = await import('../+page.server.js');

		const result = await actions.disconnect(makeFormEvent(ownerA, {}));

		expect((result as any).status).toBe(400);
		expect((result as any).data.error).toMatch(/missing/i);
	});

	it('returns 404 when connection belongs to a different account (cross-account isolation)', async () => {
		const { actions } = await import('../+page.server.js');
		// DB returns empty — the AND(id, accountId) query finds nothing
		mockSelect.mockReturnValue(makeChain([]));

		const result = await actions.disconnect(makeFormEvent(ownerA, { id: 'conn-owned-by-account-b' }));

		expect((result as any).status).toBe(404);
		expect((result as any).data.error).toMatch(/not found/i);
	});

	it('returns 404 when connection does not exist', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([]));

		const result = await actions.disconnect(makeFormEvent(ownerA, { id: 'nonexistent' }));

		expect((result as any).status).toBe(404);
	});

	it('deletes connection and returns success for owner', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'conn-1', platform: 'bing' }]));
		mockDelete.mockReturnValue(makeChain());
		mockInsert.mockReturnValue(makeChain());

		const result = await actions.disconnect(makeFormEvent(ownerA, { id: 'conn-1' }));

		expect(mockDelete).toHaveBeenCalledOnce();
		expect((result as any).success).toBe(true);
		expect((result as any).disconnectedPlatform).toBe('bing');
	});

	it('deletes connection and returns success for admin', async () => {
		const { actions } = await import('../+page.server.js');
		mockRequireAuth.mockReturnValue(adminA);
		mockSelect.mockReturnValue(makeChain([{ id: 'conn-2', platform: 'yelp' }]));
		mockDelete.mockReturnValue(makeChain());
		mockInsert.mockReturnValue(makeChain());

		const result = await actions.disconnect(makeFormEvent(adminA, { id: 'conn-2' }));

		expect((result as any).success).toBe(true);
		expect((result as any).disconnectedPlatform).toBe('yelp');
	});

	it('fires audit log with action=delete after disconnect', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'conn-1', platform: 'google' }]));
		mockDelete.mockReturnValue(makeChain());

		let auditValues: unknown;
		mockInsert.mockImplementation((table: unknown) => {
			const chain = {
				values: (v: unknown) => {
					auditValues = v;
					return { catch: vi.fn() };
				}
			};
			return chain;
		});

		await actions.disconnect(makeFormEvent(ownerA, { id: 'conn-1' }));

		expect(auditValues).toMatchObject({
			accountId: ownerA.accountId,
			userId: ownerA.id,
			action: 'delete',
			entityType: 'platform_connection',
			entityId: 'conn-1'
		});
	});
});

// ─── connectApiKey tests ──────────────────────────────────────────────────────

describe('actions.connectApiKey', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRequireAuth.mockReturnValue(ownerA);
		mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetInSecs: 3600 });
		// Default: no existing connection
		mockSelect.mockReturnValue(makeChain([]));
		mockInsert.mockReturnValue(makeChain());
		mockUpdate.mockReturnValue(makeChain());
	});

	it('returns 403 for editor role', async () => {
		const { actions } = await import('../+page.server.js');
		mockRequireAuth.mockReturnValue(editorA);

		const result = await actions.connectApiKey(
			makeFormEvent(editorA, { platform: 'bing', apiKey: 'key123' })
		);

		expect((result as any).status).toBe(403);
	});

	it('returns 429 when rate limit is exceeded', async () => {
		const { actions } = await import('../+page.server.js');
		mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0, resetInSecs: 3599 });

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'bing', apiKey: 'key123' })
		);

		expect((result as any).status).toBe(429);
		expect((result as any).data.error).toMatch(/too many/i);
	});

	it('returns 400 when platform is missing', async () => {
		const { actions } = await import('../+page.server.js');

		const result = await actions.connectApiKey(makeFormEvent(ownerA, { apiKey: 'key123' }));

		expect((result as any).status).toBe(400);
	});

	it('returns 400 when platform is an OAuth platform (not in allowed list)', async () => {
		const { actions } = await import('../+page.server.js');

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'google', apiKey: 'key123' })
		);

		expect((result as any).status).toBe(400);
	});

	it('returns 400 when apiKey is empty', async () => {
		const { actions } = await import('../+page.server.js');

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: '' })
		);

		expect((result as any).status).toBe(400);
		expect((result as any).data.error).toMatch(/required/i);
	});

	it('returns 400 when apiKey exceeds 512 chars', async () => {
		const { actions } = await import('../+page.server.js');
		const longKey = 'k'.repeat(513);

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: longKey })
		);

		expect((result as any).status).toBe(400);
	});

	it('inserts new connection when none exists and returns success', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([]));

		let insertedValues: unknown;
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				insertedValues = v;
				return { catch: vi.fn() };
			}
		}));

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'my-yelp-key' })
		);

		expect((result as any).success).toBe(true);
		expect((result as any).connectedPlatform).toBe('yelp');
		// Should have called insert (for the connection, not update)
		expect(mockUpdate).not.toHaveBeenCalled();
	});

	it('updates existing connection when one exists', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'conn-existing' }]));

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'new-key', apiSecret: 'new-secret' })
		);

		expect((result as any).success).toBe(true);
		expect((result as any).connectedPlatform).toBe('yelp');
		expect(mockUpdate).toHaveBeenCalledOnce();
	});

	it('encrypts the API key before storing', async () => {
		const { encryptToken } = await import('$lib/server/crypto.js');
		const { actions } = await import('../+page.server.js');

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'tripadvisor', apiKey: 'secret-key' })
		);

		expect(encryptToken).toHaveBeenCalledWith('secret-key');
	});

	it('encrypts apiSecret when provided', async () => {
		const { encryptToken } = await import('$lib/server/crypto.js');
		const { actions } = await import('../+page.server.js');

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'api-key', apiSecret: 'api-secret' })
		);

		expect(encryptToken).toHaveBeenCalledWith('api-key');
		expect(encryptToken).toHaveBeenCalledWith('api-secret');
	});

	it('does not encrypt apiSecret when not provided', async () => {
		const { encryptToken } = await import('$lib/server/crypto.js');
		const { actions } = await import('../+page.server.js');

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'key-only' })
		);

		expect(encryptToken).toHaveBeenCalledTimes(1);
		expect(encryptToken).toHaveBeenCalledWith('key-only');
	});

	it('fires audit log with action=create for new connection', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([])); // no existing

		const auditCalls: unknown[] = [];
		let insertCallCount = 0;
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				insertCallCount++;
				// Second insert is the audit log (first is the connection itself)
				auditCalls.push(v);
				return { catch: vi.fn() };
			}
		}));

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'foursquare', apiKey: 'key' })
		);

		// Find the audit log call (action field distinguishes it)
		const auditEntry = auditCalls.find(
			(c: any) => c.action === 'create' || c.action === 'update'
		);
		expect(auditEntry).toBeDefined();
		expect((auditEntry as any).action).toBe('create');
		expect((auditEntry as any).entityType).toBe('platform_connection');
	});

	it('audit log entityId is null (not "new") for new connections', async () => {
		/**
		 * When no existing connection is found, entityId must be null (or a pre-generated UUID).
		 * Previously the code passed 'new', which PostgreSQL rejects as an invalid UUID.
		 * This test verifies the fix: existing?.id ?? null.
		 */
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([])); // no existing

		const auditValues: unknown[] = [];
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				auditValues.push(v);
				return { catch: vi.fn() };
			}
		}));

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'key' })
		);

		const auditEntry = auditValues.find((v: any) => v.entityType === 'platform_connection');
		expect(auditEntry).toBeDefined();

		// entityId must be null (not the literal string 'new') for new connections
		expect((auditEntry as any).entityId).toBeNull();
	});

	it('fires audit log with action=update for existing connection', async () => {
		const { actions } = await import('../+page.server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'conn-existing' }]));

		const auditValues: unknown[] = [];
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				auditValues.push(v);
				return { catch: vi.fn() };
			}
		}));
		mockUpdate.mockReturnValue(makeChain());

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'yelp', apiKey: 'new-key' })
		);

		const auditEntry = auditValues.find((v: any) => v.entityType === 'platform_connection');
		expect(auditEntry).toBeDefined();
		expect((auditEntry as any).action).toBe('update');
		expect((auditEntry as any).entityId).toBe('conn-existing');
	});

	it('rate limit key includes accountId (not userId) for per-account limiting', async () => {
		const { actions } = await import('../+page.server.js');

		await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'bing', apiKey: 'key' })
		);

		expect(mockCheckRateLimit).toHaveBeenCalledWith(
			expect.objectContaining({ key: expect.stringContaining(ownerA.accountId) })
		);
	});

	it('allows the three API-key platforms (yelp, tripadvisor, foursquare)', async () => {
		const { actions } = await import('../+page.server.js');

		for (const platform of ['yelp', 'tripadvisor', 'foursquare']) {
			vi.clearAllMocks();
			mockRequireAuth.mockReturnValue(ownerA);
			mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetInSecs: 3600 });
			mockSelect.mockReturnValue(makeChain([]));
			mockInsert.mockReturnValue({ values: () => ({ catch: vi.fn() }) });

			const result = await actions.connectApiKey(
				makeFormEvent(ownerA, { platform, apiKey: 'k'.repeat(10) })
			);

			expect((result as any).status).not.toBe(400);
			expect((result as any).connectedPlatform).toBe(platform);
		}
	});

	it('rejects bing as an API-key platform — bing requires OAuth', async () => {
		const { actions } = await import('../+page.server.js');

		const result = await actions.connectApiKey(
			makeFormEvent(ownerA, { platform: 'bing', apiKey: 'some-key' })
		);

		expect((result as any).status).toBe(400);
	});
});
