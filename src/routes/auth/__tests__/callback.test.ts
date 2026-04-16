/**
 * Tests for GET /auth/callback
 * Covers: CSRF check, token exchange, JWT verification, user resolution,
 * session persistence, and returnTo redirect.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { OidcState, SessionData } from '$lib/types/auth.js';

const mockGetOidcStateCookie = vi.fn();
const mockClearOidcStateCookie = vi.fn();
const mockExchangeCodeForTokens = vi.fn();
const mockVerifyAccessToken = vi.fn();
const mockResolveUserFromClaims = vi.fn();
const mockSetSessionCookie = vi.fn();

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 19, resetInSecs: 600 })
}));

vi.mock('$lib/server/auth/index.js', () => {
	class OidcError extends Error {
		constructor(
			msg: string,
			public readonly statusCode?: number
		) {
			super(msg);
			this.name = 'OidcError';
		}
	}
	class JwtVerificationError extends Error {
		constructor(msg: string) {
			super(msg);
			this.name = 'JwtVerificationError';
		}
	}
	return {
		getOidcStateCookie: mockGetOidcStateCookie,
		clearOidcStateCookie: mockClearOidcStateCookie,
		exchangeCodeForTokens: mockExchangeCodeForTokens,
		verifyAccessToken: mockVerifyAccessToken,
		resolveUserFromClaims: mockResolveUserFromClaims,
		setSessionCookie: mockSetSessionCookie,
		OidcError,
		JwtVerificationError
	};
});

// ── Helpers ────────────────────────────────────────────────────────────────

function makeCookies() {
	const store = new Map<string, string>();
	return {
		get: (name: string) => store.get(name),
		set: (name: string, value: string) => store.set(name, value),
		delete: (name: string) => store.delete(name),
		getAll: () => [...store.entries()].map(([name, value]) => ({ name, value })),
		serialize: () => ''
	};
}

function makeEvent(overrides: {
	code?: string;
	state?: string;
	error?: string;
	errorDescription?: string;
}) {
	const params = new URLSearchParams();
	if (overrides.code) params.set('code', overrides.code);
	if (overrides.state) params.set('state', overrides.state);
	if (overrides.error) params.set('error', overrides.error);
	if (overrides.errorDescription) params.set('error_description', overrides.errorDescription);

	const url = new URL(`http://localhost/auth/callback?${params.toString()}`);
	return {
		url,
		cookies: makeCookies(),
		request: { headers: new Headers() }
	};
}

const stubOidcState: OidcState = { nonce: 'abc-nonce', oidcNonce: 'oidc-nonce-xyz', returnTo: '/dashboard' };

const stubTokenResponse = {
	access_token: 'at.jwt',
	refresh_token: 'rt.opaque',
	id_token: 'id.jwt',
	token_type: 'Bearer',
	expires_in: 300,
	refresh_expires_in: 1800,
	session_state: 'sess-1'
};

const stubClaims = {
	sub: 'kc-sub-1',
	email: 'user@example.com',
	email_verified: true,
	nonce: 'oidc-nonce-xyz',
	iss: 'http://kc.test/realms/r',
	aud: 'app',
	exp: Date.now() / 1000 + 300,
	iat: Date.now() / 1000
};

const stubUser = {
	id: 'u1',
	accountId: 'a1',
	keycloakId: 'kc-sub-1',
	email: 'user@example.com',
	name: 'User',
	role: 'editor'
};

// ── Tests ──────────────────────────────────────────────────────────────────

describe('GET /auth/callback', () => {
	let GET: (event: any) => any;

	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		const mod = await import('../../auth/callback/+server.js');
		GET = mod.GET;
	});

	it('redirects to /login when Keycloak returns an error param', async () => {
		const event = makeEvent({ error: 'access_denied', errorDescription: 'User denied' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toBe('/login');
	});

	it('returns 400 when code is missing', async () => {
		const event = makeEvent({ state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 400 when state is missing', async () => {
		const event = makeEvent({ code: 'auth-code' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 400 when state does not match OIDC cookie (CSRF check)', async () => {
		mockGetOidcStateCookie.mockReturnValue({ nonce: 'DIFFERENT-nonce', returnTo: '/' });
		const event = makeEvent({ code: 'auth-code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 400 when OIDC state cookie is absent (CSRF check)', async () => {
		mockGetOidcStateCookie.mockReturnValue(null);
		const event = makeEvent({ code: 'auth-code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 400 when the OIDC nonce in the token does not match the stored nonce', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState); // oidcNonce: 'oidc-nonce-xyz'
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		// Claims carry a different nonce
		mockVerifyAccessToken.mockResolvedValue({ ...stubClaims, nonce: 'WRONG-NONCE' });

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 400 when the OIDC nonce is expected but absent from the token', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState); // oidcNonce: 'oidc-nonce-xyz'
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		// Claims have no nonce claim at all
		const { nonce: _n, ...claimsWithoutNonce } = stubClaims;
		mockVerifyAccessToken.mockResolvedValue(claimsWithoutNonce);

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(400);
	});

	it('returns 502 when token exchange fails with OidcError', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState);
		const { OidcError } = await import('$lib/server/auth/index.js');
		mockExchangeCodeForTokens.mockRejectedValue(new OidcError('invalid_grant', 400));

		const event = makeEvent({ code: 'bad-code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(502);
	});

	it('returns 502 when the access token fails JWT verification', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState);
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		const { JwtVerificationError } = await import('$lib/server/auth/index.js');
		mockVerifyAccessToken.mockRejectedValue(new JwtVerificationError('bad sig'));

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(502);
	});

	it('redirects to /setup when the Keycloak user has no internal DB record', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState);
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(null); // not provisioned

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toContain('/setup');
	});

	it('sets the session cookie and redirects to returnTo on success', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState);
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(stubUser);

		const event = makeEvent({ code: 'valid-code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}

		expect(mockSetSessionCookie).toHaveBeenCalledOnce();
		const sessionArg: SessionData = mockSetSessionCookie.mock.calls[0][1];
		expect(sessionArg.accessToken).toBe('at.jwt');
		expect(sessionArg.refreshToken).toBe('rt.opaque');

		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toBe('/dashboard');
	});

	it('clears the OIDC state cookie regardless of outcome', async () => {
		mockGetOidcStateCookie.mockReturnValue(stubOidcState);
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(stubUser);

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		try {
			await GET(event);
		} catch {}

		expect(mockClearOidcStateCookie).toHaveBeenCalled();
	});

	it('falls back to / when returnTo in the stored state is not a relative path', async () => {
		mockGetOidcStateCookie.mockReturnValue({ nonce: 'abc-nonce', returnTo: 'http://evil.com' });
		mockExchangeCodeForTokens.mockResolvedValue(stubTokenResponse);
		mockVerifyAccessToken.mockResolvedValue(stubClaims);
		mockResolveUserFromClaims.mockResolvedValue(stubUser);

		const event = makeEvent({ code: 'code', state: 'abc-nonce' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).location).toBe('/');
	});
});
