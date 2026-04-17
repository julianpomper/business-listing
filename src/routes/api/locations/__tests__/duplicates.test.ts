/**
 * Unit tests for the duplicates API routes.
 * GET  /api/locations/[id]/duplicates
 * POST /api/locations/[id]/duplicates
 * PATCH /api/locations/[id]/duplicates/[duplicateId]
 *
 * DB and queue are mocked — no real Postgres or Valkey required.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId' },
	duplicateListings: {
		id: 'id',
		locationId: 'locationId',
		accountId: 'accountId',
		status: 'status',
		updatedAt: 'updatedAt',
		resolvedAt: 'resolvedAt'
	},
	auditLogs: {}
}));

vi.mock('$lib/server/audit.js', () => ({
	writeAuditLog: vi.fn(),
	requestContext: vi.fn().mockReturnValue({ ipAddress: null, userAgent: null })
}));

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetInSecs: 3600 })
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	inArray: (col: unknown, vals: unknown) => ({ col, vals, op: 'inArray' }),
	desc: (col: unknown) => ({ col, dir: 'desc' })
}));

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueueDuplicateScan: vi.fn().mockResolvedValue('job-123'),
	enqueueDuplicateSuppression: vi.fn().mockResolvedValue('job-456')
}));

// ── Auth mock ─────────────────────────────────────────────────────────────────

const testUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'test@example.com',
	name: 'Test',
	role: 'editor'
};

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: vi.fn().mockReturnValue(testUser)
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function mockEvent(opts: {
	params?: Record<string, string>;
	url?: string;
	method?: string;
	body?: unknown;
}): RequestEvent {
	return {
		params: opts.params ?? { id: 'loc-1' },
		request: {
			url: opts.url ?? 'http://localhost/api/locations/loc-1/duplicates',
			headers: { get: (h: string) => (h === 'content-type' ? 'application/json' : null) },
			method: opts.method ?? 'GET',
			json: vi.fn().mockResolvedValue(opts.body ?? {})
		} as unknown as Request,
		locals: {}
	} as unknown as RequestEvent;
}

function chainableQuery(rows: unknown[]) {
	const chain = {
		from: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		limit: vi.fn().mockResolvedValue(rows),
		set: vi.fn().mockReturnThis(),
		then: undefined as unknown
	};
	// Make it thenable so `await db.select()...` works
	(chain as unknown as { then: unknown }).then = undefined;
	return chain;
}

// ── Tests: GET duplicates ─────────────────────────────────────────────────────

describe('GET /api/locations/[id]/duplicates', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 404 if location not found', async () => {
		// select().from().where().limit() → [] for location lookup
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockReturnValue({
						limit: vi.fn().mockResolvedValue([]) // location not found
					})
				})
			});

		const { GET } = await import('../[id]/duplicates/+server.js');
		const event = mockEvent({ params: { id: 'loc-1' } });

		await expect(GET(event)).rejects.toThrow();
	});

	it('returns duplicates when location exists', async () => {
		const fakeLocation = { id: 'loc-1', accountId: 'acc-1', name: 'Test' };
		const fakeDups = [
			{ id: 'dup-1', locationId: 'loc-1', status: 'detected', platform: 'google' }
		];

		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockReturnValue({
						limit: vi.fn().mockResolvedValue([fakeLocation])
					})
				})
			})
			.mockReturnValueOnce({
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockReturnValue({
						orderBy: vi.fn().mockResolvedValue(fakeDups)
					})
				})
			});

		const { GET } = await import('../[id]/duplicates/+server.js');
		const event = mockEvent({ params: { id: 'loc-1' } });
		const response = await GET(event);
		const body = await response.json();

		expect(body.data).toHaveLength(1);
		expect(body.data[0].id).toBe('dup-1');
	});
});

// ── Tests: POST (trigger scan) ────────────────────────────────────────────────

describe('POST /api/locations/[id]/duplicates', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 202 and jobId on success', async () => {
		const fakeLocation = { id: 'loc-1', accountId: 'acc-1', name: 'Test' };

		mockSelect.mockReturnValueOnce({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([fakeLocation])
				})
			})
		});

		const { POST } = await import('../[id]/duplicates/+server.js');
		const event = mockEvent({ params: { id: 'loc-1' }, method: 'POST' });
		const response = await POST(event);

		expect(response.status).toBe(202);
		const body = await response.json();
		expect(body.data.jobId).toBe('job-123');
	});
});
