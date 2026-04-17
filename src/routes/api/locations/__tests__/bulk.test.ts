/**
 * Unit tests for POST /api/locations/bulk and GET /api/locations/export
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ───────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockUpdate = vi.fn();
const mockInsert = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		update: mockUpdate,
		insert: mockInsert
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'accountId', name: 'name', status: 'status' },
	auditLogs: {}
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	ilike: (col: unknown, pattern: unknown) => ({ col, pattern, op: 'ilike' }),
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

const viewerUser: AuthUser = {
	...editorUser,
	id: 'u2',
	role: 'viewer',
	email: 'viewer@example.com'
};

function makeEvent(opts: {
	user?: AuthUser | null;
	params?: Record<string, string>;
	searchParams?: Record<string, string>;
	body?: unknown;
}): RequestEvent {
	const url = new URL('http://localhost/api/locations');
	if (opts.searchParams) {
		for (const [k, v] of Object.entries(opts.searchParams)) url.searchParams.set(k, v);
	}
	return {
		locals: { user: opts.user ?? null },
		url,
		params: opts.params ?? {},
		request: {
			json: async () => opts.body ?? {},
			headers: new Headers({ 'content-type': 'application/json' })
		} as unknown as Request
	} as unknown as RequestEvent;
}

// ── POST /api/locations/bulk ──────────────────────────────────────────────────

// Valid v4 UUIDs for test fixtures
const UUID_1 = 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5';
const UUID_2 = 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6';

describe('POST /api/locations/bulk', () => {
	let POST: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		mockInsert.mockReturnValue({
			values: vi.fn().mockReturnValue({
				catch: vi.fn()
			})
		});
		({ POST } = await import('../bulk/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null, body: { ids: [UUID_1], updates: { status: 'active' } } });
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns 403 when viewer role', async () => {
		const event = makeEvent({ user: viewerUser, body: { ids: [UUID_1], updates: { status: 'active' } } });
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});

	it('returns 400 when ids is empty', async () => {
		const event = makeEvent({ user: editorUser, body: { ids: [], updates: { status: 'active' } } });
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when updates is empty', async () => {
		const event = makeEvent({ user: editorUser, body: { ids: [UUID_1], updates: {} } });
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('updates matching locations and returns count', async () => {
		const updatedRows = [
			{ id: UUID_1, accountId: 'acc-1', status: 'active', name: 'A' },
			{ id: UUID_2, accountId: 'acc-1', status: 'active', name: 'B' }
		];

		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					returning: vi.fn().mockResolvedValue(updatedRows)
				})
			})
		});

		const event = makeEvent({
			user: editorUser,
			body: { ids: [UUID_1, UUID_2], updates: { status: 'active' } }
		});

		const res = await POST(event);
		expect(res.status).toBe(200);

		const json = await res.json();
		expect(json.meta.updatedCount).toBe(2);
		expect(json.data).toHaveLength(2);
	});

	it('returns 400 for invalid website URL', async () => {
		const event = makeEvent({
			user: editorUser,
			body: { ids: [UUID_1], updates: { website: 'not-a-url' } }
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});
});

// ── GET /api/locations/export ─────────────────────────────────────────────────

describe('GET /api/locations/export', () => {
	let GET: (event: RequestEvent) => Promise<Response>;

	beforeEach(async () => {
		vi.resetAllMocks();
		({ GET } = await import('../export/+server.js'));
	});

	it('returns 401 when unauthenticated', async () => {
		const event = makeEvent({ user: null });
		await expect(GET(event)).rejects.toMatchObject({ status: 401 });
	});

	it('returns CSV with correct headers for authenticated user', async () => {
		const rows = [
			{
				id: 'loc-1', name: 'Test Location', status: 'active',
				streetAddress: '123 Main St', addressLine2: null, city: 'Springfield',
				state: 'IL', postalCode: '62701', countryCode: 'US',
				latitude: 39.78, longitude: -89.65, phone: '555-1234',
				website: 'https://example.com', email: null, description: null,
				storeCode: null, timezone: 'America/Chicago', isServiceAreaBusiness: false,
				facebookUrl: null, twitterUrl: null, instagramUrl: null,
				googlePlaceId: null, lastSyncedAt: null,
				createdAt: new Date('2024-01-01'), updatedAt: new Date('2024-01-01')
			}
		];

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue(rows)
				})
			})
		});

		const event = makeEvent({ user: editorUser });
		const res = await GET(event);

		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toContain('text/csv');
		expect(res.headers.get('Content-Disposition')).toContain('attachment');
		expect(res.headers.get('Content-Disposition')).toContain('.csv');

		const text = await res.text();
		expect(text).toContain('id,name,status');
		expect(text).toContain('Test Location');
	});

	it('filters by explicit ids when ids param provided', async () => {
		const rows: unknown[] = [];

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue(rows)
				})
			})
		});

		const event = makeEvent({
			user: editorUser,
			searchParams: { ids: '00000000-0000-0000-0000-000000000001,00000000-0000-0000-0000-000000000002' }
		});

		const res = await GET(event);
		expect(res.status).toBe(200);

		const text = await res.text();
		// Header row only since rows is empty
		expect(text.startsWith('id,name')).toBe(true);
	});

	it('escapes CSV fields containing commas and quotes', async () => {
		const rows = [
			{
				id: 'loc-1', name: 'Café, Bistro "Downtown"', status: 'active',
				streetAddress: null, addressLine2: null, city: null, state: null,
				postalCode: null, countryCode: 'US', latitude: null, longitude: null,
				phone: null, website: null, email: null,
				description: 'A place with "quotes" and, commas',
				storeCode: null, timezone: 'UTC', isServiceAreaBusiness: false,
				facebookUrl: null, twitterUrl: null, instagramUrl: null,
				googlePlaceId: null, lastSyncedAt: null,
				createdAt: new Date('2024-01-01'), updatedAt: new Date('2024-01-01')
			}
		];

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue(rows)
				})
			})
		});

		const event = makeEvent({ user: editorUser });
		const res = await GET(event);
		const text = await res.text();

		// Name with comma and quotes must be double-quoted and internal quotes escaped
		expect(text).toContain('"Café, Bistro ""Downtown"""');
	});

	it('neutralizes formula-injection characters at the start of field values', async () => {
		const rows = [
			{
				id: 'loc-1', name: '=HYPERLINK("http://evil.com","click")', status: 'active',
				streetAddress: '+1-555-0100', addressLine2: null, city: null, state: null,
				postalCode: null, countryCode: 'US', latitude: null, longitude: null,
				phone: '-malicious', website: null, email: '@user',
				description: null, storeCode: null, timezone: 'UTC', isServiceAreaBusiness: false,
				facebookUrl: null, twitterUrl: null, instagramUrl: null,
				googlePlaceId: null, lastSyncedAt: null,
				createdAt: new Date('2024-01-01'), updatedAt: new Date('2024-01-01')
			}
		];

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue(rows)
				})
			})
		});

		const event = makeEvent({ user: editorUser });
		const res = await GET(event);
		const text = await res.text();

		// Each formula-trigger character must be prefixed with a tab so spreadsheets
		// do not evaluate the cell as a formula.
		// The tab-prefixed form must be present:
		expect(text).toContain('\t=HYPERLINK');
		// And =HYPERLINK must NOT appear at a CSV field boundary (unprotected):
		expect(text).not.toMatch(/[,\r\n]"?=HYPERLINK/);
		expect(text).toContain('\t+1-555-0100');
		expect(text).toContain('\t-malicious');
		expect(text).toContain('\t@user');
	});

	it('returns empty CSV (header only) when no matching locations', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([])
				})
			})
		});

		const event = makeEvent({ user: editorUser });
		const res = await GET(event);
		const text = await res.text();

		const lines = text.split('\r\n').filter(Boolean);
		expect(lines).toHaveLength(1); // just the header
		expect(lines[0]).toContain('id,name');
	});
});
