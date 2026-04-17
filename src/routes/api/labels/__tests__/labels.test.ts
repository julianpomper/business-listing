/**
 * Unit tests for:
 *   GET  /api/labels
 *   POST /api/labels
 *   PATCH  /api/labels/:id
 *   DELETE /api/labels/:id
 *
 * EAS-175: audit log calls verified for POST, PATCH, DELETE.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate,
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
	locationLabels: {
		id: 'id',
		accountId: 'accountId',
		name: 'name',
		color: 'color',
		description: 'description'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	asc: (col: unknown) => ({ col, dir: 'asc' }),
	count: () => ({ fn: 'count' })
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

const viewerUser: AuthUser = {
	...editorUser,
	id: 'u2',
	role: 'viewer',
	email: 'viewer@example.com'
};

const LABEL_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/api/labels'),
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

// ── GET /api/labels ──────────────────────────────────────────────────────────

describe('GET /api/labels', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ GET } = await import('../+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null });
		await expect(GET(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns empty array when no labels', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					orderBy: vi.fn().mockResolvedValue([])
				})
			})
		});
		const event = makeEvent({ user: editorUser });
		const res = await GET(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data).toEqual([]);
	});

	it('returns labels for account', async () => {
		const rows = [
			{ id: LABEL_ID, accountId: 'acc-1', name: 'North Region', color: '#3b82f6', description: null }
		];
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					orderBy: vi.fn().mockResolvedValue(rows)
				})
			})
		});
		const event = makeEvent({ user: editorUser });
		const res = await GET(event);
		const json = await res.json();
		expect(json.data).toHaveLength(1);
		expect(json.data[0].name).toBe('North Region');
	});
});

// ── POST /api/labels ─────────────────────────────────────────────────────────

describe('POST /api/labels', () => {
	let POST: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ POST } = await import('../+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, body: { name: 'Test' } });
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser, body: { name: 'Test' } });
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when name is empty', async () => {
		const event = makeEvent({ user: editorUser, body: { name: '' } });
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when color format is invalid', async () => {
		const event = makeEvent({
			user: editorUser,
			body: { name: 'Test', color: 'red' }
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('creates a label and returns 201', async () => {
		const created = { id: LABEL_ID, accountId: 'acc-1', name: 'North Region', color: '#3b82f6', description: null };
		mockInsert.mockReturnValue({
			values: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([created])
			})
		});
		const event = makeEvent({
			user: editorUser,
			body: { name: 'North Region', color: '#3b82f6' }
		});
		const res = await POST(event);
		expect(res.status).toBe(201);
		const json = await res.json();
		expect(json.data.name).toBe('North Region');
	});

	it('returns 409 on duplicate name for same account', async () => {
		mockInsert.mockReturnValue({
			values: vi.fn().mockReturnValue({
				returning: vi.fn().mockRejectedValue(
					new Error('duplicate key value violates unique constraint "uq_location_labels_account_name"')
				)
			})
		});
		const event = makeEvent({ user: editorUser, body: { name: 'North Region' } });
		await expect(POST(event)).rejects.toMatchObject({ status: 409 });
	});

	it('(EAS-175) writes audit log on successful create', async () => {
		const created = { id: LABEL_ID, accountId: 'acc-1', name: 'Audit Label', color: '#3b82f6', description: null };
		mockInsert.mockReturnValue({
			values: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([created])
			})
		});
		const event = makeEvent({
			user: editorUser,
			body: { name: 'Audit Label', color: '#3b82f6' }
		});
		await POST(event);
		expect(mockWriteAuditLog).toHaveBeenCalledOnce();
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: editorUser.accountId,
				userId: editorUser.id,
				action: 'create',
				entityType: 'label',
				entityId: LABEL_ID
			})
		);
	});
});

// ── PATCH /api/labels/:id ─────────────────────────────────────────────────────

describe('PATCH /api/labels/:id', () => {
	let PATCH: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ PATCH } = await import('../[id]/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, params: { id: LABEL_ID }, body: { name: 'New Name' } });
		await expect(PATCH(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser, params: { id: LABEL_ID }, body: { name: 'New Name' } });
		await expect(PATCH(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when body is empty', async () => {
		const event = makeEvent({ user: editorUser, params: { id: LABEL_ID }, body: {} });
		await expect(PATCH(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 404 when label not found', async () => {
		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					returning: vi.fn().mockResolvedValue([])
				})
			})
		});
		const event = makeEvent({
			user: editorUser,
			params: { id: LABEL_ID },
			body: { name: 'Renamed' }
		});
		await expect(PATCH(event)).rejects.toMatchObject({ status: 404 });
	});

	it('renames a label successfully', async () => {
		const updated = { id: LABEL_ID, accountId: 'acc-1', name: 'Renamed', color: null, description: null };
		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					returning: vi.fn().mockResolvedValue([updated])
				})
			})
		});
		const event = makeEvent({
			user: editorUser,
			params: { id: LABEL_ID },
			body: { name: 'Renamed' }
		});
		const res = await PATCH(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data.name).toBe('Renamed');
	});

	it('(EAS-175) writes audit log on successful rename', async () => {
		const updated = { id: LABEL_ID, accountId: 'acc-1', name: 'Renamed', color: null, description: null };
		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					returning: vi.fn().mockResolvedValue([updated])
				})
			})
		});
		const event = makeEvent({
			user: editorUser,
			params: { id: LABEL_ID },
			body: { name: 'Renamed' }
		});
		await PATCH(event);
		expect(mockWriteAuditLog).toHaveBeenCalledOnce();
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: editorUser.accountId,
				userId: editorUser.id,
				action: 'update',
				entityType: 'label',
				entityId: LABEL_ID
			})
		);
	});
});

// ── DELETE /api/labels/:id ────────────────────────────────────────────────────

describe('DELETE /api/labels/:id', () => {
	let DELETE: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ DELETE } = await import('../[id]/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, params: { id: LABEL_ID } });
		await expect(DELETE(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 for viewer role', async () => {
		const event = makeEvent({ user: viewerUser, params: { id: LABEL_ID } });
		await expect(DELETE(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when label not found', async () => {
		mockDelete.mockReturnValue({
			where: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([])
			})
		});
		const event = makeEvent({ user: editorUser, params: { id: LABEL_ID } });
		await expect(DELETE(event)).rejects.toMatchObject({ status: 404 });
	});

	it('deletes a label successfully', async () => {
		mockDelete.mockReturnValue({
			where: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([{ id: LABEL_ID }])
			})
		});
		const event = makeEvent({ user: editorUser, params: { id: LABEL_ID } });
		const res = await DELETE(event);
		expect(res.status).toBe(200);
		const json = await res.json();
		expect(json.data.id).toBe(LABEL_ID);
	});

	it('(EAS-175) writes audit log on successful delete', async () => {
		mockDelete.mockReturnValue({
			where: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([{ id: LABEL_ID }])
			})
		});
		const event = makeEvent({ user: editorUser, params: { id: LABEL_ID } });
		await DELETE(event);
		expect(mockWriteAuditLog).toHaveBeenCalledOnce();
		expect(mockWriteAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: editorUser.accountId,
				userId: editorUser.id,
				action: 'delete',
				entityType: 'label',
				entityId: LABEL_ID
			})
		);
	});
});
