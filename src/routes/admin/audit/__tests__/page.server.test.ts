/**
 * Tests for src/routes/admin/audit/+page.server.ts
 *
 * EAS-175: Verifies that query params are validated with Zod via parseQuery()
 * instead of being read raw from the URL — an invalid dateFrom/dateTo must
 * return 400, not an unhandled 500.
 *
 * Also verifies:
 * - Only owner/admin roles can access the page (403 for editor/viewer).
 * - Unauthenticated users are rejected (401 / redirect).
 * - Valid params produce a successful load with paginated results.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ServerLoadEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: { select: mockSelect }
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	auditLogs: {
		id: 'id',
		accountId: 'accountId',
		action: 'action',
		entityType: 'entityType',
		entityId: 'entityId',
		before: 'before',
		after: 'after',
		metadata: 'metadata',
		ipAddress: 'ipAddress',
		createdAt: 'createdAt',
		userId: 'userId'
	},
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
const USER_ID = 'c3d4e5f6-a7b8-4c9d-0e1f-a2b3c4d5e6f7';

const ownerUser: AuthUser = {
	id: USER_ID,
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-1',
	email: 'owner@example.com',
	name: 'Owner',
	role: 'owner'
};

const adminUser: AuthUser = {
	...ownerUser,
	id: 'u2',
	role: 'admin',
	email: 'admin@example.com'
};

const editorUser: AuthUser = {
	...ownerUser,
	id: 'u3',
	role: 'editor',
	email: 'editor@example.com'
};

const viewerUser: AuthUser = {
	...ownerUser,
	id: 'u4',
	role: 'viewer',
	email: 'viewer@example.com'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	searchParams?: Record<string, string>;
}): ServerLoadEvent {
	const url = new URL('http://localhost/admin/audit');
	if (opts.searchParams) {
		for (const [k, v] of Object.entries(opts.searchParams)) url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: {},
		request: { headers: new Headers() } as unknown as Request
	} as unknown as ServerLoadEvent;
}

// Build a chainable select mock that resolves to `result` at the end
function makeSelectChain(finalResult: unknown[]) {
	const chain: Record<string, unknown> = {};
	const methods = ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset', 'select'];
	for (const m of methods) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(finalResult).then(resolve);
	return chain;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('admin/audit +page.server.ts load', () => {
	let load: (event: ServerLoadEvent) => Promise<unknown>;

	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		const mod = await import('../+page.server.js');
		load = mod.load;
	});

	// ── Auth guards ───────────────────────────────────────────────────────────

	it('throws 401/redirect when unauthenticated', async () => {
		const event = makeEvent({ user: null });
		await expect(load(event)).rejects.toSatisfy(
			(e: unknown) =>
				(e instanceof Error && 'status' in e && (e as { status: number }).status === 401) ||
				// SvelteKit redirect throws a special object
				(typeof e === 'object' && e !== null && 'location' in e)
		);
	});

	it('throws 403 for editor role', async () => {
		const event = makeEvent({ user: editorUser });
		await expect(load(event)).rejects.toMatchObject({ status: 403 });
	});

	it('throws 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser });
		await expect(load(event)).rejects.toMatchObject({ status: 403 });
	});

	// ── EAS-175: Zod validation of query params ───────────────────────────────

	it('returns 400 for invalid dateFrom (plain string, not ISO 8601)', async () => {
		const event = makeEvent({
			user: ownerUser,
			searchParams: { dateFrom: 'not-a-date' }
		});
		await expect(load(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for invalid dateTo (plain string, not ISO 8601)', async () => {
		const event = makeEvent({
			user: ownerUser,
			searchParams: { dateTo: '2026-99-99' }
		});
		await expect(load(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for page < 1', async () => {
		const event = makeEvent({
			user: ownerUser,
			searchParams: { page: '0' }
		});
		await expect(load(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for invalid action value', async () => {
		const event = makeEvent({
			user: ownerUser,
			searchParams: { action: 'not_valid_action' }
		});
		await expect(load(event)).rejects.toMatchObject({ status: 400 });
	});

	// ── Happy path ────────────────────────────────────────────────────────────

	it('loads successfully for owner with no filters', async () => {
		const fakeEntries = [
			{
				id: 'entry-1',
				action: 'update',
				entityType: 'location',
				entityId: 'loc-1',
				before: null,
				after: null,
				metadata: null,
				ipAddress: '10.0.0.1',
				createdAt: new Date('2026-01-01T12:00:00Z'),
				actorId: USER_ID,
				actorName: 'Owner',
				actorEmail: 'owner@example.com'
			}
		];

		// entries query
		mockSelect.mockReturnValueOnce(makeSelectChain(fakeEntries));
		// count query
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 1 }]));
		// accountUsers query
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		const result = (await load(makeEvent({ user: ownerUser }))) as {
			entries: unknown[];
			pagination: { page: number; pageSize: number; total: number; totalPages: number };
			filters: Record<string, unknown>;
		};

		expect(result.entries).toHaveLength(1);
		expect(result.pagination.total).toBe(1);
		expect(result.pagination.page).toBe(1);
		expect(result.filters).toBeDefined();
	});

	it('loads successfully for admin role', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 0 }]));
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		const result = (await load(makeEvent({ user: adminUser }))) as {
			entries: unknown[];
			pagination: { total: number };
		};
		expect(result.entries).toEqual([]);
		expect(result.pagination.total).toBe(0);
	});

	it('accepts valid ISO 8601 dateFrom and dateTo without error', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		mockSelect.mockReturnValueOnce(makeSelectChain([{ total: 0 }]));
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		const event = makeEvent({
			user: ownerUser,
			searchParams: {
				dateFrom: '2026-01-01T00:00:00Z',
				dateTo: '2026-12-31T23:59:59Z'
			}
		});
		// Should not throw
		const result = await load(event);
		expect(result).toBeDefined();
	});
});
