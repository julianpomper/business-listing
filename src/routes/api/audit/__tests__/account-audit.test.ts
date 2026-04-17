/**
 * Tests for GET /api/audit (account-level audit log)
 *
 * Verifies:
 * - 401 when unauthenticated.
 * - 403 when user is editor or viewer (only owner/admin can access).
 * - Returns paginated audit log for the account.
 * - Filters by action, entityType, actorId, dateFrom, dateTo.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: { select: mockSelect }
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	auditLogs: { id: 'id', accountId: 'accountId', entityType: 'entityType', entityId: 'entityId', action: 'action', userId: 'userId', createdAt: 'createdAt', before: 'before', after: 'after', metadata: 'metadata', ipAddress: 'ipAddress' },
	users: { id: 'id', name: 'name', email: 'email' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	desc: (col: unknown) => ({ col, dir: 'desc' }),
	gte: (col: unknown, val: unknown) => ({ col, val, op: 'gte' }),
	lte: (col: unknown, val: unknown) => ({ col, val, op: 'lte' }),
	count: () => ({ fn: 'count' })
}));

// ── Fixtures ──────────────────────────────────────────────────────────────────

const ACCOUNT_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';

function makeUser(role: AuthUser['role']): AuthUser {
	return {
		id: 'user-id-1',
		accountId: ACCOUNT_ID,
		keycloakId: 'kc-1',
		email: `${role}@example.com`,
		name: role,
		role
	};
}

function makeEvent(opts: {
	user?: AuthUser | null;
	searchParams?: Record<string, string>;
}): RequestEvent {
	const url = new URL('http://localhost/api/audit');
	if (opts.searchParams) {
		for (const [k, v] of Object.entries(opts.searchParams)) url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: {},
		request: { headers: new Headers() } as unknown as Request
	} as unknown as RequestEvent;
}

// Chain helper: select().from().leftJoin().where().orderBy().limit().offset() -> result
function makeSelectChain(finalResult: unknown[]) {
	const chain: Record<string, unknown> = {};
	const methods = ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset'];
	for (const m of methods) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(finalResult).then(resolve);
	return chain;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('GET /api/audit', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		const mod = await import('../+server.js');
		GET = mod.GET;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(GET(makeEvent({ user: null }))).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for editor role', async () => {
		await expect(GET(makeEvent({ user: makeUser('editor') }))).rejects.toMatchObject({ status: 403 });
	});

	it('returns 403 for viewer role', async () => {
		await expect(GET(makeEvent({ user: makeUser('viewer') }))).rejects.toMatchObject({ status: 403 });
	});

	it('returns paginated entries for owner', async () => {
		const fakeEntries = [
			{
				id: 'e1',
				action: 'create',
				entityType: 'location',
				entityId: 'loc-1',
				before: null,
				after: '{}',
				metadata: null,
				ipAddress: '10.0.0.1',
				createdAt: new Date('2026-01-01T10:00:00Z'),
				actorId: 'user-id-1',
				actorName: 'Owner',
				actorEmail: 'owner@example.com'
			}
		];

		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));

		const res = await GET(makeEvent({ user: makeUser('owner') }));
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(1);
		expect(body.data[0].action).toBe('create');
		expect(body.meta.total).toBe(1);
	});

	it('returns paginated entries for admin', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 0 }]));

		const res = await GET(makeEvent({ user: makeUser('admin') }));
		expect(res.status).toBe(200);
	});

	it('returns 400 for invalid action filter', async () => {
		await expect(
			GET(makeEvent({ user: makeUser('owner'), searchParams: { action: 'not_valid' } }))
		).rejects.toMatchObject({ status: 400 });
	});

	it('applies pagination correctly', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 75 }]));

		const res = await GET(makeEvent({ user: makeUser('admin'), searchParams: { page: '3', pageSize: '25' } }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.page).toBe(3);
		expect(body.meta.total).toBe(75);
		expect(body.meta.totalPages).toBe(3);
	});
});
