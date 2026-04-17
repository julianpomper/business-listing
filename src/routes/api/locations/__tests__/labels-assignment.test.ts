/**
 * Unit tests for location label assignment endpoints:
 *   GET    /api/locations/:id/labels
 *   POST   /api/locations/:id/labels
 *   DELETE /api/locations/:id/labels
 *   POST   /api/locations/bulk-labels
 *   DELETE /api/locations/bulk-labels
 *
 * EAS-175: audit log calls verified for POST and DELETE on both per-location
 * and bulk label assignment endpoints.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockDelete = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		delete: mockDelete
	}
}));

// ── Audit mock ────────────────────────────────────────────────────────────────

const mockWriteAuditLog = vi.fn();

vi.mock('$lib/server/audit.js', () => ({
	writeAuditLog: mockWriteAuditLog,
	requestContext: () => ({ ipAddress: '127.0.0.1', userAgent: 'test' })
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId' },
	locationLabels: { id: 'id', accountId: 'accountId', name: 'name', color: 'color' },
	locationLabelAssignments: { locationId: 'locationId', labelId: 'labelId' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	inArray: (col: unknown, vals: unknown) => ({ col, vals, op: 'inArray' }),
	asc: (col: unknown) => ({ col, dir: 'asc' })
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

const viewerUser: AuthUser = { ...editorUser, id: 'u2', role: 'viewer', email: 'viewer@example.com' };

const LOC_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5';
const LABEL_ID_1 = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';
const LABEL_ID_2 = 'c3d4e5f6-a7b8-4c9d-ae0f-1a2b3c4d5e6f';

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/'),
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

/** Returns a chainable mock that resolves to `result` at the final call. */
function chainMock(result: unknown, calls = ['from', 'innerJoin', 'where']) {
	const chain: Record<string, () => unknown> = {};
	let current = chain;
	for (let i = 0; i < calls.length - 1; i++) {
		const next: Record<string, () => unknown> = {};
		const fn = vi.fn().mockReturnValue(next);
		current[calls[i]] = fn;
		current = next;
	}
	current[calls[calls.length - 1]] = vi.fn().mockResolvedValue(result);
	return chain;
}

// ── GET /api/locations/:id/labels ─────────────────────────────────────────────

describe('GET /api/locations/:id/labels', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ GET } = await import('../[id]/labels/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, params: { id: LOC_ID } });
		await expect(GET(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 404 when location not in account', async () => {
		// First select (location ownership) returns empty
		mockSelect.mockReturnValueOnce({
			select: vi.fn(),
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([])
				})
			})
		});
		const event = makeEvent({ user: editorUser, params: { id: LOC_ID } });
		await expect(GET(event)).rejects.toMatchObject({ status: 404 });
	});

	it('returns assigned labels for owned location', async () => {
		// First call: ownership check
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([{ id: LOC_ID }])
				})
			})
		});
		// Second call: labels query
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				innerJoin: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([
						{ label: { id: LABEL_ID_1, name: 'North Region', color: '#3b82f6' } }
					])
				})
			})
		});

		const event = makeEvent({ user: editorUser, params: { id: LOC_ID } });
		const res = await GET(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data).toHaveLength(1);
		expect(json.data[0].name).toBe('North Region');
	});
});

// ── POST /api/locations/:id/labels ────────────────────────────────────────────

describe('POST /api/locations/:id/labels', () => {
	let POST: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ POST } = await import('../[id]/labels/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, params: { id: LOC_ID }, body: { labelIds: [LABEL_ID_1] } });
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser, params: { id: LOC_ID }, body: { labelIds: [LABEL_ID_1] } });
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when labelIds is empty', async () => {
		const event = makeEvent({ user: editorUser, params: { id: LOC_ID }, body: { labelIds: [] } });
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('assigns labels and returns updated list', async () => {
		// Ownership check
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([{ id: LOC_ID }])
				})
			})
		});
		// Valid labels check
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LABEL_ID_1 }])
			})
		});
		// Insert (upsert)
		mockInsert.mockReturnValueOnce({
			values: vi.fn().mockReturnValue({
				onConflictDoNothing: vi.fn().mockResolvedValue(undefined)
			})
		});
		// Final labels fetch
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				innerJoin: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([
						{ label: { id: LABEL_ID_1, name: 'North Region', color: '#3b82f6' } }
					])
				})
			})
		});

		const event = makeEvent({
			user: editorUser,
			params: { id: LOC_ID },
			body: { labelIds: [LABEL_ID_1] }
		});
		const res = await POST(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data).toHaveLength(1);
	});

	it('(EAS-175) writes audit log when labels are assigned', async () => {
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([{ id: LOC_ID }])
				})
			})
		});
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LABEL_ID_1 }])
			})
		});
		mockInsert.mockReturnValueOnce({
			values: vi.fn().mockReturnValue({
				onConflictDoNothing: vi.fn().mockResolvedValue(undefined)
			})
		});
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				innerJoin: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([
						{ label: { id: LABEL_ID_1, name: 'North Region', color: '#3b82f6' } }
					])
				})
			})
		});

		const event = makeEvent({
			user: editorUser,
			params: { id: LOC_ID },
			body: { labelIds: [LABEL_ID_1] }
		});
		await POST(event);
		expect(mockWriteAuditLog).toHaveBeenCalledOnce();
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: editorUser.accountId,
				userId: editorUser.id,
				action: 'update',
				entityType: 'location',
				entityId: LOC_ID
			})
		);
	});
});

// ── DELETE /api/locations/:id/labels ─────────────────────────────────────────

describe('DELETE /api/locations/:id/labels', () => {
	let DELETE: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ DELETE } = await import('../[id]/labels/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, params: { id: LOC_ID }, body: { labelIds: [LABEL_ID_1] } });
		await expect(DELETE(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser, params: { id: LOC_ID }, body: { labelIds: [LABEL_ID_1] } });
		await expect(DELETE(event)).rejects.toMatchObject({ status: 403 });
	});

	it('removes labels from location', async () => {
		// Ownership check
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([{ id: LOC_ID }])
				})
			})
		});
		mockDelete.mockReturnValueOnce({
			where: vi.fn().mockResolvedValue(undefined)
		});

		const event = makeEvent({
			user: editorUser,
			params: { id: LOC_ID },
			body: { labelIds: [LABEL_ID_1] }
		});
		const res = await DELETE(event);
		expect(res.status).toBe(200);
	});

	it('(EAS-175) writes audit log when labels are removed', async () => {
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([{ id: LOC_ID }])
				})
			})
		});
		mockDelete.mockReturnValueOnce({
			where: vi.fn().mockResolvedValue(undefined)
		});

		const event = makeEvent({
			user: editorUser,
			params: { id: LOC_ID },
			body: { labelIds: [LABEL_ID_1] }
		});
		await DELETE(event);
		expect(mockWriteAuditLog).toHaveBeenCalledOnce();
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: editorUser.accountId,
				userId: editorUser.id,
				action: 'update',
				entityType: 'location',
				entityId: LOC_ID
			})
		);
	});
});

// ── POST /api/locations/bulk-labels ──────────────────────────────────────────

describe('POST /api/locations/bulk-labels', () => {
	let POST: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ POST } = await import('../bulk-labels/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({
			user: null,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1] }
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({
			user: viewerUser,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1] }
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when locationIds is empty', async () => {
		const event = makeEvent({
			user: editorUser,
			body: { locationIds: [], labelIds: [LABEL_ID_1] }
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('assigns labels to multiple locations', async () => {
		// Owned locations
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LOC_ID }])
			})
		});
		// Valid labels
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LABEL_ID_1 }, { id: LABEL_ID_2 }])
			})
		});
		mockInsert.mockReturnValueOnce({
			values: vi.fn().mockReturnValue({
				onConflictDoNothing: vi.fn().mockResolvedValue(undefined)
			})
		});

		const event = makeEvent({
			user: editorUser,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1, LABEL_ID_2] }
		});
		const res = await POST(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data.assignedCount).toBe(2);
	});

	it('(EAS-175) writes one audit log entry per location when bulk-assigning', async () => {
		const LOC_ID_2 = 'a2b3c4d5-e6f7-4b8c-9d0e-f1a2b3c4d5e6';
		// Owned locations — returns 2
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LOC_ID }, { id: LOC_ID_2 }])
			})
		});
		// Valid labels — returns 1
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LABEL_ID_1 }])
			})
		});
		mockInsert.mockReturnValueOnce({
			values: vi.fn().mockReturnValue({
				onConflictDoNothing: vi.fn().mockResolvedValue(undefined)
			})
		});

		const event = makeEvent({
			user: editorUser,
			body: { locationIds: [LOC_ID, LOC_ID_2], labelIds: [LABEL_ID_1] }
		});
		await POST(event);
		// One audit entry per owned location
		expect(mockWriteAuditLog).toHaveBeenCalledTimes(2);
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ entityId: LOC_ID, action: 'update', entityType: 'location' })
		);
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ entityId: LOC_ID_2, action: 'update', entityType: 'location' })
		);
	});
});

// ── DELETE /api/locations/bulk-labels ────────────────────────────────────────

describe('DELETE /api/locations/bulk-labels', () => {
	let DELETE: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ DELETE } = await import('../bulk-labels/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({
			user: null,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1] }
		});
		await expect(DELETE(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({
			user: viewerUser,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1] }
		});
		await expect(DELETE(event)).rejects.toMatchObject({ status: 403 });
	});

	it('removes labels from multiple locations', async () => {
		// Owned locations
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LOC_ID }])
			})
		});
		mockDelete.mockReturnValueOnce({
			where: vi.fn().mockResolvedValue(undefined)
		});

		const event = makeEvent({
			user: editorUser,
			body: { locationIds: [LOC_ID], labelIds: [LABEL_ID_1] }
		});
		const res = await DELETE(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data.removed).toBe(true);
	});

	it('(EAS-175) writes one audit log entry per location when bulk-removing', async () => {
		const LOC_ID_2 = 'a2b3c4d5-e6f7-4b8c-9d0e-f1a2b3c4d5e6';
		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([{ id: LOC_ID }, { id: LOC_ID_2 }])
			})
		});
		mockDelete.mockReturnValueOnce({
			where: vi.fn().mockResolvedValue(undefined)
		});

		const event = makeEvent({
			user: editorUser,
			body: { locationIds: [LOC_ID, LOC_ID_2], labelIds: [LABEL_ID_1] }
		});
		await DELETE(event);
		expect(mockWriteAuditLog).toHaveBeenCalledTimes(2);
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ entityId: LOC_ID, action: 'update', entityType: 'location' })
		);
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ entityId: LOC_ID_2, action: 'update', entityType: 'location' })
		);
	});
});
