/**
 * Tests for GET /login
 * Covers: redirect to Keycloak, open-redirect protection, state cookie.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockBuildAuthorizationUrl = vi.fn();
const mockGenerateRandomState = vi.fn();
const mockSetOidcStateCookie = vi.fn();

vi.mock('$lib/server/auth/index.js', () => ({
	buildAuthorizationUrl: mockBuildAuthorizationUrl,
	generateRandomState: mockGenerateRandomState,
	setOidcStateCookie: mockSetOidcStateCookie
}));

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
	pathname?: string;
	search?: string;
	user?: object | null;
}) {
	const pathname = overrides.pathname ?? '/login';
	const search = overrides.search ?? '';
	const url = new URL(`http://localhost${pathname}${search}`);
	return {
		url,
		cookies: makeCookies(),
		locals: { user: overrides.user ?? null }
	};
}

describe('GET /login', () => {
	let GET: (event: any) => any;

	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockGenerateRandomState.mockReturnValue('random-nonce-123');
		mockBuildAuthorizationUrl.mockReturnValue(
			new URL('http://keycloak.test/auth?state=random-nonce-123')
		);

		const mod = await import('../../login/+server.js');
		GET = mod.GET;
	});

	it('redirects to Keycloak authorization URL when unauthenticated', async () => {
		const event = makeEvent({});

		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}

		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toContain('keycloak.test');
	});

	it('stores an OIDC state cookie before redirecting', async () => {
		const event = makeEvent({});
		try {
			await GET(event);
		} catch {}

		expect(mockSetOidcStateCookie).toHaveBeenCalledOnce();
		const [, stateArg] = mockSetOidcStateCookie.mock.calls[0];
		expect(stateArg.nonce).toBe('random-nonce-123');
		expect(stateArg.returnTo).toBe('/');
	});

	it('preserves a safe returnTo path in the state cookie', async () => {
		const event = makeEvent({ search: '?returnTo=%2Fdashboard' });
		try {
			await GET(event);
		} catch {}

		const [, stateArg] = mockSetOidcStateCookie.mock.calls[0];
		expect(stateArg.returnTo).toBe('/dashboard');
	});

	it('sanitises an absolute-URL returnTo to prevent open redirect', async () => {
		const event = makeEvent({ search: '?returnTo=http%3A%2F%2Fevil.com%2F' });
		try {
			await GET(event);
		} catch {}

		const [, stateArg] = mockSetOidcStateCookie.mock.calls[0];
		expect(stateArg.returnTo).toBe('/');
	});

	it('sanitises a protocol-relative returnTo (//evil.com) to prevent open redirect', async () => {
		const event = makeEvent({ search: '?returnTo=%2F%2Fevil.com' });
		try {
			await GET(event);
		} catch {}

		const [, stateArg] = mockSetOidcStateCookie.mock.calls[0];
		expect(stateArg.returnTo).toBe('/');
	});

	it('redirects already-authenticated users to / without hitting Keycloak', async () => {
		const event = makeEvent({ user: { id: 'u1', role: 'editor' } });

		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}

		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toBe('/');
		expect(mockBuildAuthorizationUrl).not.toHaveBeenCalled();
	});
});
