/**
 * Integration tests for the platform-photos API endpoints:
 *   GET    /api/locations/[id]/photos
 *   POST   /api/locations/[id]/photos      (multipart upload)
 *   DELETE /api/locations/[id]/photos/[photoId]
 *   POST   /api/locations/bulk-photos
 *
 * DB, MinIO, queues, and photos service are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ────────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: { select: mockSelect, insert: mockInsert, update: mockUpdate }
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'loc_id', accountId: 'loc_accountId' }
}));

vi.mock('$lib/server/db/schema/location_photos.js', () => ({
	locationPhotos: {
		id: 'lp_id',
		mediaId: 'lp_mediaId',
		locationId: 'lp_locationId',
		platform: 'lp_platform',
		category: 'lp_category',
		syncStatus: 'lp_syncStatus'
	}
}));

// ── Auth mock ─────────────────────────────────────────────────────────────────

const mockUser: AuthUser = {
	id: 'user-1',
	accountId: 'acct-1',
	role: 'admin',
	email: 'test@example.com',
	name: 'Test User'
};

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: vi.fn(() => mockUser),
	requireApiKeyScope: vi.fn()
}));

vi.mock('$lib/server/api/errors.js', () => ({
	notFound: (msg: string) => new Response(JSON.stringify({ error: `${msg} not found` }), { status: 404 }),
	internalError: () => new Response(JSON.stringify({ error: 'Internal error' }), { status: 500 }),
	forbidden: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
	badRequest: (msg: string) => new Response(JSON.stringify({ error: msg }), { status: 400 }),
	tooManyRequests: (msg: string) => new Response(JSON.stringify({ error: msg }), { status: 429 })
}));

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, resetInSecs: 60 })
}));

// ── MinIO mock ────────────────────────────────────────────────────────────────

vi.mock('$lib/server/minio.js', () => ({
	getPresignedUrl: vi.fn().mockResolvedValue('https://minio.example.com/photo.jpg')
}));

// ── Photos service mock ───────────────────────────────────────────────────────

const mockUploadLocationPhoto = vi.fn();
const mockListLocationPhotos = vi.fn();
const mockDeleteLocationPhoto = vi.fn();
const mockBulkUploadPhoto = vi.fn();

vi.mock('$lib/server/photos.js', () => ({
	uploadLocationPhoto: mockUploadLocationPhoto,
	listLocationPhotos: mockListLocationPhotos,
	deleteLocationPhoto: mockDeleteLocationPhoto,
	bulkUploadPhoto: mockBulkUploadPhoto
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(overrides: Partial<RequestEvent> = {}): RequestEvent {
	return {
		params: { id: 'loc-1' },
		url: new URL('http://localhost/api/locations/loc-1/photos'),
		request: new Request('http://localhost/api/locations/loc-1/photos'),
		locals: { user: mockUser },
		...overrides
	} as unknown as RequestEvent;
}

const mockPhotoRow = {
	id: 'photo-1',
	mediaId: 'media-1',
	locationId: 'loc-1',
	platform: 'google',
	category: 'EXTERIOR',
	externalId: 'accounts/123/locations/456/media/789',
	syncStatus: 'synced',
	syncError: null,
	syncedAt: new Date(),
	createdAt: new Date(),
	updatedAt: new Date(),
	objectKey: 'acct-1/loc-1/photo.jpg',
	contentType: 'image/jpeg',
	fileSizeBytes: 204800,
	widthPx: 1600,
	heightPx: 1200,
	altText: null,
	originalFilename: 'storefront.jpg'
};

// ── GET /api/locations/[id]/photos ────────────────────────────────────────────

describe('GET /api/locations/[id]/photos', () => {
	beforeEach(() => {
		vi.clearAllMocks();

		// DB: verify location ownership
		const chain = { from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-1' }]) };
		mockSelect.mockReturnValue(chain);

		// Photos service returns mocked rows
		mockListLocationPhotos.mockResolvedValue([mockPhotoRow]);
	});

	it('returns photos with presigned URLs', async () => {
		const { GET } = await import('../[id]/photos/+server.js');
		const event = makeEvent();
		const res = await GET(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data).toHaveLength(1);
		expect(body.data[0].url).toBe('https://minio.example.com/photo.jpg');
		expect(body.data[0].platform).toBe('google');
		expect(body.data[0].syncStatus).toBe('synced');
	});

	it('returns 404 when location not owned', async () => {
		const chain = { from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([]) };
		mockSelect.mockReturnValue(chain);

		const { GET } = await import('../[id]/photos/+server.js');
		const event = makeEvent();
		await expect(GET(event)).rejects.toMatchObject({ status: 404 });
	});
});

// ── POST /api/locations/[id]/photos ───────────────────────────────────────────

describe('POST /api/locations/[id]/photos', () => {
	const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(16).fill(0)]);

	function makeFile(name: string, buffer: Buffer): File {
		return new File([buffer], name, { type: 'image/jpeg' });
	}

	beforeEach(() => {
		vi.clearAllMocks();

		const chain = { from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-1' }]) };
		mockSelect.mockReturnValue(chain);

		mockUploadLocationPhoto.mockResolvedValue([{ ...mockPhotoRow, syncStatus: 'pending' }]);
	});

	it('returns 201 and photo rows on success', async () => {
		const { POST } = await import('../[id]/photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		fd.append('category', 'EXTERIOR');
		const event = makeEvent({
			request: new Request('http://localhost/api/locations/loc-1/photos', {
				method: 'POST',
				body: fd
			})
		});
		const res = await POST(event);
		expect(res.status).toBe(201);
		const body = await res.json();
		expect(Array.isArray(body.data)).toBe(true);
		expect(mockUploadLocationPhoto).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: 'acct-1',
				locationId: 'loc-1',
				category: 'EXTERIOR'
			})
		);
	});

	it('returns 400 when no file provided', async () => {
		const { POST } = await import('../[id]/photos/+server.js');
		const fd = new FormData();
		fd.append('category', 'EXTERIOR');
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 for invalid category', async () => {
		const { POST } = await import('../[id]/photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		fd.append('category', 'INVALID_CATEGORY');
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 403 for viewer role', async () => {
		const { requireAuth } = await import('$lib/server/api/auth.js');
		vi.mocked(requireAuth).mockReturnValueOnce({ ...mockUser, role: 'viewer' });

		const { POST } = await import('../[id]/photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});
});

// ── DELETE /api/locations/[id]/photos/[photoId] ───────────────────────────────

describe('DELETE /api/locations/[id]/photos/[photoId]', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockDeleteLocationPhoto.mockResolvedValue(undefined);
	});

	it('soft-deletes the photo and returns success', async () => {
		const { DELETE } = await import('../[id]/photos/[photoId]/+server.js');
		const event = makeEvent({
			params: { id: 'loc-1', photoId: 'photo-1' },
			request: new Request('http://localhost/', { method: 'DELETE' })
		});
		const res = await DELETE(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.deleted).toBe(true);
		expect(mockDeleteLocationPhoto).toHaveBeenCalledWith('photo-1', 'acct-1');
	});

	it('returns 404 when photo not found', async () => {
		mockDeleteLocationPhoto.mockRejectedValueOnce(new Error('Photo not found'));
		const { DELETE } = await import('../[id]/photos/[photoId]/+server.js');
		const event = makeEvent({
			params: { id: 'loc-1', photoId: 'nonexistent' },
			request: new Request('http://localhost/', { method: 'DELETE' })
		});
		await expect(DELETE(event)).rejects.toMatchObject({ status: 404 });
	});

	it('returns 403 for viewer role', async () => {
		const { requireAuth } = await import('$lib/server/api/auth.js');
		vi.mocked(requireAuth).mockReturnValueOnce({ ...mockUser, role: 'viewer' });
		const { DELETE } = await import('../[id]/photos/[photoId]/+server.js');
		const event = makeEvent({
			params: { id: 'loc-1', photoId: 'photo-1' },
			request: new Request('http://localhost/', { method: 'DELETE' })
		});
		await expect(DELETE(event)).rejects.toMatchObject({ status: 403 });
	});
});

// ── POST /api/locations/bulk-photos ───────────────────────────────────────────

describe('POST /api/locations/bulk-photos', () => {
	const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(16).fill(0)]);

	function makeFile(name: string, buffer: Buffer): File {
		return new File([buffer], name, { type: 'image/jpeg' });
	}

	beforeEach(() => {
		vi.clearAllMocks();
		mockBulkUploadPhoto.mockResolvedValue(
			new Map([
				['loc-1', [{ ...mockPhotoRow, locationId: 'loc-1', syncStatus: 'pending' }]],
				['loc-2', [{ ...mockPhotoRow, locationId: 'loc-2', syncStatus: 'pending' }]]
			])
		);
	});

	it('queues upload for all specified locations', async () => {
		const { POST } = await import('../../bulk-photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		fd.append('locationIds', JSON.stringify(['loc-1', 'loc-2']));
		fd.append('category', 'EXTERIOR');
		const event = makeEvent({
			request: new Request('http://localhost/api/locations/bulk-photos', { method: 'POST', body: fd })
		});
		const res = await POST(event);
		expect(res.status).toBe(202);
		const body = await res.json();
		expect(body.data.results).toHaveLength(2);
		expect(body.data.results[0].photoCount).toBe(1);
		expect(mockBulkUploadPhoto).toHaveBeenCalledWith(
			expect.objectContaining({
				accountId: 'acct-1',
				locationIds: ['loc-1', 'loc-2'],
				category: 'EXTERIOR'
			})
		);
	});

	it('returns 400 when no locationIds provided', async () => {
		const { POST } = await import('../../bulk-photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when more than 50 locations specified', async () => {
		const { POST } = await import('../../bulk-photos/+server.js');
		const locationIds = Array.from({ length: 51 }, (_, i) => `loc-${i}`);
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		fd.append('locationIds', JSON.stringify(locationIds));
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 400 });
	});

	it('returns 403 for viewer role', async () => {
		const { requireAuth } = await import('$lib/server/api/auth.js');
		vi.mocked(requireAuth).mockReturnValueOnce({ ...mockUser, role: 'viewer' });
		const { POST } = await import('../../bulk-photos/+server.js');
		const fd = new FormData();
		fd.append('file', makeFile('photo.jpg', JPEG_MAGIC));
		fd.append('locationIds', JSON.stringify(['loc-1']));
		const event = makeEvent({
			request: new Request('http://localhost/', { method: 'POST', body: fd })
		});
		await expect(POST(event)).rejects.toMatchObject({ status: 403 });
	});
});
