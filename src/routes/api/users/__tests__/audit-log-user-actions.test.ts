/**
 * QA tests: audit log entries for user invite, role change, and deletion (EAS-94).
 *
 * Verifies:
 * - db.insert(auditLogs) is called on each successful user management operation.
 * - The correct action, entityType, entityId, before/after/metadata values are passed.
 * - Audit log failures are fire-and-forget — they do not fail the API operation.
 * - No audit log is fired on error paths (auth failure, validation failure, 409, etc.).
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

// ─── Insert-tracking mock ────────────────────────────────────────────────────
//
// We need to inspect what db.insert(table).values(data) is called with.
// The chain supports .values(), .returning(), .where(), .catch() in any order.

type InsertRecord = { table: unknown; data: unknown };
const insertRecords: InsertRecord[] = [];

function makeTrackingInsertChain(table: unknown, defaultResult: unknown = []) {
	let recorded = false;

	const createChain = (result: unknown): unknown => {
		return new Proxy(
			{},
			{
				get(_t, prop: string) {
					if (prop === 'then') {
						return (resolve: (v: unknown) => unknown) =>
							Promise.resolve(result).then(resolve);
					}
					if (prop === 'catch') {
						// fire-and-forget path: swallow errors in tests
						return (_handler: unknown) => createChain(result);
					}
					if (prop === 'values') {
						return (data: unknown) => {
							if (!recorded) {
								insertRecords.push({ table, data });
								recorded = true;
							}
							return createChain(result);
						};
					}
					// .returning(), .where(), etc.
					return (..._args: unknown[]) => createChain(result);
				}
			}
		);
	};

	return createChain(defaultResult);
}

// Per-test result registry: keyed by table identity
const insertResults = new Map<unknown, unknown>();

const mockInsert = vi.fn((table: unknown) => {
	const result = insertResults.get(table) ?? [];
	return makeTrackingInsertChain(table, result);
});

const mockUpdate = vi.fn(() => {
	const self: unknown = new Proxy(
		{},
		{
			get(_t, prop: string) {
				if (prop === 'then') {
					return (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve);
				}
				return (..._args: unknown[]) => self;
			}
		}
	);
	return self;
});

const mockDelete = vi.fn(() => {
	const self: unknown = new Proxy(
		{},
		{
			get(_t, prop: string) {
				if (prop === 'then') {
					return (resolve: (v: unknown) => unknown) => Promise.resolve([]).then(resolve);
				}
				return (..._args: unknown[]) => self;
			}
		}
	);
	return self;
});

const mockSelect = vi.fn(() => {
	const self: unknown = new Proxy(
		{},
		{
			get(_t, prop: string) {
				if (prop === 'then') {
					return (resolve: (v: unknown) => unknown) =>
						Promise.resolve([{ otherAccounts: 0 }]).then(resolve);
				}
				return (..._args: unknown[]) => self;
			}
		}
	);
	return self;
});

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

// ─── Schema mock — used as table identity references ─────────────────────────

const usersSchema = {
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
};

const auditLogsSchema = {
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
};

vi.mock('$lib/server/db/schema/index.js', () => ({
	users: usersSchema,
	auditLogs: auditLogsSchema
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	ne: (col: unknown, val: unknown) => ({ col, val, op: 'ne' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	ilike: (col: unknown, pattern: unknown) => ({ col, pattern, op: 'ilike' }),
	count: () => ({ fn: 'COUNT' }),
	asc: (col: unknown) => ({ col, dir: 'asc' })
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────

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

function makeEvent(
	user: AuthUser | null,
	options: {
		method?: string;
		url?: string;
		body?: unknown;
		params?: Record<string, string>;
		headers?: Record<string, string>;
	} = {}
): RequestEvent {
	const url = new URL(options.url ?? 'http://localhost/api/users');
	const headers = new Headers({ 'content-type': 'application/json', ...options.headers });
	return {
		locals: { user },
		url,
		request: {
			method: options.method ?? 'POST',
			json: async () => options.body ?? {},
			headers
		},
		params: options.params ?? {}
	} as unknown as RequestEvent;
}

async function callHandler(
	fn: (e: RequestEvent) => Promise<Response>,
	event: RequestEvent
): Promise<Response> {
	try {
		return await fn(event);
	} catch (e) {
		if (e instanceof Response) return e;
		throw e;
	}
}

/** Return the audit log insert record, if any. */
function findAuditRecord(): InsertRecord | undefined {
	return insertRecords.find((r) => r.table === auditLogsSchema);
}

/** Return ALL audit log insert records. */
function findAllAuditRecords(): InsertRecord[] {
	return insertRecords.filter((r) => r.table === auditLogsSchema);
}

// ─── POST /api/users/invite — audit log tests ─────────────────────────────────

describe('Audit log: POST /api/users/invite', () => {
	const newUserRow = {
		id: 'new-db-id',
		email: 'invited@example.com',
		name: null,
		role: 'editor',
		isActive: false,
		createdAt: new Date()
	};

	beforeEach(() => {
		vi.clearAllMocks();
		insertRecords.length = 0;
		insertResults.clear();

		// Users insert returns the new user row
		insertResults.set(usersSchema, [newUserRow]);

		mockAdmin.getUserByEmail.mockResolvedValue(null);
		mockAdmin.createUser.mockResolvedValue('new-kc-id');
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.sendRequiredActions.mockResolvedValue(undefined);
		mockQuery.users.findFirst.mockResolvedValue(null); // no existing user
	});

	it('fires an audit log with action=create and entityType=user on successful invite', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'invited@example.com', role: 'editor' } })
		);

		expect(res.status).toBe(201);

		// Allow microtask queue to flush the fire-and-forget promise
		await new Promise((r) => setImmediate(r));

		const auditRecord = findAuditRecord();
		expect(auditRecord).toBeDefined();

		const data = auditRecord!.data as Record<string, unknown>;
		expect(data.action).toBe('create');
		expect(data.entityType).toBe('user');
		expect(data.accountId).toBe(ownerUser.accountId);
		expect(data.userId).toBe(ownerUser.id);
	});

	it('audit log entityId matches the newly created user row id', async () => {
		const { POST } = await import('../invite/+server.js');
		await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'invited@example.com', role: 'editor' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		expect(data.entityId).toBe(newUserRow.id);
	});

	it('audit log metadata includes invitedEmail and role', async () => {
		const { POST } = await import('../invite/+server.js');
		await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'invited@example.com', role: 'editor' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		expect(data.metadata).toBeDefined();
		const meta = JSON.parse(data.metadata as string);
		expect(meta.invitedEmail).toBe(newUserRow.email);
		expect(meta.role).toBe(newUserRow.role);
	});

	it('captures ip address from x-forwarded-for header', async () => {
		const { POST } = await import('../invite/+server.js');
		await callHandler(
			POST,
			makeEvent(ownerUser, {
				body: { email: 'invited@example.com', role: 'editor' },
				headers: { 'x-forwarded-for': '10.0.0.1, 192.168.1.1' }
			})
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		// Should take only the first (client) IP
		expect(data.ipAddress).toBe('10.0.0.1');
	});

	it('does NOT fire audit log when invite fails with 409 (duplicate user)', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ id: 'existing-id' });
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'existing@example.com' } })
		);

		expect(res.status).toBe(409);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('does NOT fire audit log when invite fails with 401 (unauthenticated)', async () => {
		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(POST, makeEvent(null, { body: { email: 'x@x.com' } }));

		expect(res.status).toBe(401);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('audit log failure does not fail the invite (fire-and-forget)', async () => {
		// Force the auditLogs insert to reject — this simulates a DB error on the audit insert
		const originalMockInsert = mockInsert.getMockImplementation();
		mockInsert.mockImplementation((table: unknown) => {
			if (table === auditLogsSchema) {
				// Return a chain whose .catch() is never called but whose promise rejects
				return {
					values: () => Promise.reject(new Error('audit DB down'))
				};
			}
			const result = insertResults.get(table) ?? [];
			return makeTrackingInsertChain(table, result);
		});

		const { POST } = await import('../invite/+server.js');
		const res = await callHandler(
			POST,
			makeEvent(ownerUser, { body: { email: 'invited@example.com', role: 'editor' } })
		);

		// The invite itself must succeed despite the audit log error
		expect(res.status).toBe(201);

		// Restore
		if (originalMockInsert) mockInsert.mockImplementation(originalMockInsert);
	});
});

// ─── PATCH /api/users/[id] — audit log tests ─────────────────────────────────

describe('Audit log: PATCH /api/users/[id]', () => {
	const targetDbUser = {
		id: 'target-id',
		accountId: 'acc-1',
		keycloakId: 'kc-target',
		email: 'target@example.com',
		name: 'Target User',
		role: 'editor' as const,
		isActive: true
	};

	const updatedRow = {
		id: 'target-id',
		email: 'target@example.com',
		name: 'Target User',
		role: 'viewer',
		isActive: true,
		updatedAt: new Date()
	};

	beforeEach(() => {
		vi.clearAllMocks();
		insertRecords.length = 0;
		insertResults.clear();

		mockQuery.users.findFirst.mockResolvedValue(targetDbUser);
		mockAdmin.removeRealmRole.mockResolvedValue(undefined);
		mockAdmin.assignRealmRole.mockResolvedValue(undefined);
		mockAdmin.enableUser.mockResolvedValue(undefined);
		mockAdmin.disableUser.mockResolvedValue(undefined);
		mockAdmin.updateUser.mockResolvedValue(undefined);
		mockUpdate.mockReturnValue(
			(() => {
				const self: unknown = new Proxy(
					{},
					{
						get(_t, prop: string) {
							if (prop === 'then') {
								return (resolve: (v: unknown) => unknown) =>
									Promise.resolve([updatedRow]).then(resolve);
							}
							return (..._args: unknown[]) => self;
						}
					}
				);
				return self;
			})()
		);
	});

	it('fires an audit log with action=update and entityType=user on successful role change', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);

		expect(res.status).toBe(200);
		await new Promise((r) => setImmediate(r));

		const auditRecord = findAuditRecord();
		expect(auditRecord).toBeDefined();

		const data = auditRecord!.data as Record<string, unknown>;
		expect(data.action).toBe('update');
		expect(data.entityType).toBe('user');
		expect(data.entityId).toBe('target-id');
		expect(data.accountId).toBe(ownerUser.accountId);
		expect(data.userId).toBe(ownerUser.id);
	});

	it('before snapshot contains the old role value', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		const before = JSON.parse(data.before as string);
		expect(before.role).toBe('editor'); // old role from targetDbUser
	});

	it('after snapshot contains the new role value', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		const after = JSON.parse(data.after as string);
		expect(after.role).toBe('viewer'); // new role
	});

	it('only changed fields appear in before/after snapshots', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		const before = JSON.parse(data.before as string);
		const after = JSON.parse(data.after as string);

		// Only 'role' was in the request body — no other fields should be snapshotted
		expect(Object.keys(before)).toEqual(['role']);
		expect(Object.keys(after)).toEqual(['role']);
	});

	it('fires audit log when isActive is toggled (deactivation)', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { isActive: false } })
		);

		expect(res.status).toBe(200);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		const before = JSON.parse(data.before as string);
		const after = JSON.parse(data.after as string);
		expect(before.isActive).toBe(true);
		expect(after.isActive).toBe(false);
	});

	it('does NOT fire audit log when PATCH fails with 404', async () => {
		mockQuery.users.findFirst.mockResolvedValue(null);
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'missing-id' }, body: { role: 'viewer' } })
		);

		expect(res.status).toBe(404);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('does NOT fire audit log when PATCH fails with 401', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(null, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);

		expect(res.status).toBe(401);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('fires audit log even when Keycloak sync fails (non-fatal path)', async () => {
		mockAdmin.removeRealmRole.mockRejectedValue(new Error('Keycloak down'));
		mockAdmin.assignRealmRole.mockRejectedValue(new Error('Keycloak down'));
		const { PATCH } = await import('../[id]/+server.js');
		const res = await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);

		// DB update still proceeds (Keycloak failure is non-fatal)
		expect(res.status).toBe(200);
		await new Promise((r) => setImmediate(r));

		// Audit log should still be fired after the DB update
		expect(findAuditRecord()).toBeDefined();
	});

	it('only one audit log per PATCH request (not duplicated)', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await callHandler(
			PATCH as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' }, body: { role: 'viewer' } })
		);
		await new Promise((r) => setImmediate(r));

		expect(findAllAuditRecords()).toHaveLength(1);
	});
});

// ─── DELETE /api/users/[id] — audit log tests ────────────────────────────────

describe('Audit log: DELETE /api/users/[id]', () => {
	const targetDbUser = {
		id: 'target-id',
		accountId: 'acc-1',
		keycloakId: 'kc-target',
		email: 'target@example.com',
		name: 'Target User',
		role: 'editor' as const,
		isActive: true
	};

	beforeEach(() => {
		vi.clearAllMocks();
		insertRecords.length = 0;
		insertResults.clear();

		mockQuery.users.findFirst.mockResolvedValue(targetDbUser);
		mockAdmin.disableUser.mockResolvedValue(undefined);
		mockDelete.mockReturnValue(
			(() => {
				const self: unknown = new Proxy(
					{},
					{
						get(_t, prop: string) {
							if (prop === 'then') {
								return (resolve: (v: unknown) => unknown) =>
									Promise.resolve([]).then(resolve);
							}
							return (..._args: unknown[]) => self;
						}
					}
				);
				return self;
			})()
		);
		// Count query for "does this Keycloak user belong to other accounts"
		mockSelect.mockReturnValue(
			(() => {
				const self: unknown = new Proxy(
					{},
					{
						get(_t, prop: string) {
							if (prop === 'then') {
								return (resolve: (v: unknown) => unknown) =>
									Promise.resolve([{ otherAccounts: 0 }]).then(resolve);
							}
							return (..._args: unknown[]) => self;
						}
					}
				);
				return self;
			})()
		);
	});

	it('fires an audit log with action=delete and entityType=user on successful deletion', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' } })
		);

		expect(res.status).toBe(204);
		await new Promise((r) => setImmediate(r));

		const auditRecord = findAuditRecord();
		expect(auditRecord).toBeDefined();

		const data = auditRecord!.data as Record<string, unknown>;
		expect(data.action).toBe('delete');
		expect(data.entityType).toBe('user');
		expect(data.entityId).toBe('target-id');
		expect(data.accountId).toBe(ownerUser.accountId);
		expect(data.userId).toBe(ownerUser.id);
	});

	it('before snapshot contains deleted user email, role, and name', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		expect(data.before).toBeDefined();
		const before = JSON.parse(data.before as string);
		expect(before.email).toBe(targetDbUser.email);
		expect(before.role).toBe(targetDbUser.role);
		expect(before.name).toBe(targetDbUser.name);
	});

	it('before snapshot does NOT include keycloakId or other sensitive fields', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' } })
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		const before = JSON.parse(data.before as string);
		expect(before.keycloakId).toBeUndefined();
		expect(before.accountId).toBeUndefined();
	});

	it('audit log is fired AFTER the user row is deleted from DB', async () => {
		const callOrder: string[] = [];

		mockDelete.mockImplementation(() => {
			callOrder.push('db.delete');
			const self: unknown = new Proxy(
				{},
				{
					get(_t, prop: string) {
						if (prop === 'then') {
							return (resolve: (v: unknown) => unknown) =>
								Promise.resolve([]).then(resolve);
						}
						return (..._args: unknown[]) => self;
					}
				}
			);
			return self;
		});

		mockInsert.mockImplementation((table: unknown) => {
			if (table === auditLogsSchema) {
				callOrder.push('audit.insert');
			}
			const result = insertResults.get(table) ?? [];
			return makeTrackingInsertChain(table, result);
		});

		const { DELETE } = await import('../[id]/+server.js');
		await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'target-id' } })
		);
		await new Promise((r) => setImmediate(r));

		// db.delete must come before audit.insert
		const deleteIdx = callOrder.indexOf('db.delete');
		const auditIdx = callOrder.indexOf('audit.insert');
		expect(deleteIdx).toBeGreaterThanOrEqual(0);
		expect(auditIdx).toBeGreaterThan(deleteIdx);
	});

	it('does NOT fire audit log when DELETE fails with 401', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(null, { params: { id: 'target-id' } })
		);

		expect(res.status).toBe(401);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('does NOT fire audit log when DELETE fails with 404 (user not found)', async () => {
		mockQuery.users.findFirst.mockResolvedValue(null);
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, { params: { id: 'missing-id' } })
		);

		expect(res.status).toBe(404);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('does NOT fire audit log when admin tries to delete owner (403)', async () => {
		mockQuery.users.findFirst.mockResolvedValue({ ...targetDbUser, role: 'owner' });
		const { DELETE } = await import('../[id]/+server.js');
		const res = await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(adminUser, { params: { id: 'target-id' } })
		);

		expect(res.status).toBe(403);
		await new Promise((r) => setImmediate(r));
		expect(findAuditRecord()).toBeUndefined();
	});

	it('captures ip address and user agent in the audit log', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		await callHandler(
			DELETE as (e: RequestEvent) => Promise<Response>,
			makeEvent(ownerUser, {
				params: { id: 'target-id' },
				headers: {
					'x-forwarded-for': '203.0.113.5',
					'user-agent': 'TestBrowser/1.0'
				}
			})
		);
		await new Promise((r) => setImmediate(r));

		const data = findAuditRecord()!.data as Record<string, unknown>;
		expect(data.ipAddress).toBe('203.0.113.5');
		expect(data.userAgent).toBe('TestBrowser/1.0');
	});
});
