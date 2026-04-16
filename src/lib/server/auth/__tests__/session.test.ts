import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SessionData, OidcState } from '$lib/types/auth.js';

/** Minimal mock of SvelteKit Cookies interface */
function makeCookieStore(): { store: Map<string, string>; cookies: import('@sveltejs/kit').Cookies } {
	const store = new Map<string, string>();
	const cookies = {
		get: (name: string) => store.get(name),
		set: (name: string, value: string) => { store.set(name, value); },
		delete: (name: string) => { store.delete(name); },
		getAll: () => [...store.entries()].map(([name, value]) => ({ name, value })),
		serialize: () => ''
	} as unknown as import('@sveltejs/kit').Cookies;
	return { store, cookies };
}

beforeEach(() => {
	process.env.SESSION_SECRET = 'test-secret-that-is-at-least-32chars!!';
	process.env.NODE_ENV = 'test';
});

describe('getEncryptionKey validation', () => {
	it('throws when SESSION_SECRET is absent', async () => {
		delete process.env.SESSION_SECRET;
		vi.resetModules();
		const { setSessionCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();
		const session: SessionData = {
			accessToken: 'at',
			refreshToken: 'rt',
			accessTokenExpiresAt: Date.now() + 300_000,
			refreshTokenExpiresAt: Date.now() + 1_800_000
		};
		expect(() => setSessionCookie(cookies, session)).toThrow('SESSION_SECRET env var must be set');
	});

	it('throws when SESSION_SECRET is shorter than 32 characters', async () => {
		process.env.SESSION_SECRET = 'tooshort';
		vi.resetModules();
		const { setSessionCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();
		const session: SessionData = {
			accessToken: 'at',
			refreshToken: 'rt',
			accessTokenExpiresAt: Date.now() + 300_000,
			refreshTokenExpiresAt: Date.now() + 1_800_000
		};
		expect(() => setSessionCookie(cookies, session)).toThrow('at least 32 characters');
	});
});

describe('session cookie', () => {
	it('round-trips SessionData through set/get', async () => {
		const { setSessionCookie, getSessionCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();

		const session: SessionData = {
			accessToken: 'at.jwt',
			refreshToken: 'rt',
			accessTokenExpiresAt: Date.now() + 300_000,
			refreshTokenExpiresAt: Date.now() + 1_800_000
		};

		setSessionCookie(cookies, session);
		const result = getSessionCookie(cookies);

		expect(result).not.toBeNull();
		expect(result!.accessToken).toBe('at.jwt');
		expect(result!.refreshToken).toBe('rt');
	});

	it('returns null when no cookie is set', async () => {
		const { getSessionCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();
		expect(getSessionCookie(cookies)).toBeNull();
	});

	it('returns null for a tampered cookie value', async () => {
		const { setSessionCookie, getSessionCookie } = await import('../session.js');
		const { store, cookies } = makeCookieStore();

		const session: SessionData = {
			accessToken: 'at',
			refreshToken: 'rt',
			accessTokenExpiresAt: Date.now() + 300_000,
			refreshTokenExpiresAt: Date.now() + 1_800_000
		};
		setSessionCookie(cookies, session);

		// Corrupt the stored value
		store.set('lf_session', 'totally-invalid-ciphertext');
		expect(getSessionCookie(cookies)).toBeNull();
	});

	it('clearSessionCookie removes the cookie', async () => {
		const { setSessionCookie, getSessionCookie, clearSessionCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();

		const session: SessionData = {
			accessToken: 'at',
			refreshToken: 'rt',
			accessTokenExpiresAt: Date.now() + 300_000,
			refreshTokenExpiresAt: Date.now() + 1_800_000
		};
		setSessionCookie(cookies, session);
		clearSessionCookie(cookies);
		expect(getSessionCookie(cookies)).toBeNull();
	});
});

describe('OIDC state cookie', () => {
	it('round-trips OidcState through set/get', async () => {
		const { setOidcStateCookie, getOidcStateCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();

		const state: OidcState = { nonce: 'abc123', returnTo: '/dashboard' };
		setOidcStateCookie(cookies, state);
		const result = getOidcStateCookie(cookies);

		expect(result).not.toBeNull();
		expect(result!.nonce).toBe('abc123');
		expect(result!.returnTo).toBe('/dashboard');
	});

	it('returns null when no state cookie is set', async () => {
		const { getOidcStateCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();
		expect(getOidcStateCookie(cookies)).toBeNull();
	});

	it('clearOidcStateCookie removes the cookie', async () => {
		const { setOidcStateCookie, getOidcStateCookie, clearOidcStateCookie } = await import('../session.js');
		const { cookies } = makeCookieStore();

		const state: OidcState = { nonce: 'xyz', returnTo: '/' };
		setOidcStateCookie(cookies, state);
		clearOidcStateCookie(cookies);
		expect(getOidcStateCookie(cookies)).toBeNull();
	});
});
