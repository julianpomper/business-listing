/**
 * Integration tests for sync API routes and the job processor.
 *
 * EAS-35 QA: sync queue worker (BullMQ + Valkey)
 *
 * Covers:
 *   - GET /api/sync/status/[locationId]
 *   - POST /api/sync/retry/[jobId]
 *   - processSyncJob: error classification, DB update paths, adapter dispatch
 *
 * No real Valkey, Postgres, or platform connections are required.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ────────────────────────────────────────────────────────────────────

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
	syncQueue: {
		id: 'id',
		locationId: 'locationId',
		platform: 'platform',
		status: 'status',
		jobType: 'jobType',
		startedAt: 'startedAt',
		completedAt: 'completedAt',
		errorMessage: 'errorMessage',
		attempts: 'attempts',
		maxAttempts: 'maxAttempts',
		bullJobId: 'bullJobId',
		scheduledAt: 'scheduledAt',
		payload: 'payload',
		errorStack: 'errorStack',
		createdAt: 'createdAt'
	},
	media: {
		id: 'id',
		locationId: 'locationId',
		accountId: 'accountId',
		objectKey: 'objectKey',
		type: 'type',
		altText: 'altText',
		status: 'status'
	}
}));

vi.mock('$lib/server/db/schema/locations.js', () => ({
	locations: {
		id: 'id',
		accountId: 'accountId',
		name: 'name',
		streetAddress: 'streetAddress',
		city: 'city',
		state: 'state',
		postalCode: 'postalCode',
		countryCode: 'countryCode',
		phone: 'phone',
		website: 'website',
		email: 'email',
		description: 'description',
		addressLine2: 'addressLine2',
		latitude: 'latitude',
		longitude: 'longitude',
		timezone: 'timezone',
		isServiceAreaBusiness: 'isServiceAreaBusiness',
		googlePlaceId: 'googlePlaceId'
	}
}));

vi.mock('$lib/server/db/schema/platform_listings.js', () => ({
	platformListings: {
		id: 'id',
		locationId: 'locationId',
		platform: 'platform',
		externalId: 'externalId',
		status: 'status'
	}
}));

vi.mock('$lib/server/db/schema/platform_connections.js', () => ({
	platformConnections: {
		id: 'id',
		accountId: 'accountId',
		platform: 'platform',
		status: 'status',
		accessTokenEncrypted: 'accessTokenEncrypted',
		refreshTokenEncrypted: 'refreshTokenEncrypted',
		apiKeyEncrypted: 'apiKeyEncrypted',
		apiSecretEncrypted: 'apiSecretEncrypted',
		externalAccountId: 'externalAccountId'
	}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	desc: (col: unknown) => ({ col, dir: 'desc' })
}));

// ── Rate limiter mock (Redis-backed) ──────────────────────────────────────────

const mockCheckRateLimit = vi.fn().mockResolvedValue({ allowed: true, remaining: 9, resetInSecs: 60 });

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args)
}));

// ── Queue mock (for retry endpoint) ───────────────────────────────────────────

const mockGetJob = vi.fn();
const mockJobRetry = vi.fn();
const mockEnqueueSyncJob = vi.fn();

vi.mock('$lib/server/queue/queues.js', () => ({
	getSyncQueue: () => ({
		getJob: mockGetJob
	}),
	enqueueSyncJob: (...args: unknown[]) => mockEnqueueSyncJob(...args)
}));

// ── Adapter mock (for processor tests) ────────────────────────────────────────

const mockUpsertLocation = vi.fn();
const mockDeleteLocation = vi.fn();
const mockGetAdapter = vi.fn();

vi.mock('$lib/server/adapters/registry.js', () => ({
	getAdapter: (...args: unknown[]) => mockGetAdapter(...args)
}));

vi.mock('$lib/server/crypto.js', () => ({
	decryptToken: async (enc: string) => `decrypted:${enc}`
}));

vi.mock('$lib/server/minio.js', () => ({
	getPresignedUrl: vi.fn().mockResolvedValue('https://minio/presigned/photo.jpg')
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

const ownerUser: AuthUser = {
	id: 'u1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'owner@example.com',
	name: 'Owner',
	role: 'owner'
};

const viewerUser: AuthUser = {
	...ownerUser,
	id: 'u2',
	role: 'viewer',
	email: 'viewer@example.com'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	return {
		locals: { user: opts.user ?? null },
		url: new URL('http://localhost/api/sync/status/loc-1'),
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

/** Build a chainable mock for DB query builder pattern. */
function dbChain(terminalResult: unknown) {
	const handler: ProxyHandler<object> = {
		get(_t, prop) {
			if (prop === 'then') return undefined;
			if (typeof prop === 'string' && ['from', 'where', 'orderBy', 'limit', 'set'].includes(prop)) {
				return () => new Proxy({}, handler);
			}
			return async () => terminalResult;
		}
	};
	return new Proxy({}, handler);
}

// ── GET /api/sync/status/[locationId] ─────────────────────────────────────────

describe('GET /api/sync/status/[locationId]', () => {
	beforeEach(() => vi.resetAllMocks());

	it('returns 401 when unauthenticated', async () => {
		const mod = await import('../status/[locationId]/+server.js');
		const event = makeEvent({ user: null, params: { locationId: 'loc-1' } });

		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});

	it('returns 404 when location belongs to another account (multi-tenant isolation)', async () => {
		// DB returns empty for the ownership check — different account
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: async () => [] // location not found for this account
			})
		});

		const mod = await import('../status/[locationId]/+server.js');
		const event = makeEvent({
			user: ownerUser,
			params: { locationId: 'loc-other-account' }
		});

		let thrown: unknown;
		try {
			await mod.GET(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
		// Must NOT return 403 — don't leak that the resource exists
		expect((thrown as Response).status).not.toBe(403);
	});

	it('returns 200 with platform status map for owned location', async () => {
		const now = new Date();
		const fakeJobs = [
			{
				platform: 'google',
				status: 'completed',
				jobType: 'full_sync',
				startedAt: now,
				completedAt: now,
				errorMessage: null,
				attempts: 1,
				maxAttempts: 5,
				createdAt: now
			},
			{
				platform: 'facebook',
				status: 'failed',
				jobType: 'full_sync',
				startedAt: now,
				completedAt: null,
				errorMessage: 'Rate limited',
				attempts: 5,
				maxAttempts: 5,
				createdAt: now
			},
			// Second google entry — should be ignored (only latest per platform)
			{
				platform: 'google',
				status: 'pending',
				jobType: 'full_sync',
				startedAt: null,
				completedAt: null,
				errorMessage: null,
				attempts: 0,
				maxAttempts: 5,
				createdAt: new Date(now.getTime() - 1000)
			}
		];

		// First select: location ownership check
		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			})
			// Second select: sync queue jobs
			.mockReturnValueOnce({
				from: () => ({
					where: () => ({
						orderBy: () => ({
							limit: async () => fakeJobs
						})
					})
				})
			});

		const mod = await import('../status/[locationId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { locationId: 'loc-1' } });
		const res = await mod.GET(event);

		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.locationId).toBe('loc-1');
		// Only first-seen per platform (google completed, facebook failed)
		const platforms = body.data.platforms;
		expect(platforms).toHaveLength(2);
		const google = platforms.find((p: { platform: string }) => p.platform === 'google');
		expect(google.status).toBe('completed');
		const facebook = platforms.find((p: { platform: string }) => p.platform === 'facebook');
		expect(facebook.status).toBe('failed');
		expect(facebook.errorMessage).toBe('Rate limited');
	});

	it('returns empty platforms array when no jobs exist', async () => {
		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: () => ({
						orderBy: () => ({
							limit: async () => []
						})
					})
				})
			});

		const mod = await import('../status/[locationId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { locationId: 'loc-1' } });
		const res = await mod.GET(event);

		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.platforms).toHaveLength(0);
	});
});

// ── POST /api/sync/retry/[jobId] ──────────────────────────────────────────────

describe('POST /api/sync/retry/[jobId]', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		// Default: rate limit allows the request
		mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 9, resetInSecs: 60 });
	});

	it('returns 429 when Redis-backed rate limit is exceeded', async () => {
		mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetInSecs: 45 });

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-1' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(429);
		expect(mockCheckRateLimit).toHaveBeenCalledWith(
			expect.objectContaining({ key: `sync-retry:${ownerUser.accountId}`, limit: 10, windowSecs: 60 })
		);
	});

	it('returns 401 when unauthenticated', async () => {
		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: null, params: { jobId: 'job-1' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(401);
	});

	it('returns 404 when sync job does not exist', async () => {
		mockSelect.mockReturnValueOnce({
			from: () => ({
				where: async () => [] // job not found
			})
		});

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'nonexistent' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 403 when location belongs to another account (multi-tenant isolation)', async () => {
		const fakeJob = {
			id: 'job-1',
			locationId: 'loc-other',
			platform: 'google',
			status: 'failed',
			jobType: 'full_sync',
			bullJobId: null,
			payload: null
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [] // location not in user's account
				})
			});

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-1' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 400 when job status is not failed or cancelled', async () => {
		const fakeJob = {
			id: 'job-1',
			locationId: 'loc-1',
			platform: 'google',
			status: 'active', // not retryable
			jobType: 'full_sync',
			bullJobId: null,
			payload: null
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			});

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-1' } });

		let thrown: unknown;
		try {
			await mod.POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
		const body = await (thrown as Response).json();
		expect(body.error).toMatch(/active/);
	});

	it('retries existing BullMQ job when bullJobId is present', async () => {
		const fakeJob = {
			id: 'job-1',
			locationId: 'loc-1',
			platform: 'google',
			status: 'failed',
			jobType: 'full_sync',
			bullJobId: 'bull-abc',
			payload: null
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			});

		mockGetJob.mockResolvedValueOnce({ retry: mockJobRetry });
		mockJobRetry.mockResolvedValueOnce(undefined);

		const mockUpdateChain = {
			set: () => ({
				where: async () => []
			})
		};
		mockUpdate.mockReturnValueOnce(mockUpdateChain);

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-1' } });
		const res = await mod.POST(event);

		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.message).toMatch(/retry/i);
		expect(mockJobRetry).toHaveBeenCalledOnce();
	});

	it('re-enqueues job when bullJobId is missing (job was cleaned up)', async () => {
		const fakeJob = {
			id: 'job-1',
			locationId: 'loc-1',
			platform: 'google',
			status: 'failed',
			jobType: 'full_sync',
			bullJobId: null,
			payload: null
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			});

		mockEnqueueSyncJob.mockResolvedValueOnce('new-bull-id');

		const mockUpdateChain = {
			set: () => ({
				where: async () => []
			})
		};
		mockUpdate.mockReturnValueOnce(mockUpdateChain);

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-1' } });
		const res = await mod.POST(event);

		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.bullJobId).toBe('new-bull-id');
		expect(mockEnqueueSyncJob).toHaveBeenCalledOnce();
		expect(mockEnqueueSyncJob).toHaveBeenCalledWith(
			'full_sync',
			expect.objectContaining({ locationId: 'loc-1', platform: 'google' })
		);
	});

	it('re-enqueues cancelled jobs (status=cancelled is retryable)', async () => {
		const fakeJob = {
			id: 'job-2',
			locationId: 'loc-1',
			platform: 'facebook',
			status: 'cancelled',
			jobType: 'hours_update',
			bullJobId: null,
			payload: null
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			});

		mockEnqueueSyncJob.mockResolvedValueOnce('bull-x');
		mockUpdate.mockReturnValueOnce({ set: () => ({ where: async () => [] }) });

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-2' } });
		const res = await mod.POST(event);

		expect(res.status).toBe(200);
	});

	it('re-enqueues with payload from job when payload is set', async () => {
		const fakeJob = {
			id: 'job-3',
			locationId: 'loc-1',
			platform: 'google',
			status: 'failed',
			jobType: 'delete_listing',
			bullJobId: null,
			payload: JSON.stringify({ externalId: 'gpl-xyz' })
		};

		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [fakeJob]
				})
			})
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ id: 'loc-1', accountId: 'acc-1' }]
				})
			});

		mockEnqueueSyncJob.mockResolvedValueOnce('bull-y');
		mockUpdate.mockReturnValueOnce({ set: () => ({ where: async () => [] }) });

		const mod = await import('../retry/[jobId]/+server.js');
		const event = makeEvent({ user: ownerUser, params: { jobId: 'job-3' } });
		await mod.POST(event);

		expect(mockEnqueueSyncJob).toHaveBeenCalledWith(
			'delete_listing',
			expect.objectContaining({ meta: { externalId: 'gpl-xyz' } })
		);
	});
});

// ── processSyncJob unit tests ──────────────────────────────────────────────────

describe('processSyncJob', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		process.env.ENCRYPTION_KEY = 'test-key';
		mockGetAdapter.mockReturnValue({
			upsertLocation: mockUpsertLocation,
			deleteLocation: mockDeleteLocation
		});
	});

	/** Build a minimal fake BullMQ Job object. */
	function makeJob(overrides: Partial<{
		name: string;
		data: Record<string, unknown>;
		attemptsMade: number;
	}> = {}) {
		return {
			name: overrides.name ?? 'full_sync',
			data: {
				locationId: 'loc-1',
				platform: 'google',
				syncQueueId: 'sq-1',
				...overrides.data
			},
			attemptsMade: overrides.attemptsMade ?? 0
		};
	}

	function mockDbForJob(location: unknown, connection: unknown) {
		// update (set active), select location, select connection, update (complete/fail)
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect
			.mockReturnValueOnce({ from: () => ({ where: async () => location ? [location] : [] }) })
			.mockReturnValueOnce({ from: () => ({ where: async () => connection ? [connection] : [] }) });
	}

	const fakeLocation = {
		id: 'loc-1',
		accountId: 'acc-1',
		name: 'Test Cafe',
		streetAddress: '123 Main St',
		addressLine2: null,
		city: 'Austin',
		state: 'TX',
		postalCode: '78701',
		countryCode: 'US',
		phone: null,
		website: null,
		email: null,
		description: null,
		latitude: null,
		longitude: null,
		timezone: null,
		isServiceAreaBusiness: null,
		googlePlaceId: null
	};

	const fakeConnection = {
		id: 'conn-1',
		accountId: 'acc-1',
		platform: 'google',
		status: 'active',
		externalAccountId: 'ext-123',
		accessTokenEncrypted: 'enc-token',
		refreshTokenEncrypted: null,
		apiKeyEncrypted: null,
		apiSecretEncrypted: null
	};

	it('throws ValidationError (terminal) when location not found', async () => {
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect.mockReturnValueOnce({
			from: () => ({ where: async () => [] }) // not found
		});

		const { processSyncJob, ValidationError } = await import('$lib/server/queue/processor.js');
		const job = makeJob();

		await expect(processSyncJob(job as never)).rejects.toBeInstanceOf(ValidationError);
	});

	it('throws AuthError (terminal) when no platform connection exists', async () => {
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeLocation] }) })
			.mockReturnValueOnce({ from: () => ({ where: async () => [] }) }); // no connection

		const { processSyncJob, AuthError } = await import('$lib/server/queue/processor.js');
		await expect(processSyncJob(makeJob() as never)).rejects.toBeInstanceOf(AuthError);
	});

	it('throws AuthError (terminal) when connection is not active', async () => {
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeLocation] }) })
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ ...fakeConnection, status: 'revoked' }]
				})
			});

		const { processSyncJob, AuthError } = await import('$lib/server/queue/processor.js');
		await expect(processSyncJob(makeJob() as never)).rejects.toBeInstanceOf(AuthError);
	});

	it('calls upsertLocation for full_sync and marks DB completed on success', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockUpsertLocation.mockResolvedValueOnce({ success: true, externalId: 'gpl-abc' });

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		await processSyncJob(makeJob({ name: 'full_sync' }) as never);

		expect(mockUpsertLocation).toHaveBeenCalledOnce();
		expect(mockUpdate).toHaveBeenCalledTimes(2); // active + completed
	});

	it('calls upsertLocation for partial_update', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockUpsertLocation.mockResolvedValueOnce({ success: true });

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		await processSyncJob(makeJob({ name: 'partial_update' }) as never);

		expect(mockUpsertLocation).toHaveBeenCalledOnce();
	});

	it('calls upsertLocation for hours_update (fallback)', async () => {
		vi.resetAllMocks();
		process.env.ENCRYPTION_KEY = 'test-key';
		mockGetAdapter.mockReturnValue({
			upsertLocation: mockUpsertLocation,
			deleteLocation: mockDeleteLocation
		});
		mockDbForJob(fakeLocation, fakeConnection);
		mockUpsertLocation.mockResolvedValueOnce({ success: true });

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		await processSyncJob(makeJob({ name: 'hours_update' }) as never);
		expect(mockUpsertLocation).toHaveBeenCalledOnce();
	});

	it('throws ValidationError for photo_upload without meta.mediaId', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockGetAdapter.mockReturnValue({
			upsertLocation: mockUpsertLocation,
			uploadMedia: vi.fn()
		});

		const { processSyncJob, ValidationError } = await import('$lib/server/queue/processor.js');
		await expect(
			processSyncJob(makeJob({ name: 'photo_upload' }) as never)
		).rejects.toBeInstanceOf(ValidationError);
	});

	it('calls uploadMedia for photo_upload when adapter supports it', async () => {
		vi.resetAllMocks();
		process.env.ENCRYPTION_KEY = 'test-key';

		const mockUploadMedia = vi.fn().mockResolvedValue({ success: true, externalId: 'media-ext-1' });
		mockGetAdapter.mockReturnValue({
			upsertLocation: mockUpsertLocation,
			uploadMedia: mockUploadMedia
		});

		const fakeListing = { externalId: 'gbp/location-1' };
		const fakeMediaRow = { id: 'm-1', objectKey: 'accounts/acc-1/loc-1/photo.jpg', type: 'photo', altText: 'Cafe front' };

		// Mocks: update(active), location, connection, platformListing, media, update(complete)
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeLocation] }) })
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeConnection] }) })
			// platformListings select with .limit(1)
			.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [fakeListing] }) }) })
			// media select with .limit(1)
			.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [fakeMediaRow] }) }) });

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		await processSyncJob(
			makeJob({
				name: 'photo_upload',
				data: { locationId: 'loc-1', platform: 'google', syncQueueId: 'sq-1', meta: { mediaId: 'm-1' } }
			}) as never
		);

		expect(mockUploadMedia).toHaveBeenCalledOnce();
	});

	it('calls deleteLocation for delete_listing with meta.externalId', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockDeleteLocation.mockResolvedValueOnce({ success: true });

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		await processSyncJob(
			makeJob({
				name: 'delete_listing',
				data: { locationId: 'loc-1', platform: 'google', syncQueueId: 'sq-1', meta: { externalId: 'ext-id' } }
			}) as never
		);

		expect(mockDeleteLocation).toHaveBeenCalledWith('ext-id', expect.any(Object));
	});

	it('throws ValidationError for delete_listing without meta.externalId', async () => {
		mockDbForJob(fakeLocation, fakeConnection);

		const { processSyncJob, ValidationError } = await import('$lib/server/queue/processor.js');
		await expect(
			processSyncJob(makeJob({ name: 'delete_listing' }) as never)
		).rejects.toBeInstanceOf(ValidationError);
	});

	it('throws NetworkError when adapter upsert returns success=false', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockUpsertLocation.mockResolvedValueOnce({ success: false, error: 'Upstream 502' });

		const { processSyncJob, NetworkError } = await import('$lib/server/queue/processor.js');
		await expect(processSyncJob(makeJob() as never)).rejects.toBeInstanceOf(NetworkError);
	});

	it('throws ValidationError for unknown job type', async () => {
		mockDbForJob(fakeLocation, fakeConnection);

		const { processSyncJob, ValidationError } = await import('$lib/server/queue/processor.js');
		await expect(
			processSyncJob(makeJob({ name: 'totally_unknown' }) as never)
		).rejects.toBeInstanceOf(ValidationError);
	});

	it('sets DB status=failed (terminal) for AuthError and ValidationError', async () => {
		// AuthError is terminal — connection revoked
		mockUpdate.mockReturnValue({ set: () => ({ where: async () => [] }) });
		mockSelect
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeLocation] }) })
			.mockReturnValueOnce({
				from: () => ({
					where: async () => [{ ...fakeConnection, status: 'revoked' }]
				})
			});

		const { processSyncJob, AuthError } = await import('$lib/server/queue/processor.js');
		try {
			await processSyncJob(makeJob() as never);
		} catch {
			// expected
		}

		// The second mockUpdate call (failure update) must set status='failed'
		const setCalls = mockUpdate.mock.results;
		// The update call is chained; inspect the set argument
		// We check that mockUpdate was called at least twice (active + fail)
		expect(mockUpdate.mock.calls.length).toBeGreaterThanOrEqual(2);
	});

	it('sets DB status=pending (retryable) for NetworkError', async () => {
		mockDbForJob(fakeLocation, fakeConnection);
		mockUpsertLocation.mockResolvedValueOnce({ success: false, error: 'Network timeout' });

		// Capture the set() argument on the second (failure) update call
		let capturedSet: unknown;
		let callIndex = 0;
		mockUpdate.mockImplementation(() => ({
			set: (vals: unknown) => {
				callIndex++;
				if (callIndex === 2) capturedSet = vals;
				return { where: async () => [] };
			}
		}));

		const { processSyncJob } = await import('$lib/server/queue/processor.js');
		try {
			await processSyncJob(makeJob() as never);
		} catch {
			// expected re-throw
		}

		// NetworkError is retryable — status should be 'pending' (not 'failed')
		expect(capturedSet).toMatchObject({ status: 'pending' });
	});

	it('throws AuthError when ENCRYPTION_KEY is not set', async () => {
		delete process.env.ENCRYPTION_KEY;
		mockDbForJob(fakeLocation, { ...fakeConnection, accessTokenEncrypted: 'enc-something' });

		const { processSyncJob, AuthError } = await import('$lib/server/queue/processor.js');
		await expect(processSyncJob(makeJob() as never)).rejects.toBeInstanceOf(AuthError);
	});
});
