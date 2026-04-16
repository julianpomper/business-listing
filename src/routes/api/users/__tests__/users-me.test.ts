/**
 * QA tests for GET /api/users/me and PATCH /api/users/me.
 *
 * These endpoints were completely untested. Coverage added for:
 * - Auth guards (401 for unauthenticated)
 * - Happy-path GET returns DB profile
 * - Happy-path PATCH syncs Keycloak and updates DB
 * - Empty-body PATCH returns 400
 * - Partial update (name only, email only)
 * - Keycloak sync failure is non-fatal (DB still updated)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Mocks ────────────────────────────────────────────────────────────────────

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

const mockUpdate = vi.fn(() => makeChain());
const mockQuery = {
	users: {
		findFirst: vi.fn()
	}
};

vi.mock('$lib/server/db.js', () => ({
	db: {
		update: mockUpdate,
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
		avatarUrl: 'u_avatarUrl',
		keycloakId: 'u_keycloakId',
		lastLoginAt: 'u_lastLoginAt',
		createdAt: 'u_createdAt',
		updatedAt: 'u_updatedAt'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' })
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const currentUser: AuthUser = {
	id: 'user-id',
	accountId: 'acc-1',
	keycloakId: 'kc-user',
	email: 'user@test.com',
	name: 'Test User',
	role: 'admin'
};

const profileRow = {
	id: 'user-id',
	email: 'user@test.com',
	name: 'Test User',
	role: 'admin',
	isActive: true,
	avatarUrl: null,
	lastLoginAt: null,
	createdAt: new Date()
};

function makeEvent(user: AuthUser | null, options: {
	method?: string;
	body?: unknown;
} = {}): RequestEvent {
	return {
		locals: { user },
		url: new URL('http://localhost/api/users/me'),
		request: {
			method: options.method ?? 'GET',
			json: async () => options.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		},
		params: {}
	} as unknown as RequestEvent;
}

async function callHandler(fn: (e: RequestEvent) => Promise<Response>, event: RequestEvent): Promise<Response> {
	try {
		return await fn(event);
	} catch (e) {
		if (e instanceof Response) return e;
		throw e;
	}
}

// ─── GET /api/users/me ────────────────────────────────────────────────────────

describe('GET /api/users/me', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('returns 401 for unauthenticated requests', async () => {
		const { GET } = await import('../me/+server.js');
		const res = await callHandler(GET, makeEvent(null));
		expect(res.status).toBe(401);
	});

	it('returns 200 with profile for authenticated user', async () => {
		mockQuery.users.findFirst.mockResolvedValue(profileRow);
		const { GET } = await import('../me/+server.js');
		const res = await callHandler(GET, makeEvent(currentUser));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.id).toBe('user-id');
		expect(body.data.email).toBe('user@test.com');
	});

	it('returns 200 with null data when user row not found in DB', async () => {
		mockQuery.users.findFirst.mockResolvedValue(undefined);
		const { GET } = await import('../me/+server.js');
		const res = await callHandler(GET, makeEvent(currentUser));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toBeNull();
	});
});

// ─── PATCH /api/users/me ──────────────────────────────────────────────────────

describe('PATCH /api/users/me', () => {
	const updatedRow = {
		id: 'user-id',
		email: 'updated@test.com',
		name: 'Updated Name',
		role: 'admin',
		avatarUrl: null
	};

	beforeEach(() => {
		vi.clearAllMocks();
		mockAdmin.updateUser.mockResolvedValue(undefined);
		mockUpdate.mockReturnValue(makeChain([updatedRow]));
	});

	it('returns 401 for unauthenticated requests', async () => {
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(null, { body: { name: 'x' } }));
		expect(res.status).toBe(401);
	});

	it('returns 400 for empty body', async () => {
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(currentUser, { body: {} }));
		expect(res.status).toBe(400);
	});

	it('updates name and email and returns 200', async () => {
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(currentUser, { body: { name: 'Updated Name', email: 'updated@test.com' } }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.email).toBe('updated@test.com');
	});

	it('syncs name update to Keycloak', async () => {
		const { PATCH } = await import('../me/+server.js');
		await callHandler(PATCH, makeEvent(currentUser, { body: { name: 'Jane Doe' } }));
		expect(mockAdmin.updateUser).toHaveBeenCalledWith('kc-user', expect.objectContaining({
			firstName: 'Jane',
			lastName: 'Doe'
		}));
	});

	it('syncs email update to Keycloak', async () => {
		const { PATCH } = await import('../me/+server.js');
		await callHandler(PATCH, makeEvent(currentUser, { body: { email: 'new@test.com' } }));
		expect(mockAdmin.updateUser).toHaveBeenCalledWith('kc-user', expect.objectContaining({
			email: 'new@test.com'
		}));
	});

	it('still updates DB even when Keycloak sync fails', async () => {
		mockAdmin.updateUser.mockRejectedValue(new Error('Keycloak unavailable'));
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(currentUser, { body: { name: 'New Name' } }));
		// Non-fatal: should still return 200 and call DB update
		expect(res.status).toBe(200);
		expect(mockUpdate).toHaveBeenCalled();
	});

	it('does not call Keycloak when user has no keycloakId', async () => {
		const userWithoutKcId: AuthUser = { ...currentUser, keycloakId: undefined as unknown as string };
		const { PATCH } = await import('../me/+server.js');
		await callHandler(PATCH, makeEvent(userWithoutKcId, { body: { name: 'No KC' } }));
		expect(mockAdmin.updateUser).not.toHaveBeenCalled();
		expect(mockUpdate).toHaveBeenCalled();
	});

	it('rejects invalid email format with 400', async () => {
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(currentUser, { body: { email: 'not-an-email' } }));
		expect(res.status).toBe(400);
	});

	it('rejects name exceeding 255 chars with 400', async () => {
		const { PATCH } = await import('../me/+server.js');
		const res = await callHandler(PATCH, makeEvent(currentUser, { body: { name: 'a'.repeat(256) } }));
		expect(res.status).toBe(400);
	});
});
