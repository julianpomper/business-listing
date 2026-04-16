import { describe, it, expect } from 'vitest';
import type { KeycloakTokenClaims } from '$lib/types/auth.js';
import { deriveRoleFromClaims } from '../user.js';

function makeClaims(realmRoles: string[]): KeycloakTokenClaims {
	return {
		sub: 'test-sub',
		email: 'test@example.com',
		email_verified: true,
		iss: 'http://kc.test/realms/r',
		aud: 'app',
		exp: Date.now() / 1000 + 300,
		iat: Date.now() / 1000,
		realm_access: { roles: realmRoles }
	};
}

describe('deriveRoleFromClaims', () => {
	it('returns owner when realm has owner role', () => {
		expect(deriveRoleFromClaims(makeClaims(['owner', 'admin']))).toBe('owner');
	});

	it('returns admin when realm has admin but not owner', () => {
		expect(deriveRoleFromClaims(makeClaims(['admin', 'editor']))).toBe('admin');
	});

	it('returns editor when realm has editor but not owner/admin', () => {
		expect(deriveRoleFromClaims(makeClaims(['editor']))).toBe('editor');
	});

	it('returns viewer as default when no matching roles', () => {
		expect(deriveRoleFromClaims(makeClaims(['some-other-role']))).toBe('viewer');
	});

	it('returns viewer when realm_access is absent', () => {
		const claims = makeClaims([]);
		delete claims.realm_access;
		expect(deriveRoleFromClaims(claims)).toBe('viewer');
	});

	it('strips listflow- prefix from Keycloak realm role names', () => {
		expect(deriveRoleFromClaims(makeClaims(['listflow-admin']))).toBe('admin');
		expect(deriveRoleFromClaims(makeClaims(['listflow-owner']))).toBe('owner');
		expect(deriveRoleFromClaims(makeClaims(['listflow-editor']))).toBe('editor');
	});

	it('prioritises owner over admin when both present', () => {
		expect(deriveRoleFromClaims(makeClaims(['listflow-admin', 'listflow-owner']))).toBe('owner');
	});
});
