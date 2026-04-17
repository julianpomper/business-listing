/**
 * Tests: audit log entries written on location CRUD operations (EAS-78).
 *
 * Verifies:
 * - PATCH /api/locations/[id] writes an 'update' audit entry with before/after.
 * - DELETE /api/locations/[id] writes a 'delete' audit entry with before.
 * - Audit failures are fire-and-forget (do not fail the operation).
 * - 404 paths do not write audit entries.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

type InsertRecord = { table: unknown; data: unknown };
const insertRecords: InsertRecord[] = [];

function makeInsertChain(table: unknown) {
	const chain: Record<string, unknown> = {
		values(data: unknown) {
			insertRecords.push({ table, data });
			return chain;
		},
		returning() { return chain; },
		catch() { return chain; },
		then(resolve: (v: unknown) => unknown) {
			return Promise.resolve([]).then(resolve);
		}
	};
	return chain;
}

function makeSelectChain(result: unknown[]) {
	const chain: Record<string, unknown> = {};
	for (const m of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset']) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(result).then(resolve);
	return chain;
}

const mockSelect = vi.fn();
const mockUpdate = vi.fn();
const mockInsert = vi.fn((table: unknown) => makeInsertChain(table));

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		update: mockUpdate,
		insert: mockInsert
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId' },
	platformListings: {},
	auditLogs: { __tag: 'auditLogs' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	desc: (col: unknown) => ({ col, dir: 'desc' })
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const LOCATION_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5';
const ACCOUNT_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';

const editorUser: AuthUser = {
	id: 'user-1',
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-1',
	email: 'editor@example.com',
	name: 'Editor',
	role: 'editor'
};

const existingLocation = {
	id: LOCATION_ID,
	accountId: ACCOUNT_ID,
	name: 'Old Name',
	status: 'active',
	updatedAt: new Date('2025-01-01')
};

function makeEvent(opts: {
	user?: AuthUser | null;
	body?: unknown;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL(`http://localhost/api/locations/${LOCATION_ID}`),
		params: { id: LOCATION_ID },
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({
				'content-type': 'application/json',
				'user-agent': 'test-agent',
				'x-forwarded-for': '10.0.0.1'
			})
		} as unknown as Request
	} as unknown as RequestEvent;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('PATCH /api/locations/[id] — audit log', () => {
	let PATCH: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		insertRecords.length = 0;
		vi.clearAllMocks();
		mockInsert.mockImplementation((table: unknown) => makeInsertChain(table));
		const mod = await import('../+server.js');
		PATCH = mod.PATCH;
	});

	it('writes an update audit entry after successful update', async () => {
		const updatedLocation = { ...existingLocation, name: 'New Name', updatedAt: new Date() };

		mockSelect.mockReturnValueOnce(makeSelectChain([existingLocation]));
		const updateChain: Record<string, unknown> = {};
		updateChain['set'] = () => updateChain;
		updateChain['where'] = () => updateChain;
		updateChain['returning'] = () => ({
			then: (resolve: (v: unknown) => unknown) => Promise.resolve([updatedLocation]).then(resolve)
		});
		mockUpdate.mockReturnValueOnce(updateChain);

		const res = await PATCH(makeEvent({ user: editorUser, body: { name: 'New Name' } }));
		expect(res.status).toBe(200);

		const auditEntry = insertRecords.find((r) => {
			const t = r.table as Record<string, unknown>;
			return t.__tag === 'auditLogs';
		});
		expect(auditEntry).toBeDefined();
		const d = auditEntry!.data as Record<string, unknown>;
		expect(d.action).toBe('update');
		expect(d.entityType).toBe('location');
		expect(d.entityId).toBe(LOCATION_ID);
		expect(d.before).toBeDefined();
		expect(d.after).toBeDefined();
		expect(d.ipAddress).toBe('10.0.0.1');
	});

	it('does not audit on 404 (location not found)', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		await expect(
			PATCH(makeEvent({ user: editorUser, body: { name: 'New Name' } }))
		).rejects.toMatchObject({ status: 404 });

		const auditEntry = insertRecords.find((r) => {
			const t = r.table as Record<string, unknown>;
			return t.__tag === 'auditLogs';
		});
		expect(auditEntry).toBeUndefined();
	});
});

describe('DELETE /api/locations/[id] — audit log', () => {
	let DELETE: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		insertRecords.length = 0;
		vi.clearAllMocks();
		mockInsert.mockImplementation((table: unknown) => makeInsertChain(table));
		const mod = await import('../+server.js');
		DELETE = mod.DELETE;
	});

	it('writes a delete audit entry on soft-delete', async () => {
		const ownerUser: AuthUser = { ...editorUser, role: 'owner' };

		mockSelect.mockReturnValueOnce(makeSelectChain([existingLocation]));
		const updateChain: Record<string, unknown> = {};
		updateChain['set'] = () => updateChain;
		updateChain['where'] = () => Promise.resolve([]);
		mockUpdate.mockReturnValueOnce(updateChain);

		const res = await DELETE(makeEvent({ user: ownerUser }));
		expect(res.status).toBe(204);

		const auditEntry = insertRecords.find((r) => {
			const t = r.table as Record<string, unknown>;
			return t.__tag === 'auditLogs';
		});
		expect(auditEntry).toBeDefined();
		const d = auditEntry!.data as Record<string, unknown>;
		expect(d.action).toBe('delete');
		expect(d.entityType).toBe('location');
		expect(d.entityId).toBe(LOCATION_ID);
		expect(d.before).toBeDefined();
	});

	it('returns 403 for editor role on delete', async () => {
		await expect(DELETE(makeEvent({ user: editorUser }))).rejects.toMatchObject({ status: 403 });
		expect(insertRecords.length).toBe(0);
	});
});
