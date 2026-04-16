/**
 * Tests for the Google OAuth initiate and callback routes.
 *
 * GET /api/connect/google          — initiates OAuth flow (src/routes/api/connect/google/+server.ts)
 * GET /api/connect/google/callback — handles OAuth callback (src/routes/api/connect/google/callback/+server.ts)
 *
 * All external services (DB, GoogleAdapter, crypto) are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Auth mock ────────────────────────────────────────────────────────────────
// Initiate route imports from $lib/server/api/auth.js; callback uses guards.js.
// Both are mocked to the same function so tests control both flows uniformly.

const mockRequireAuth = vi.fn();

vi.mock('$lib/server/auth/guards.js', () => ({
	requireAuth: (...args: unknown[]) => mockRequireAuth(...args)
}));

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: (...args: unknown[]) => mockRequireAuth(...args)
}));

// ─── Crypto mock ──────────────────────────────────────────────────────────────

const mockSignOAuthState = vi.fn(() => 'signed-state-token');
const mockVerifyOAuthState = vi.fn();
const mockEncryptToken = vi.fn(async (s: string) => `enc:${s}`);

vi.mock('$lib/server/crypto.js', () => ({
	signOAuthState: (...args: unknown[]) => mockSignOAuthState(...args),
	verifyOAuthState: (...args: unknown[]) => mockVerifyOAuthState(...args),
	encryptToken: (...args: unknown[]) => mockEncryptToken(...args)
}));

// ─── Google adapter mock ──────────────────────────────────────────────────────

const mockGetAuthorizationUrl = vi.fn(
	() => 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test'
);
const mockExchangeCode = vi.fn();

vi.mock('$lib/server/adapters/google/index.js', () => ({
	getGoogleAdapter: () => ({
		getAuthorizationUrl: (...args: unknown[]) => mockGetAuthorizationUrl(...args),
		exchangeCode: (...args: unknown[]) => mockExchangeCode(...args)
	})
}));

// ─── DB mock ──────────────────────────────────────────────────────────────────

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
		select: (...args: unknown[]) => mockSelect(...args),
		insert: (...args: unknown[]) => mockInsert(...args),
		update: (...args: unknown[]) => mockUpdate(...args)
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	platformConnections: {
		id: 'pc_id',
		accountId: 'pc_accountId',
		platform: 'pc_platform',
		status: 'pc_status',
		accessTokenEncrypted: 'pc_accessTokenEncrypted',
		refreshTokenEncrypted: 'pc_refreshTokenEncrypted',
		tokenExpiresAt: 'pc_tokenExpiresAt',
		scopes: 'pc_scopes',
		externalAccountId: 'pc_externalAccountId',
		externalAccountName: 'pc_externalAccountName',
		lastRefreshedAt: 'pc_lastRefreshedAt',
		updatedAt: 'pc_updatedAt',
		createdAt: 'pc_createdAt'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' })
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const ownerA: AuthUser = {
	id: 'user-a',
	accountId: 'account-a',
	keycloakId: 'kc-a',
	email: 'a@test.com',
	name: 'Alice',
	role: 'owner'
};

function makeEvent(searchParams: Record<string, string> = {}, origin = 'https://app.example.com'): RequestEvent {
	const url = new URL('/api/connect/google/callback', origin);
	for (const [k, v] of Object.entries(searchParams)) {
		url.searchParams.set(k, v);
	}
	return { url, locals: { user: ownerA } } as unknown as RequestEvent;
}

function makeInitiateEvent(origin = 'https://app.example.com'): RequestEvent {
	const url = new URL('/api/connect/google', origin);
	return { url, locals: { user: ownerA } } as unknown as RequestEvent;
}

// ─── GET /api/connect/google — initiate ──────────────────────────────────────

describe('GET /api/connect/google — initiate OAuth', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
		mockRequireAuth.mockReturnValue(ownerA);
		mockSignOAuthState.mockReturnValue('signed-state-token');
		mockGetAuthorizationUrl.mockReturnValue(
			'https://accounts.google.com/o/oauth2/v2/auth?client_id=test'
		);
	});

	it('throws redirect to the Google OAuth authorization URL', async () => {
		const { GET } = await import('../+server.js');

		let redirectLocation: string | undefined;
		try {
			await GET(makeInitiateEvent());
		} catch (err: unknown) {
			const e = err as { location?: string; status?: number };
			redirectLocation = e.location;
			expect(e.status).toBe(302);
		}

		expect(mockRequireAuth).toHaveBeenCalledOnce();
		expect(mockSignOAuthState).toHaveBeenCalledWith({ accountId: ownerA.accountId });
		expect(mockGetAuthorizationUrl).toHaveBeenCalledWith(
			expect.objectContaining({
				redirectUri: expect.stringContaining('/api/connect/google/callback'),
				state: 'signed-state-token'
			})
		);
		expect(redirectLocation).toContain('accounts.google.com');
	});

	it('throws 401 when not authenticated', async () => {
		const { GET } = await import('../+server.js');
		mockRequireAuth.mockImplementation(() => {
			throw Object.assign(new Error('Unauthorized'), { status: 401 });
		});

		await expect(GET(makeInitiateEvent())).rejects.toMatchObject({ status: 401 });
	});

	it('includes correct redirectUri with origin', async () => {
		const { GET } = await import('../+server.js');

		const calls: unknown[][] = [];
		mockGetAuthorizationUrl.mockImplementation((...args: unknown[]) => {
			calls.push(args);
			return 'https://accounts.google.com/o/oauth2/v2/auth';
		});

		try {
			await GET(makeInitiateEvent('https://custom.example.com'));
		} catch {
			// redirect expected
		}

		expect(calls[0][0]).toMatchObject({
			redirectUri: 'https://custom.example.com/api/connect/google/callback'
		});
	});
});

// ─── GET /api/connect/google/callback ────────────────────────────────────────

describe('GET /api/connect/google/callback — OAuth callback', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
		mockRequireAuth.mockReturnValue(ownerA);
		mockVerifyOAuthState.mockReturnValue({ accountId: 'account-a' });
		mockExchangeCode.mockResolvedValue({
			accessToken: 'google-access-token',
			refreshToken: 'google-refresh-token',
			expiresAt: new Date(Date.now() + 3600_000),
			scopes: 'https://www.googleapis.com/auth/business.manage',
			externalAccountId: 'gbp-123',
			externalAccountName: 'Alice'
		});
		mockSelect.mockReturnValue(makeChain([])); // no existing connection
		mockInsert.mockReturnValue(makeChain([]));
		mockUpdate.mockReturnValue(makeChain([]));
	});

	// ── unauthenticated ─────────────────────────────────────────────────────

	it('throws 401 when not authenticated', async () => {
		const { GET } = await import('../callback/+server.js');
		mockRequireAuth.mockImplementation(() => {
			throw Object.assign(new Error('Unauthorized'), { status: 401 });
		});

		await expect(
			GET(makeEvent({ code: 'auth-code', state: 'valid-state' }))
		).rejects.toMatchObject({ status: 401 });
	});

	it('does not exchange token when not authenticated', async () => {
		const { GET } = await import('../callback/+server.js');
		mockRequireAuth.mockImplementation(() => {
			throw Object.assign(new Error('Unauthorized'), { status: 401 });
		});

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// expected
		}

		expect(mockExchangeCode).not.toHaveBeenCalled();
	});

	// ── Error/denial cases ──────────────────────────────────────────────────

	it('redirects to error page when Google returns an error param', async () => {
		const { GET } = await import('../callback/+server.js');

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ error: 'access_denied' }));
		} catch (err: unknown) {
			const e = err as { location?: string; status?: number };
			redirectLocation = e.location;
			expect(e.status).toBe(302);
		}

		expect(redirectLocation).toContain('error=oauth_denied');
	});

	it('redirects to error page when code is missing', async () => {
		const { GET } = await import('../callback/+server.js');

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ state: 'valid-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=oauth_denied');
	});

	it('redirects to error page when state is missing', async () => {
		const { GET } = await import('../callback/+server.js');

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=oauth_denied');
	});

	it('redirects with invalid_state when state signature is invalid', async () => {
		const { GET } = await import('../callback/+server.js');
		mockVerifyOAuthState.mockReturnValue(null);

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code', state: 'tampered-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=invalid_state');
	});

	it('redirects with invalid_state when state payload has no accountId', async () => {
		const { GET } = await import('../callback/+server.js');
		mockVerifyOAuthState.mockReturnValue({ someOtherField: 'value' });

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code', state: 'state-no-account' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=invalid_state');
	});

	// ── Tenant isolation ────────────────────────────────────────────────────

	it('redirects with account_mismatch when session account differs from state account', async () => {
		const { GET } = await import('../callback/+server.js');
		// Session user is account-a but state carries account-b
		mockVerifyOAuthState.mockReturnValue({ accountId: 'account-b' });

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=account_mismatch');
	});

	it('does not exchange token when account_mismatch is detected', async () => {
		const { GET } = await import('../callback/+server.js');
		mockVerifyOAuthState.mockReturnValue({ accountId: 'account-b' });

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		expect(mockExchangeCode).not.toHaveBeenCalled();
	});

	// ── Token exchange failure ──────────────────────────────────────────────

	it('redirects with token_exchange error when adapter throws', async () => {
		const { GET } = await import('../callback/+server.js');
		mockExchangeCode.mockRejectedValue(new Error('Google returned 400'));

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'bad-code', state: 'valid-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('error=token_exchange');
	});

	it('does not store any tokens when exchange fails', async () => {
		const { GET } = await import('../callback/+server.js');
		mockExchangeCode.mockRejectedValue(new Error('Bad code'));

		try {
			await GET(makeEvent({ code: 'bad-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		expect(mockInsert).not.toHaveBeenCalled();
		expect(mockUpdate).not.toHaveBeenCalled();
	});

	// ── Happy path: new connection ──────────────────────────────────────────

	it('inserts a new platform_connection when none exists', async () => {
		const { GET } = await import('../callback/+server.js');
		mockSelect.mockReturnValue(makeChain([]));

		const insertedValues: unknown[] = [];
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				insertedValues.push(v);
				return { catch: vi.fn() };
			}
		}));

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		expect(insertedValues).toHaveLength(1);
		const row = insertedValues[0] as Record<string, unknown>;
		expect(row.accountId).toBe('account-a');
		expect(row.platform).toBe('google');
		expect(row.status).toBe('active');
		expect(row.accessTokenEncrypted).toBe('enc:google-access-token');
		expect(row.refreshTokenEncrypted).toBe('enc:google-refresh-token');
		expect(mockUpdate).not.toHaveBeenCalled();
	});

	it('encrypts both access and refresh tokens before storing', async () => {
		const { GET } = await import('../callback/+server.js');
		mockSelect.mockReturnValue(makeChain([]));
		mockInsert.mockReturnValue({ values: () => ({ catch: vi.fn() }) });

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		expect(mockEncryptToken).toHaveBeenCalledWith('google-access-token');
		expect(mockEncryptToken).toHaveBeenCalledWith('google-refresh-token');
	});

	it('stores null refreshTokenEncrypted when refresh token is absent', async () => {
		const { GET } = await import('../callback/+server.js');
		mockExchangeCode.mockResolvedValue({
			accessToken: 'access-only',
			// no refreshToken
			expiresAt: new Date(),
			scopes: 'https://www.googleapis.com/auth/business.manage'
		});
		mockSelect.mockReturnValue(makeChain([]));

		const insertedValues: unknown[] = [];
		mockInsert.mockImplementation(() => ({
			values: (v: unknown) => {
				insertedValues.push(v);
				return makeChain();
			}
		}));

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		const row = insertedValues[0] as Record<string, unknown>;
		expect(row.refreshTokenEncrypted).toBeNull();
		expect(mockEncryptToken).toHaveBeenCalledTimes(1);
		expect(mockEncryptToken).toHaveBeenCalledWith('access-only');
	});

	it('redirects to /settings/connections?connected=google on success', async () => {
		const { GET } = await import('../callback/+server.js');
		mockSelect.mockReturnValue(makeChain([]));
		mockInsert.mockReturnValue({ values: () => makeChain() });

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string; status?: number };
			redirectLocation = e.location;
			expect(e.status).toBe(302);
		}

		expect(redirectLocation).toContain('connected=google');
	});

	// ── Happy path: update existing connection ──────────────────────────────

	it('updates existing connection when one already exists for this account+platform', async () => {
		const { GET } = await import('../callback/+server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'existing-conn-id' }]));

		const updatedSets: unknown[] = [];
		mockUpdate.mockImplementation(() => ({
			set: (v: unknown) => {
				updatedSets.push(v);
				return { where: () => makeChain() };
			}
		}));

		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch {
			// redirect expected
		}

		expect(mockUpdate).toHaveBeenCalledOnce();
		expect(mockInsert).not.toHaveBeenCalled();

		const updated = updatedSets[0] as Record<string, unknown>;
		expect(updated.accessTokenEncrypted).toBe('enc:google-access-token');
		expect(updated.status).toBe('active');
	});

	it('redirects to /settings/connections?connected=google after update', async () => {
		const { GET } = await import('../callback/+server.js');
		mockSelect.mockReturnValue(makeChain([{ id: 'existing-conn-id' }]));
		mockUpdate.mockImplementation(() => ({
			set: () => ({ where: () => makeChain() })
		}));

		let redirectLocation: string | undefined;
		try {
			await GET(makeEvent({ code: 'auth-code', state: 'valid-state' }));
		} catch (err: unknown) {
			const e = err as { location?: string; status?: number };
			redirectLocation = e.location;
		}

		expect(redirectLocation).toContain('connected=google');
	});
});
