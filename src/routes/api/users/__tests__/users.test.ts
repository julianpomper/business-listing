/**
 * Integration tests for the user management API routes.
 *
 * Mocks:
 * - $lib/server/db.js — no real Postgres needed
 * - $lib/server/keycloak-admin.js — no real Keycloak needed
 *
 * Tests cover: list users, invite, update role/status, delete.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Shared mock state ────────────────────────────────────────────────────────

const mockAdmin = {
	listUsers: vi.fn(),
	getUserById: vi.fn(),
	getUserByEmail: vi.fn(),
	createUser: vi.fn(),
	updateUser: vi.fn(),
	enableUser: vi.fn(),
	disableUser: vi.fn(),
	deleteUser: vi.fn(),
	sendRequiredActions: vi.fn(),
	getUserRealmRoles: vi.fn(),
	assignRealmRole: vi.fn(),
	removeRealmRole: vi.fn()
};

vi.mock('$lib/server/keycloak-admin.js', () => ({
	getKeycloakAdminClient: () => mockAdmin
}));

// Chainable drizzle query builder mock
function makeChain(result: unknown = []) {
	const self: Record<string, unknown> = {};
	const proxy: unknown = new Proxy(self, {
		get(_t, prop) {
			if (prop === 'then') {
				return (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
			}
			return (..._args: unknown[]) => proxy;
		}
	});
	return proxy;
}

const mockSelect = vi.fn(() => makeChain());
const mockInsert = vi.fn(() => makeChain());
const mockUpdate = vi.fn(() => makeChain());
const mockDelete = vi.fn(() => makeChain());
const mockQuery = {
	users: {
		findFirst: vi.fn()
	}
};

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate,
		delete: mockDelete,
		query: mockQuery
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	users: {
		id: 'u_id',
		accountId: 'u_accountId',
		email: 'u_email',
		name: 'u_name',
		role: 'u_role',
		isActive: 'u_isActive',
		keycloakId: 'u_keycloakId',
		lastLoginAt: 'u_lastLoginAt',
		createdAt: 'u_createdAt',
		updatedAt: 'u_updatedAt'
	},
	auditLogs: {
		id: 'al_id',
		accountId: 'al_accountId',
		userId: 'al_userId',
		action: 'al_action',
		entityType: 'al_entityType',
		entityId: 'al_entityId',
		before: 'al_before',
		after: 'al_after',
		metadata: 'al_metadata',
		ipAddress: 'al_ipAddress',
		userAgent: 'al_userAgent',
		createdAt: 'al_createdAt'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	ne: (col: unknown, val: unknown) => ({ col, val, op: 'ne' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	ilike: (col: unknown, pattern: unknown) => ({ col, pattern, op: 'ilike' }),
	count: () => ({ fn: 'COUNT' }),
	asc: (col: unknown) => ({ col, dir: 'asc' })
}));

// ─── Test users ───────────────────────────────────────────────────────────────

const ownerUser: AuthUser = {
	id: 'owner-id',
	accountId: 'acc-1',
	keycloakId: 'kc-owner',
	email: 'owner@test.com',
	name: 'Owner',
	role: 'owner'
};

const adminUser: AuthUser = {
	id: 'admin-id',
	accountId: 'acc-1',
	keycloakId: 'kc-admin',
	email: 'admin@test.com',
	name: 'Admin',
	role: 'admin'
};

const viewerUser: AuthUser = {
	id: 'viewer-id',
	accountId: 'acc-1',
	keycloakId: 'kc-viewer',
	email: 'viewer@test.com',
	name: 'Viewer',
	role: 'viewer'
};

function makeEvent(user: AuthUser | null, options: {
	method?: string;
	url?: string;
	body?: unknown;
	params?: Record<string, string>;
} = {}): RequestEvent {
	const url = new URL(options.url ?? 'http://localhost/api/users');
	return {
		locals: { user },
		url,
		request: {
			method: options.method ?? 'GET',
			json: async () => options.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		},
		params: options.params ?? {}
	} as unknown as RequestEvent;
}

/**
 * Call a handler and return the Response — whether it was returned or thrown.
 * SvelteKit handlers throw Response objects for error cases.
 */
async function callHandler(fn: (e: RequestEvent) => Promise<Response>, event: RequestEvent): Promise<Response> {
	try {
		return await fn(event);
	} catch (e) {
		if (e instanceof Response) return e;
		throw e;
	}
}

// ─── GET /api/users ───────────────────────────────────────────────────────────

describe('GET /api/users', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockSelect.mockReturnValue(makeChain([{ total: 2 }]));
	});

	it('returns 401 for unauthenticated requests', async () => {
		const { GET } = await import('../+server.js');
		const res = await callHandler(GET, makeEvent(null));
		expect(res.status).toBe(401);
	});

	it('returns 403 for viewer role', async () => {
		const { GET } = await import('../+server.js');
		const res = await callHandler(GET, makeEvent(viewerUser));
		expect(res.status).toBe(403);
	});

	it('returns 200 with paginated users for admin', async () => {
		const rows = [
			{ id: 'u1', email: 'a@x.com', name: 'Alice', role: 'editor', isActive: true, keycloakId: 'kc1', lastLoginAt: null, createdAt: new Date() }
		];

		// First select: rows; second select: count
		mockSelect
			.mockReturnValueOnce(makeChain(rows))
			.mockReturnValueOnce(makeChain([{ total: 1 }]));

		const { GET } = await import('../+server.js');
		const res = await callHandler(GET, makeEvent(adminUser, { url: 'http://localhost/api/users?page=1&pageSize=20' }));
		expect(res.status).toBe(200);

		const data = await res.json();
		expect(data.meta.total).toBe(1);
	});
});

// ─── POST /api/users/invite ───────────────────────────────────────────────────

describe('POST /api/users/invite', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockAdmin.getUserByEmail.mockResolvedValue(null);
		mockAdmin.createUser.mockResolvedValue('new-kc-id');
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.sendRequiredActions.mockResolvedValue(undefined);
		mockQuery.users.findFirst.mockResolvedValue(null); // no existing user
		mockInsert.mockReturnValue(
			makeChain([{ id: 'new-db-id', email: 'new@x.com', name: null, role: 'viewer', isActive: false, createdAt: new Date() }])
		);
	});

	it('returns 401 for unauthenticated', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(null, { body: { email: 'x@x.com' } }));
		expect(res.status).toBe(401);
	});

	it('returns 403 for viewer', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(viewerUser, { body: { email: 'x@x.com' } }));
		expect(res.status).toBe(403);
	});

	it('returns 400 for invalid email', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(ownerUser, { body: { email: 'not-an-email' } }));
		expect(res.status).toBe(400);
	});

	it('returns 409 if user already in account', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ id: 'existing' });
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(ownerUser, { body: { email: 'existing@x.com' } }));
		expect(res.status).toBe(409);
	});

	it('creates user in Keycloak and DB and returns 201', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'new@x.com', role: 'editor' } })
		);
		expect(res.status).toBe(201);
		expect(mockAdmin.createUser).toHaveBeenCalledWith(
			expect.objectContaining({ email: 'new@x.com' })
		);
		expect(mockAdmin.sendRequiredActions).toHaveBeenCalledWith(
			'new-kc-id',
			expect.arrayContaining(['UPDATE_PASSWORD', 'VERIFY_EMAIL'])
		);
	});

	it('reuses existing Keycloak user if email already registered there', async () => {
		mockAdmin.getUserByEmail.mockResolvedValue({ id: 'existing-kc-id', email: 'old@x.com' });
		const { POST } = await import('../invite/+server.js');
		await callHandler(POST, makeEvent(ownerUser, { body: { email: 'old@x.com' } }));
		expect(mockAdmin.createUser).not.toHaveBeenCalled();
		expect(mockAdmin.sendRequiredActions).toHaveBeenCalledWith('existing-kc-id', expect.any(Array));
	});
});

// ─── PATCH /api/users/[id] ────────────────────────────────────────────────────

describe('PATCH /api/users/[id]', () => {
	const targetDbUser = {
		id: 'target-id',
		accountId: 'acc-1',
		keycloakId: 'kc-target',
		email: 'target@x.com',
		name: 'Target',
		role: 'editor',
		isActive: true
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mockQuery.users.findFirst.mockResolvedValue(targetDbUser);
		mockAdmin.removeRealmRole.mockResolvedValue(undefined);
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.enableUser.mockResolvedValue(undefined);
		mockAdmin.disableUser.mockResolvedValue(undefined);
		mockAdmin.updateUser.mockResolvedValue(undefined);
		mockUpdate.mockReturnValue(
			makeChain([{ id: 'target-id', email: 'target@x.com', name: 'Target', role: 'viewer', isActive: true, updatedAt: new Date() }])
		);
	});

	it('returns 401 for unauthenticated', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(PATCH as (e: RequestEvent) => Promise<Response>, makeEvent(null, { params: { id: 'target-id' } }));
		expect(res.status).toBe(401);
	});

	it('returns 403 for viewer', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(PATCH as (e: RequestEvent) => Promise<Response>, makeEvent(viewerUser, { params: { id: 'target-id' }, body: { role: 'editor' } }));
		expect(res.status).toBe(403);
	});

	it('returns 404 when target not found', async () => {
		mockQuery.users.findFirst.mockResolvedValue(null);
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(PATCH as (e: RequestEvent) => Promise<Response>, makeEvent(ownerUser, { params: { id: 'missing' }, body: { role: 'viewer' } }));
		expect(res.status).toBe(404);
	});

	it('returns 400 when owner tries to change their own role', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, id: ownerUser.id });
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(PATCH as (e: RequestEvent) => Promise<Response>, makeEvent(ownerUser, { params: { id: ownerUser.id }, body: { role: 'admin' } }));
		expect(res.status).toBe(400);
	});

	it('updates role and syncs Keycloak roles on success', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);
		expect(res.status).toBe(200);
		expect(mockAdmin.removeRealmRole).toHaveBeenCalledWith('kc-target', 'listflow-editor');
		expect(mockAdmin.assignRealmRole).toHaveBeenCalledWith('kc-target', 'listflow-viewer');
	});

	it('disables user in Keycloak when isActive set to false', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(PATCH as (e: RequestEvent) => Promise<Response>, makeEvent(ownerUser, { params: { id: 'target-id' }, body: { isActive: false } }));
		expect(mockAdmin.disableUser).toHaveBeenCalledWith('kc-target');
	});
});

// ─── DELETE /api/users/[id] ───────────────────────────────────────────────────

describe('DELETE /api/users/[id]', () => {
	const targetDbUser = {
		id: 'target-id',
		accountId: 'acc-1',
		keycloakId: 'kc-target',
		email: 'target@x.com',
		name: 'Target',
		role: 'editor' as const,
		isActive: true
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mockQuery.users.findFirst.mockResolvedValue(targetDbUser);
		mockAdmin.disableUser.mockResolvedValue(undefined);
		mockDelete.mockReturnValue(makeChain([]));
		// EAS-39: mock the "no other accounts share this Keycloak user" count query
		mockSelect.mockReturnValue(makeChain([{ otherAccounts: 0 }]));
	});

	it('returns 401 for unauthenticated', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(DELETE as (e: RequestEvent) => Promise<Response>, makeEvent(null, { params: { id: 'target-id' } }));
		expect(res.status).toBe(401);
	});

	it('returns 400 when trying to remove self', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, id: ownerUser.id });
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(DELETE as (e: RequestEvent) => Promise<Response>, makeEvent(ownerUser, { params: { id: ownerUser.id } }));
		expect(res.status).toBe(400);
	});

	it('disables user in Keycloak and deletes from DB', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(DELETE as (e: RequestEvent) => Promise<Response>, makeEvent(ownerUser, { params: { id: 'target-id' } }));
		expect(res.status).toBe(204);
		expect(mockAdmin.disableUser).toHaveBeenCalledWith('kc-target');
		expect(mockDelete).toHaveBeenCalled();
	});

	it('prevents admin from removing owner', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, role: 'owner' });
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(DELETE as (e: RequestEvent) => Promise<Response>, makeEvent(adminUser, { params: { id: 'target-id' } }));
		expect(res.status).toBe(403);
	});
});

// ─── Cross-account isolation ──────────────────────────────────────────────────

describe('Cross-account isolation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('PATCH returns 404 (not 403) when target belongs to another account', async () => {
		// DB query scoped to AND(id, accountId) returns null for cross-account targets
		mockQuery.users.findFirst.mockResolvedValue(null);
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'other-account-user-id' }, body: { role: 'viewer' } })
		);
		// Must be 404 — must not leak existence of the other account's user
		expect(res.status).toBe(404);
	});

	it('DELETE returns 404 (not 403) when target belongs to another account', async () => {
		mockQuery.users.findFirst.mockResolvedValue(null);
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'other-account-user-id' } })
		);
		expect(res.status).toBe(404);
	});
});

// ─── Schema validation edge cases ─────────────────────────────────────────────

describe('POST /api/users/invite — schema edge cases', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockAdmin.getUserByEmail.mockResolvedValue(null);
		mockAdmin.createUser.mockResolvedValue('new-kc-id');
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.sendRequiredActions.mockResolvedValue(undefined);
		mockQuery.users.findFirst.mockResolvedValue(null);
		mockInsert.mockReturnValue(
			makeChain([{ id: 'new-db-id', email: 'u@x.com', name: null, role: 'viewer', isActive: false, createdAt: new Date() }])
		);
	});

	it('rejects role=owner — owner cannot be invited via invite endpoint', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(ownerUser, { body: { email: 'new@x.com', role: 'owner' } }));
		// Schema enum only allows admin|editor|viewer
		expect(res.status).toBe(400);
	});

	it('rejects email exceeding 255 characters', async () => {
		const longEmail = 'a'.repeat(250) + '@x.com';
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(ownerUser, { body: { email: longEmail } }));
		expect(res.status).toBe(400);
	});

	it('defaults to viewer role when role is omitted', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(ownerUser, { body: { email: 'new@x.com' } }));
		expect(res.status).toBe(201);
		expect(mockAdmin.assignRealmRole).toHaveBeenCalledWith('new-kc-id', 'listflow-viewer');
	});

	it('viewer cannot invite users', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(viewerUser, { body: { email: 'new@x.com' } }));
		expect(res.status).toBe(403);
	});
});

describe('PATCH /api/users/[id] — additional edge cases', () => {
	const targetDbUser = {
		id: 'target-id',
		accountId: 'acc-1',
		keycloakId: 'kc-target',
		email: 'target@x.com',
		name: 'Target',
		role: 'editor' as const,
		isActive: true
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mockQuery.users.findFirst.mockResolvedValue(targetDbUser);
		mockAdmin.removeRealmRole.mockResolvedValue(undefined);
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.enableUser.mockResolvedValue(undefined);
		mockAdmin.disableUser.mockResolvedValue(undefined);
		mockAdmin.updateUser.mockResolvedValue(undefined);
		mockUpdate.mockReturnValue(
			makeChain([{ id: 'target-id', email: 'target@x.com', name: 'Target', role: 'admin', isActive: true, updatedAt: new Date() }])
		);
	});

	it('returns 400 for empty body (no fields provided)', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: {} })
		);
		expect(res.status).toBe(400);
	});

	it('returns 400 when admin tries to self-deactivate', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, id: adminUser.id });
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(adminUser, { params: { id: adminUser.id }, body: { isActive: false } })
		);
		expect(res.status).toBe(400);
	});

	it('admin cannot deactivate an owner — returns 403', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, role: 'owner' });
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(adminUser, { params: { id: 'target-id' }, body: { isActive: false } })
		);
		expect(res.status).toBe(403);
	});

	it('Keycloak role sync failure is non-fatal — DB still updated', async () => {
		mockAdmin.removeRealmRole.mockRejectedValue(new Error('Keycloak down'));
		mockAdmin.assignRealmRole.mockRejectedValue(new Error('Keycloak down'));
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'admin' } })
		);
		// Non-fatal: DB update should still proceed
		expect(res.status).toBe(200);
		expect(mockUpdate).toHaveBeenCalled();
	});

	it('reactivating a user calls enableUser in Keycloak', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, isActive: false });
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { isActive: true } })
		);
		expect(mockAdmin.enableUser).toHaveBeenCalledWith('kc-target');
		expect(mockAdmin.disableUser).not.toHaveBeenCalled();
	});
});
