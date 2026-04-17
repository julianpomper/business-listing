/**
 * Tests: GET/PATCH /api/locations/[id]/protection (EAS-81)
 *
 * Verifies:
 * - 401 for unauthenticated requests
 * - 404 for location not owned by the authenticated account
 * - GET returns all platform listing protection settings
 * - PATCH validates pollingIntervalHours range (1–168)
 * - PATCH rejects non-numeric pollingIntervalHours
 * - PATCH requires platform field
 * - PATCH returns 404 when platform listing not found
 * - PATCH updates only provided fields
 * - PATCH schedules a poll job when protection is first enabled
 * - PATCH does NOT schedule a poll job when protection was already enabled
 * - PATCH does NOT schedule a poll job if no externalId or snapshot
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── Shared mock state ────────────────────────────────────────────────────────

const enqueuePollJobCalls: unknown[] = [];

function makeSelectChain(result: unknown[]) {
	const chain: Record<string, unknown> = {};
	for (const m of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset']) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(result).then(resolve);
	return chain;
}

function makeUpdateChain(returning: unknown[]) {
	const chain: Record<string, unknown> = {};
	chain['set'] = () => chain;
	chain['where'] = () => chain;
	chain['returning'] = () => ({
		then: (resolve: (v: unknown) => unknown) => Promise.resolve(returning).then(resolve)
	});
	return chain;
}

const mockSelect = vi.fn();
const mockUpdate = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: { select: mockSelect, update: mockUpdate }
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId' },
	platformListings: {
		id: 'id',
		platform: 'platform',
		locationId: 'locationId',
		protectionEnabled: 'protectionEnabled',
		autoRevertEnabled: 'autoRevertEnabled',
		pollingIntervalHours: 'pollingIntervalHours',
		lastPolledAt: 'lastPolledAt',
		syncStatus: 'syncStatus'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' })
}));

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueuePollJob: vi.fn((...args: unknown[]) => {
		enqueuePollJobCalls.push(args);
		return Promise.resolve();
	})
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const LOCATION_ID = 'aaaa0000-0000-0000-0000-000000000001';
const ACCOUNT_ID  = 'bbbb0000-0000-0000-0000-000000000002';
const LISTING_ID  = 'cccc0000-0000-0000-0000-000000000003';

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

const mockListing = {
	id: LISTING_ID,
	platform: 'google',
	locationId: LOCATION_ID,
	protectionEnabled: false,
	autoRevertEnabled: false,
	pollingIntervalHours: 24,
	lastPolledAt: null,
	syncStatus: 'synced',
	externalId: 'locations/12345',
	lastSyncedPayload: JSON.stringify({ name: 'Acme' }),
	updatedAt: new Date()
};

function makeEvent(opts: {
	user?: AuthUser | null;
	body?: unknown;
	params?: Record<string, string>;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL(`http://localhost/api/locations/${LOCATION_ID}/protection`),
		params: opts.params ?? { id: LOCATION_ID },
		request: {
			json: async () => opts.body ?? {}
		} as unknown as Request
	} as unknown as RequestEvent;
}

// ─── GET /api/locations/[id]/protection ───────────────────────────────────────

describe('GET /api/locations/[id]/protection', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		enqueuePollJobCalls.length = 0;
		vi.clearAllMocks();
		const mod = await import('../+server.js');
		GET = mod.GET;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(GET(makeEvent({ user: null }))).rejects.toMatchObject({ status: 401 });
	});

	it('returns 404 when location not found for this account', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([])); // location not found

		const res = await GET(makeEvent({ user: authedUser }));
		expect(res.status).toBe(404);
	});

	it('returns protection settings for all platform listings', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }])) // location found
			.mockReturnValueOnce(makeSelectChain([mockListing]));          // listings

		const res = await GET(makeEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json() as { listings: unknown[] };
		expect(body.listings).toHaveLength(1);
		const listing = body.listings[0] as Record<string, unknown>;
		expect(listing.platform).toBe('google');
		expect(listing.protectionEnabled).toBe(false);
		expect(listing.pollingIntervalHours).toBe(24);
	});

	it('returns empty listings array when no platform listings exist', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([]));

		const res = await GET(makeEvent({ user: authedUser }));
		expect(res.status).toBe(200);

		const body = await res.json() as { listings: unknown[] };
		expect(body.listings).toHaveLength(0);
	});
});

// ─── PATCH /api/locations/[id]/protection ─────────────────────────────────────

describe('PATCH /api/locations/[id]/protection', () => {
	let PATCH: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetModules();
		enqueuePollJobCalls.length = 0;
		vi.clearAllMocks();
		const mod = await import('../+server.js');
		PATCH = mod.PATCH;
	});

	it('returns 401 when unauthenticated', async () => {
		await expect(
			PATCH(makeEvent({ user: null, body: { platform: 'google' } }))
		).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 when user has viewer role', async () => {
		await expect(
			PATCH(makeEvent({ user: viewerUser, body: { platform: 'google', protectionEnabled: true } }))
		).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when platform is missing', async () => {
		const res = await PATCH(makeEvent({ user: authedUser, body: {} }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when pollingIntervalHours is below 1', async () => {
		const res = await PATCH(makeEvent({ user: authedUser, body: { platform: 'google', pollingIntervalHours: 0 } }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when pollingIntervalHours exceeds 168', async () => {
		const res = await PATCH(makeEvent({ user: authedUser, body: { platform: 'google', pollingIntervalHours: 169 } }));
		expect(res.status).toBe(400);
	});

	it('returns 400 when pollingIntervalHours is not a number', async () => {
		const res = await PATCH(makeEvent({ user: authedUser, body: { platform: 'google', pollingIntervalHours: 'daily' } }));
		expect(res.status).toBe(400);
	});

	it('returns 404 when location not found for this account', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([])); // location not owned

		const res = await PATCH(makeEvent({ user: authedUser, body: { platform: 'google', protectionEnabled: true } }));
		expect(res.status).toBe(404);
	});

	it('returns 404 when platform listing not found', async () => {
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }])) // location found
			.mockReturnValueOnce(makeSelectChain([]));                     // listing not found

		const res = await PATCH(makeEvent({ user: authedUser, body: { platform: 'google', protectionEnabled: true } }));
		expect(res.status).toBe(404);
	});

	it('updates protection settings and returns updated fields', async () => {
		const updatedListing = { ...mockListing, protectionEnabled: true };

		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([mockListing]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing]));

		const res = await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', protectionEnabled: true }
		}));
		expect(res.status).toBe(200);

		const body = await res.json() as Record<string, unknown>;
		expect(body.protectionEnabled).toBe(true);
		expect(body.platform).toBe('google');
	});

	it('schedules a poll job when protection is first enabled and listing has externalId and snapshot', async () => {
		const updatedListing = { ...mockListing, protectionEnabled: true };

		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ ...mockListing, protectionEnabled: false }]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing]));

		const { enqueuePollJob } = await import('$lib/server/queue/queues.js');

		await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', protectionEnabled: true }
		}));

		expect(enqueuePollJob).toHaveBeenCalledOnce();
		const callArgs = (enqueuePollJob as ReturnType<typeof vi.fn>).mock.calls[0];
		expect(callArgs[0]).toMatchObject({ platform: 'google', platformListingId: LISTING_ID });
		expect(callArgs[1]).toMatchObject({ delay: 60_000 });
	});

	it('does NOT schedule a poll job when protection was already enabled', async () => {
		const alreadyEnabled = { ...mockListing, protectionEnabled: true };
		const updatedListing = { ...alreadyEnabled, pollingIntervalHours: 12 };

		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([alreadyEnabled]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing]));

		const { enqueuePollJob } = await import('$lib/server/queue/queues.js');

		await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', pollingIntervalHours: 12 }
		}));

		expect(enqueuePollJob).not.toHaveBeenCalled();
	});

	it('does NOT schedule a poll job when listing has no externalId', async () => {
		const noExternalId = { ...mockListing, protectionEnabled: false, externalId: null };
		const updatedListing = { ...noExternalId, protectionEnabled: true };

		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([noExternalId]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing]));

		const { enqueuePollJob } = await import('$lib/server/queue/queues.js');

		await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', protectionEnabled: true }
		}));

		expect(enqueuePollJob).not.toHaveBeenCalled();
	});

	it('accepts pollingIntervalHours at boundary values 1 and 168', async () => {
		const updatedListing1 = { ...mockListing, pollingIntervalHours: 1 };
		const updatedListing168 = { ...mockListing, pollingIntervalHours: 168 };

		// Test lower boundary
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ ...mockListing, protectionEnabled: true }]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing1]));

		const res1 = await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', pollingIntervalHours: 1 }
		}));
		expect(res1.status).toBe(200);

		// Test upper boundary
		mockSelect
			.mockReturnValueOnce(makeSelectChain([{ id: LOCATION_ID }]))
			.mockReturnValueOnce(makeSelectChain([{ ...mockListing, protectionEnabled: true }]));
		mockUpdate.mockReturnValueOnce(makeUpdateChain([updatedListing168]));

		const res168 = await PATCH(makeEvent({
			user: authedUser,
			body: { platform: 'google', pollingIntervalHours: 168 }
		}));
		expect(res168.status).toBe(200);
	});
});
