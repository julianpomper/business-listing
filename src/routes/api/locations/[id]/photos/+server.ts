/**
 * GET  /api/locations/[id]/photos  — list location photos (with sync status + presigned URLs)
 * POST /api/locations/[id]/photos  — upload a photo and assign it to one or more platforms
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { notFound, internalError, forbidden, badRequest, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { getPresignedUrl } from '$lib/server/minio.js';
import { uploadLocationPhoto, listLocationPhotos } from '$lib/server/photos.js';
import type { PhotoCategory, Platform } from '$lib/server/adapters/types.js';
import { z } from 'zod';

const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const VALID_CATEGORIES: PhotoCategory[] = [
	'EXTERIOR', 'INTERIOR', 'PRODUCT', 'AT_WORK', 'FOOD_AND_DRINK',
	'MENU', 'COMMON_AREA', 'ROOMS', 'TEAMS', 'ADDITIONAL', 'LOGO', 'COVER'
];

const VALID_PLATFORMS: Platform[] = [
	'google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'
];

const QuerySchema = z.object({
	platform: z.string().optional(),
	includeDeleted: z.string().optional().transform((v) => v === 'true' || v === '1')
});

function detectMimeFromBytes(buffer: Buffer): string | null {
	if (buffer.length < 4) return null;
	if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
	if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
	if (buffer.length >= 6 &&
		buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38 &&
		(buffer[4] === 0x37 || buffer[4] === 0x39) && buffer[5] === 0x61) return 'image/gif';
	if (buffer.length >= 12 &&
		buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
		buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'image/webp';
	if (buffer.length >= 12 &&
		buffer[4] === 0x66 && buffer[5] === 0x74 && buffer[6] === 0x79 && buffer[7] === 0x70) {
		const brand = buffer.subarray(8, 12).toString('ascii');
		if (brand === 'avif' || brand === 'avis') return 'image/avif';
	}
	return null;
}

/** GET /api/locations/[id]/photos */
export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const locationId = event.params.id!;

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const queryResult = QuerySchema.safeParse(Object.fromEntries(event.url.searchParams));
		const platform = queryResult.success && queryResult.data.platform
			? (queryResult.data.platform as Platform)
			: undefined;
		const includeDeleted = queryResult.success ? queryResult.data.includeDeleted : false;

		const rows = await listLocationPhotos(locationId, { platform, includeDeleted });

		// Attach presigned URLs (1 hour TTL)
		const data = await Promise.all(
			rows.map(async (row) => {
				let url: string | null = null;
				try {
					url = await getPresignedUrl(row.objectKey, 3600);
				} catch {
					// Non-fatal
				}
				return { ...row, url };
			})
		);

		return json({ data });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/photos]', err);
		throw internalError();
	}
}

/** POST /api/locations/[id]/photos — multipart upload */
export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const locationId = event.params.id!;

	if (user.role === 'viewer') throw forbidden();

	// Rate limit: 30 uploads per hour per account
	const rl = await checkRateLimit({
		key: `photo-upload:${user.accountId}`,
		limit: 30,
		windowSecs: 3600
	});
	if (!rl.allowed) throw tooManyRequests('Photo upload rate limit exceeded.');

	try {
		const [location] = await db
			.select({ id: locations.id })
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		const formData = await event.request.formData();
		const file = formData.get('file');
		const categoryRaw = (formData.get('category')?.toString() ?? 'ADDITIONAL').toUpperCase() as PhotoCategory;
		const altText = formData.get('altText')?.toString() ?? null;
		const caption = formData.get('caption')?.toString() ?? null;
		const platformsRaw = formData.get('platforms')?.toString();

		if (!(file instanceof File)) {
			throw badRequest('Field "file" is required and must be a file upload');
		}

		if (file.size > MAX_FILE_SIZE_BYTES) {
			throw badRequest(`File too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB`);
		}

		if (!VALID_CATEGORIES.includes(categoryRaw)) {
			throw badRequest(`Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}`);
		}

		// Parse platforms list (comma-separated or JSON array)
		let platforms: Platform[] | undefined;
		if (platformsRaw) {
			const list = platformsRaw.includes('[')
				? (JSON.parse(platformsRaw) as string[])
				: platformsRaw.split(',').map((s) => s.trim());
			platforms = list.filter((p): p is Platform => VALID_PLATFORMS.includes(p as Platform));
			if (platforms.length === 0) {
				throw badRequest('No valid platforms specified');
			}
		}

		const buffer = Buffer.from(await file.arrayBuffer());
		const contentType = detectMimeFromBytes(buffer);
		if (!contentType) {
			throw badRequest('Unable to determine file type. Upload a supported image format.');
		}
		if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
			throw badRequest(
				`Unsupported file type: ${contentType}. Allowed: ${ALLOWED_CONTENT_TYPES.join(', ')}`
			);
		}

		const photoRows = await uploadLocationPhoto({
			accountId: user.accountId,
			locationId,
			data: buffer,
			contentType,
			originalFilename: file.name,
			altText,
			caption,
			category: categoryRaw,
			platforms
		});

		return json({ data: photoRows }, { status: 201 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/[id]/photos]', err);
		throw internalError();
	}
}
