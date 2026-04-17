/**
 * Integration tests for processPollJob (EAS-81).
 *
 * Tests the full poll flow without live DB, BullMQ, or platform API connections:
 *   listing load → platform fetch → snapshot diff → change event insert → poll reschedule
 *
 * Uses vi.hoisted() so mock variables are accessible inside vi.mock() factory closures,
 * which are hoisted before const declarations by Vitest.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';

// ─── Hoisted mock state ───────────────────────────────────────────────────────
// vi.hoisted() runs before module-level code, making these available in vi.mock() factories.

const {
	mockDbSelect,
	mockDbUpdate,
	mockDbInsert,
	mockFetchListing,
	mockEnqueueSyncJob,
	mockEnqueuePollJob,
	mockDecryptToken,
	insertedRows
} = vi.hoisted(() => {
	const insertedRows: Array<{ table: string; data: unknown }> = [];
	return {
		mockDbSelect: vi.fn(),
		mockDbUpdate: vi.fn(),
		mockDbInsert: vi.fn(),
		mockFetchListing: vi.fn(),
		mockEnqueueSyncJob: vi.fn(),
		mockEnqueuePollJob: vi.fn(),
		mockDecryptToken: vi.fn(),
		insertedRows
	};
});

// ─── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('$lib/server/db.js', () => ({
	db: { select: mockDbSelect, update: mockDbUpdate, insert: mockDbInsert }
}));

vi.mock('$lib/server/adapters/registry.js', () => ({
	getAdapter: () => ({ fetchListing: mockFetchListing })
}));

vi.mock('$lib/server/crypto.js', () => ({
	decryptToken: mockDecryptToken
}));

// Relative to test file location (src/lib/server/queue/__tests__/),
// ../queues.js resolves to src/lib/server/queue/queues.ts — same module
// poll-processor.ts imports as './queues.js'.
vi.mock('../queues.js', () => ({
	enqueueSyncJob: mockEnqueueSyncJob,
	enqueuePollJob: mockEnqueuePollJob
}));

// Schema tables are passed as arguments to db.select/update/insert; actual
// values don't matter since the mock ignores them.
vi.mock('$lib/server/db/schema/platform_listings.js', () => ({
	platformListings: { id: 'id', protectionEnabled: 'protectionEnabled' }
}));
vi.mock('$lib/server/db/schema/platform_connections.js', () => ({
	platformConnections: { accountId: 'accountId', platform: 'platform', status: 'status' }
}));
vi.mock('$lib/server/db/schema/locations.js', () => ({
	locations: { id: 'id', accountId: 'accountId' }
}));
vi.mock('$lib/server/db/schema/listing_change_events.js', () => ({
	listingChangeEvents: {}
}));
vi.mock('$lib/server/db/schema/sync_queue.js', () => ({
	syncQueue: { id: 'id' }
}));
vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' })
}));

// ─── Chain builder helpers ────────────────────────────────────────────────────

/** Fluent select chain that resolves with `rows`. */
function makeSelectChain(rows: unknown[]) {
	const chain: Record<string, unknown> = {};
	for (const m of ['from', 'leftJoin', 'where', 'orderBy', 'limit', 'offset']) {
		chain[m] = () => chain;
	}
	chain['then'] = (resolve: (v: unknown) => unknown) =>
		Promise.resolve(rows).then(resolve);
	return chain;
}

/** Fluent update chain whose .where() is awaitable (returns undefined). */
function makeUpdateChain() {
	const chain: Record<string, unknown> = {};
	chain['set'] = () => chain;
	chain['where'] = () => ({
		then: (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve)
	});
	return chain;
}

/**
 * Insert chain whose .values() captures the inserted data and is awaitable.
 * Also supports .values().returning() for the sync_queue insert.
 */
function makeInsertChain(tableName: string, returnRows: unknown[] = []) {
	return {
		values: (data: unknown) => {
			insertedRows.push({ table: tableName, data });
			return {
				then: (resolve: (v: unknown) => unknown) =>
					Promise.resolve(undefined).then(resolve),
				returning: () => ({
					then: (resolve: (v: unknown) => unknown) =>
						Promise.resolve(returnRows).then(resolve)
				})
			};
		}
	};
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const LOCATION_ID = 'loc-0000-0001';
const LISTING_ID = 'lst-0000-0002';

const snapshotPayload = {
	id: LOCATION_ID,
	name: 'Acme Bakery',
	countryCode: 'US',
	timezone: 'America/New_York',
	isServiceAreaBusiness: false,
	description: 'Fresh bread daily',
	streetAddress: '123 Main St',
	city: 'Springfield',
	state: 'IL',
	postalCode: '62701',
	phone: '+1-555-123-4567',
	website: 'https://acme.example.com',
	email: 'hello@acme.example.com'
};

const baseListing = {
	id: LISTING_ID,
	locationId: LOCATION_ID,
	platform: 'google',
	protectionEnabled: true,
	autoRevertEnabled: false,
	pollingIntervalHours: 24,
	externalId: 'locations/12345',
	lastSyncedPayload: JSON.stringify(snapshotPayload),
	lastPolledAt: null
};

const baseLocation = {
	id: LOCATION_ID,
	accountId: 'acct-0000-0003'
};

const baseConnection = {
	id: 'conn-0000-0004',
	accountId: 'acct-0000-0003',
	platform: 'google',
	status: 'active',
	accessTokenEncrypted: 'enc-token',
	refreshTokenEncrypted: null,
	apiKeyEncrypted: null,
	apiSecretEncrypted: null,
	externalAccountId: 'ext-acct-1'
};

function makeJob(
	overrides: Partial<{ locationId: string; platform: string; platformListingId: string }> = {}
): Job {
	return {
		data: {
			locationId: LOCATION_ID,
			platform: 'google',
			platformListingId: LISTING_ID,
			...overrides
		}
	} as unknown as Job;
}

// ─── processPollJob ────────────────────────────────────────────────────────────

describe('processPollJob', () => {
	let processPollJob: (job: Job) => Promise<void>;

	beforeEach(async () => {
		// Reset module registry so poll-processor re-imports its (mocked) deps fresh.
		vi.resetModules();
		insertedRows.length = 0;
		vi.clearAllMocks();
		// Set env var required by buildCredentials (checked before decryptToken is called)
		process.env.ENCRYPTION_KEY = 'test-encryption-key-for-vitest!!';
		// Default return values
		mockFetchListing.mockResolvedValue(null);
		mockEnqueueSyncJob.mockResolvedValue('job-id');
		mockEnqueuePollJob.mockResolvedValue(undefined);
		mockDecryptToken.mockResolvedValue('decrypted-token');
		// Re-import after module reset so the fresh module uses the mocked deps
		const mod = await import('../poll-processor.js');
		processPollJob = mod.processPollJob;
	});

	it('skips silently when listing is not found', async () => {
		mockDbSelect.mockReturnValueOnce(makeSelectChain([])); // listing not found
		await processPollJob(makeJob());
		expect(mockEnqueuePollJob).not.toHaveBeenCalled();
		expect(mockEnqueueSyncJob).not.toHaveBeenCalled();
	});

	it('returns early when protection is disabled', async () => {
		mockDbSelect.mockReturnValueOnce(
			makeSelectChain([{ ...baseListing, protectionEnabled: false }])
		);
		await processPollJob(makeJob());
		expect(mockFetchListing).not.toHaveBeenCalled();
		expect(mockEnqueuePollJob).not.toHaveBeenCalled();
	});

	it('updates lastPolledAt and schedules next poll when listing has no externalId', async () => {
		mockDbSelect.mockReturnValueOnce(
			makeSelectChain([{ ...baseListing, externalId: null }])
		);
		mockDbUpdate.mockReturnValue(makeUpdateChain());

		await processPollJob(makeJob());

		expect(mockDbUpdate).toHaveBeenCalled();
		expect(mockEnqueuePollJob).toHaveBeenCalledOnce();
		expect(mockFetchListing).not.toHaveBeenCalled();
	});

	it('updates lastPolledAt and schedules next poll when no active connection', async () => {
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([baseListing])) // listing
			.mockReturnValueOnce(makeSelectChain([baseLocation])) // location
			.mockReturnValueOnce(makeSelectChain([])); // no active connection
		mockDbUpdate.mockReturnValue(makeUpdateChain());

		await processPollJob(makeJob());

		expect(mockFetchListing).not.toHaveBeenCalled();
		expect(mockEnqueuePollJob).toHaveBeenCalledOnce();
	});

	it('handles fetchListing errors gracefully without rethrowing', async () => {
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([baseListing]))
			.mockReturnValueOnce(makeSelectChain([baseLocation]))
			.mockReturnValueOnce(makeSelectChain([baseConnection]));
		mockFetchListing.mockRejectedValue(new Error('Network timeout'));
		mockDbUpdate.mockReturnValue(makeUpdateChain());

		// Should NOT throw — error is swallowed and next poll is still scheduled
		await expect(processPollJob(makeJob())).resolves.toBeUndefined();
		expect(mockEnqueuePollJob).toHaveBeenCalledOnce();
		expect(insertedRows).toHaveLength(0); // no change event inserted on fetch error
	});

	it('records no change event when fetched snapshot matches lastSyncedPayload', async () => {
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([baseListing]))
			.mockReturnValueOnce(makeSelectChain([baseLocation]))
			.mockReturnValueOnce(makeSelectChain([baseConnection]));
		mockFetchListing.mockResolvedValue(snapshotPayload); // identical to snapshot
		mockDbUpdate.mockReturnValue(makeUpdateChain());

		await processPollJob(makeJob());

		expect(insertedRows).toHaveLength(0);
		expect(mockEnqueueSyncJob).not.toHaveBeenCalled();
	});

	it('inserts a pending change event when changes detected and autoRevert is disabled', async () => {
		const changedState = { ...snapshotPayload, name: 'New Name' };
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([{ ...baseListing, autoRevertEnabled: false }]))
			.mockReturnValueOnce(makeSelectChain([baseLocation]))
			.mockReturnValueOnce(makeSelectChain([baseConnection]));
		mockFetchListing.mockResolvedValue(changedState);
		mockDbUpdate.mockReturnValue(makeUpdateChain());
		mockDbInsert.mockReturnValueOnce(makeInsertChain('listing_change_events'));

		await processPollJob(makeJob());

		const changeEventInsert = insertedRows.find((r) => r.table === 'listing_change_events');
		expect(changeEventInsert).toBeDefined();
		const data = changeEventInsert!.data as Record<string, unknown>;
		expect(data.status).toBe('pending');
		expect(mockEnqueueSyncJob).not.toHaveBeenCalled();
	});

	it('inserts an auto_reverted change event and enqueues full_sync when autoRevert is enabled', async () => {
		const changedState = { ...snapshotPayload, name: 'Hacked Name' };
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([{ ...baseListing, autoRevertEnabled: true }]))
			.mockReturnValueOnce(makeSelectChain([baseLocation]))
			.mockReturnValueOnce(makeSelectChain([baseConnection]));
		mockFetchListing.mockResolvedValue(changedState);
		mockDbUpdate.mockReturnValue(makeUpdateChain());
		// First insert: listing_change_events; second: sync_queue
		mockDbInsert
			.mockReturnValueOnce(makeInsertChain('listing_change_events'))
			.mockReturnValueOnce(makeInsertChain('sync_queue', [{ id: 'sq-id' }]));

		await processPollJob(makeJob());

		const changeEventInsert = insertedRows.find((r) => r.table === 'listing_change_events');
		expect(changeEventInsert).toBeDefined();
		const data = changeEventInsert!.data as Record<string, unknown>;
		// Status is set to 'auto_reverted' immediately before enqueuing sync
		expect(data.status).toBe('auto_reverted');
		expect(mockEnqueueSyncJob).toHaveBeenCalledOnce();
	});

	it('schedules next poll after processing with the configured interval', async () => {
		mockDbSelect
			.mockReturnValueOnce(makeSelectChain([baseListing]))
			.mockReturnValueOnce(makeSelectChain([baseLocation]))
			.mockReturnValueOnce(makeSelectChain([baseConnection]));
		mockFetchListing.mockResolvedValue(snapshotPayload);
		mockDbUpdate.mockReturnValue(makeUpdateChain());

		await processPollJob(makeJob());

		expect(mockEnqueuePollJob).toHaveBeenCalledOnce();
		const [jobData, opts] = mockEnqueuePollJob.mock.calls[0] as [
			{ platformListingId: string },
			{ delay: number }
		];
		expect(jobData).toMatchObject({ platformListingId: LISTING_ID });
		// baseListing.pollingIntervalHours = 24 → 24 * 60 * 60 * 1000 ms
		expect(opts).toMatchObject({ delay: 24 * 60 * 60 * 1000 });
	});
});
