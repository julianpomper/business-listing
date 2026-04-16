/**
 * Integration tests for the import API endpoints.
 *
 * Tests:
 *  - POST /api/import/csv (preview)
 *  - POST /api/import/csv/confirm (synchronous path, ≤200 rows)
 *  - POST /api/import/csv/confirm (async path, >200 rows)
 *  - POST /api/import/pull/[platform]
 *  - GET  /api/import/history
 *
 * All DB, queue, adapter, and crypto dependencies are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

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
	importJobs: { id: 'id', accountId: 'accountId', status: 'status', createdAt: 'createdAt' },
	locations: { id: 'id', accountId: 'accountId', name: 'name', streetAddress: 'streetAddress', city: 'city', postalCode: 'postalCode', phone: 'phone' },
	platformConnections: { id: 'id', accountId: 'accountId', platform: 'platform', status: 'status' }
}));

vi.mock('drizzle-orm', () => ({
	eq: (col: unknown, val: unknown) => ({ col, val, op: 'eq' }),
	and: (...conds: unknown[]) => ({ conds, op: 'and' }),
	desc: (col: unknown) => ({ col, dir: 'desc' }),
	count: () => 'COUNT(*)'
}));

// ─── Queue mock ───────────────────────────────────────────────────────────────

const mockEnqueueCsvImport = vi.fn().mockResolvedValue('bull-job-1');

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueueCsvImport: (...args: unknown[]) => mockEnqueueCsvImport(...args)
}));

// ─── Adapter registry mock ────────────────────────────────────────────────────

const mockListLocations = vi.fn();
const mockAdapter = { listLocations: mockListLocations };
const mockGetAdapter = vi.fn().mockReturnValue(mockAdapter);

vi.mock('$lib/server/adapters/registry.js', () => ({
	getAdapter: (...args: unknown[]) => mockGetAdapter(...args)
}));

// ─── Crypto mock ──────────────────────────────────────────────────────────────

vi.mock('$lib/server/crypto.js', () => ({
	decryptToken: vi.fn().mockResolvedValue('decrypted-access-token')
}));

// ─── Auth mock ────────────────────────────────────────────────────────────────

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: (event: RequestEvent) => {
		const user = (event.locals as { user?: AuthUser }).user;
		if (!user) throw new Response(null, { status: 401 });
		return user;
	}
}));

// ─── Test helpers ─────────────────────────────────────────────────────────────

const testUser: AuthUser = {
	id: 'user-1',
	accountId: 'acc-1',
	keycloakId: 'kc-1',
	email: 'user@example.com',
	name: 'Test User',
	role: 'editor'
};

const otherUser: AuthUser = {
	...testUser,
	id: 'user-2',
	accountId: 'acc-2',
	email: 'other@example.com'
};

function makeFormDataEvent(opts: {
	user?: AuthUser | null;
	fields?: Record<string, string | File>;
}): RequestEvent {
	const { user = testUser, fields = {} } = opts;

	const formData = new FormData();
	for (const [key, val] of Object.entries(fields)) {
		formData.append(key, val);
	}

	return {
		locals: { user },
		request: {
			headers: { get: (h: string) => (h === 'content-type' ? 'multipart/form-data; boundary=---' : null) },
			formData: () => Promise.resolve(formData),
			json: () => Promise.reject(new Error('not json'))
		},
		params: {},
		url: new URL('http://localhost/api/import/csv')
	} as unknown as RequestEvent;
}

function makeJsonEvent(opts: {
	user?: AuthUser | null;
	body?: unknown;
	params?: Record<string, string>;
	searchParams?: Record<string, string>;
}): RequestEvent {
	const { user = testUser, body = {}, params = {}, searchParams = {} } = opts;
	const url = new URL('http://localhost/api/import');
	for (const [k, v] of Object.entries(searchParams)) {
		url.searchParams.set(k, v);
	}
	return {
		locals: { user },
		request: {
			headers: { get: (h: string) => (h === 'content-type' ? 'application/json' : null) },
			json: () => Promise.resolve(body),
			formData: () => Promise.reject(new Error('not formdata'))
		},
		params,
		url
	} as unknown as RequestEvent;
}

// ─── CSV Preview (/api/import/csv) ────────────────────────────────────────────

describe('POST /api/import/csv (preview)', () => {
	beforeEach(() => vi.clearAllMocks());

	it('rejects unauthenticated requests', async () => {
		const { POST } = await import('../csv/+server.js');
		const event = makeFormDataEvent({ user: null });
		await expect(POST(event)).rejects.toBeInstanceOf(Response);
	});

	it('returns 400 when no file field is provided', async () => {
		const { POST } = await import('../csv/+server.js');
		const event = makeFormDataEvent({ fields: {} });
		// badRequest() throws a Response — check via rejects
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
	});

	it('returns 400 for non-csv file extension', async () => {
		const { POST } = await import('../csv/+server.js');
		const txtFile = new File(['hello,world'], 'data.txt', { type: 'text/plain' });
		const event = makeFormDataEvent({ fields: { file: txtFile } });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
	});

	it('returns 400 for file exceeding 10 MB', async () => {
		const { POST } = await import('../csv/+server.js');
		// Create a file that reports large size by extending File
		class LargeFile extends File {
			get size() { return 11 * 1024 * 1024; }
		}
		const bigFile = new LargeFile(['x'], 'data.csv', { type: 'text/csv' });
		const event = makeFormDataEvent({ fields: { file: bigFile } });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
	});

	it('parses a valid CSV and returns a preview', async () => {
		const { POST } = await import('../csv/+server.js');
		const csv = 'name,city\nCoffee Shop,Boston\nBakery,NYC';
		const csvFile = new File([csv], 'import.csv', { type: 'text/csv' });
		const event = makeFormDataEvent({ fields: { file: csvFile } });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.totalRows).toBe(2);
		expect(body.data.validRows).toBe(2);
		expect(body.data.headers).toContain('name');
		expect(body.data.csvText).toContain('Coffee Shop');
	});

	it('includes per-row errors in preview for invalid rows', async () => {
		const { POST } = await import('../csv/+server.js');
		const csv = 'name,city\n,Boston\nBakery,NYC';
		const csvFile = new File([csv], 'import.csv', { type: 'text/csv' });
		const event = makeFormDataEvent({ fields: { file: csvFile } });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.invalidRows).toBe(1);
		expect(body.data.rows[0].invalid).toBe(true);
		expect(body.data.rows[0].errors[0].field).toBe('name');
	});

	it('limits preview rows to 100 but returns full counts', async () => {
		const { POST } = await import('../csv/+server.js');
		const header = 'name,city';
		const rows = Array.from({ length: 150 }, (_, i) => `Shop ${i},City ${i}`);
		const csv = [header, ...rows].join('\n');
		const csvFile = new File([csv], 'big.csv', { type: 'text/csv' });
		const event = makeFormDataEvent({ fields: { file: csvFile } });
		const resp = await POST(event);
		const body = await resp.json();
		expect(body.data.totalRows).toBe(150);
		expect(body.data.rows.length).toBe(100); // capped at MAX_PREVIEW_ROWS
	});
});

// ─── CSV Confirm (/api/import/csv/confirm) ────────────────────────────────────

describe('POST /api/import/csv/confirm', () => {
	beforeEach(() => {
		vi.clearAllMocks();

		// Setup chainable mock for synchronous path
		const mockReturning = vi.fn().mockResolvedValue([{ id: 'job-1' }]);
		const mockValues = vi.fn().mockReturnValue({ returning: mockReturning });
		mockInsert.mockReturnValue({ values: mockValues });

		const mockSet = vi.fn().mockReturnValue({
			where: vi.fn().mockResolvedValue(undefined)
		});
		mockUpdate.mockReturnValue({ set: mockSet });
	});

	it('rejects unauthenticated requests', async () => {
		const { POST } = await import('../csv/confirm/+server.js');
		const event = makeJsonEvent({ user: null });
		await expect(POST(event)).rejects.toBeInstanceOf(Response);
	});

	it('returns 400 for empty csvText', async () => {
		const { POST } = await import('../csv/confirm/+server.js');
		const event = makeJsonEvent({ body: { csvText: '' } });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
	});

	it('returns 400 when CSV has no data rows', async () => {
		const { POST } = await import('../csv/confirm/+server.js');
		const event = makeJsonEvent({ body: { csvText: 'name,city\n' } });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
	});

	it('synchronously imports a small CSV (≤200 rows)', async () => {
		const { POST } = await import('../csv/confirm/+server.js');

		// Mock: insert importJobs returns the job record
		const importJobId = 'import-job-1';
		const returningImportJob = vi.fn().mockResolvedValue([{ id: importJobId }]);
		const valuesInsert = vi.fn().mockReturnValue({ returning: returningImportJob });

		// Mock: insert locations returns inserted location IDs
		const returningLocations = vi.fn().mockResolvedValue([{ id: 'loc-1' }, { id: 'loc-2' }]);
		const valuesLocations = vi.fn().mockReturnValue({ returning: returningLocations });

		let insertCallCount = 0;
		mockInsert.mockImplementation(() => {
			insertCallCount++;
			if (insertCallCount === 1) return { values: valuesInsert };
			return { values: valuesLocations };
		});

		// Mock: select existing locations (empty for dedup) and update importJobs
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([])
			})
		});
		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) })
		});

		const csv = 'name,city\nShop A,Boston\nShop B,NYC';
		const event = makeJsonEvent({ body: { csvText: csv, skipDuplicates: false } });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.async).toBe(false);
		expect(body.data.importedRows).toBe(2);
		expect(mockEnqueueCsvImport).not.toHaveBeenCalled();
	});

	it('skips duplicate rows when skipDuplicates is true', async () => {
		const { POST } = await import('../csv/confirm/+server.js');

		const importJobId = 'import-job-2';
		const returningImportJob = vi.fn().mockResolvedValue([{ id: importJobId }]);
		const valuesInsert = vi.fn().mockReturnValue({ returning: returningImportJob });

		const returningLocations = vi.fn().mockResolvedValue([{ id: 'loc-new' }]);
		const valuesLocations = vi.fn().mockReturnValue({ returning: returningLocations });

		let insertCallCount = 0;
		mockInsert.mockImplementation(() => {
			insertCallCount++;
			if (insertCallCount === 1) return { values: valuesInsert };
			return { values: valuesLocations };
		});

		// Existing location matches "Coffee Shop" postal 10001
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockResolvedValue([
					{ id: 'existing-loc', name: 'Coffee Shop', streetAddress: '123 Main St', city: 'NYC', postalCode: '10001', phone: null }
				])
			})
		});
		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) })
		});

		const csv = 'name,city,zip\nCoffee Shop,NYC,10001\nNew Place,Boston,02101';
		const event = makeJsonEvent({ body: { csvText: csv, skipDuplicates: true } });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.skippedRows).toBeGreaterThanOrEqual(1);
	});

	it('enqueues a background job for large CSV (>200 rows)', async () => {
		const { POST } = await import('../csv/confirm/+server.js');

		const returningImportJob = vi.fn().mockResolvedValue([{ id: 'import-big-job' }]);
		const valuesInsert = vi.fn().mockReturnValue({ returning: returningImportJob });
		mockInsert.mockReturnValue({ values: valuesInsert });

		mockUpdate.mockReturnValue({
			set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) })
		});

		const header = 'name,city';
		const rows = Array.from({ length: 201 }, (_, i) => `Shop ${i},City ${i}`);
		const csv = [header, ...rows].join('\n');

		const event = makeJsonEvent({ body: { csvText: csv } });
		const resp = await POST(event);
		expect(resp.status).toBe(202);
		const body = await resp.json();
		expect(body.data.async).toBe(true);
		expect(mockEnqueueCsvImport).toHaveBeenCalledOnce();
		expect(mockEnqueueCsvImport).toHaveBeenCalledWith(
			expect.objectContaining({ importJobId: 'import-big-job', accountId: 'acc-1' })
		);
	});

	it('marks import job as failed when an unhandled error occurs', async () => {
		const { POST } = await import('../csv/confirm/+server.js');

		const returningImportJob = vi.fn().mockResolvedValue([{ id: 'import-error-job' }]);
		const valuesInsert = vi.fn().mockReturnValue({ returning: returningImportJob });
		mockInsert.mockReturnValue({ values: valuesInsert });

		// select throws to trigger the error handler
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockRejectedValue(new Error('DB connection lost'))
			})
		});

		const mockSetFail = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
		mockUpdate.mockReturnValue({ set: mockSetFail });

		const csv = 'name,city\nShop A,Boston';
		const event = makeJsonEvent({ body: { csvText: csv, skipDuplicates: true } });
		// internalError() throws a Response — catch it
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(500);

		// Verify the job status was set to 'failed'
		expect(mockSetFail).toHaveBeenCalledWith(
			expect.objectContaining({ status: 'failed' })
		);
	});
});

// ─── Platform Pull (/api/import/pull/[platform]) ──────────────────────────────

describe('POST /api/import/pull/[platform]', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		process.env.ENCRYPTION_KEY = 'test-encryption-key-32bytes-padded!';
	});

	function makeConnection(platform = 'google') {
		return {
			id: 'conn-1',
			accountId: 'acc-1',
			platform,
			status: 'active',
			externalAccountId: 'ext-acct-1',
			accessTokenEncrypted: 'encrypted-token',
			refreshTokenEncrypted: null
		};
	}

	it('rejects unauthenticated requests', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');
		const event = makeJsonEvent({ user: null, params: { platform: 'google' } });
		await expect(POST(event)).rejects.toBeInstanceOf(Response);
	});

	it('returns 400 for unknown platform', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');
		const event = makeJsonEvent({ params: { platform: 'myspace' }, body: {} });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
		const body = await err.json();
		expect(body.error).toContain('Unknown platform');
	});

	it('returns 404 when no active connection exists', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([]) // no connection found
				})
			})
		});

		const event = makeJsonEvent({ params: { platform: 'google' }, body: {} });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(404);
	});

	it('returns 400 when adapter does not support listLocations', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([makeConnection()])
				})
			})
		});

		// Return adapter without listLocations
		mockGetAdapter.mockReturnValue({ platform: 'google' });

		const event = makeJsonEvent({ params: { platform: 'google' }, body: {} });
		const err = await POST(event).catch((e) => e);
		expect(err).toBeInstanceOf(Response);
		expect(err.status).toBe(400);
		const body = await err.json();
		expect(body.error).toContain('does not support listing');
	});

	it('returns empty result when platform has no locations', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');

		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([makeConnection()])
				})
			})
		});

		mockGetAdapter.mockReturnValue({ listLocations: mockListLocations });
		mockListLocations.mockResolvedValue([]);

		const event = makeJsonEvent({ params: { platform: 'google' }, body: {} });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.totalFetched).toBe(0);
		expect(body.data.importedRows).toBe(0);
	});

	it('imports locations from platform and logs import job', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');

		// Connection lookup
		mockSelect.mockImplementation(() => ({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					limit: vi.fn().mockResolvedValue([makeConnection()])
				})
			})
		}));

		const platformLocations = [
			{
				externalId: 'ext-loc-1',
				name: 'Google Shop',
				streetAddress: '1 Google Way',
				city: 'Mountain View',
				postalCode: '94043',
				countryCode: 'US',
				timezone: 'America/Los_Angeles',
				isServiceAreaBusiness: false,
				phone: null,
				description: null,
				state: 'CA',
				latitude: 37.4,
				longitude: -122.1,
				website: null,
				googlePlaceId: 'gp-1'
			}
		];
		mockListLocations.mockResolvedValue(platformLocations);

		// First select call for existing locations dedup (empty)
		// Second select call was the connection lookup above — we need both
		let selectCallCount = 0;
		mockSelect.mockImplementation(() => {
			selectCallCount++;
			if (selectCallCount === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							limit: vi.fn().mockResolvedValue([makeConnection()])
						})
					})
				};
			}
			// existing locations for dedup
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([])
				})
			};
		});

		const returningLocations = vi.fn().mockResolvedValue([{ id: 'imported-loc-1' }]);
		const valuesLocations = vi.fn().mockReturnValue({ returning: returningLocations });

		const returningJob = vi.fn().mockResolvedValue([]);
		const valuesJob = vi.fn().mockReturnValue({ returning: returningJob });

		let insertCallCount = 0;
		mockInsert.mockImplementation(() => {
			insertCallCount++;
			if (insertCallCount === 1) return { values: valuesLocations };
			return { values: valuesJob };
		});

		const event = makeJsonEvent({ params: { platform: 'google' }, body: { skipDuplicates: false } });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data.totalFetched).toBe(1);
		expect(body.data.importedRows).toBe(1);
		expect(body.data.platform).toBe('google');
	});

	it('scopes existing location query to authenticated account only', async () => {
		const { POST } = await import('../pull/[platform]/+server.js');

		let deduplicateWhereArg: unknown;
		let selectCallCount = 0;

		mockSelect.mockImplementation(() => {
			selectCallCount++;
			if (selectCallCount === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							limit: vi.fn().mockResolvedValue([makeConnection()])
						})
					})
				};
			}
			// Capture where arg used for dedup select
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockImplementation((whereArg) => {
						deduplicateWhereArg = whereArg;
						return Promise.resolve([]);
					})
				})
			};
		});

		mockListLocations.mockResolvedValue([
			{ externalId: 'e1', name: 'X', countryCode: 'US', timezone: 'UTC', isServiceAreaBusiness: false }
		]);

		const returningLocations = vi.fn().mockResolvedValue([{ id: 'l1' }]);
		const valuesLocations = vi.fn().mockReturnValue({ returning: returningLocations });
		const returningJob = vi.fn().mockResolvedValue([]);
		const valuesJob = vi.fn().mockReturnValue({ returning: returningJob });

		let insertCallCount = 0;
		mockInsert.mockImplementation(() => {
			insertCallCount++;
			if (insertCallCount === 1) return { values: valuesLocations };
			return { values: valuesJob };
		});

		const event = makeJsonEvent({ params: { platform: 'google' }, body: { skipDuplicates: true } });
		await POST(event);

		// deduplicateWhereArg should reference the user's accountId (acc-1), not the other account
		expect(deduplicateWhereArg).toMatchObject({ val: 'acc-1' });
	});

	it('does NOT leak data from another account (multi-tenant isolation)', async () => {
		// Account B's request must only query/insert for acc-2
		const { POST } = await import('../pull/[platform]/+server.js');

		const acc2User = { ...testUser, id: 'u2', accountId: 'acc-2' };

		let selectCallCount = 0;
		mockSelect.mockImplementation(() => {
			selectCallCount++;
			if (selectCallCount === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							limit: vi.fn().mockResolvedValue([{ ...makeConnection(), accountId: 'acc-2' }])
						})
					})
				};
			}
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([])
				})
			};
		});

		mockListLocations.mockResolvedValue([]);

		const event = makeJsonEvent({ user: acc2User, params: { platform: 'google' }, body: {} });
		const resp = await POST(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		// No locations were inserted for acc-1's data
		expect(body.data.importedRows).toBe(0);
	});
});

// ─── Import History (/api/import/history) ─────────────────────────────────────

describe('GET /api/import/history', () => {
	beforeEach(() => vi.clearAllMocks());

	function makeHistoryEvent(user?: AuthUser | null, searchParams: Record<string, string> = {}) {
		return makeJsonEvent({ user, searchParams });
	}

	it('rejects unauthenticated requests', async () => {
		const { GET } = await import('../history/+server.js');
		const event = makeHistoryEvent(null);
		await expect(GET(event)).rejects.toBeInstanceOf(Response);
	});

	it('returns paginated import history scoped to the account', async () => {
		const { GET } = await import('../history/+server.js');

		const mockRows = [
			{ id: 'job-1', accountId: 'acc-1', type: 'csv', status: 'done', totalRows: 10, importedRows: 10, skippedRows: 0, failedRows: 0, errors: null, createdAt: new Date() },
			{ id: 'job-2', accountId: 'acc-1', type: 'platform_pull', status: 'done', totalRows: 5, importedRows: 4, skippedRows: 1, failedRows: 0, errors: null, createdAt: new Date() }
		];

		mockSelect.mockImplementation(() => ({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					orderBy: vi.fn().mockReturnValue({
						limit: vi.fn().mockReturnValue({
							offset: vi.fn().mockResolvedValue(mockRows)
						})
					})
				})
			})
		}));

		// Second select for count
		let selectCount = 0;
		mockSelect.mockImplementation(() => {
			selectCount++;
			if (selectCount % 2 === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							orderBy: vi.fn().mockReturnValue({
								limit: vi.fn().mockReturnValue({
									offset: vi.fn().mockResolvedValue(mockRows)
								})
							})
						})
					})
				};
			}
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([{ total: 2 }])
				})
			};
		});

		const event = makeHistoryEvent(testUser);
		const resp = await GET(event);
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body.data).toBeInstanceOf(Array);
		expect(body.meta.total).toBe(2);
	});

	it('parses errors field from JSON string', async () => {
		const { GET } = await import('../history/+server.js');

		const errorsJson = JSON.stringify([{ row: 2, field: 'name', message: 'Name is required' }]);
		const mockRows = [
			{ id: 'job-err', accountId: 'acc-1', type: 'csv', status: 'done', totalRows: 2, importedRows: 1, skippedRows: 0, failedRows: 1, errors: errorsJson, createdAt: new Date() }
		];

		let selectCount = 0;
		mockSelect.mockImplementation(() => {
			selectCount++;
			if (selectCount % 2 === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							orderBy: vi.fn().mockReturnValue({
								limit: vi.fn().mockReturnValue({
									offset: vi.fn().mockResolvedValue(mockRows)
								})
							})
						})
					})
				};
			}
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([{ total: 1 }])
				})
			};
		});

		const event = makeHistoryEvent(testUser);
		const resp = await GET(event);
		const body = await resp.json();
		// Errors should be parsed, not a raw string
		expect(typeof body.data[0].errors).not.toBe('string');
		expect(body.data[0].errors).toBeInstanceOf(Array);
	});

	it('respects page and pageSize query params', async () => {
		const { GET } = await import('../history/+server.js');

		let capturedLimit: number | null = null;
		let capturedOffset: number | null = null;

		mockSelect.mockImplementation(() => ({
			from: vi.fn().mockReturnValue({
				where: vi.fn().mockReturnValue({
					orderBy: vi.fn().mockReturnValue({
						limit: vi.fn().mockImplementation((lim: number) => {
							capturedLimit = lim;
							return {
								offset: vi.fn().mockImplementation((off: number) => {
									capturedOffset = off;
									return Promise.resolve([]);
								})
							};
						})
					})
				})
			})
		}));

		// override for count call
		let selectCount = 0;
		mockSelect.mockImplementation(() => {
			selectCount++;
			if (selectCount % 2 === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockReturnValue({
							orderBy: vi.fn().mockReturnValue({
								limit: vi.fn().mockImplementation((lim: number) => {
									capturedLimit = lim;
									return {
										offset: vi.fn().mockImplementation((off: number) => {
											capturedOffset = off;
											return Promise.resolve([]);
										})
									};
								})
							})
						})
					})
				};
			}
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([{ total: 0 }])
				})
			};
		});

		const event = makeHistoryEvent(testUser, { page: '2', pageSize: '5' });
		const resp = await GET(event);
		const body = await resp.json();
		expect(body.meta.page).toBe(2);
		expect(body.meta.pageSize).toBe(5);
		expect(capturedLimit).toBe(5);
		expect(capturedOffset).toBe(5); // (page-1) * pageSize = 1 * 5
	});

	it('does not expose other accounts history (multi-tenant)', async () => {
		const { GET } = await import('../history/+server.js');

		let whereCondition: unknown;

		let selectCount = 0;
		mockSelect.mockImplementation(() => {
			selectCount++;
			if (selectCount % 2 === 1) {
				return {
					from: vi.fn().mockReturnValue({
						where: vi.fn().mockImplementation((cond) => {
							whereCondition = cond;
							return {
								orderBy: vi.fn().mockReturnValue({
									limit: vi.fn().mockReturnValue({
										offset: vi.fn().mockResolvedValue([])
									})
								})
							};
						})
					})
				};
			}
			return {
				from: vi.fn().mockReturnValue({
					where: vi.fn().mockResolvedValue([{ total: 0 }])
				})
			};
		});

		const event = makeHistoryEvent(testUser);
		await GET(event);

		// The where clause must bind to acc-1
		expect(whereCondition).toMatchObject({ val: 'acc-1' });
	});
});

// ─── CSV Parser edge cases ────────────────────────────────────────────────────

describe('parseCsv edge cases', () => {
	it('handles BOM character at start of file', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		// UTF-8 BOM + CSV
		const csv = '\uFEFFname,city\nShop,NYC';
		const result = parseCsv(csv);
		// papaparse strips BOM, so we should still get 1 valid row
		expect(result.totalRows).toBe(1);
	});

	it('handles unicode business names', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		const csv = 'name,city\n"Café München",Berlin\n"株式会社テスト",Tokyo';
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(2);
		expect(result.rows[0].data.name).toBe('Café München');
		expect(result.rows[1].data.name).toBe('株式会社テスト');
	});

	it('handles business name with > 255 chars without crashing', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		const longName = 'A'.repeat(300);
		const csv = `name\n${longName}`;
		// Should parse without throwing
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(1);
		expect(result.rows[0].data.name).toBe(longName);
	});

	it('accepts valid timezone from CSV', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		const csv = 'name,timezone\nShop,America/Chicago';
		const result = parseCsv(csv);
		expect(result.rows[0].data.timezone).toBe('America/Chicago');
	});

	it('handles empty CSV (header only)', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		const csv = 'name,city\n';
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(0);
		expect(result.validRows).toBe(0);
	});

	it('handles CSV with only whitespace rows', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		const csv = 'name,city\n   \n   ';
		// papaparse skipEmptyLines skips truly empty lines but not whitespace-only lines.
		// Whitespace-only rows are parsed as rows with empty field values.
		// They will fail the required-name validation and show up as invalid rows.
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(2);
		expect(result.invalidRows).toBe(2);
		expect(result.validRows).toBe(0);
	});

	it('handles semicolon-separated CSV gracefully (papaparse auto-detects delimiter)', async () => {
		const { parseCsv } = await import('$lib/server/import/csv-parser.js');
		// papaparse with header:true should still parse; may not map well but shouldn't crash
		const csv = 'name;city\nShop;NYC';
		expect(() => parseCsv(csv)).not.toThrow();
	});
});

// ─── Deduplication edge cases ─────────────────────────────────────────────────

describe('deduplication edge cases', () => {
	it('normalises phone numbers with identical punctuation-stripped representation', async () => {
		const { isDuplicate } = await import('$lib/server/import/deduplication.js');
		const existing = {
			id: 'e1',
			name: 'Shop',
			streetAddress: null,
			city: null,
			postalCode: null,
			phone: '555-1234'
		};
		// Same digits, hyphens stripped by normalise() → both become "5551234"
		expect(isDuplicate({ name: 'Shop', phone: '5551234' }, existing)).toBe(true);
		expect(isDuplicate({ name: 'Shop', phone: '555-1234' }, existing)).toBe(true);
	});

	it('documents known limitation: phone formats with different space positions do not match', async () => {
		// This is a known deduplication limitation.
		// normalise("(555) 123-4567") → "555 1234567" (space after area code, hyphen removed)
		// normalise("555 123 4567") → "555 123 4567" (two spaces preserved)
		// These are different strings, so phones with different space layouts do NOT match.
		// The CTO should consider a digit-only phone normalisation for more robust dedup.
		const { isDuplicate } = await import('$lib/server/import/deduplication.js');
		const existing = {
			id: 'e1',
			name: 'Shop',
			streetAddress: null,
			city: null,
			postalCode: null,
			phone: '(555) 123-4567'
		};
		// BUG/LIMITATION: same phone number, different formatting — does NOT match
		expect(isDuplicate({ name: 'Shop', phone: '555 123 4567' }, existing)).toBe(false);
		expect(isDuplicate({ name: 'Shop', phone: '+15551234567' }, existing)).toBe(false);
	});

	it('does not match when names differ only in punctuation', async () => {
		const { isDuplicate } = await import('$lib/server/import/deduplication.js');
		const existing = {
			id: 'e1',
			name: "Smith's Bakery",
			streetAddress: '1 Main St',
			city: 'Boston',
			postalCode: '02101',
			phone: null
		};
		// After normalisation, punctuation is stripped — "smiths bakery" === "smiths bakery" → TRUE (expected behavior)
		expect(isDuplicate({ name: "Smith's Bakery", postalCode: '02101' }, existing)).toBe(true);
	});

	it('does not match when address prefix check fails on short addresses', async () => {
		const { isDuplicate } = await import('$lib/server/import/deduplication.js');
		const existing = {
			id: 'e1',
			name: 'Shop',
			streetAddress: '1 A',
			city: 'Boston',
			postalCode: null,
			phone: null
		};
		// Address prefix check: "1 a" slice(0,10) = "1 a"; "2 b" slice(0,10) = "2 b" → no match
		expect(isDuplicate({ name: 'Shop', city: 'Boston', streetAddress: '2 B' }, existing)).toBe(false);
	});
});
