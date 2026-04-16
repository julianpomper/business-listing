/**
 * Unit tests for /api/locations/[id]/media routes (EAS-53).
 *
 * MinIO and DB calls are mocked — no real infrastructure required.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ─── DB mock ──────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockDelete = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		delete: mockDelete
	}
}));

// ─── Schema mock ──────────────────────────────────────────────────────────────

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'id', accountId: 'account_id' },
	media: { id: 'id', locationId: 'location_id', accountId: 'account_id', objectKey: 'object_key', type: 'type' },
	platformListings: { id: 'id', locationId: 'location_id', platform: 'platform' },
	syncQueue: { id: 'id', locationId: 'location_id', platform: 'platform', jobType: 'job_type', status: 'status', priority: 'priority' }
}));

vi.mock('$lib/server/db/schema/sync_queue.js', () => ({
	syncQueue: { id: 'id', locationId: 'location_id', platform: 'platform', jobType: 'job_type', status: 'status', priority: 'priority' }
}));

vi.mock('$lib/server/db/schema/platform_listings.js', () => ({
	platformListings: { id: 'id', locationId: 'location_id', platform: 'platform' }
}));

// ─── MinIO mock ───────────────────────────────────────────────────────────────

const mockUploadObject = vi.fn();
const mockGetPresignedUrl = vi.fn();
const mockDeleteObject = vi.fn();

vi.mock('$lib/server/minio.js', () => ({
	uploadObject: (...args: unknown[]) => mockUploadObject(...args),
	getPresignedUrl: (...args: unknown[]) => mockGetPresignedUrl(...args),
	deleteObject: (...args: unknown[]) => mockDeleteObject(...args)
}));

// ─── Queue mock ───────────────────────────────────────────────────────────────

const mockEnqueueSyncJob = vi.fn();

vi.mock('$lib/server/queue/queues.js', () => ({
	enqueueSyncJob: (...args: unknown[]) => mockEnqueueSyncJob(...args)
}));

// ─── Auth mock ────────────────────────────────────────────────────────────────

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: (event: RequestEvent) => (event as unknown as { locals: { user: AuthUser } }).locals.user,
	requireApiKeyScope: vi.fn() // no-op in tests (session auth has no scopes)
}));

const mockCheckRateLimit = vi.fn().mockResolvedValue({ allowed: true, remaining: 10, resetInSecs: 3600 });

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args)
}));

// ─── drizzle-orm stubs ────────────────────────────────────────────────────────

vi.mock('drizzle-orm', () => ({
	eq: (a: unknown, b: unknown) => ({ type: 'eq', a, b }),
	and: (...args: unknown[]) => ({ type: 'and', args }),
	asc: (col: unknown) => ({ type: 'asc', col })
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

function makeEvent(params: Record<string, string>, user: AuthUser = adminUser, overrides: Record<string, unknown> = {}): RequestEvent {
	return {
		params,
		locals: { user },
		url: new URL('http://localhost'),
		request: {
			formData: vi.fn(),
			...overrides
		}
	} as unknown as RequestEvent;
}

/** Build a chainable DB select mock for a location ownership check */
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

/** Build a chainable DB select that returns data after orderBy */
function mediaListChain(data: unknown[]) {
	return {
		from: () => ({
			where: () => ({
				then: undefined,
				orderBy: async () => data
			})
		})
	};
}

/** DB insert chain that returns the first provided value */
function insertChain(row: unknown) {
	return {
		values: () => ({
			returning: async () => [row]
		})
	};
}

/** DB delete chain */
function deleteChain() {
	return {
		where: async () => []
	};
}

/** DB select chain with .limit(1) */
function selectWithLimit(data: unknown[]) {
	return {
		from: () => ({
			where: () => ({
				then: undefined,
				limit: async () => data
			})
		})
	};
}

/** DB select chain returning data immediately (no limit) */
function selectDirect(data: unknown[]) {
	return {
		from: () => ({
			where: async () => data
		})
	};
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GET /api/locations/[id]/media', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 404 when location not found', async () => {
		mockSelect.mockReturnValueOnce(locationChain(false));
		const { GET } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' });
		let thrown: unknown;
		try {
			await GET(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns media list with presigned URLs', async () => {
		const fakeMedia = [
			{ id: 'm-1', objectKey: 'accounts/acct-1/locations/loc-1/abc.jpg', type: 'photo', altText: null, fileSizeBytes: 1024, createdAt: new Date(), sortOrder: 0 }
		];

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(mediaListChain(fakeMedia));

		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/abc.jpg');

		const { GET } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' });
		const res = await GET(event);
		const body = await res.json();

		expect(res.status).toBe(200);
		expect(body.data).toHaveLength(1);
		expect(body.data[0].url).toBe('https://minio/presigned/abc.jpg');
	});
});

describe('POST /api/locations/[id]/media', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 403 when viewer tries to upload', async () => {
		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, viewerUser, {
			formData: vi.fn().mockResolvedValue(new FormData())
		});
		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('returns 400 when no file provided', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		const formData = new FormData();
		// No file

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});
		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('returns 400 for unsupported content type', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		const file = new File(['data'], 'test.bmp', { type: 'image/bmp' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});
		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('uploads file, creates DB record, enqueues sync jobs', async () => {
		const fakeMedia = { id: 'm-new', objectKey: 'accounts/acct-1/locations/loc-1/uuid.jpg', type: 'photo', altText: null, fileSizeBytes: 512, createdAt: new Date() };
		const fakeListing = { id: 'pl-1', platform: 'google' };
		const fakeSyncQueueRow = { id: 'sq-1' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			// Platform listings
			.mockReturnValueOnce({ from: () => ({ where: async () => [fakeListing] }) });

		// First insert = media, second = syncQueue row
		mockInsert
			.mockReturnValueOnce(insertChain(fakeMedia))
			.mockReturnValueOnce(insertChain(fakeSyncQueueRow));

		mockUploadObject.mockResolvedValue({
			objectKey: 'accounts/acct-1/locations/loc-1/uuid.jpg',
			bucketName: 'listflow-media',
			etag: 'abc',
			contentType: 'image/jpeg',
			fileSizeBytes: 512
		});
		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/uuid.jpg');
		mockEnqueueSyncJob.mockResolvedValue('job-1');

		// Use valid JPEG magic bytes (FF D8 FF) so the magic-byte check passes
		const jpegBytes = new Uint8Array(512);
		jpegBytes[0] = 0xff; jpegBytes[1] = 0xd8; jpegBytes[2] = 0xff;
		const file = new File([jpegBytes], 'photo.jpg', { type: 'image/jpeg' });
		const formData = new FormData();
		formData.append('file', file);
		formData.append('type', 'photo');

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		const res = await POST(event);
		const body = await res.json();

		expect(res.status).toBe(201);
		expect(body.data.url).toBe('https://minio/presigned/uuid.jpg');
		expect(mockUploadObject).toHaveBeenCalledOnce();
		expect(mockEnqueueSyncJob).toHaveBeenCalledOnce();
	});
});

describe('DELETE /api/locations/[id]/media/[mediaId]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns 404 when location not found', async () => {
		mockSelect.mockReturnValueOnce(locationChain(false));
		const { DELETE } = await import('../[mediaId]/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });
		let thrown: unknown;
		try {
			await DELETE(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('returns 404 when media item not found', async () => {
		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(selectWithLimit([])); // no media

		const { DELETE } = await import('../[mediaId]/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'missing' });
		let thrown: unknown;
		try {
			await DELETE(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(404);
	});

	it('deletes from MinIO and DB', async () => {
		const fakeItem = { id: 'm-1', objectKey: 'accounts/acct-1/locations/loc-1/abc.jpg' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(selectWithLimit([fakeItem]));

		mockDelete.mockReturnValueOnce(deleteChain());
		mockDeleteObject.mockResolvedValue(undefined);

		const { DELETE } = await import('../[mediaId]/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });
		const res = await DELETE(event);
		const body = await res.json();

		expect(res.status).toBe(200);
		expect(body.data.deleted).toBe(true);
		expect(mockDeleteObject).toHaveBeenCalledWith(fakeItem.objectKey);
	});

	it('returns 403 when viewer tries to delete', async () => {
		const { DELETE } = await import('../[mediaId]/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' }, viewerUser);
		let thrown: unknown;
		try {
			await DELETE(event);
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(403);
	});

	it('DELETE WHERE clause includes accountId guard (defense-in-depth)', async () => {
		// This test verifies that the DB delete call includes accountId so that
		// a TOCTOU window cannot delete a different account's media.
		// BUG: currently the delete only uses eq(media.id, mediaId) — missing accountId.
		const fakeItem = { id: 'm-1', objectKey: 'accounts/acct-1/locations/loc-1/abc.jpg' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce(selectWithLimit([fakeItem]));

		let capturedWhere: unknown;
		mockDelete.mockReturnValueOnce({
			where: (clause: unknown) => {
				capturedWhere = clause;
				return Promise.resolve([]);
			}
		});
		mockDeleteObject.mockResolvedValue(undefined);

		const { DELETE } = await import('../[mediaId]/+server.js');
		const event = makeEvent({ id: 'loc-1', mediaId: 'm-1' });
		await DELETE(event);

		// The WHERE clause must be a compound AND that includes the accountId
		// If it is a plain eq (single condition), the accountId guard is absent.
		const whereObj = capturedWhere as { type?: string; args?: unknown[] };
		expect(whereObj.type).toBe('and');
		const args = whereObj.args ?? [];
		const hasAccountIdGuard = args.some((a) => {
			const arg = a as { type?: string; b?: unknown };
			return arg.type === 'eq' && arg.b === 'acct-1';
		});
		expect(hasAccountIdGuard).toBe(true);
	});
});

describe('POST /api/locations/[id]/media — edge cases', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 10, resetInSecs: 3600 });
	});

	it('returns 429 when rate limit is exceeded', async () => {
		mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0, resetInSecs: 3599 });

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(new FormData())
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(429);
	});

	it('returns 400 when file bytes do not match any recognised image format', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		// File claims to be JPEG but content is random zeros — no magic bytes
		const file = new File([new Uint8Array(20)], 'evil.jpg', { type: 'image/jpeg' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('detects content type from magic bytes and ignores client-supplied file.type', async () => {
		// File claims to be JPEG (file.type) but actually contains PNG magic bytes.
		// The server must detect PNG from content and use that type, not trust file.type.
		const fakeMedia = { id: 'm-png', objectKey: 'accounts/acct-1/locations/loc-1/uuid.png', type: 'photo', altText: null, fileSizeBytes: 64, createdAt: new Date() };
		const fakeSyncQueueRow = { id: 'sq-1' };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce({ from: () => ({ where: async () => [] }) }); // no listings

		mockInsert
			.mockReturnValueOnce(insertChain(fakeMedia))
			.mockReturnValueOnce(insertChain(fakeSyncQueueRow));

		mockUploadObject.mockResolvedValue({
			objectKey: 'accounts/acct-1/locations/loc-1/uuid.png',
			bucketName: 'listflow-media',
			etag: 'png-etag',
			contentType: 'image/png',
			fileSizeBytes: 64
		});
		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/uuid.png');

		// PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
		const pngBytes = new Uint8Array(64);
		pngBytes[0] = 0x89; pngBytes[1] = 0x50; pngBytes[2] = 0x4e; pngBytes[3] = 0x47;

		// Deliberately lie about type — server must ignore this
		const file = new File([pngBytes], 'sneaky.jpg', { type: 'image/jpeg' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		const res = await POST(event);
		expect(res.status).toBe(201);

		// Verify the upload was called with the DETECTED content type (image/png), not the client-supplied image/jpeg
		expect(mockUploadObject).toHaveBeenCalledWith(
			expect.objectContaining({ contentType: 'image/png' })
		);
	});

	it('returns 400 when file exceeds 10 MB limit', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		// Create a fake file reporting size > 10 MB (File.size is read-only from metadata)
		const TEN_MB = 10 * 1024 * 1024;
		const oversizedFile = new File([new Uint8Array(1)], 'big.jpg', { type: 'image/jpeg' });
		Object.defineProperty(oversizedFile, 'size', { value: TEN_MB + 1, configurable: true });

		const formData = new FormData();
		formData.append('file', oversizedFile);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('returns 400 when buffer is fewer than 4 bytes', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		// Only 3 bytes — detectMimeFromBytes returns null
		const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'tiny.jpg', { type: 'image/jpeg' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('detects GIF87a from magic bytes', async () => {
		const fakeMedia = { id: 'm-gif', objectKey: 'accounts/acct-1/locations/loc-1/uuid.gif', type: 'photo', altText: null, fileSizeBytes: 64, createdAt: new Date() };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce({ from: () => ({ where: async () => [] }) }); // no listings

		mockInsert.mockReturnValueOnce(insertChain(fakeMedia));
		mockUploadObject.mockResolvedValue({
			objectKey: 'accounts/acct-1/locations/loc-1/uuid.gif',
			bucketName: 'listflow-media',
			etag: 'gif-etag',
			contentType: 'image/gif',
			fileSizeBytes: 64
		});
		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/uuid.gif');

		// GIF87a: 47 49 46 38 37 61
		const gifBytes = new Uint8Array(64);
		gifBytes[0] = 0x47; gifBytes[1] = 0x49; gifBytes[2] = 0x46;
		gifBytes[3] = 0x38; gifBytes[4] = 0x37; gifBytes[5] = 0x61;

		const file = new File([gifBytes], 'anim.gif', { type: 'image/gif' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		const res = await POST(event);
		expect(res.status).toBe(201);
		expect(mockUploadObject).toHaveBeenCalledWith(
			expect.objectContaining({ contentType: 'image/gif' })
		);
	});

	it('detects WebP from magic bytes (RIFF + WEBP brand)', async () => {
		const fakeMedia = { id: 'm-webp', objectKey: 'accounts/acct-1/locations/loc-1/uuid.webp', type: 'photo', altText: null, fileSizeBytes: 64, createdAt: new Date() };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce({ from: () => ({ where: async () => [] }) });

		mockInsert.mockReturnValueOnce(insertChain(fakeMedia));
		mockUploadObject.mockResolvedValue({
			objectKey: 'accounts/acct-1/locations/loc-1/uuid.webp',
			bucketName: 'listflow-media',
			etag: 'webp-etag',
			contentType: 'image/webp',
			fileSizeBytes: 64
		});
		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/uuid.webp');

		// WebP: RIFF (0-3) + 4 byte file size + WEBP (8-11)
		const webpBytes = new Uint8Array(64);
		webpBytes[0] = 0x52; webpBytes[1] = 0x49; webpBytes[2] = 0x46; webpBytes[3] = 0x46; // RIFF
		webpBytes[8] = 0x57; webpBytes[9] = 0x45; webpBytes[10] = 0x42; webpBytes[11] = 0x50; // WEBP

		const file = new File([webpBytes], 'image.webp', { type: 'image/webp' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		const res = await POST(event);
		expect(res.status).toBe(201);
		expect(mockUploadObject).toHaveBeenCalledWith(
			expect.objectContaining({ contentType: 'image/webp' })
		);
	});

	it('rejects RIFF file that is not WebP (missing WEBP brand)', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		// RIFF header but "WAVE" brand — a WAV audio file, not WebP
		const wavBytes = new Uint8Array(64);
		wavBytes[0] = 0x52; wavBytes[1] = 0x49; wavBytes[2] = 0x46; wavBytes[3] = 0x46; // RIFF
		wavBytes[8] = 0x57; wavBytes[9] = 0x41; wavBytes[10] = 0x56; wavBytes[11] = 0x45; // WAVE

		const file = new File([wavBytes], 'audio.wav', { type: 'audio/wav' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});

	it('detects AVIF from magic bytes (ftyp box + avif brand)', async () => {
		const fakeMedia = { id: 'm-avif', objectKey: 'accounts/acct-1/locations/loc-1/uuid.avif', type: 'photo', altText: null, fileSizeBytes: 64, createdAt: new Date() };

		mockSelect
			.mockReturnValueOnce(locationChain(true))
			.mockReturnValueOnce({ from: () => ({ where: async () => [] }) });

		mockInsert.mockReturnValueOnce(insertChain(fakeMedia));
		mockUploadObject.mockResolvedValue({
			objectKey: 'accounts/acct-1/locations/loc-1/uuid.avif',
			bucketName: 'listflow-media',
			etag: 'avif-etag',
			contentType: 'image/avif',
			fileSizeBytes: 64
		});
		mockGetPresignedUrl.mockResolvedValue('https://minio/presigned/uuid.avif');

		// AVIF: 4-byte size + "ftyp" at 4–7 + "avif" brand at 8–11
		const avifBytes = new Uint8Array(64);
		avifBytes[4] = 0x66; avifBytes[5] = 0x74; avifBytes[6] = 0x79; avifBytes[7] = 0x70; // ftyp
		avifBytes[8] = 0x61; avifBytes[9] = 0x76; avifBytes[10] = 0x69; avifBytes[11] = 0x66; // avif

		const file = new File([avifBytes], 'image.avif', { type: 'image/avif' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		const res = await POST(event);
		expect(res.status).toBe(201);
		expect(mockUploadObject).toHaveBeenCalledWith(
			expect.objectContaining({ contentType: 'image/avif' })
		);
	});

	it('rejects MP4/MOV file whose ftyp brand is not avif/avis', async () => {
		mockSelect.mockReturnValueOnce(locationChain(true));

		// ftyp at offset 4 but brand "mp42" (a valid MP4 brand, not AVIF)
		const mp4Bytes = new Uint8Array(64);
		mp4Bytes[4] = 0x66; mp4Bytes[5] = 0x74; mp4Bytes[6] = 0x79; mp4Bytes[7] = 0x70; // ftyp
		mp4Bytes[8] = 0x6d; mp4Bytes[9] = 0x70; mp4Bytes[10] = 0x34; mp4Bytes[11] = 0x32; // mp42

		const file = new File([mp4Bytes], 'video.mp4', { type: 'video/mp4' });
		const formData = new FormData();
		formData.append('file', file);

		const { POST } = await import('../+server.js');
		const event = makeEvent({ id: 'loc-1' }, adminUser, {
			formData: vi.fn().mockResolvedValue(formData)
		});

		let thrown: unknown;
		try {
			await POST(event);
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toBeInstanceOf(Response);
		expect((thrown as Response).status).toBe(400);
	});
});
