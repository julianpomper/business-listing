/**
 * POST /api/locations/bulk-photos
 *
 * Upload a single photo to multiple locations at once.
 * All locations must belong to the caller's account.
 *
 * Request: multipart/form-data
 *   file        — image file (required)
 *   locationIds — comma-separated or JSON array of location UUIDs (required)
 *   category    — photo category (default: ADDITIONAL)
 *   platforms   — comma-separated or JSON array of platform names (default: all active)
 *   altText     — optional alt text
 *   caption     — optional caption
 *
 * Response 202: { data: { results: Array<{ locationId, photoCount, error? }> } }
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { internalError, forbidden, badRequest, tooManyRequests } from '$lib/server/api/errors.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { bulkUploadPhoto } from '$lib/server/photos.js';
import type { PhotoCategory, Platform } from '$lib/server/adapters/types.js';

const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_LOCATIONS = 50;

const VALID_CATEGORIES: PhotoCategory[] = [
	'EXTERIOR', 'INTERIOR', 'PRODUCT', 'AT_WORK', 'FOOD_AND_DRINK',
	'MENU', 'COMMON_AREA', 'ROOMS', 'TEAMS', 'ADDITIONAL', 'LOGO', 'COVER'
];

const VALID_PLATFORMS: Platform[] = [
	'google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'
];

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

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	// Rate limit: 10 bulk uploads per hour per account (each can target up to 50 locations)
	const rl = await checkRateLimit({
		key: `bulk-photo-upload:${user.accountId}`,
		limit: 10,
		windowSecs: 3600
	});
	if (!rl.allowed) throw tooManyRequests('Bulk photo upload rate limit exceeded.');

	try {
		const formData = await event.request.formData();
		const file = formData.get('file');
		const locationIdsRaw = formData.get('locationIds')?.toString();
		const categoryRaw = (formData.get('category')?.toString() ?? 'ADDITIONAL').toUpperCase() as PhotoCategory;
		const altText = formData.get('altText')?.toString() ?? null;
		const caption = formData.get('caption')?.toString() ?? null;
		const platformsRaw = formData.get('platforms')?.toString();

		if (!(file instanceof File)) {
			throw badRequest('Field "file" is required and must be a file upload');
		}

		if (!locationIdsRaw) {
			throw badRequest('Field "locationIds" is required');
		}

		if (file.size > MAX_FILE_SIZE_BYTES) {
			throw badRequest(`File too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB`);
		}

		if (!VALID_CATEGORIES.includes(categoryRaw)) {
			throw badRequest(`Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}`);
		}

		// Parse locationIds (comma-separated or JSON array)
		const locationIds: string[] = locationIdsRaw.includes('[')
			? (JSON.parse(locationIdsRaw) as string[])
			: locationIdsRaw.split(',').map((s) => s.trim()).filter(Boolean);

		if (locationIds.length === 0) {
			throw badRequest('At least one locationId is required');
		}

		if (locationIds.length > MAX_LOCATIONS) {
			throw badRequest(`Cannot upload to more than ${MAX_LOCATIONS} locations at once`);
		}

		// Parse platforms list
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

		const resultsMap = await bulkUploadPhoto({
			accountId: user.accountId,
			locationIds,
			data: buffer,
			contentType,
			originalFilename: file.name,
			altText,
			caption,
			category: categoryRaw,
			platforms
		});

		const results = locationIds.map((locationId) => {
			const photoRows = resultsMap.get(locationId);
			if (!photoRows) {
				return { locationId, photoCount: 0, error: 'Location not found or not owned by account' };
			}
			return { locationId, photoCount: photoRows.length };
		});

		return json({ data: { results } }, { status: 202 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/locations/bulk-photos]', err);
		throw internalError();
	}
}
