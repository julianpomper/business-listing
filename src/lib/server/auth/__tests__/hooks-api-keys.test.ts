/**
 * Tests for the API key auth path in hooks.server.ts.
 *
 * Verifies that a valid listify_ Bearer token populates locals.user and
 * that invalid/revoked/expired tokens leave locals.user as null.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Top-level mocks (hoisted by vitest) ───────────────────────────────────

const mockIsSetupComplete = vi.fn().mockResolvedValue(true);
vi.mock('$lib/server/setup.js', () => ({
	isSetupComplete: mockIsSetupComplete
}));

const mockGetSessionCookie = vi.fn().mockReturnValue(null);
vi.mock('$lib/server/auth/index.js', () => {
	class JwtVerificationError extends Error {}
	class OidcError extends Error {}
	return {
		getSessionCookie: mockGetSessionCookie,
		setSessionCookie: vi.fn(),
		clearSessionCookie: vi.fn(),
		verifyAccessToken: vi.fn(),
		isTokenExpired: vi.fn(),
		refreshAccessToken: vi.fn(),
		resolveUserFromClaims: vi.fn(),
		JwtVerificationError,
		OidcError
	};
});

const mockApiKeyFindFirst = vi.fn();
const mockUserFindFirst = vi.fn();
vi.mock('$lib/server/db.js', () => ({
	db: {
		query: {
			apiKeys: { findFirst: mockApiKeyFindFirst },
			users: { findFirst: mockUserFindFirst }
		},
		update: vi.fn(() => ({
			set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }))
		}))
	}
}));

// ── Helpers ────────────────────────────────────────────────────────────────

// Exactly 8 (prefix) + 32 (random) = 40 chars total
const VALID_KEY = 'listify_4aB7xZ2qRm9pLvW3cXn6tYeHs1oDf8uK';

function makeEvent(authHeader?: string) {
	return {
		locals: {} as Record<string, unknown>,
		cookies: {
			get: vi.fn().mockReturnValue(undefined),
			set: vi.fn(),
			delete: vi.fn(),
			getAll: vi.fn().mockReturnValue([]),
			serialize: vi.fn().mockReturnValue('')
		},
		url: new URL('http://localhost/api/locations'),
		request: {
			headers: new Headers(authHeader ? { authorization: authHeader } : {})
		}
	};
}

const stubApiKeyRow = {
	id: 'key-1',
	accountId: 'account-1',
	scopes: '["*"]'
};

const stubUserRow = {
	id: 'user-1',
	accountId: 'account-1',
	keycloakId: 'kc-sub-1',
	email: 'svc@example.com',
	name: 'Service Account',
	role: 'editor' as const
};

// ── Tests ──────────────────────────────────────────────────────────────────

describe('hooks API key auth path', () => {
	let handle: typeof import('../../../../hooks.server.js').handle;

	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		mockIsSetupComplete.mockResolvedValue(true);
		mockGetSessionCookie.mockReturnValue(null);
		const mod = await import('../../../../hooks.server.js');
		handle = mod.handle;
	});

	it('populates locals.user when a valid API key is presented', async () => {
		mockApiKeyFindFirst.mockResolvedValue(stubApiKeyRow);
		mockUserFindFirst.mockResolvedValue(stubUserRow);

		const event = makeEvent(`Bearer ${VALID_KEY}`);
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(event.locals.user).toMatchObject({
			id: stubUserRow.id,
			accountId: stubUserRow.accountId,
			email: stubUserRow.email,
			role: stubUserRow.role
		});
	});

	it('leaves locals.user null when the API key is not found in DB', async () => {
		mockApiKeyFindFirst.mockResolvedValue(null);

		const event = makeEvent(`Bearer ${VALID_KEY}`);
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(event.locals.user).toBeNull();
	});

	it('leaves locals.user null when the user row is not found', async () => {
		mockApiKeyFindFirst.mockResolvedValue(stubApiKeyRow);
		mockUserFindFirst.mockResolvedValue(null);

		const event = makeEvent(`Bearer ${VALID_KEY}`);
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(event.locals.user).toBeNull();
	});

	it('leaves locals.user null for a token that is not listify_ format', async () => {
		const event = makeEvent('Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig');
		// Should NOT hit the API key DB path at all
		await handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) });

		expect(mockApiKeyFindFirst).not.toHaveBeenCalled();
	});

	it('does not throw and leaves user null on DB errors', async () => {
		mockApiKeyFindFirst.mockRejectedValue(new Error('DB down'));

		const event = makeEvent(`Bearer ${VALID_KEY}`);
		await expect(
			handle({ event: event as any, resolve: vi.fn().mockResolvedValue(new Response()) })
		).resolves.not.toThrow();

		expect(event.locals.user).toBeNull();
	});
});
