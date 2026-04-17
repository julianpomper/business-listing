/**
 * Photo service — create, list, and soft-delete location photos.
 *
 * Responsibilities:
 *  - Persist uploaded files to MinIO via uploadObject()
 *  - Write a `media` row (the canonical file record)
 *  - Write a `location_photos` row per target platform (sync tracking)
 *  - Enqueue `photo_upload` BullMQ jobs via enqueueSyncJob()
 *  - On delete: mark location_photos as `pending_delete`, enqueue `delete_photo`
 *    (physical MinIO deletion happens after all platform deletions succeed)
 */

import { db } from '$lib/server/db.js';
import { media } from '$lib/server/db/schema/media.js';
import { locationPhotos } from '$lib/server/db/schema/location_photos.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { platformListings } from '$lib/server/db/schema/platform_listings.js';
import { syncQueue } from '$lib/server/db/schema/sync_queue.js';
import { eq, and, inArray } from 'drizzle-orm';
import { uploadObject, deleteObject } from '$lib/server/minio.js';
import { enqueueSyncJob } from '$lib/server/queue/queues.js';
import type { PhotoCategory } from '$lib/server/adapters/types.js';
import type { Platform } from '$lib/server/adapters/types.js';
import crypto from 'node:crypto';

export interface PhotoUploadInput {
	accountId: string;
	locationId: string;
	/** File buffer from the multipart upload */
	data: Buffer;
	contentType: string;
	originalFilename?: string;
	altText?: string | null;
	caption?: string | null;
	/** GBP photo category — defaults to ADDITIONAL */
	category?: PhotoCategory;
	/** Platforms to publish to. If omitted, uses all active platform listings */
	platforms?: Platform[];
}

export interface PhotoRow {
	id: string;
	mediaId: string;
	locationId: string;
	platform: string;
	category: string;
	externalId: string | null;
	syncStatus: string;
	syncError: string | null;
	syncedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
	// Joined from media
	objectKey: string;
	contentType: string | null;
	fileSizeBytes: number | null;
	widthPx: number | null;
	heightPx: number | null;
	altText: string | null;
	caption: string | null;
	originalFilename: string | null;
}

/**
 * Upload a photo for a location and enqueue platform sync jobs.
 * Returns the created `location_photos` rows (one per platform).
 */
export async function uploadLocationPhoto(
	input: PhotoUploadInput
): Promise<typeof locationPhotos.$inferSelect[]> {
	const {
		accountId,
		locationId,
		data,
		contentType,
		originalFilename,
		altText,
		caption,
		category = 'ADDITIONAL',
		platforms
	} = input;

	// Derive a stable object key: <accountId>/<locationId>/<uuid>.<ext>
	const ext = originalFilename?.split('.').pop() ?? contentType.split('/')[1] ?? 'jpg';
	const objectKey = `${accountId}/${locationId}/${crypto.randomUUID()}.${ext}`;

	// Upload to MinIO
	const uploaded = await uploadObject({ objectKey, data, contentType });

	// Map category to legacy media.type for backwards compat
	const mediaType = category === 'LOGO' ? 'logo' : category === 'COVER' ? 'cover' : 'photo';

	// Insert media row
	const [mediaRow] = await db
		.insert(media)
		.values({
			accountId,
			locationId,
			type: mediaType as 'photo' | 'logo' | 'cover',
			status: 'ready',
			objectKey,
			bucketName: uploaded.bucketName,
			contentType,
			fileSizeBytes: data.length,
			altText: altText ?? null,
			caption: caption ?? null,
			originalFilename: originalFilename ?? null
		})
		.returning();

	// Determine target platforms
	let targetPlatforms: Platform[];
	if (platforms && platforms.length > 0) {
		targetPlatforms = platforms;
	} else {
		// All platform listings for this location (regardless of sync status)
		const listings = await db
			.select({ platform: platformListings.platform })
			.from(platformListings)
			.where(eq(platformListings.locationId, locationId));
		targetPlatforms = listings.map((l) => l.platform as Platform);
	}

	if (targetPlatforms.length === 0) {
		// No platforms — still persist the media, just no sync rows
		return [];
	}

	// Insert one location_photos row per platform
	const photoRows = await db
		.insert(locationPhotos)
		.values(
			targetPlatforms.map((p) => ({
				mediaId: mediaRow.id,
				locationId,
				platform: p,
				category,
				syncStatus: 'pending' as const
			}))
		)
		.onConflictDoNothing()
		.returning();

	// Insert sync_queue rows + enqueue BullMQ jobs for each platform
	for (const photoRow of photoRows) {
		const [sqRow] = await db
			.insert(syncQueue)
			.values({
				locationId,
				platform: photoRow.platform,
				jobType: 'photo_upload',
				status: 'pending'
			})
			.returning({ id: syncQueue.id });

		await enqueueSyncJob('photo_upload', {
			locationId,
			platform: photoRow.platform,
			syncQueueId: sqRow.id,
			meta: {
				mediaId: mediaRow.id,
				locationPhotoId: photoRow.id
			}
		});
	}

	return photoRows;
}

/**
 * List photos for a location, optionally filtered by platform.
 */
export async function listLocationPhotos(
	locationId: string,
	opts?: { platform?: Platform; includeDeleted?: boolean }
): Promise<PhotoRow[]> {
	const conditions = [eq(locationPhotos.locationId, locationId)];
	if (opts?.platform) {
		conditions.push(eq(locationPhotos.platform, opts.platform));
	}
	if (!opts?.includeDeleted) {
		conditions.push(
			// Exclude hard-deleted and pending_delete rows that are done
			inArray(locationPhotos.syncStatus, ['pending', 'uploading', 'synced', 'rejected'])
		);
	}

	const rows = await db
		.select({
			id: locationPhotos.id,
			mediaId: locationPhotos.mediaId,
			locationId: locationPhotos.locationId,
			platform: locationPhotos.platform,
			category: locationPhotos.category,
			externalId: locationPhotos.externalId,
			syncStatus: locationPhotos.syncStatus,
			syncError: locationPhotos.syncError,
			syncedAt: locationPhotos.syncedAt,
			createdAt: locationPhotos.createdAt,
			updatedAt: locationPhotos.updatedAt,
			objectKey: media.objectKey,
			contentType: media.contentType,
			fileSizeBytes: media.fileSizeBytes,
			widthPx: media.widthPx,
			heightPx: media.heightPx,
			altText: media.altText,
			caption: media.caption,
			originalFilename: media.originalFilename
		})
		.from(locationPhotos)
		.innerJoin(media, eq(locationPhotos.mediaId, media.id))
		.where(and(...conditions))
		.orderBy(locationPhotos.createdAt);

	return rows as PhotoRow[];
}

/**
 * Soft-delete a location_photos row: marks it as `pending_delete` and
 * enqueues a `delete_photo` job to remove it from the platform.
 *
 * The media row and MinIO object are NOT deleted here — that happens after
 * all platform deletions succeed (or can be left to a cleanup job).
 */
export async function deleteLocationPhoto(
	locationPhotoId: string,
	accountId: string
): Promise<void> {
	// Load the photo row (join to location for accountId check)
	const [row] = await db
		.select({
			id: locationPhotos.id,
			locationId: locationPhotos.locationId,
			platform: locationPhotos.platform,
			syncStatus: locationPhotos.syncStatus,
			accountId: locations.accountId
		})
		.from(locationPhotos)
		.innerJoin(locations, eq(locationPhotos.locationId, locations.id))
		.where(eq(locationPhotos.id, locationPhotoId))
		.limit(1);

	if (!row || row.accountId !== accountId) {
		throw new Error('Photo not found');
	}

	if (row.syncStatus === 'deleted') {
		return; // Already done
	}

	await db
		.update(locationPhotos)
		.set({ syncStatus: 'pending_delete', updatedAt: new Date() })
		.where(eq(locationPhotos.id, locationPhotoId));

	// Enqueue platform deletion job
	const [sqRow] = await db
		.insert(syncQueue)
		.values({
			locationId: row.locationId,
			platform: row.platform,
			jobType: 'delete_photo',
			status: 'pending'
		})
		.returning({ id: syncQueue.id });

	await enqueueSyncJob('delete_photo', {
		locationId: row.locationId,
		platform: row.platform,
		syncQueueId: sqRow.id,
		meta: { locationPhotoId }
	});
}

/**
 * Bulk upload a photo to multiple locations at once.
 * All locations must belong to the same account.
 * Returns a map of locationId → created photo rows.
 */
export async function bulkUploadPhoto(input: {
	accountId: string;
	locationIds: string[];
	data: Buffer;
	contentType: string;
	originalFilename?: string;
	altText?: string | null;
	caption?: string | null;
	category?: PhotoCategory;
	platforms?: Platform[];
}): Promise<Map<string, typeof locationPhotos.$inferSelect[]>> {
	const results = new Map<string, typeof locationPhotos.$inferSelect[]>();

	// Verify all locations belong to the account
	const ownedLocations = await db
		.select({ id: locations.id })
		.from(locations)
		.where(
			and(
				inArray(locations.id, input.locationIds),
				eq(locations.accountId, input.accountId)
			)
		);

	const ownedIds = new Set(ownedLocations.map((l) => l.id));

	for (const locationId of input.locationIds) {
		if (!ownedIds.has(locationId)) continue;

		const photoRows = await uploadLocationPhoto({
			...input,
			locationId
		});
		results.set(locationId, photoRows);
	}

	return results;
}
