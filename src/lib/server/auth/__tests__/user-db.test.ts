/**
 * Tests for findUserByKeycloakId and resolveUserFromClaims.
 * The DB layer is fully mocked so no real database is needed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { KeycloakTokenClaims } from '$lib/types/auth.js';

// ── DB mock ────────────────────────────────────────────────────────────────

const mockFindFirst = vi.fn();
const mockUpdateWhere = vi.fn().mockResolvedValue(undefined);
const mockUpdateSet = vi.fn(() => ({ where: mockUpdateWhere }));
const mockUpdate = vi.fn(() => ({ set: mockUpdateSet }));

vi.mock('$lib/server/db.js', () => ({
	db: {
		query: {
			users: {
				findFirst: mockFindFirst
			}
		},
		update: mockUpdate
	}
}));

// ── Helpers ────────────────────────────────────────────────────────────────

function makeClaims(overrides: Partial<KeycloakTokenClaims> = {}): KeycloakTokenClaims {
	return {
		sub: 'kc-sub-1',
		email: 'user@example.com',
		email_verified: true,
		iss: 'http://kc.test/realms/r',
		aud: 'app',
		exp: Date.now() / 1000 + 300,
		iat: Date.now() / 1000,
		realm_access: { roles: ['editor'] },
		...overrides
	};
}

function makeDbRow(overrides: object = {}) {
	return {
		id: 'db-user-1',
		accountId: 'account-1',
		keycloakId: 'kc-sub-1',
		email: 'user@example.com',
		name: 'Test User',
		role: 'editor' as const,
		isActive: true,
		...overrides
	};
}

// ── findUserByKeycloakId ───────────────────────────────────────────────────

describe('findUserByKeycloakId', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('returns an AuthUser when a matching active user exists', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow());
		const { findUserByKeycloakId } = await import('../user.js');
		const result = await findUserByKeycloakId('kc-sub-1');

		expect(result).not.toBeNull();
		expect(result!.id).toBe('db-user-1');
		expect(result!.accountId).toBe('account-1');
		expect(result!.keycloakId).toBe('kc-sub-1');
		expect(result!.email).toBe('user@example.com');
		expect(result!.role).toBe('editor');
	});

	it('returns null when no user row is found', async () => {
		mockFindFirst.mockResolvedValue(undefined);
		const { findUserByKeycloakId } = await import('../user.js');
		expect(await findUserByKeycloakId('unknown-sub')).toBeNull();
	});

	it('returns null when the user is inactive', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow({ isActive: false }));
		const { findUserByKeycloakId } = await import('../user.js');
		expect(await findUserByKeycloakId('kc-sub-1')).toBeNull();
	});

	it('returns null when keycloakId is null in the DB row', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow({ keycloakId: null }));
		const { findUserByKeycloakId } = await import('../user.js');
		expect(await findUserByKeycloakId('kc-sub-1')).toBeNull();
	});

	it('does not include name in the response when name is null', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow({ name: null }));
		const { findUserByKeycloakId } = await import('../user.js');
		const result = await findUserByKeycloakId('kc-sub-1');
		expect(result).not.toBeNull();
		expect(result!.name).toBeNull();
	});
});

// ── resolveUserFromClaims ──────────────────────────────────────────────────

describe('resolveUserFromClaims', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('returns the AuthUser when the Keycloak sub matches a DB user', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow());
		const { resolveUserFromClaims } = await import('../user.js');
		const result = await resolveUserFromClaims(makeClaims());

		expect(result).not.toBeNull();
		expect(result!.keycloakId).toBe('kc-sub-1');
	});

	it('returns null when no matching user exists in the DB', async () => {
		mockFindFirst.mockResolvedValue(undefined);
		const { resolveUserFromClaims } = await import('../user.js');
		const result = await resolveUserFromClaims(makeClaims({ sub: 'unknown' }));
		expect(result).toBeNull();
	});

	it('returns null when the user is inactive', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow({ isActive: false }));
		const { resolveUserFromClaims } = await import('../user.js');
		expect(await resolveUserFromClaims(makeClaims())).toBeNull();
	});

	it('fires a fire-and-forget touchUserLogin (does not throw)', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow());
		// touchUserLogin calls db.update — make it resolve normally
		mockUpdateWhere.mockResolvedValue(undefined);

		const { resolveUserFromClaims } = await import('../user.js');
		// Should not throw even though touchUserLogin is async
		await expect(resolveUserFromClaims(makeClaims())).resolves.not.toThrow();
	});

	it('does not throw when touchUserLogin fails (fire-and-forget swallowed)', async () => {
		mockFindFirst.mockResolvedValue(makeDbRow());
		mockUpdateWhere.mockRejectedValue(new Error('DB write error'));

		const { resolveUserFromClaims } = await import('../user.js');
		// The fire-and-forget error must not propagate
		const result = await resolveUserFromClaims(makeClaims());
		expect(result).not.toBeNull();
	});
});
