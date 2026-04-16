/**
 * Unit tests for POST /api/locations/[id]/media/[mediaId]/sync (EAS-53).
 *
 * All DB and queue calls are mocked — no real infrastructure required.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert
	}
}));

// ─── Schema mock ──────────────────────────────────────────────────────────────

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'account_id' },
	media: { id: 'id', locationId: 'location_id', accountId: 'account_id', status: 'status' },
	platformListings: { id: 'id', locationId: 'location_id', platform: 'platform' },
	syncQueue: { id: 'id', locationId: 'location_id', platform: 'platform', jobType: 'job_type', status: 'status', priority: 'priority' }
}));

// ─── Queue mock ───────────────────────────────────────────────────────────────

const mockEnqueueSyncJob = vi.fn();

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueueSyncJob: (...args: unknown[]) => mockEnqueueSyncJob(...args)
}));

// ─── Auth mock ────────────────────────────────────────────────────────────────

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: (event: RequestEvent) => (event as unknown as { locals: { user: AuthUser } }).locals.user,
	requireApiKeyScope: vi.fn() // no-op in tests
}));

const mockCheckRateLimit = vi.fn().mockResolvedValue({ allowed: true, remaining: 10, resetInSecs: 3600 });

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args)
}));

// ─── drizzle-orm stubs ────────────────────────────────────────────────────────

vi.mock('drizzle-orm', () => ({
	eq: (a: unknown, b: unknown) => ({ type: 'eq', a, b }),
	and: (...args: unknown[]) => ({ type: 'and', args })
}));

// ─── Helpers ──────────────────────────────────────────────────────────────────

const adminUser: AuthUser = {
	id: 'u1',
	accountId: 'acct-1',
	keycloakId: 'kc-1',
	email: 'admin@example.com',
	name: 'Admin',
	role: 'admin'
};

const viewerUser: AuthUser = { ...adminUser, id: 'u2', role: 'viewer', email: 'viewer@example.com' };

function makeEvent(params: Record<string, string>, user: AuthUser = adminUser): RequestEvent {
	return {
		params,
		locals: { user },
		url: new URL('http://localhost'),
		request: {}
	} as unknown as RequestEvent;
}

function locationChain(found: boolean) {
	const data = found ? [{ id: 'loc-1' }] : [];
	return {
		from: () => ({
			where: () => ({
				then: undefined,
				limit: async () => data
			})
		})
	};
}

function mediaChain(found: boolean) {
	const data = found ? [{ id: 'm-1', status: 'ready' }] : [];
	return {
		from: () => ({
			where: () => ({
				then: undefined,
				limit: async () => data
			})
		})
	};
}

function platformListingsChain(listings: unknown[]) {
	return {
		from: () => ({
			where: async () => listings
		})
	};
}

function insertChain(row: unknown) {
	return {
		values: () => ({
			returning: async () => [row]
		})
	};
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('POST /api/locations/[id]/media/[mediaId]/sync', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 10, resetInSecs: 3600 });
	});
	afterEach(() => vi.clearAllMocks());

	it('returns 429 when rate limit is exceeded', async () => {
		mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0, resetInSecs: 3599 });

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(429);
	});

	it('returns 403 when viewer tries to sync', async () => {
		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' }, viewerUser);

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 404 when location does not belong to account', async () => {
		mockSelect.mockReturnValueOnce(locationChain(false));

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-other', mediaId: 'm-1' });

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 404 when media item does not exist', async () => {
		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(mediaChain(false));

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'missing' });

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 202 with empty queued array when no platform listings exist', async () => {
		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(mediaChain(true))
			.mockReturnValueOnce(platformListingsChain([]));

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });

		const res = await POST(event);
		const body = await res.json();

		expect(res.status).toBe(202);
		expect(body.data.queued).toEqual([]);
		expect(mockEnqueueSyncJob).not.toHaveBeenCalled();
	});

	it('enqueues photo_upload job for each platform listing and returns 202', async () => {
		const fakeListing1 = { id: 'pl-1', platform: 'google' };
		const fakeListing2 = { id: 'pl-2', platform: 'facebook' };
		const fakeSyncRow1 = { id: 'sq-1' };
		const fakeSyncRow2 = { id: 'sq-2' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(mediaChain(true))
			.mockReturnValueOnce(platformListingsChain([fakeListing1, fakeListing2]));

		mockInsert
			.mockReturnValueOnce(insertChain(fakeSyncRow1))
			.mockReturnValueOnce(insertChain(fakeSyncRow2));

		mockEnqueueSyncJob.mockResolvedValue('job-id');

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });

		const res = await POST(event);
		const body = await res.json();

		expect(res.status).toBe(202);
		expect(body.data.queued).toContain('google');
		expect(body.data.queued).toContain('facebook');
		expect(mockEnqueueSyncJob).toHaveBeenCalledTimes(2);
		expect(mockEnqueueSyncJob).toHaveBeenCalledWith('photo_upload', expect.objectContaining({
			platform: 'google',
			syncQueueId: 'sq-1',
			meta: { mediaId: 'm-1' }
		}));
		expect(mockEnqueueSyncJob).toHaveBeenCalledWith('photo_upload', expect.objectContaining({
			platform: 'facebook',
			syncQueueId: 'sq-2',
			meta: { mediaId: 'm-1' }
		}));
	});

	it('includes locationId in every enqueued job', async () => {
		const fakeListing = { id: 'pl-1', platform: 'google' };
		const fakeSyncRow = { id: 'sq-1' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(mediaChain(true))
			.mockReturnValueOnce(platformListingsChain([fakeListing]));

		mockInsert.mockReturnValueOnce(insertChain(fakeSyncRow));
		mockEnqueueSyncJob.mockResolvedValue('job-id');

		const { POST } = await import('../[mediaId]/sync/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });

		await POST(event);

		expect(mockEnqueueSyncJob).toHaveBeenCalledWith('photo_upload', expect.objectContaining({
			locationId: 'loc-1'
		}));
	});
});
