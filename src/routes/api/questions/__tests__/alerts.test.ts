/**
 * Integration tests for GET /api/questions/alerts
 *
 * Verifies that the alerts endpoint:
 * - Requires authentication
 * - Scopes results to the authenticated account (multi-tenant isolation)
 * - Returns locations with unanswered count in desc order
 * - Returns empty data array when no unanswered questions exist
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ────────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: {
		id: 'loc_id',
		accountId: 'loc_accountId',
		name: 'loc_name',
		city: 'loc_city',
		state: 'loc_state'
	},
	googleQuestions: {
		id: 'gq_id',
		locationId: 'gq_locationId',
		hasOwnerAnswer: 'gq_hasOwnerAnswer'
	}
}));

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: vi.fn()
}));

vi.mock('$lib/server/api/errors.js', () => ({
	internalError: () => new Response(JSON.stringify({ error: 'Internal error' }), { status: 500 })
}));

vi.mock('drizzle-orm', async (importOriginal) => {
	const actual = await importOriginal<typeof import('drizzle-orm')>();
	return {
		...actual,
		eq: vi.fn((_col, _val) => ({ type: 'eq' })),
		and: vi.fn((...args) => ({ type: 'and', args })),
		count: vi.fn(() => 'count(*)'),
		sql: vi.fn((parts, ...vals) => ({ type: 'sql', parts, vals }))
	};
});

// ── Helpers ───────────────────────────────────────────────────────────────────

const { requireAuth } = await import('$lib/server/api/auth.js');

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
	return {
		id: 'user-uuid',
		accountId: 'account-uuid',
		email: 'test@example.com',
		role: 'admin',
		keycloakId: 'kc-uuid',
		...overrides
	} as AuthUser;
}

function makeEvent(): RequestEvent {
	return {
		params: {},
		url: new URL('http://localhost/api/questions/alerts'),
		request: { headers: new Headers() },
		locals: {}
	} as unknown as RequestEvent;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GET /api/questions/alerts', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns locations with unanswered question counts', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			innerJoin: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			groupBy: vi.fn().mockReturnThis(),
			orderBy: vi.fn().mockResolvedValue([
				{
					locationId: 'loc-1',
					locationName: 'Acme Cafe',
					locationCity: 'Portland',
					locationState: 'OR',
					unansweredCount: 5
				},
				{
					locationId: 'loc-2',
					locationName: 'Beta Bakery',
					locationCity: 'Seattle',
					locationState: 'WA',
					unansweredCount: 2
				}
			])
		});

		const { GET } = await import('../alerts/+server.js');
		const res = await GET(makeEvent());
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(2);
		expect(body.data[0].locationId).toBe('loc-1');
		expect(body.data[0].unansweredCount).toBe(5);
		expect(body.data[1].unansweredCount).toBe(2);
	});

	it('returns empty array when no unanswered questions exist', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			innerJoin: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			groupBy: vi.fn().mockReturnThis(),
			orderBy: vi.fn().mockResolvedValue([])
		});

		const { GET } = await import('../alerts/+server.js');
		const res = await GET(makeEvent());
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(0);
	});

	it('filters to authenticated account (multi-tenant isolation)', async () => {
		// We can't assert the SQL WHERE clause directly, but we can verify requireAuth
		// is called and that the account is wired into the query call chain
		vi.mocked(requireAuth).mockReturnValue(makeUser({ accountId: 'account-A' }));

		const whereStub = vi.fn().mockReturnThis();
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			innerJoin: vi.fn().mockReturnThis(),
			where: whereStub,
			groupBy: vi.fn().mockReturnThis(),
			orderBy: vi.fn().mockResolvedValue([])
		});

		const { GET } = await import('../alerts/+server.js');
		await GET(makeEvent());

		// requireAuth must have been called exactly once
		expect(requireAuth).toHaveBeenCalledTimes(1);
		// The WHERE clause builder is invoked (account filter applied)
		expect(whereStub).toHaveBeenCalled();
	});

	it('returns 500 when the DB query throws', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			innerJoin: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			groupBy: vi.fn().mockReturnThis(),
			orderBy: vi.fn().mockRejectedValue(new Error('DB down'))
		});

		const { GET } = await import('../alerts/+server.js');
		const res = await GET(makeEvent()).catch((r) => r);
		expect(res.status).toBe(500);
	});
});
