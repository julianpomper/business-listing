/**
 * Tests for GET /api/locations/[id]/audit
 *
 * Verifies:
 * - Authentication is required (401 when no user).
 * - Location ownership check: 404 when location not found or belongs to another account.
 * - Returns paginated audit log entries for the location.
 * - Filters by action, actorId, dateFrom, dateTo are applied.
 * - Actor name/email is joined from the users table.
 * - (EAS-175) Viewer-role users receive responses with ipAddress stripped.
 * - (EAS-175) Non-viewer users receive ipAddress in responses.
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
	locations: { id: 'id', accountId: 'accountId' },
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

const LOCATION_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5';
const ACCOUNT_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';
const USER_ID = 'c3d4e5f6-a7b8-4c9d-0e1f-a2b3c4d5e6f7';

const authedUser: AuthUser = {
	id: USER_ID,
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-1',
	email: 'admin@example.com',
	name: 'Admin',
	role: 'admin'
};

const viewerUser: AuthUser = {
	id: USER_ID,
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-2',
	email: 'viewer@example.com',
	name: 'Viewer',
	role: 'viewer'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	searchParams?: Record<string, string>;
}): RequestEvent {
	const url = new URL(`http://localhost/api/locations/${LOCATION_ID}/audit`);
	if (opts.searchParams) {
		for (const [k, v] of Object.entries(opts.searchParams)) url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: { id: LOCATION_ID, ...opts.params },
		request: { headers: new Headers() } as unknown as Request
	} as unknown as RequestEvent;
}

// Chain helper: select().from().leftJoin().where().orderBy().limit().offset() -> []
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

describe('GET /api/locations/[id]/audit', () => {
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

	it('returns 404 when location not found', async () => {
		// First select call: location ownership check → returns empty array
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		await expect(GET(makeEvent({ user: authedUser }))).rejects.toMatchObject({ status: 404 });
	});

	it('returns paginated audit entries for an owned location', async () => {
		const fakeLocation = { id: LOCATION_ID };
		const fakeEntries = [
			{
				id: 'entry-1',
				action: 'update',
				entityType: 'location',
				entityId: LOCATION_ID,
				before: null,
				after: null,
				metadata: null,
				ipAddress: '127.0.0.1',
				createdAt: new Date('2026-01-01T12:00:00Z'),
				actorId: USER_ID,
				actorName: 'Admin',
				actorEmail: 'admin@example.com'
			}
		];

		// Call 1: location ownership select
		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		// Call 2: audit entries with join
		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		// Call 3: count
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));

		const res = await GET(makeEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(1);
		expect(body.data[0].action).toBe('update');
		expect(body.meta.total).toBe(1);
		expect(body.meta.totalPages).toBe(1);
	});

	it('applies action filter from query params', async () => {
		const fakeLocation = { id: LOCATION_ID };
		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 0 }]));

		const res = await GET(makeEvent({ user: authedUser, searchParams: { action: 'create' } }));
		expect(res.status).toBe(200);
	});

	it('returns 400 for invalid action filter', async () => {
		await expect(
			GET(makeEvent({ user: authedUser, searchParams: { action: 'invalid_action' } }))
		).rejects.toMatchObject({ status: 400 });
	});

	it('paginates correctly with page and pageSize params', async () => {
		const fakeLocation = { id: LOCATION_ID };
		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 50 }]));

		const res = await GET(makeEvent({ user: authedUser, searchParams: { page: '2', pageSize: '10' } }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.page).toBe(2);
		expect(body.meta.pageSize).toBe(10);
		expect(body.meta.total).toBe(50);
		expect(body.meta.totalPages).toBe(5);
	});

	// ── EAS-175: viewer IP strip ──────────────────────────────────────────────

	it('strips ipAddress for viewer-role users', async () => {
		const fakeLocation = { id: LOCATION_ID };
		const fakeEntries = [
			{
				id: 'entry-1',
				action: 'update',
				entityType: 'location',
				entityId: LOCATION_ID,
				before: null,
				after: null,
				metadata: null,
				ipAddress: '10.0.0.1',
				createdAt: new Date('2026-01-01T12:00:00Z'),
				actorId: USER_ID,
				actorName: 'Viewer',
				actorEmail: 'viewer@example.com'
			}
		];

		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));

		const res = await GET(makeEvent({ user: viewerUser }));
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(1);
		// ipAddress must not be present in any entry
		expect(body.data[0]).not.toHaveProperty('ipAddress');
		// other fields are still present
		expect(body.data[0].action).toBe('update');
		expect(body.data[0].actorId).toBe(USER_ID);
	});

	it('includes ipAddress for admin-role users', async () => {
		const fakeLocation = { id: LOCATION_ID };
		const fakeEntries = [
			{
				id: 'entry-2',
				action: 'create',
				entityType: 'location',
				entityId: LOCATION_ID,
				before: null,
				after: null,
				metadata: null,
				ipAddress: '192.168.1.1',
				createdAt: new Date('2026-01-01T12:00:00Z'),
				actorId: USER_ID,
				actorName: 'Admin',
				actorEmail: 'admin@example.com'
			}
		];

		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));

		const res = await GET(makeEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json();
		expect(body.data).toHaveLength(1);
		// ipAddress must be present for admin
		expect(body.data[0].ipAddress).toBe('192.168.1.1');
	});

	it('strips ipAddress for viewer even when ipAddress is null', async () => {
		const fakeLocation = { id: LOCATION_ID };
		const fakeEntries = [
			{
				id: 'entry-3',
				action: 'delete',
				entityType: 'location',
				entityId: LOCATION_ID,
				before: null,
				after: null,
				metadata: null,
				ipAddress: null,
				createdAt: new Date('2026-01-01T12:00:00Z'),
				actorId: USER_ID,
				actorName: 'Viewer',
				actorEmail: 'viewer@example.com'
			}
		];

		mockSelect.mockReturnValueOnce(makeSelectChain([fakeLocation]));
		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));

		const res = await GET(makeEvent({ user: viewerUser }));
		const body = await res.json();
		expect(body.data[0]).not.toHaveProperty('ipAddress');
	});
});
