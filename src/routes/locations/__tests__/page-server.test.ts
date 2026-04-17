/**
 * Unit tests for src/routes/locations/+page.server.ts
 *
 * Covers the label-filter additions from EAS-76, including the ZodError bug
 * where an invalid labelId query param throws an unhandled ZodError (500) instead
 * of a graceful 400 / empty result.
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
	locations: { id: 'id', accountId: 'accountId', name: 'name', status: 'status' },
	locationLabels: { id: 'id', accountId: 'accountId', name: 'name', color: 'color' },
	locationLabelAssignments: { locationId: 'locationId', labelId: 'labelId' },
	openingHours: { locationId: 'locationId', type: 'type' },
	media: { locationId: 'locationId', accountId: 'accountId', status: 'status', type: 'type', sortOrder: 'sortOrder', createdAt: 'createdAt' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	ilike: (col: unknown, val: unknown) => ({ col, val, op: 'ilike' }),
	count: () => ({ fn: 'count' }),
	asc: (col: unknown) => ({ col, dir: 'asc' }),
	inArray: (col: unknown, vals: unknown) => ({ col, vals, op: 'inArray' }),
	avg: (col: unknown) => ({ col, fn: 'avg' })
}));

vi.mock('$lib/server/health/scorer.js', () => ({
	calculateLocationHealth: () => ({ score: 80, grade: 'B' })
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const editorUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'editor@example.com',
	name: 'Editor',
	role: 'editor'
};

function makeLoadEvent(searchParams: Record<string, string>): ServerLoadEvent {
	return {
		locals: { user: editorUser },
		url: new URL(`http://localhost/locations?${new URLSearchParams(searchParams).toString()}`),
		params: {},
		request: new Request('http://localhost/locations')
	} as unknown as ServerLoadEvent;
}

/** Chainable mock that resolves to `result` at the end of the specified chain. */
function chainResolve(result: unknown, ...methods: string[]) {
	const root: Record<string, unknown> = {};
	let node = root;
	for (let i = 0; i < methods.length - 1; i++) {
		const next: Record<string, unknown> = {};
		node[methods[i]] = vi.fn().mockReturnValue(next);
		node = next;
	}
	node[methods[methods.length - 1]] = vi.fn().mockResolvedValue(result);
	return root;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('locations +page.server load', () => {
	let load: (event: ServerLoadEvent) => Promise<unknown>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ load } = await import('../+page.server.js'));
	});

	it('throws ZodError (500) when labelId is not a valid UUID — BUG: should return 400 or ignore', async () => {
		// This test documents the bug: QuerySchema.parse() is called without a
		// try-catch, so an invalid labelId propagates as an unhandled ZodError.
		const event = makeLoadEvent({ labelId: 'not-a-valid-uuid' });
		await expect(load(event)).rejects.toThrow();
	});

	it('returns empty locations list when labelId is valid UUID but label has no locations', async () => {
		// Label ownership + empty assignment query
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnValue({
					innerJoin: vi.fn().mockReturnValue({
						where: vi.fn().mockResolvedValue([]) // no locations for this label
					})
				})
			})
			// allLabels query (called on early-return path)
			.mockReturnValueOnce({
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockReturnValue({
						orderBy: vi.fn().mockResolvedValue([])
					})
				})
			});

		const event = makeLoadEvent({ labelId: 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5' });
		const result = (await load(event)) as Record<string, unknown>;
		expect(result.locations).toEqual([]);
		expect((result.meta as Record<string, unknown>).total).toBe(0);
	});
});
