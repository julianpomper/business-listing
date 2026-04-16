/**
 * Tests for GET /api/sync/status and POST /api/sync/status (EAS-56)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET, POST } from '../status/+server.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

const mockLocations = [
	{ id: 'loc-1', name: 'Location 1', isActive: true, accountId: 'acc-1' },
	{ id: 'loc-2', name: 'Location 2', isActive: false, accountId: 'acc-1' }
];

const mockConnections = [{ platform: 'google' }, { platform: 'facebook' }];

const mockListings = [
	{
		locationId: 'loc-1',
		platform: 'google',
		syncStatus: 'synced',
		lastSyncedAt: new Date('2026-01-01T10:00:00Z'),
		lastErrorAt: null,
		lastErrorMessage: null,
		listingUrl: 'https://maps.google.com/example',
		externalId: 'accounts/123/locations/456'
	},
	{
		locationId: 'loc-1',
		platform: 'facebook',
		syncStatus: 'error',
		lastSyncedAt: null,
		lastErrorAt: new Date('2026-01-01T09:00:00Z'),
		lastErrorMessage: 'Token expired',
		listingUrl: null,
		externalId: null
	}
];

const mockActiveJobs: unknown[] = [];

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: vi.fn().mockReturnThis(),
		from: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		insert: vi.fn().mockReturnThis(),
		values: vi.fn().mockReturnThis(),
		returning: vi.fn()
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: {},
	platformListings: {},
	platformConnections: {},
	syncQueue: { $inferInsert: {} }
}));

vi.mock('drizzle-orm', () => ({
	eq: vi.fn(),
	and: vi.fn(),
	desc: vi.fn(),
	inArray: vi.fn()
}));

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: vi.fn().mockReturnValue({
		id: 'user-1',
		accountId: 'acc-1',
		role: 'owner',
		email: 'test@example.com'
	})
}));

vi.mock('$lib/server/api/errors.js', () => ({
	internalError: vi.fn(() => new Response('Internal error', { status: 500 })),
	forbidden: vi.fn(() => new Response('Forbidden', { status: 403 }))
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GET /api/sync/status', () => {
	beforeEach(() => {
		const { db } = vi.mocked(await import('$lib/server/db.js'));

		let callCount = 0;
		(db.select as ReturnType<typeof vi.fn>).mockImplementation(() => {
			callCount++;
			const call = callCount;
			return {
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				orderBy: vi.fn().mockReturnThis(),
				then: vi.fn().mockImplementation((resolve: (v: unknown) => void) => {
					if (call === 1) resolve(mockLocations);
					else if (call === 2) resolve(mockConnections);
					else if (call === 3) resolve(mockListings);
					else resolve(mockActiveJobs);
					return Promise.resolve();
				})
			};
		});
	});

	it('returns locations and connected platforms', async () => {
		const event = { request: new Request('http://localhost/api/sync/status') } as never;
		const resp = await GET(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.connectedPlatforms).toContain('google');
		expect(body.data.connectedPlatforms).toContain('facebook');
		expect(body.data.locations).toHaveLength(2);
	});

	it('includes status cells for each location × platform', async () => {
		const event = { request: new Request('http://localhost/api/sync/status') } as never;
		const resp = await GET(event);
		const body = await resp.json();
		const loc1 = body.data.locations.find((l: { id: string }) => l.id === 'loc-1');
		expect(loc1?.platforms?.google?.syncStatus).toBe('synced');
		expect(loc1?.platforms?.facebook?.syncStatus).toBe('error');
		expect(loc1?.platforms?.facebook?.lastErrorMessage).toBe('Token expired');
	});

	it('shows not_synced for location with no listing', async () => {
		const event = { request: new Request('http://localhost/api/sync/status') } as never;
		const resp = await GET(event);
		const body = await resp.json();
		const loc2 = body.data.locations.find((l: { id: string }) => l.id === 'loc-2');
		expect(loc2?.platforms?.google?.syncStatus).toBe('not_synced');
	});

	it('includes summary counters', async () => {
		const event = { request: new Request('http://localhost/api/sync/status') } as never;
		const resp = await GET(event);
		const body = await resp.json();
		// loc-1: google=synced, facebook=error; loc-2: google=not_synced, facebook=not_synced
		expect(body.data.summary.synced).toBe(1);
		expect(body.data.summary.error).toBe(1);
		expect(body.data.summary.notSynced).toBe(2);
		expect(body.data.summary.total).toBe(4);
	});
});

describe('POST /api/sync/status', () => {
	it('returns 403 for viewer role', async () => {
		const { requireAuth } = vi.mocked(await import('$lib/server/api/auth.js'));
		requireAuth.mockReturnValueOnce({
			id: 'user-1',
			accountId: 'acc-1',
			role: 'viewer',
			email: 'viewer@example.com'
		} as never);

		const event = {
			request: new Request('http://localhost/api/sync/status', { method: 'POST' })
		} as never;

		await expect(POST(event)).rejects.toThrow();
	});

	it('returns 202 with queued count', async () => {
		const { db } = vi.mocked(await import('$lib/server/db.js'));
		let callCount = 0;
		(db.select as ReturnType<typeof vi.fn>).mockImplementation(() => {
			callCount++;
			const call = callCount;
			return {
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				orderBy: vi.fn().mockReturnThis(),
				then: vi.fn().mockImplementation((resolve: (v: unknown) => void) => {
					if (call === 1) resolve(mockLocations.slice(0, 1));
					else resolve(mockConnections);
					return Promise.resolve();
				})
			};
		});

		(db.insert as ReturnType<typeof vi.fn>).mockReturnValue({
			values: vi.fn().mockReturnValue({
				returning: vi.fn().mockResolvedValue([{ id: 'job-1' }, { id: 'job-2' }])
			})
		});

		const event = {
			request: new Request('http://localhost/api/sync/status', { method: 'POST' })
		} as never;
		const resp = await POST(event);
		expect(resp.status).toBe(202);
	});
});
