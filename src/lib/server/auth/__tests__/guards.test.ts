import { describe, it, expect } from 'vitest';
import { requireAuth, requireRole, optionalAuth } from '../guards.js';
import type { AuthUser } from '$lib/types/auth.js';
import type { RequestEvent } from '@sveltejs/kit';

// ── Helpers ────────────────────────────────────────────────────────────────

function makeEvent(overrides: {
	user?: AuthUser | null;
	pathname?: string;
	search?: string;
}): RequestEvent {
	const pathname = overrides.pathname ?? '/';
	const search = overrides.search ?? '';
	return {
		locals: { user: overrides.user ?? null },
		url: new URL(`http://localhost${pathname}${search}`)
	} as unknown as RequestEvent;
}

const stubUser: AuthUser = {
	id: 'u1',
	accountId: 'account-1',
	keycloakId: 'kc-sub-1',
	email: 'test@example.com',
	name: 'Test User',
	role: 'editor'
};

// ── requireAuth ────────────────────────────────────────────────────────────

describe('requireAuth', () => {
	it('returns the authenticated user when session is present', () => {
		const result = requireAuth(makeEvent({ user: stubUser }));
		expect(result).toBe(stubUser);
	});

	it('throws 401 for unauthenticated requests to /api/* routes', () => {
		let thrown: unknown;
		try {
			requireAuth(makeEvent({ pathname: '/api/locations' }));
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeDefined();
		expect((thrown as any).status).toBe(401);
	});

	it('throws 302 redirect for unauthenticated page routes', () => {
		let thrown: unknown;
		try {
			requireAuth(makeEvent({ pathname: '/dashboard' }));
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeDefined();
		expect((thrown as any).status).toBe(302);
		expect((thrown as any).location).toContain('/login');
	});

	it('includes the encoded returnTo path in the redirect location', () => {
		let thrown: unknown;
		try {
			requireAuth(makeEvent({ pathname: '/dashboard', search: '?view=list' }));
		} catch (e) {
			thrown = e;
		}
		const location = (thrown as any).location as string;
		expect(location).toContain('returnTo=');
		expect(location).toContain(encodeURIComponent('/dashboard?view=list'));
	});

	it('uses 401 (not redirect) for unauthenticated /api/connections routes', () => {
		let thrown: unknown;
		try {
			requireAuth(makeEvent({ pathname: '/api/connections/abc' }));
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(401);
	});

	it('uses 302 redirect for unauthenticated root-level routes', () => {
		let thrown: unknown;
		try {
			requireAuth(makeEvent({ pathname: '/' }));
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(302);
	});
});

// ── requireRole ────────────────────────────────────────────────────────────

describe('requireRole', () => {
	it('returns user when the user role is in the allowed list', () => {
		const result = requireRole(makeEvent({ user: stubUser }), 'editor');
		expect(result).toBe(stubUser);
	});

	it('accepts any matching role from a multi-role list', () => {
		const result = requireRole(makeEvent({ user: stubUser }), 'admin', 'editor');
		expect(result).toBe(stubUser);
	});

	it('throws 403 when the user role is not in the allowed list', () => {
		let thrown: unknown;
		try {
			requireRole(makeEvent({ user: stubUser }), 'admin', 'owner');
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(403);
	});

	it('throws 401 (not 403) when user is not authenticated at all', () => {
		let thrown: unknown;
		try {
			requireRole(makeEvent({ pathname: '/api/x' }), 'admin');
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(401);
	});

	it('owner role passes owner-only guard', () => {
		const ownerUser: AuthUser = { ...stubUser, role: 'owner' };
		const result = requireRole(makeEvent({ user: ownerUser }), 'owner');
		expect(result).toBe(ownerUser);
	});

	it('viewer role fails admin/owner guard', () => {
		const viewerUser: AuthUser = { ...stubUser, role: 'viewer' };
		let thrown: unknown;
		try {
			requireRole(makeEvent({ user: viewerUser }), 'admin', 'owner');
		} catch (e) {
			thrown = e;
		}
		expect((thrown as any).status).toBe(403);
	});
});

// ── optionalAuth ───────────────────────────────────────────────────────────

describe('optionalAuth', () => {
	it('returns the user when authenticated', () => {
		expect(optionalAuth(makeEvent({ user: stubUser }))).toBe(stubUser);
	});

	it('returns null when not authenticated', () => {
		expect(optionalAuth(makeEvent({}))).toBeNull();
	});

	it('never throws — returns null for unauthenticated users', () => {
		expect(() => optionalAuth(makeEvent({ pathname: '/api/test' }))).not.toThrow();
	});
});
