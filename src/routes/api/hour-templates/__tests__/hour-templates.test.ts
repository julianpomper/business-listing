/**
 * Unit tests for /api/hour-templates (list, create, get, update, delete)
 * and /api/hour-templates/[id]/hours (add, list, update, remove)
 * and /api/hour-templates/[id]/apply/[locationId]
 *
 * DB is fully mocked — no real Postgres required.
 *
 * IMPORTANT: requireAuth / forbidden / notFound / parseBody all THROW Response
 * objects in SvelteKit. Use `.rejects.toMatchObject({ status: N })` for error
 * cases, and `await handler(event)` + `expect(res.status).toBe(N)` only for
 * success cases that return a normal JSON Response.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockDb = {
	select: vi.fn(),
	insert: vi.fn(),
	update: vi.fn(),
	delete: vi.fn(),
	transaction: vi.fn()
};

vi.mock('$lib/server/db.js', () => ({ db: mockDb }));

vi.mock('$lib/server/db/schema/index.js', () => ({
	hourTemplates: { id: 'id', accountId: 'accountId', name: 'name' },
	templateHours: {
		id: 'id',
		templateId: 'templateId',
		type: 'type',
		dayOfWeek: 'dayOfWeek',
		sortOrder: 'sortOrder'
	},
	openingHours: { id: 'id', locationId: 'locationId', type: 'type', dayOfWeek: 'dayOfWeek' },
	locations: { id: 'id', accountId: 'accountId' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	asc: (col: unknown) => ({ col, dir: 'asc' }),
	inArray: (col: unknown, vals: unknown) => ({ col, vals, op: 'inArray' })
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

const viewerUser: AuthUser = { ...editorUser, id: 'u2', role: 'viewer', email: 'v@example.com' };

const otherAccountUser: AuthUser = {
	...editorUser,
	id: 'u3',
	accountId: 'acc-2',
	email: 'other@example.com'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/api/hour-templates'),
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

// ── Chainable builder for mocked select ──────────────────────────────────────
// Always pass an array as `result`. For single-row selects with .limit(1),
// pass a one-element array: chainSelect([row]).
// The chain is also thenable so `await db.select().from(...).where(...)` (no
// .limit()) resolves to the array directly.

function chainSelect(result: unknown[]) {
	const chain: Record<string, unknown> = {
		from: () => chain,
		where: () => chain,
		orderBy: () => chain,
		limit: () => Promise.resolve(result),
		// Make awaitable without .limit()
		then: (resolve: (v: unknown[]) => void) => Promise.resolve(result).then(resolve)
	};
	return chain;
}

// ── GET /api/hour-templates ───────────────────────────────────────────────────

describe('GET /api/hour-templates', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 401 when unauthenticated', async () => {
		const { GET } = await import('../+server.js');
		await expect(GET(makeEvent({ user: null }))).rejects.toMatchObject({ status: 401 });
	});

	it('returns list of templates for authenticated user', async () => {
		const templates = [{ id: 't1', accountId: 'acc-1', name: 'Standard Week', description: null }];
		mockDb.select.mockReturnValue(chainSelect(templates));

		const { GET } = await import('../+server.js');
		const res = await GET(makeEvent({ user: editorUser }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toEqual(templates);
	});

	it('returns empty list when account has no templates', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { GET } = await import('../+server.js');
		const res = await GET(makeEvent({ user: editorUser }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toEqual([]);
	});
});

// ── POST /api/hour-templates ──────────────────────────────────────────────────

describe('POST /api/hour-templates', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 401 when unauthenticated', async () => {
		const { POST } = await import('../+server.js');
		await expect(
			POST(makeEvent({ user: null, body: { name: 'Test' } }))
		).rejects.toMatchObject({ status: 401 });
	});

	it('creates a template and returns 201', async () => {
		const created = { id: 't1', accountId: 'acc-1', name: 'Standard Week' };
		mockDb.insert.mockReturnValue({
			values: () => ({ returning: () => Promise.resolve([created]) })
		});

		const { POST } = await import('../+server.js');
		const res = await POST(makeEvent({ user: editorUser, body: { name: 'Standard Week' } }));
		expect(res.status).toBe(201);
		const body = await res.json();
		expect(body.data.name).toBe('Standard Week');
		expect(body.data.accountId).toBe('acc-1');
	});

	it('returns 400 when name is missing', async () => {
		const { POST } = await import('../+server.js');
		await expect(POST(makeEvent({ user: editorUser, body: {} }))).rejects.toMatchObject({
			status: 400
		});
	});

	it('returns 400 when name exceeds 255 characters', async () => {
		const { POST } = await import('../+server.js');
		await expect(
			POST(makeEvent({ user: editorUser, body: { name: 'A'.repeat(256) } }))
		).rejects.toMatchObject({ status: 400 });
	});
});

// ── GET /api/hour-templates/[id] ──────────────────────────────────────────────

describe('GET /api/hour-templates/[id]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { GET } = await import('../[id]/+server.js');
		await expect(
			GET(makeEvent({ user: editorUser, params: { id: 'nope' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 404 when template belongs to another account (cross-account isolation)', async () => {
		// Query filters by accountId — account B cannot see account A's templates
		mockDb.select.mockReturnValue(chainSelect([]));

		const { GET } = await import('../[id]/+server.js');
		await expect(
			GET(makeEvent({ user: otherAccountUser, params: { id: 't1' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns template with hours when found', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const hours = [{ id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 1 }];

		let callCount = 0;
		mockDb.select.mockImplementation(() => chainSelect(callCount++ === 0 ? [template] : hours));

		const { GET } = await import('../[id]/+server.js');
		const res = await GET(makeEvent({ user: editorUser, params: { id: 't1' } }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.name).toBe('Week');
		expect(Array.isArray(body.data.hours)).toBe(true);
		expect(body.data.hours).toHaveLength(1);
	});
});

// ── PATCH /api/hour-templates/[id] ───────────────────────────────────────────

describe('PATCH /api/hour-templates/[id]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 when viewer tries to update', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await expect(
			PATCH(makeEvent({ user: viewerUser, params: { id: 't1' }, body: { name: 'New' } }))
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when template not owned', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { PATCH } = await import('../[id]/+server.js');
		await expect(
			PATCH(makeEvent({ user: editorUser, params: { id: 'bad' }, body: { name: 'X' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 400 when no fields provided', async () => {
		const { PATCH } = await import('../[id]/+server.js');
		await expect(
			PATCH(makeEvent({ user: editorUser, params: { id: 't1' }, body: {} }))
		).rejects.toMatchObject({ status: 400 });
	});

	it('updates and returns 200 on success', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Old Name' };
		const updated = { ...template, name: 'New Name' };

		mockDb.select.mockReturnValue(chainSelect([template]));
		mockDb.update.mockReturnValue({
			set: () => ({
				where: () => ({ returning: () => Promise.resolve([updated]) })
			})
		});

		const { PATCH } = await import('../[id]/+server.js');
		const res = await PATCH(
			makeEvent({ user: editorUser, params: { id: 't1' }, body: { name: 'New Name' } })
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.name).toBe('New Name');
	});
});

// ── DELETE /api/hour-templates/[id] ──────────────────────────────────────────

describe('DELETE /api/hour-templates/[id]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 for viewer', async () => {
		const { DELETE } = await import('../[id]/+server.js');
		await expect(
			DELETE(makeEvent({ user: viewerUser, params: { id: 't1' } }))
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { DELETE } = await import('../[id]/+server.js');
		await expect(
			DELETE(makeEvent({ user: editorUser, params: { id: 'bad' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 204 on successful delete', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		mockDb.select.mockReturnValue(chainSelect([template]));
		mockDb.delete.mockReturnValue({ where: () => Promise.resolve() });

		const { DELETE } = await import('../[id]/+server.js');
		const res = await DELETE(makeEvent({ user: editorUser, params: { id: 't1' } }));
		expect(res.status).toBe(204);
	});
});

// ── GET /api/hour-templates/[id]/hours ───────────────────────────────────────

describe('GET /api/hour-templates/[id]/hours', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { GET } = await import('../[id]/hours/+server.js');
		await expect(
			GET(makeEvent({ user: editorUser, params: { id: 'bad' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns hours list for owned template', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const hours = [
			{ id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 1 },
			{ id: 'h2', templateId: 't1', type: 'regular', dayOfWeek: 2 }
		];

		let callCount = 0;
		mockDb.select.mockImplementation(() => chainSelect(callCount++ === 0 ? [template] : hours));

		const { GET } = await import('../[id]/hours/+server.js');
		const res = await GET(makeEvent({ user: editorUser, params: { id: 't1' } }));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toHaveLength(2);
	});
});

// ── POST /api/hour-templates/[id]/hours ──────────────────────────────────────

describe('POST /api/hour-templates/[id]/hours', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 for viewer', async () => {
		const { POST } = await import('../[id]/hours/+server.js');
		await expect(
			POST(
				makeEvent({
					user: viewerUser,
					params: { id: 't1' },
					body: { dayOfWeek: 1, openTime: '09:00', closeTime: '17:00' }
				})
			)
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { POST } = await import('../[id]/hours/+server.js');
		await expect(
			POST(
				makeEvent({
					user: editorUser,
					params: { id: 'bad' },
					body: { dayOfWeek: 1, openTime: '09:00', closeTime: '17:00' }
				})
			)
		).rejects.toMatchObject({ status: 404 });
	});

	it('adds a regular hour entry and returns 201', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const entry = { id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 1 };

		let selectCalls = 0;
		mockDb.select.mockImplementation(() => chainSelect(selectCalls++ === 0 ? [template] : []));
		mockDb.insert.mockReturnValue({
			values: () => ({ returning: () => Promise.resolve([entry]) })
		});
		mockDb.update.mockReturnValue({ set: () => ({ where: () => Promise.resolve() }) });

		const { POST } = await import('../[id]/hours/+server.js');
		const res = await POST(
			makeEvent({
				user: editorUser,
				params: { id: 't1' },
				body: { type: 'regular', dayOfWeek: 1, openTime: '09:00', closeTime: '17:00' }
			})
		);
		expect(res.status).toBe(201);
		const body = await res.json();
		expect(body.data.dayOfWeek).toBe(1);
	});

	it('rejects entry missing dayOfWeek for regular type', async () => {
		const { POST } = await import('../[id]/hours/+server.js');
		await expect(
			POST(
				makeEvent({
					user: editorUser,
					params: { id: 't1' },
					body: { type: 'regular', openTime: '09:00', closeTime: '17:00' }
				})
			)
		).rejects.toMatchObject({ status: 400 });
	});

	it('accepts a closed regular day (no open/close times required)', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const entry = { id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 0, isClosed: true };

		let selectCalls = 0;
		mockDb.select.mockImplementation(() => chainSelect(selectCalls++ === 0 ? [template] : []));
		mockDb.insert.mockReturnValue({
			values: () => ({ returning: () => Promise.resolve([entry]) })
		});
		mockDb.update.mockReturnValue({ set: () => ({ where: () => Promise.resolve() }) });

		const { POST } = await import('../[id]/hours/+server.js');
		const res = await POST(
			makeEvent({
				user: editorUser,
				params: { id: 't1' },
				body: { type: 'regular', dayOfWeek: 0, isClosed: true }
			})
		);
		expect(res.status).toBe(201);
	});
});

// ── PUT /api/hour-templates/[id]/hours/[hoursId] ─────────────────────────────

describe('PUT /api/hour-templates/[id]/hours/[hoursId]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 for viewer', async () => {
		const { PUT } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			PUT(
				makeEvent({
					user: viewerUser,
					params: { id: 't1', hoursId: 'h1' },
					body: { openTime: '10:00' }
				})
			)
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { PUT } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			PUT(
				makeEvent({
					user: editorUser,
					params: { id: 'bad', hoursId: 'h1' },
					body: { openTime: '10:00' }
				})
			)
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 404 when hour entry not found', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };

		let selectCalls = 0;
		mockDb.select.mockImplementation(() =>
			chainSelect(selectCalls++ === 0 ? [template] : [])
		);

		const { PUT } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			PUT(
				makeEvent({
					user: editorUser,
					params: { id: 't1', hoursId: 'bad-hours' },
					body: { openTime: '10:00' }
				})
			)
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 400 when no fields provided', async () => {
		const { PUT } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			PUT(makeEvent({ user: editorUser, params: { id: 't1', hoursId: 'h1' }, body: {} }))
		).rejects.toMatchObject({ status: 400 });
	});

	it('updates hour entry and returns 200', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const entry = { id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 1, openTime: '09:00' };
		const updated = { ...entry, openTime: '10:00' };

		let selectCalls = 0;
		mockDb.select.mockImplementation(() =>
			chainSelect(selectCalls++ === 0 ? [template] : [entry])
		);
		mockDb.update.mockReturnValue({
			set: () => ({
				where: () => ({ returning: () => Promise.resolve([updated]) })
			})
		});

		const { PUT } = await import('../[id]/hours/[hoursId]/+server.js');
		const res = await PUT(
			makeEvent({
				user: editorUser,
				params: { id: 't1', hoursId: 'h1' },
				body: { openTime: '10:00' }
			})
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.openTime).toBe('10:00');
	});
});

// ── DELETE /api/hour-templates/[id]/hours/[hoursId] ──────────────────────────

describe('DELETE /api/hour-templates/[id]/hours/[hoursId]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 for viewer', async () => {
		const { DELETE } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			DELETE(makeEvent({ user: viewerUser, params: { id: 't1', hoursId: 'h1' } }))
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when entry not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { DELETE } = await import('../[id]/hours/[hoursId]/+server.js');
		await expect(
			DELETE(makeEvent({ user: editorUser, params: { id: 't1', hoursId: 'bad' } }))
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 204 on successful delete', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Week' };
		const entry = { id: 'h1', templateId: 't1', type: 'regular', dayOfWeek: 1 };

		let selectCalls = 0;
		mockDb.select.mockImplementation(() =>
			chainSelect(selectCalls++ === 0 ? [template] : [entry])
		);
		mockDb.delete.mockReturnValue({ where: () => Promise.resolve() });
		mockDb.update.mockReturnValue({ set: () => ({ where: () => Promise.resolve() }) });

		const { DELETE } = await import('../[id]/hours/[hoursId]/+server.js');
		const res = await DELETE(
			makeEvent({ user: editorUser, params: { id: 't1', hoursId: 'h1' } })
		);
		expect(res.status).toBe(204);
	});
});

// ── POST /api/hour-templates/[id]/apply/[locationId] ─────────────────────────

describe('POST /api/hour-templates/[id]/apply/[locationId]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 for viewer', async () => {
		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		await expect(
			POST(
				makeEvent({
					user: viewerUser,
					params: { id: 't1', locationId: 'loc1' },
					body: { mode: 'replace' }
				})
			)
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 404 when template not found', async () => {
		mockDb.select.mockReturnValue(chainSelect([]));

		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		await expect(
			POST(
				makeEvent({
					user: editorUser,
					params: { id: 'nope', locationId: 'loc1' },
					body: { mode: 'replace' }
				})
			)
		).rejects.toMatchObject({ status: 404 });
	});

	it('returns 404 when location belongs to another account (cross-account isolation)', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Standard Week' };
		let selectCount = 0;
		// First call finds the template; second call (location) returns nothing
		mockDb.select.mockImplementation(() =>
			chainSelect(selectCount++ === 0 ? [template] : [])
		);

		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		await expect(
			POST(
				makeEvent({
					user: editorUser,
					params: { id: 't1', locationId: 'loc-other-account' },
					body: { mode: 'replace' }
				})
			)
		).rejects.toMatchObject({ status: 404 });
	});

	it('applies template in replace mode and returns updated hours with meta', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Standard Week' };
		const location = { id: 'loc1', accountId: 'acc-1' };
		const templateEntries = [
			{
				id: 'h1',
				templateId: 't1',
				type: 'regular',
				dayOfWeek: 1,
				openTime: '09:00',
				closeTime: '17:00',
				isClosed: false,
				is24Hours: false,
				specialDate: null,
				label: null,
				sortOrder: 0,
				createdAt: new Date(),
				updatedAt: new Date()
			}
		];
		const resultHours = [
			{
				id: 'oh1',
				locationId: 'loc1',
				type: 'regular',
				dayOfWeek: 1,
				openTime: '09:00',
				closeTime: '17:00'
			}
		];

		// select calls in order: template, location, templateEntries, resultHours
		let selectCount = 0;
		const selectResults = [[template], [location], templateEntries, resultHours];
		mockDb.select.mockImplementation(() =>
			chainSelect(selectResults[selectCount++] ?? [])
		);

		mockDb.transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) => {
			const txMock = {
				delete: () => ({ where: () => Promise.resolve() }),
				insert: () => ({ values: () => Promise.resolve() }),
				update: () => ({ set: () => ({ where: () => Promise.resolve() }) })
			};
			return fn(txMock as unknown as typeof mockDb);
		});

		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		const res = await POST(
			makeEvent({
				user: editorUser,
				params: { id: 't1', locationId: 'loc1' },
				body: { mode: 'replace' }
			})
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.mode).toBe('replace');
		expect(body.meta.appliedCount).toBe(1);
		expect(body.meta.templateName).toBe('Standard Week');
		expect(Array.isArray(body.data)).toBe(true);
	});

	it('applies template in merge mode and does NOT delete existing hours', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Standard Week' };
		const location = { id: 'loc1', accountId: 'acc-1' };
		const templateEntries = [
			{
				id: 'h1',
				templateId: 't1',
				type: 'regular',
				dayOfWeek: 1,
				openTime: '09:00',
				closeTime: '17:00',
				isClosed: false,
				is24Hours: false,
				specialDate: null,
				label: null,
				sortOrder: 0,
				createdAt: new Date(),
				updatedAt: new Date()
			}
		];
		const resultHours = [
			{ id: 'oh1', locationId: 'loc1', type: 'regular', dayOfWeek: 1 },
			{ id: 'oh2', locationId: 'loc1', type: 'regular', dayOfWeek: 2 }
		];

		let selectCount = 0;
		const selectResults = [[template], [location], templateEntries, resultHours];
		mockDb.select.mockImplementation(() =>
			chainSelect(selectResults[selectCount++] ?? [])
		);

		const txDeleteSpy = vi.fn(() => ({ where: () => Promise.resolve() }));
		mockDb.transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) => {
			const txMock = {
				delete: txDeleteSpy,
				insert: () => ({ values: () => Promise.resolve() }),
				update: () => ({ set: () => ({ where: () => Promise.resolve() }) })
			};
			return fn(txMock as unknown as typeof mockDb);
		});

		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		const res = await POST(
			makeEvent({
				user: editorUser,
				params: { id: 't1', locationId: 'loc1' },
				body: { mode: 'merge' }
			})
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.mode).toBe('merge');
		// merge mode must not delete existing hours
		expect(txDeleteSpy).not.toHaveBeenCalled();
	});

	it('does nothing when template has no hour entries', async () => {
		const template = { id: 't1', accountId: 'acc-1', name: 'Empty Template' };
		const location = { id: 'loc1', accountId: 'acc-1' };

		let selectCount = 0;
		const selectResults = [[template], [location], [], []];
		mockDb.select.mockImplementation(() =>
			chainSelect(selectResults[selectCount++] ?? [])
		);

		const txInsertSpy = vi.fn(() => ({ values: () => Promise.resolve() }));
		const txDeleteSpy = vi.fn(() => ({ where: () => Promise.resolve() }));
		mockDb.transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) => {
			const txMock = {
				delete: txDeleteSpy,
				insert: txInsertSpy,
				update: () => ({ set: () => ({ where: () => Promise.resolve() }) })
			};
			return fn(txMock as unknown as typeof mockDb);
		});

		const { POST } = await import('../[id]/apply/[locationId]/+server.js');
		const res = await POST(
			makeEvent({
				user: editorUser,
				params: { id: 't1', locationId: 'loc1' },
				body: { mode: 'replace' }
			})
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.appliedCount).toBe(0);
		// no entries → transaction should not delete or insert anything
		expect(txDeleteSpy).not.toHaveBeenCalled();
		expect(txInsertSpy).not.toHaveBeenCalled();
	});
});

// ── Zod schema validation ─────────────────────────────────────────────────────

describe('CreateTemplateHoursSchema validation', () => {
	it('accepts a valid regular hour entry', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			dayOfWeek: 1,
			openTime: '09:00',
			closeTime: '17:30'
		});
		expect(result.success).toBe(true);
	});

	it('rejects regular hours without dayOfWeek', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			openTime: '09:00',
			closeTime: '17:00'
		});
		expect(result.success).toBe(false);
	});

	it('accepts a closed day', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			dayOfWeek: 0,
			isClosed: true
		});
		expect(result.success).toBe(true);
	});

	it('accepts a 24-hour entry', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			dayOfWeek: 3,
			is24Hours: true
		});
		expect(result.success).toBe(true);
	});

	it('accepts a valid special/holiday date entry', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'holiday',
			specialDate: '2025-12-25',
			label: 'Christmas',
			isClosed: true
		});
		expect(result.success).toBe(true);
	});

	it('rejects invalid time format (single digit hour)', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			dayOfWeek: 1,
			openTime: '9:00',
			closeTime: '17:00'
		});
		expect(result.success).toBe(false);
	});

	it('rejects invalid date format', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'special',
			specialDate: '25-12-2025',
			isClosed: true
		});
		expect(result.success).toBe(false);
	});

	it('rejects dayOfWeek out of valid range (0–6)', async () => {
		const { CreateTemplateHoursSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateTemplateHoursSchema.safeParse({
			type: 'regular',
			dayOfWeek: 7,
			openTime: '09:00',
			closeTime: '17:00'
		});
		expect(result.success).toBe(false);
	});

	it('rejects name exceeding 255 chars in CreateHourTemplateSchema', async () => {
		const { CreateHourTemplateSchema } = await import('$lib/server/api/schemas.js');
		const result = CreateHourTemplateSchema.safeParse({ name: 'A'.repeat(256) });
		expect(result.success).toBe(false);
	});

	it('rejects unknown mode in ApplyTemplateSchema', async () => {
		const { ApplyTemplateSchema } = await import('$lib/server/api/schemas.js');
		const result = ApplyTemplateSchema.safeParse({ mode: 'overwrite' });
		expect(result.success).toBe(false);
	});

	it('accepts both valid modes in ApplyTemplateSchema', async () => {
		const { ApplyTemplateSchema } = await import('$lib/server/api/schemas.js');
		expect(ApplyTemplateSchema.safeParse({ mode: 'replace' }).success).toBe(true);
		expect(ApplyTemplateSchema.safeParse({ mode: 'merge' }).success).toBe(true);
	});
});
