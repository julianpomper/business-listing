/**
 * GET  /api/locations/[id]/media  — list media for a location (with presigned URLs)
 * POST /api/locations/[id]/media  — upload a photo (multipart/form-data)
 *
 * EAS-53: Location media management
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations, media } from '$lib/server/db/schema/index.js';
import { syncQueue } from '$lib/server/db/schema/sync_queue.js';
import { platformListings } from '$lib/server/db/schema/platform_listings.js';
import { eq, and, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, badRequest, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { uploadObject, getPresignedUrl } from '$lib/server/minio.js';
import { enqueueSyncJob } from '$lib/server/queue/queues.js';
import { randomUUID } from 'crypto';
import { z } from 'zod';

const ALLOWED_CONTENT_TYPES = [
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/gif',
	'image/avif'
];

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const MediaTypeSchema = z.enum(['photo', 'logo', 'cover', 'video', 'menu', 'document']).default('photo');

/**
 * Magic byte signatures for allowed image types.
 * Verifies that file content matches its declared MIME type.
 */
const MAGIC_SIGNATURES: Record<string, Array<{ offset: number; bytes: number[] }>> = {
	'image/jpeg': [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
	'image/png':  [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47] }],
	'image/webp': [{ offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] }], // RIFF header; bytes 8-11 are "WEBP"
	'image/gif':  [
		{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] }, // GIF87a
		{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] }  // GIF89a
	],
	'image/avif': [{ offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] }]  // ftyp box
};

function verifyMagicBytes(buffer: Buffer, contentType: string): boolean {
	const sigs = MAGIC_SIGNATURES[contentType];
	if (!sigs) return false;
	return sigs.some(({ offset, bytes }) => {
		if (buffer.length < offset + bytes.length) return false;
		return bytes.every((b, i) => buffer[offset + i] === b);
	});
}

/** Strip internal storage fields before returning media items to clients */
function toPublicMedia(row: Record<string, unknown>, url: string | null) {
	return {
		id: row.id,
		locationId: row.locationId,
		type: row.type,
		status: row.status,
		contentType: row.contentType,
		fileSizeBytes: row.fileSizeBytes,
		altText: row.altText,
		caption: row.caption,
		originalFilename: row.originalFilename,
		sortOrder: row.sortOrder,
		createdAt: row.createdAt,
		url
	};
}

/** GET /api/locations/[id]/media */
export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const rows = await db
			.select()
			.from(media)
			.where(and(eq(media.locationId, locationId), eq(media.accountId, user.accountId)))
			.orderBy(asc(media.sortOrder), asc(media.createdAt));

		// Attach presigned URLs (1 hour TTL)
		const withUrls = await Promise.all(
			rows.map(async (row) => {
				let url: string | null = null;
				try {
					url = await getPresignedUrl(row.objectKey, 3600);
				} catch {
					// Non-fatal — return null url if MinIO unreachable
				}
				return toPublicMedia(row as Record<string, unknown>, url);
			})
		);

		return json({ data: withUrls });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/media]', err);
		throw internalError();
	}
}

/** POST /api/locations/[id]/media — multipart upload */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const locationId = event.params.id!;

	if (user.role === 'viewer') throw forbidden();

	// Rate limit: 20 uploads per hour per account
	const rl = await checkRateLimit({
		key: `media-upload:${user.accountId}`,
		limit: 20,
		windowSecs: 3600
	});
	if (!rl.allowed) throw tooManyRequests('Media upload rate limit exceeded. Please wait before trying again.');

	try {
		// Verify ownership
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Parse multipart form data
		const formData = await event.request.formData();
		const file = formData.get('file');
		const typeRaw = formData.get('type')?.toString() ?? 'photo';
		const altText = formData.get('altText')?.toString() ?? null;
		const caption = formData.get('caption')?.toString() ?? null;

		if (!(file instanceof File)) {
			throw badRequest('Field "file" is required and must be a file upload');
		}

		// Validate file type
		const contentType = file.type;
		if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
			throw badRequest(
				`Unsupported file type: ${contentType}. Allowed: ${ALLOWED_CONTENT_TYPES.join(', ')}`
			);
		}

		// Validate file size
		if (file.size > MAX_FILE_SIZE_BYTES) {
			throw badRequest(`File too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB`);
		}

		// Validate media type
		const mediaType = MediaTypeSchema.safeParse(typeRaw);
		if (!mediaType.success) {
			throw badRequest('Invalid media type');
		}

		// Build a unique object key: accounts/{accountId}/locations/{locationId}/{uuid}.{ext}
		const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg';
		const objectKey = `accounts/${user.accountId}/locations/${locationId}/${randomUUID()}.${ext}`;

		// Read file buffer
		const buffer = Buffer.from(await file.arrayBuffer());

		// Verify actual file content matches declared MIME type (magic bytes)
		if (!verifyMagicBytes(buffer, contentType)) {
			throw badRequest('File content does not match the declared file type');
		}

		// Upload to MinIO
		const uploadResult = await uploadObject({
			objectKey,
			data: buffer,
			contentType,
			metadata: {
				'x-amz-meta-account-id': user.accountId,
				'x-amz-meta-location-id': locationId
			}
		});

		// Create DB record
		const [inserted] = await db
			.insert(media)
			.values({
				accountId: user.accountId,
				locationId,
				type: mediaType.data,
				status: 'ready',
				objectKey: uploadResult.objectKey,
				bucketName: uploadResult.bucketName,
				contentType: uploadResult.contentType,
				fileSizeBytes: uploadResult.fileSizeBytes,
				altText,
				caption,
				originalFilename: file.name
			})
			.returning();

		// Enqueue photo_upload jobs for all active platform listings
		const listings = await db
			.select({ id: platformListings.id, platform: platformListings.platform })
			.from(platformListings)
			.where(eq(platformListings.locationId, locationId));

		for (const listing of listings) {
			// Create a sync_queue record
			const [sqRow] = await db
				.insert(syncQueue)
				.values({
					locationId,
					platform: listing.platform,
					jobType: 'photo_upload',
					status: 'pending',
					priority: 5
				})
				.returning({ id: syncQueue.id });

			await enqueueSyncJob('photo_upload', {
				locationId,
				platform: listing.platform,
				syncQueueId: sqRow.id,
				meta: { mediaId: inserted.id }
			});
		}

		// Return the new record with a presigned URL (strip internal storage fields)
		const url = await getPresignedUrl(inserted.objectKey, 3600);
		return json({ data: toPublicMedia(inserted as unknown as Record<string, unknown>, url) }, { status: 201 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/media]', err);
		throw internalError();
	}
}
