/**
 * Integration tests for the setup API routes.
 *
 * Covers:
 * - GET  /api/setup/status      — returns { complete } boolean
 * - POST /api/setup/database    — action: verify | migrate
 * - POST /api/setup/keycloak    — action: verify | create-user
 * - POST /api/setup/account     — creates initial account
 *
 * All setup service functions are mocked — no real DB or Keycloak required.
 * Each API module checks isSetupComplete() before running; we control that
 * mock to test the 403 guard as well as the normal operation paths.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Setup service mock ────────────────────────────────────────────────────────

const mockIsSetupComplete = vi.fn();
const mockVerifyDatabaseConnection = vi.fn();
const mockRunMigrations = vi.fn();
const mockVerifyKeycloakConnection = vi.fn();
const mockCreateKeycloakAdminUser = vi.fn();
const mockCreateInitialAccount = vi.fn();

vi.mock('$lib/server/setup.js', () => ({
	isSetupComplete: mockIsSetupComplete,
	verifyDatabaseConnection: mockVerifyDatabaseConnection,
	runMigrations: mockRunMigrations,
	verifyKeycloakConnection: mockVerifyKeycloakConnection,
	createKeycloakAdminUser: mockCreateKeycloakAdminUser,
	createInitialAccount: mockCreateInitialAccount
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeJsonRequest(body: unknown): Request {
	return new Request('http://localhost/api/setup/test', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
}

function makeMalformedRequest(raw: string): Request {
	return new Request('http://localhost/api/setup/test', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: raw
	});
}

function makeGetRequest(): Request {
	return new Request('http://localhost/api/setup/status', { method: 'GET' });
}

// ── GET /api/setup/status ─────────────────────────────────────────────────────

describe('GET /api/setup/status', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	it('returns { complete: false } when setup is not done', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { GET } = await import('../status/+server.js');
		const res = await GET({ request: makeGetRequest() } as any);
		const body = await res.json();
		expect(body.complete).toBe(false);
	});

	it('returns { complete: true } when setup is done', async () => {
		mockIsSetupComplete.mockResolvedValue(true);
		const { GET } = await import('../status/+server.js');
		const res = await GET({ request: makeGetRequest() } as any);
		const body = await res.json();
		expect(body.complete).toBe(true);
	});
});

// ── POST /api/setup/database ──────────────────────────────────────────────────

describe('POST /api/setup/database', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	it('returns 403 when setup is already complete', async () => {
		mockIsSetupComplete.mockResolvedValue(true);
		const { POST } = await import('../database/+server.js');
		await expect(
			POST({ request: makeJsonRequest({ action: 'verify' }) } as any)
		).rejects.toMatchObject({ status: 403 });
	});

	it('action=verify returns ok:true on DB reachable', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockVerifyDatabaseConnection.mockResolvedValue({ ok: true });
		const { POST } = await import('../database/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'verify' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(mockVerifyDatabaseConnection).toHaveBeenCalledOnce();
	});

	it('action=verify returns ok:false when DB unreachable', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockVerifyDatabaseConnection.mockResolvedValue({ ok: false, error: 'ECONNREFUSED' });
		const { POST } = await import('../database/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'verify' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(false);
		expect(body.error).toBe('ECONNREFUSED');
	});

	it('action=migrate returns ok:true on success', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockRunMigrations.mockResolvedValue({ ok: true });
		const { POST } = await import('../database/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'migrate' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(mockRunMigrations).toHaveBeenCalledOnce();
	});

	it('action=migrate returns ok:false on migration failure', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockRunMigrations.mockResolvedValue({ ok: false, error: 'Migration failed: column exists' });
		const { POST } = await import('../database/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'migrate' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(false);
		expect(body.error).toMatch(/Migration failed/);
	});

	it('returns 400 for unknown action', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../database/+server.js');
		await expect(
			POST({ request: makeJsonRequest({ action: 'drop-all-tables' }) } as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for missing action', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../database/+server.js');
		await expect(
			POST({ request: makeJsonRequest({}) } as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for malformed JSON body', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../database/+server.js');
		await expect(
			POST({ request: makeMalformedRequest('{not valid json') } as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for empty body', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../database/+server.js');
		await expect(
			POST({ request: makeMalformedRequest('') } as any)
		).rejects.toMatchObject({ status: 400 });
	});
});

// ── POST /api/setup/keycloak ──────────────────────────────────────────────────

describe('POST /api/setup/keycloak', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	it('returns 403 when setup is already complete', async () => {
		mockIsSetupComplete.mockResolvedValue(true);
		const { POST } = await import('../keycloak/+server.js');
		await expect(
			POST({ request: makeJsonRequest({ action: 'verify' }) } as any)
		).rejects.toMatchObject({ status: 403 });
	});

	it('action=verify returns ok:true when Keycloak reachable', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockVerifyKeycloakConnection.mockResolvedValue({ ok: true, realmName: 'listflow' });
		const { POST } = await import('../keycloak/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'verify' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(body.realmName).toBe('listflow');
	});

	it('action=verify returns ok:false when Keycloak unreachable', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockVerifyKeycloakConnection.mockResolvedValue({ ok: false, error: 'ECONNREFUSED' });
		const { POST } = await import('../keycloak/+server.js');
		const res = await POST({ request: makeJsonRequest({ action: 'verify' }) } as any);
		const body = await res.json();
		expect(body.ok).toBe(false);
	});

	it('action=create-user returns 400 when required fields are missing', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../keycloak/+server.js');
		await expect(
			POST({ request: makeJsonRequest({ action: 'create-user', email: 'a@b.com' }) } as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('action=create-user rejects password shorter than 8 chars', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../keycloak/+server.js');
		await expect(
			POST({
				request: makeJsonRequest({ action: 'create-user', email: 'a@b.com', password: 'short', name: 'Admin' })
			} as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('action=create-user succeeds and returns keycloakUserId', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockCreateKeycloakAdminUser.mockResolvedValue({ ok: true, keycloakUserId: 'kc-uuid' });
		const { POST } = await import('../keycloak/+server.js');
		const res = await POST({
			request: makeJsonRequest({
				action: 'create-user',
				email: 'admin@example.com',
				password: 'securepassword',
				name: 'Admin User'
			})
		} as any);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(body.keycloakUserId).toBe('kc-uuid');
		expect(mockCreateKeycloakAdminUser).toHaveBeenCalledWith(
			'admin@example.com',
			'securepassword',
			'Admin User'
		);
	});

	it('action=create-user returns ok:false when user already exists', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockCreateKeycloakAdminUser.mockResolvedValue({ ok: false, error: 'A user with this email already exists in Keycloak' });
		const { POST } = await import('../keycloak/+server.js');
		const res = await POST({
			request: makeJsonRequest({
				action: 'create-user',
				email: 'existing@example.com',
				password: 'securepassword',
				name: 'Existing'
			})
		} as any);
		const body = await res.json();
		expect(body.ok).toBe(false);
		expect(body.error).toMatch(/already exists/);
	});

	it('returns 400 for unknown action', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../keycloak/+server.js');
		await expect(
			POST({ request: makeJsonRequest({ action: 'delete-realm' }) } as any)
		).rejects.toMatchObject({ status: 400 });
	});
});

// ── POST /api/setup/account ───────────────────────────────────────────────────

describe('POST /api/setup/account', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	it('returns 403 when setup is already complete', async () => {
		mockIsSetupComplete.mockResolvedValue(true);
		const { POST } = await import('../account/+server.js');
		await expect(
			POST({
				request: makeJsonRequest({
					orgName: 'Acme',
					adminEmail: 'a@b.com',
					adminName: 'Admin',
					keycloakUserId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
				})
			} as any)
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when orgName is missing', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../account/+server.js');
		await expect(
			POST({
				request: makeJsonRequest({ adminEmail: 'a@b.com', keycloakUserId: 'kc-id' })
			} as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when adminEmail is missing', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../account/+server.js');
		await expect(
			POST({
				request: makeJsonRequest({ orgName: 'Acme', keycloakUserId: 'kc-id' })
			} as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when keycloakUserId is missing', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		const { POST } = await import('../account/+server.js');
		await expect(
			POST({
				request: makeJsonRequest({ orgName: 'Acme', adminEmail: 'a@b.com' })
			} as any)
		).rejects.toMatchObject({ status: 400 });
	});

	it('creates account successfully and returns accountId and userId', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockCreateInitialAccount.mockResolvedValue({
			ok: true,
			accountId: 'acct-uuid',
			userId: 'user-uuid'
		});
		const { POST } = await import('../account/+server.js');
		const res = await POST({
			request: makeJsonRequest({
				orgName: 'Acme Corp',
				adminEmail: 'admin@acme.com',
				adminName: 'Admin User',
				keycloakUserId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
			})
		} as any);
		const body = await res.json();
		expect(body.ok).toBe(true);
		expect(body.accountId).toBe('acct-uuid');
		expect(body.userId).toBe('user-uuid');
		expect(mockCreateInitialAccount).toHaveBeenCalledWith(
			'Acme Corp',
			'admin@acme.com',
			'Admin User',
			'f47ac10b-58cc-4372-a567-0e02b2c3d479'
		);
	});

	it('trims whitespace from orgName and adminEmail before passing to service', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockCreateInitialAccount.mockResolvedValue({ ok: true, accountId: 'a', userId: 'u' });
		const { POST } = await import('../account/+server.js');
		await POST({
			request: makeJsonRequest({
				orgName: '  Acme Corp  ',
				adminEmail: '  admin@acme.com  ',
				adminName: '  Admin  ',
				keycloakUserId: '  f47ac10b-58cc-4372-a567-0e02b2c3d479  '
			})
		} as any);
		expect(mockCreateInitialAccount).toHaveBeenCalledWith(
			'Acme Corp',
			'admin@acme.com',
			'Admin',
			'f47ac10b-58cc-4372-a567-0e02b2c3d479'
		);
	});

	it('returns ok:false when service layer fails', async () => {
		mockIsSetupComplete.mockResolvedValue(false);
		mockCreateInitialAccount.mockResolvedValue({ ok: false, error: 'DB insert failed' });
		const { POST } = await import('../account/+server.js');
		const res = await POST({
			request: makeJsonRequest({
				orgName: 'Acme',
				adminEmail: 'a@b.com',
				adminName: 'A',
				keycloakUserId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
			})
		} as any);
		const body = await res.json();
		expect(body.ok).toBe(false);
		expect(body.error).toBe('DB insert failed');
	});
});
