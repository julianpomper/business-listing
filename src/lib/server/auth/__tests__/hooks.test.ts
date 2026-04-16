/**
 * Tests for src/hooks.server.ts
 *
 * The entire auth module is mocked so these tests exercise the hook's
 * orchestration logic (token refresh, user resolution, cookie management)
 * without hitting Keycloak or the database.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SessionData } from '$lib/types/auth.js';

// ── Setup module mock ─────────────────────────────────────────────────────
// The hooks.server.ts now calls isSetupComplete() on every non-setup request.
// Default to "setup is complete" so auth tests aren't disrupted by the setup gate.
const mockIsSetupComplete = vi.fn().mockResolvedValue(true);
vi.mock('$lib/server/setup.js', () => ({
	isSetupComplete: mockIsSetupComplete
}));

// ── DB mock (needed because hooks.server.ts imports db for API key path) ──
vi.mock('$lib/server/db.js', () => ({
	db: {
		query: {
			apiKeys: { findFirst: vi.fn().mockResolvedValue(null) },
			users: { findFirst: vi.fn().mockResolvedValue(null) }
		},
		update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) }))
	}
}));

// ── api-keys module mock (no listify_ keys in these Keycloak-path tests) ──
vi.mock('$lib/server/api-keys.js', () => ({
	isApiKeyFormat: vi.fn().mockReturnValue(false),
	hashApiKey: vi.fn().mockReturnValue('deadbeef'.repeat(8))
}));

// ── Auth module mock ───────────────────────────────────────────────────────
// Define error classes inline so vi.mock hoisting can close over them.
// The instances thrown in tests are created from the same factories below.

const mockGetSessionCookie = vi.fn();
const mockSetSessionCookie = vi.fn();
const mockClearSessionCookie = vi.fn();
const mockVerifyAccessToken = vi.fn();
const mockIsTokenExpired = vi.fn();
const mockRefreshAccessToken = vi.fn();
const mockResolveUserFromClaims = vi.fn();

vi.mock('$lib/server/auth/index.js', () => {
	class JwtVerificationError extends Error {
		constructor(msg: string) {
			super(msg);
			this.name = 'JwtVerificationError';
		}
	}
	class OidcError extends Error {
		constructor(
			msg: string,
			public readonly statusCode?: number
		) {
			super(msg);
			this.name = 'OidcError';
		}
	}
	return {
		getSessionCookie: mockGetSessionCookie,
		setSessionCookie: mockSetSessionCookie,
		clearSessionCookie: mockClearSessionCookie,
		verifyAccessToken: mockVerifyAccessToken,
		isTokenExpired: mockIsTokenExpired,
		refreshAccessToken: mockRefreshAccessToken,
		resolveUserFromClaims: mockResolveUserFromClaims,
		JwtVerificationError,
		OidcError
	};
});

// ── Helpers ────────────────────────────────────────────────────────────────

function makeEvent() {
	const cookieStore = new Map<string, string>();
	const locals: Record<string, unknown> = {};
	return {
		locals,
		cookies: {
			get: (name: string) => cookieStore.get(name),
			set: (name: string, value: string) => cookieStore.set(name, value),
			delete: (name: string) => cookieStore.delete(name),
			getAll: () => [...cookieStore.entries()].map(([name, value]) => ({ name, value })),
			serialize: () => ''
		},
		url: new URL('http://localhost/'),
		request: { headers: new Headers() }
	};
}

function makeSession(overrides: Partial<SessionData> = {}): SessionData {
	return {
		accessToken: 'valid.access.token',
		refreshToken: 'valid.refresh.token',
		accessTokenExpiresAt: Date.now() + 300_000,
		refreshTokenExpiresAt: Date.now() + 1_800_000,
		...overrides
	};
}

const stubUser = {
	id: 'u1',
	accountId: 'a1',
	keycloakId: 'kc-1',
	email: 'user@example.com',
	name: 'User',
	role: 'editor' as const
};

const stubClaims = {
	sub: 'kc-1',
	email: 'user@example.com',
	email_verified: true,
	iss: 'http://kc.test/realms/r',
	aud: 'app',
	exp: Date.now() / 1000 + 300,
	iat: Date.now() / 1000
};

// ── Tests ──────────────────────────────────────────────────────────────────

describe('handle hook', () => {
	let handle: typeof import('../../../../hooks.server.js').handle;

	beforeEach(async () => {
		vi.clearAllMocks();
		// Re-import to pick up fresh mock state
		vi.resetModules();
		const mod = await import('../../../../hooks.server.js');
		handle = mod.handle;
	});

	it('sets locals.user to null when no session cookie is present', async () => {
		mockGetSessionCookie.mockReturnValue(null);

		const event = makeEvent();
		const resolve = vi.fn().mockResolvedValue(new Response('ok'));
		await handle({ event: event as any, resolve });

		expect(event.locals.user).toBeNull();
		expect(resolve).toHaveBeenCalledWith(event);
	});

	it('populates locals.user when session has a valid, unexpired token', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(false);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(stubUser);

		const event = makeEvent();
		const resolve = vi.fn().mockResolvedValue(new Response('ok'));
		await handle({ event: event as any, resolve });

		expect(event.locals.user).toBe(stubUser);
	});

	it('performs silent token refresh when the access token is expired', async () => {
		const session = makeSession();
		const refreshed = {
			access_token: 'refreshed.access.token',
			refresh_token: 'refreshed.refresh.token',
			token_type: 'Bearer',
			expires_in: 300,
			refresh_expires_in: 1800,
			session_state: 'sess-1'
		};
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(true);
		mockRefreshAccessToken.mockResolvedValue(refreshed);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(stubUser);

		const event = makeEvent();
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockRefreshAccessToken).toHaveBeenCalledWith(session.refreshToken);
		expect(mockSetSessionCookie).toHaveBeenCalled();
		expect(mockVerifyAccessToken).toHaveBeenCalledWith(refreshed.access_token);
		expect(event.locals.user).toBe(stubUser);
	});

	it('clears cookie and stays anonymous when refresh token has also expired', async () => {
		const session = makeSession({
			refreshTokenExpiresAt: Date.now() - 1000 // already expired
		});
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(true);

		const event = makeEvent();
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockClearSessionCookie).toHaveBeenCalled();
		expect(mockRefreshAccessToken).not.toHaveBeenCalled();
		expect(event.locals.user).toBeNull();
	});

	it('clears cookie and stays anonymous when OidcError is thrown during refresh', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(true);

		const { OidcError } = await import('$lib/server/auth/index.js');
		mockRefreshAccessToken.mockRejectedValue(new OidcError('token_expired'));

		const event = makeEvent();
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockClearSessionCookie).toHaveBeenCalled();
		expect(event.locals.user).toBeNull();
	});

	it('does not throw and stays anonymous on unexpected errors during refresh', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(true);
		mockRefreshAccessToken.mockRejectedValue(new Error('Network error'));

		const event = makeEvent();
		await expect(
			handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) })
		).resolves.not.toThrow();

		expect(event.locals.user).toBeNull();
	});

	it('clears cookie when the access token fails JWT verification', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(false);

		const { JwtVerificationError } = await import('$lib/server/auth/index.js');
		mockVerifyAccessToken.mockRejectedValue(new JwtVerificationError('bad signature'));

		const event = makeEvent();
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockClearSessionCookie).toHaveBeenCalled();
		expect(event.locals.user).toBeNull();
	});

	it('clears cookie when the token is valid but the user is not in the DB', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(false);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(null); // user not provisioned

		const event = makeEvent();
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockClearSessionCookie).toHaveBeenCalled();
		expect(event.locals.user).toBeNull();
	});

	it('stays anonymous (does not throw) on unexpected DB errors during user resolution', async () => {
		const session = makeSession();
		mockGetSessionCookie.mockReturnValue(session);
		mockIsTokenExpired.mockReturnValue(false);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockRejectedValue(new Error('DB connection lost'));

		const event = makeEvent();
		await expect(
			handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) })
		).resolves.not.toThrow();

		expect(event.locals.user).toBeNull();
	});

	it('always calls resolve even when auth fails', async () => {
		mockGetSessionCookie.mockReturnValue(null);
		const resolve = vi.fn().mockResolvedValue(new Response('ok'));
		const event = makeEvent();

		const response = await handle({ event: event as any, resolve });

		expect(resolve).toHaveBeenCalledWith(event);
		expect(response).toBeInstanceOf(Response);
	});
});
