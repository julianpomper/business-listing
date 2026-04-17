/**
 * Tests: GET /api/locations/[id]/change-events (EAS-81)
 *        PATCH /api/locations/[id]/change-events/[eventId]  (acknowledge)
 *        POST  /api/locations/[id]/change-events/[eventId]/revert
 *
 * Verifies:
 * - 401 for unauthenticated requests on all endpoints
 * - 404 for locations not owned by authenticated account
 * - GET filters by status, paginates, returns parsed fieldDiffs
 * - GET returns 400 for invalid status filter or pagination params
 * - PATCH (acknowledge) only accepts status "acknowledged"
 * - PATCH (acknowledge) returns 400 if event is not in "pending" state
 * - PATCH (acknowledge) returns 404 for cross-account or nonexistent event
 * - POST (revert) returns 404 for nonexistent event
 * - POST (revert) returns 400 if event already reverted or auto_reverted
 * - POST (revert) returns 400 if platform listing has no externalId
 * - POST (revert) enqueues a sync job and marks event as "reverted"
 * - Multi-tenant: cross-account events are inaccessible (404)
 * - Viewer role gets 403 on all mutation endpoints
 * - Rate limit: POST revert returns 429 when limit exceeded
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Shared mock helpers ──────────────────────────────────────────────────────

function makeSelectChain(result: unknown[]) {
	const chain: Record<string, unknown> = {};
	for (const m of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset']) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(result).then(resolve);
	return chain;
}

function makeUpdateChain() {
	const chain: Record<string, unknown> = {};
	chain['set'] = () => chain;
	chain['where'] = () => Promise.resolve([]);
	return chain;
}

function makeInsertChain(returning: unknown[]) {
	const chain: Record<string, unknown> = {
		values: () => chain,
		returning: () => ({
			then: (resolve: (v: unknown) => unknown) => Promise.resolve(returning).then(resolve)
		})
	};
	return chain;
}

const mockSelect = vi.fn();
const mockUpdate = vi.fn();
const mockInsert = vi.fn();
const mockEnqueueSyncJob = vi.fn().mockResolvedValue(undefined);
const mockCheckRateLimit = vi.fn().mockResolvedValue({ allowed: true, remaining: 4, resetInSecs: 60 });

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: mockCheckRateLimit
}));

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		update: mockUpdate,
		insert: mockInsert
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId' },
	listingChangeEvents: {
		id: 'id',
		locationId: 'locationId',
		platform: 'platform',
		fieldDiffs: 'fieldDiffs',
		snapshotBefore: 'snapshotBefore',
		snapshotAfter: 'snapshotAfter',
		status: 'status',
		revertedAt: 'revertedAt',
		revertedByUserId: 'revertedByUserId',
		notificationSentAt: 'notificationSentAt',
		detectedAt: 'detectedAt',
		createdAt: 'createdAt'
	},
	platformListings: {
		id: 'id',
		locationId: 'locationId',
		platform: 'platform',
		externalId: 'externalId'
	}
}));

vi.mock('$lib/server/db/schema/users.js', () => ({
	users: { id: 'id', name: 'name', email: 'email' }
}));

vi.mock('$lib/server/db/schema/sync_queue.js', () => ({
	syncQueue: { id: 'id', locationId: 'locationId', platform: 'platform', accountId: 'accountId', jobType: 'jobType', status: 'status' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	desc: (col: unknown) => ({ col, dir: 'desc' })
}));

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueueSyncJob: vi.fn().mockResolvedValue(undefined)
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const LOCATION_ID = 'aaaa0000-0000-0000-0000-000000000001';
const ACCOUNT_ID  = 'bbbb0000-0000-0000-0000-000000000002';
const EVENT_ID    = 'dddd0000-0000-0000-0000-000000000004';
const SQ_ID       = 'eeee0000-0000-0000-0000-000000000005';

const authedUser: AuthUser = {
	id: 'user-1',
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-1',
	email: 'admin@example.com',
	name: 'Admin',
	role: 'admin'
};

const viewerUser: AuthUser = {
	id: 'user-2',
	accountId: ACCOUNT_ID,
	keycloakId: 'kc-2',
	email: 'viewer@example.com',
	name: 'Viewer',
	role: 'viewer'
};

const mockChangeEvent = {
	id: EVENT_ID,
	locationId: LOCATION_ID,
	platform: 'google',
	fieldDiffs: JSON.stringify([{ field: 'name', before: 'Old', after: 'New' }]),
	snapshotBefore: JSON.stringify({ name: 'Old' }),
	snapshotAfter: JSON.stringify({ name: 'New' }),
	status: 'pending',
	revertedAt: null,
	revertedByUserId: null,
	notificationSentAt: null,
	detectedAt: new Date('2026-01-01'),
	createdAt: new Date('2026-01-01'),
	revertedByUserName: null
};

function makeGetEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	searchParams?: Record<string, string>;
}): RequestEvent {
	const url = new URL(`http://localhost/api/locations/${LOCATION_ID}/change-events`);
	for (const [k, v] of Object.entries(opts.searchParams ?? {})) {
		url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: opts.params ?? { id: LOCATION_ID },
		request: {} as unknown as Request
	} as unknown as RequestEvent;
}

function makePatchEvent(opts: {
	user?: AuthUser | null;
	body?: unknown;
	params?: Record<string, string>;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL(`http://localhost/api/locations/${LOCATION_ID}/change-events/${EVENT_ID}`),
		params: opts.params ?? { id: LOCATION_ID, eventId: EVENT_ID },
		request: {
			json: async () => opts.body ?? {}
		} as unknown as Request
	} as unknown as RequestEvent;
}

function makePostEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL(`http://localhost/api/locations/${LOCATION_ID}/change-events/${EVENT_ID}/revert`),
		params: opts.params ?? { id: LOCATION_ID, eventId: EVENT_ID },
		request: {} as unknown as Request
	} as unknown as RequestEvent;
}

// ─── GET /api/locations/[id]/change-events ────────────────────────────────────

describe('GET /api/locations/[id]/change-events', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		mockSelect.mockReset();
		const mod = await import('../+server.js');
		GET = mod.GET;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(GET(makeGetEvent({ user: null }))).rejects.toMatchObject({ status: 401 });
	});

	it('returns 404 when location is not owned by this account', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		const res = await GET(makeGetEvent({ user: authedUser }));
		expect(res.status).toBe(404);
	});

	it('returns 400 for invalid status filter', async () => {
		const res = await GET(makeGetEvent({ user: authedUser, searchParams: { status: 'invalid_status' } }));
		expect(res.status).toBe(400);
	});

	it('returns 400 for negative offset', async () => {
		const res = await GET(makeGetEvent({ user: authedUser, searchParams: { offset: '-1' } }));
		expect(res.status).toBe(400);
	});

	it('returns 400 for non-numeric limit', async () => {
		const res = await GET(makeGetEvent({ user: authedUser, searchParams: { limit: 'abc' } }));
		expect(res.status).toBe(400);
	});

	it('returns change events with parsed fieldDiffs', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([mockChangeEvent]));

		const res = await GET(makeGetEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json() as { events: unknown[]; limit: number; offset: number };
		expect(body.events).toHaveLength(1);
		expect(body.limit).toBe(50);
		expect(body.offset).toBe(0);

		const event = body.events[0] as Record<string, unknown>;
		expect(event.status).toBe('pending');
		// fieldDiffs should be parsed from JSON string to an array
		expect(Array.isArray(event.fieldDiffs)).toBe(true);
		const diffs = event.fieldDiffs as Array<{ field: string; before: unknown; after: unknown }>;
		expect(diffs[0].field).toBe('name');
	});

	it('caps limit at 200', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([]));

		const res = await GET(makeGetEvent({ user: authedUser, searchParams: { limit: '9999' } }));
		expect(res.status).toBe(200);

		const body = await res.json() as { limit: number };
		expect(body.limit).toBe(200);
	});

	it('accepts valid status filters', async () => {
		for (const status of ['pending', 'acknowledged', 'reverted', 'auto_reverted']) {
			mockSelect
				.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
				.mockReturnValueOnce(makeSelectChain([]));

			const res = await GET(makeGetEvent({ user: authedUser, searchParams: { status } }));
			expect(res.status).toBe(200);
		}
	});
});

// ─── PATCH /api/locations/[id]/change-events/[eventId] ───────────────────────

describe('PATCH /api/locations/[id]/change-events/[eventId] (acknowledge)', () => {
	let PATCH: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		const mod = await import('../[eventId]/+server.js');
		PATCH = mod.PATCH;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(
			PATCH(makePatchEvent({ user: null, body: { status: 'acknowledged' } }))
		).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 when user has viewer role', async () => {
		await expect(
			PATCH(makePatchEvent({ user: viewerUser, body: { status: 'acknowledged' } }))
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when status is missing', async () => {
		const res = await PATCH(makePatchEvent({ user: authedUser, body: {} }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when status is not "acknowledged"', async () => {
		const res = await PATCH(makePatchEvent({ user: authedUser, body: { status: 'reverted' } }));
		expect(res.status).toBe(400);
	});

	it('returns 404 when location is not owned by this account', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));

		const res = await PATCH(makePatchEvent({ user: authedUser, body: { status: 'acknowledged' } }));
		expect(res.status).toBe(404);
	});

	it('returns 404 when change event is not found for this location', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([])); // event not found

		const res = await PATCH(makePatchEvent({ user: authedUser, body: { status: 'acknowledged' } }));
		expect(res.status).toBe(404);
	});

	it('returns 400 when event is not in "pending" state', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ id: EVENT_ID, status: 'acknowledged' }]));

		const res = await PATCH(makePatchEvent({ user: authedUser, body: { status: 'acknowledged' } }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when event is already auto_reverted', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ id: EVENT_ID, status: 'auto_reverted' }]));

		const res = await PATCH(makePatchEvent({ user: authedUser, body: { status: 'acknowledged' } }));
		expect(res.status).toBe(400);
	});

	it('acknowledges a pending event successfully', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ id: EVENT_ID, status: 'pending' }]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain());

		const res = await PATCH(makePatchEvent({
			user: authedUser,
			body: { status: 'acknowledged' }
		}));
		expect(res.status).toBe(200);
		const body = await res.json() as { ok: boolean };
		expect(body.ok).toBe(true);
	});
});

// ─── POST /api/locations/[id]/change-events/[eventId]/revert ─────────────────

describe('POST /api/locations/[id]/change-events/[eventId]/revert', () => {
	let POST: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		vi.clearAllMocks();
		mockInsert.mockReset();
		mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 4, resetInSecs: 60 });
		const mod = await import('../[eventId]/revert/+server.js');
		POST = mod.POST;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(POST(makePostEvent({ user: null }))).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 when user has viewer role', async () => {
		await expect(POST(makePostEvent({ user: viewerUser }))).rejects.toMatchObject({ status: 403 });
	});

	it('returns 429 when rate limit is exceeded', async () => {
		mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetInSecs: 45 });

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(429);
		expect(res.headers.get('Retry-After')).toBe('45');
		expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
	});

	it('returns 404 when location is not owned by this account', async () => {
		mockSelect.mockReturnValueOnce(makeSelectChain([]));
		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(404);
	});

	it('returns 404 when change event is not found', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([])); // event not found

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(404);
	});

	it('returns 400 when event is already reverted', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ ...mockChangeEvent, status: 'reverted' }]));

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when event is already auto_reverted', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ ...mockChangeEvent, status: 'auto_reverted' }]));

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when platform listing has no externalId', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([mockChangeEvent]))
			.mockReturnValueOnce(makeSelectChain([{ id: 'listing-1', externalId: null }])); // no externalId

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when platform listing is not found', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([mockChangeEvent]))
			.mockReturnValueOnce(makeSelectChain([])); // no listing

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(400);
	});

	it('enqueues a sync job and marks event as reverted', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([mockChangeEvent]))
			.mockReturnValueOnce(makeSelectChain([{ id: 'listing-1', externalId: 'locations/12345' }]));

		mockInsert.mockReturnValue(makeInsertChain([{ id: SQ_ID }]));
		mockUpdate.mockReturnValue(makeUpdateChain());

		const { enqueueSyncJob } = await import('$lib/server/queue/queues.js');

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json() as { ok: boolean; syncQueueId: string };
		expect(body.ok).toBe(true);
		expect(body.syncQueueId).toBe(SQ_ID);

		expect(enqueueSyncJob).toHaveBeenCalledOnce();
		const callArgs = (enqueueSyncJob as ReturnType<typeof vi.fn>).mock.calls[0];
		expect(callArgs[0]).toBe('full_sync');
		expect(callArgs[1]).toMatchObject({ locationId: LOCATION_ID, platform: 'google' });
	});

	it('allows reverting an acknowledged event', async () => {
		const acknowledgedEvent = { ...mockChangeEvent, status: 'acknowledged' };

		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID, accountId: ACCOUNT_ID }]))
			.mockReturnValueOnce(makeSelectChain([acknowledgedEvent]))
			.mockReturnValueOnce(makeSelectChain([{ id: 'listing-1', externalId: 'locations/12345' }]));

		mockInsert.mockReturnValue(makeInsertChain([{ id: SQ_ID }]));
		mockUpdate.mockReturnValue(makeUpdateChain());

		const res = await POST(makePostEvent({ user: authedUser }));
		expect(res.status).toBe(200);
	});
});
