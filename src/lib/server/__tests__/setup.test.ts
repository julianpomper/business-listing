/**
 * Unit tests for src/lib/server/setup.ts
 *
 * Covers:
 * - isSetupComplete: returns false when DB unreachable, false when no accounts, true when accounts exist
 * - verifyDatabaseConnection: ok/error based on DB reachability
 * - verifyKeycloakConnection: ok/error based on OIDC discovery fetch
 * - createKeycloakAdminUser: password validation, admin token fetch, user creation
 * - createInitialAccount: creates account + user with correct slug derivation
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockExecute = vi.fn();
const mockSelect = vi.fn();
const mockInsert = vi.fn();

const mockDrizzle = vi.fn(() => ({
	execute: mockExecute,
	select: mockSelect,
	insert: mockInsert
}));

vi.mock('drizzle-orm/postgres-js', () => ({
	drizzle: mockDrizzle
}));

vi.mock('drizzle-orm/postgres-js/migrator', () => ({
	migrate: vi.fn().mockResolvedValue(undefined)
}));

const mockEnd = vi.fn().mockResolvedValue(undefined);
const mockPostgres = vi.fn(() => ({ end: mockEnd }));

vi.mock('postgres', () => ({
	default: mockPostgres
}));

vi.mock('drizzle-orm', () => ({
	sql: (strings: TemplateStringsArray) => strings.join(''),
	count: () => ({ fn: 'COUNT' }),
	eq: (col: unknown, val: unknown) => ({ col, val })
}));

// Schema mock
vi.mock('$lib/server/db/schema/index.js', () => ({
	accounts: { id: 'accounts.id', name: 'accounts.name' },
	users: { id: 'users.id', accountId: 'users.account_id' }
}));

// db.js lazy import mock (used by createInitialAccount)
const mockDbInsert = vi.fn();
vi.mock('$lib/server/db.js', () => ({
	db: {
		insert: mockDbInsert
	}
}));

// ── fetch mock ────────────────────────────────────────────────────────────────

const mockFetch = vi.fn();
global.fetch = mockFetch;

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('isSetupComplete', () => {
	beforeEach(() => {
		process.env.DATABASE_URL = 'postgres://test';
		vi.clearAllMocks();
	});

	afterEach(() => {
		delete process.env.DATABASE_URL;
	});

	it('returns false when DATABASE_URL is not set', async () => {
		delete process.env.DATABASE_URL;
		const { isSetupComplete } = await import('../setup.js');
		expect(await isSetupComplete()).toBe(false);
	});

	it('returns false when DB connection fails', async () => {
		mockPostgres.mockImplementationOnce(() => {
			throw new Error('ECONNREFUSED');
		});
		const { isSetupComplete } = await import('../setup.js');
		expect(await isSetupComplete()).toBe(false);
	});

	it('returns false when no accounts exist (count = 0)', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockResolvedValue([{ n: 0 }])
		});
		const { isSetupComplete } = await import('../setup.js');
		expect(await isSetupComplete()).toBe(false);
	});

	it('returns true when accounts exist', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockResolvedValue([{ n: 3 }])
		});
		const { isSetupComplete } = await import('../setup.js');
		expect(await isSetupComplete()).toBe(true);
	});
});

// The migrate mock is set up at module level via vi.mock above.
// We access it via the already-imported mock factory reference.
describe('runMigrations', () => {
	beforeEach(() => {
		process.env.DATABASE_URL = 'postgres://test';
		vi.clearAllMocks();
	});

	afterEach(() => {
		delete process.env.DATABASE_URL;
	});

	it('returns ok:false when DATABASE_URL missing', async () => {
		delete process.env.DATABASE_URL;
		const { runMigrations } = await import('../setup.js');
		const result = await runMigrations();
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/DATABASE_URL/);
	});

	it('returns ok:true when migrate resolves', async () => {
		// migrate is already mocked to resolve in the module-level vi.mock
		const { migrate } = await import('drizzle-orm/postgres-js/migrator');
		vi.mocked(migrate).mockResolvedValue(undefined);
		const { runMigrations } = await import('../setup.js');
		const result = await runMigrations();
		expect(result.ok).toBe(true);
	});

	it('returns ok:false with error message when migrate throws', async () => {
		const { migrate } = await import('drizzle-orm/postgres-js/migrator');
		vi.mocked(migrate).mockRejectedValue(new Error('schema out of date'));
		const { runMigrations } = await import('../setup.js');
		const result = await runMigrations();
		expect(result.ok).toBe(false);
		expect(result.error).toBe('schema out of date');
	});
});

describe('verifyDatabaseConnection', () => {
	beforeEach(() => {
		process.env.DATABASE_URL = 'postgres://test';
		vi.clearAllMocks();
	});

	afterEach(() => {
		delete process.env.DATABASE_URL;
	});

	it('returns ok:false when DATABASE_URL missing', async () => {
		delete process.env.DATABASE_URL;
		const { verifyDatabaseConnection } = await import('../setup.js');
		const result = await verifyDatabaseConnection();
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/DATABASE_URL/);
	});

	it('returns ok:true when SELECT 1 succeeds', async () => {
		mockExecute.mockResolvedValue([]);
		const { verifyDatabaseConnection } = await import('../setup.js');
		const result = await verifyDatabaseConnection();
		expect(result.ok).toBe(true);
	});

	it('returns ok:false with error message when connection fails', async () => {
		mockExecute.mockRejectedValue(new Error('connection refused'));
		const { verifyDatabaseConnection } = await import('../setup.js');
		const result = await verifyDatabaseConnection();
		expect(result.ok).toBe(false);
		expect(result.error).toBe('connection refused');
	});
});

describe('verifyKeycloakConnection', () => {
	beforeEach(() => {
		process.env.KEYCLOAK_URL = 'http://keycloak:8080';
		process.env.KEYCLOAK_REALM = 'listflow';
		vi.clearAllMocks();
	});

	afterEach(() => {
		delete process.env.KEYCLOAK_URL;
		delete process.env.KEYCLOAK_REALM;
	});

	it('returns ok:false when env vars missing', async () => {
		delete process.env.KEYCLOAK_URL;
		const { verifyKeycloakConnection } = await import('../setup.js');
		const result = await verifyKeycloakConnection();
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/KEYCLOAK_URL/);
	});

	it('returns ok:true with realm name when discovery succeeds', async () => {
		mockFetch.mockResolvedValueOnce({
			ok: true,
			json: async () => ({ issuer: 'http://keycloak:8080/realms/listflow' })
		});
		const { verifyKeycloakConnection } = await import('../setup.js');
		const result = await verifyKeycloakConnection();
		expect(result.ok).toBe(true);
		expect(result.realmName).toBe('listflow');
	});

	it('returns ok:false when Keycloak returns non-200', async () => {
		mockFetch.mockResolvedValueOnce({ ok: false, status: 404 });
		const { verifyKeycloakConnection } = await import('../setup.js');
		const result = await verifyKeycloakConnection();
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/404/);
	});

	it('returns ok:false when fetch throws (network error)', async () => {
		mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
		const { verifyKeycloakConnection } = await import('../setup.js');
		const result = await verifyKeycloakConnection();
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/ECONNREFUSED/);
	});
});

describe('createKeycloakAdminUser', () => {
	const adminEnv = {
		KEYCLOAK_URL: 'http://keycloak:8080',
		KEYCLOAK_REALM: 'listflow',
		KEYCLOAK_ADMIN: 'admin',
		KEYCLOAK_ADMIN_PASSWORD: 'adminpass'
	};

	beforeEach(() => {
		Object.assign(process.env, adminEnv);
		vi.clearAllMocks();
	});

	afterEach(() => {
		for (const k of Object.keys(adminEnv)) delete process.env[k];
	});

	it('returns ok:false when env vars missing', async () => {
		delete process.env.KEYCLOAK_ADMIN;
		const { createKeycloakAdminUser } = await import('../setup.js');
		const result = await createKeycloakAdminUser('a@b.com', 'password123', 'Test');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/KEYCLOAK_ADMIN/);
	});

	it('returns ok:false when admin token fetch fails', async () => {
		mockFetch.mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'Unauthorized' });
		const { createKeycloakAdminUser } = await import('../setup.js');
		const result = await createKeycloakAdminUser('a@b.com', 'password123', 'Test');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/authenticate with Keycloak/i);
	});

	it('returns ok:true with keycloakUserId on success', async () => {
		// Token fetch
		mockFetch.mockResolvedValueOnce({
			ok: true,
			json: async () => ({ access_token: 'tok123' })
		});
		// User creation — returns 201 with Location header
		const locationHeader = new Map([['location', 'http://keycloak/admin/realms/listflow/users/user-uuid-abc']]);
		mockFetch.mockResolvedValueOnce({
			ok: true,
			status: 201,
			headers: { get: (k: string) => locationHeader.get(k) ?? null }
		});
		// Role fetch
		mockFetch.mockResolvedValueOnce({
			ok: true,
			json: async () => ({ id: 'role-id', name: 'listflow-owner' })
		});
		// Role assignment
		mockFetch.mockResolvedValueOnce({ ok: true });

		const { createKeycloakAdminUser } = await import('../setup.js');
		const result = await createKeycloakAdminUser('admin@example.com', 'password123', 'Admin User');
		expect(result.ok).toBe(true);
		expect(result.keycloakUserId).toBe('user-uuid-abc');
	});

	it('returns ok:false when user already exists (409)', async () => {
		mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'tok' }) });
		mockFetch.mockResolvedValueOnce({ ok: false, status: 409 });
		const { createKeycloakAdminUser } = await import('../setup.js');
		const result = await createKeycloakAdminUser('existing@b.com', 'password123', 'Existing');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/already exists/);
	});
});

describe('createInitialAccount', () => {
	beforeEach(() => {
		process.env.DATABASE_URL = 'postgres://test';
		vi.clearAllMocks();
	});

	afterEach(() => {
		delete process.env.DATABASE_URL;
	});

	it('creates account and user, returns their IDs', async () => {
		const mockReturningAccount = vi.fn().mockResolvedValue([{ id: 'acct-uuid' }]);
		const mockReturningUser = vi.fn().mockResolvedValue([{ id: 'user-uuid' }]);

		mockDbInsert
			.mockReturnValueOnce({ values: vi.fn().mockReturnValue({ returning: mockReturningAccount }) })
			.mockReturnValueOnce({ values: vi.fn().mockReturnValue({ returning: mockReturningUser }) });

		const { createInitialAccount } = await import('../setup.js');
		const result = await createInitialAccount('Acme Corp', 'admin@acme.com', 'Admin', 'kc-uuid');

		expect(result.ok).toBe(true);
		expect(result.accountId).toBe('acct-uuid');
		expect(result.userId).toBe('user-uuid');
	});

	it('derives a slug from the org name', async () => {
		const capturedValues: Array<Record<string, unknown>> = [];
		const mockReturningAccount = vi.fn().mockResolvedValue([{ id: 'acct-uuid' }]);
		const mockReturningUser = vi.fn().mockResolvedValue([{ id: 'user-uuid' }]);

		mockDbInsert
			.mockReturnValueOnce({
				values: vi.fn((v: Record<string, unknown>) => {
					capturedValues.push(v);
					return { returning: mockReturningAccount };
				})
			})
			.mockReturnValueOnce({ values: vi.fn().mockReturnValue({ returning: mockReturningUser }) });

		const { createInitialAccount } = await import('../setup.js');
		await createInitialAccount('Acme Corp!', 'admin@acme.com', 'Admin', 'kc-uuid');

		expect(capturedValues[0]?.slug).toBe('acme-corp');
	});

	it('returns ok:false when DB insert fails', async () => {
		mockDbInsert.mockReturnValueOnce({
			values: vi.fn().mockReturnValue({
				returning: vi.fn().mockRejectedValue(new Error('DB error'))
			})
		});

		const { createInitialAccount } = await import('../setup.js');
		const result = await createInitialAccount('Acme', 'a@b.com', 'A', 'kc-id');
		expect(result.ok).toBe(false);
		expect(result.error).toBe('DB error');
	});
});
