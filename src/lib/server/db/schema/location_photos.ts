import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	pgEnum,
	uniqueIndex,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { media } from './media.js';
import { platformEnum } from './platform_connections.js';

/**
 * Photo categories supported by Google Business Profile and other platforms.
 * Maps to GBP's LocationAssociation.category values.
 */
export const photoCategoryEnum = pgEnum('photo_category', [
	'EXTERIOR',
	'INTERIOR',
	'PRODUCT',
	'AT_WORK',
	'FOOD_AND_DRINK',
	'MENU',
	'COMMON_AREA',
	'ROOMS',
	'TEAMS',
	'ADDITIONAL',
	'LOGO',
	'COVER'
]);

/**
 * Sync lifecycle for a photo on a platform:
 *  pending        — queued for upload, not yet sent
 *  uploading      — job is actively running
 *  synced         — successfully uploaded; externalId is set
 *  rejected       — platform rejected the photo (bad dimensions, content policy, etc.)
 *  pending_delete — deletion queued but not yet completed
 *  deleted        — removed from the platform
 */
export const photoSyncStatusEnum = pgEnum('photo_sync_status', [
	'pending',
	'uploading',
	'synced',
	'rejected',
	'pending_delete',
	'deleted'
]);

/**
 * Per-platform photo assignment.
 *
 * The `media` row holds the file in MinIO; this table tracks which platforms
 * each photo has been (or should be) published to.  One media file can be
 * assigned to multiple platforms for the same location.
 */
export const locationPhotos = pgTable(
	'location_photos',
	{
		id: uuid('id').primaryKey().defaultRandom(),

		/** The underlying file stored in MinIO */
		mediaId: uuid('media_id')
			.notNull()
			.references(() => media.id, { onDelete: 'cascade' }),

		/** The location this photo belongs to */
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),

		platform: platformEnum('platform').notNull(),

		/** Photo category (GBP EXTERIOR, LOGO, etc.) */
		category: photoCategoryEnum('category').notNull().default('ADDITIONAL'),

		/**
		 * Platform-native photo ID — null until the upload job completes.
		 * For GBP: "accounts/.../locations/.../media/..." resource name.
		 */
		externalId: varchar('external_id', { length: 512 }),

		syncStatus: photoSyncStatusEnum('sync_status').notNull().default('pending'),

		/** Last error message from the platform, if any */
		syncError: text('sync_error'),

		/** When the photo was successfully pushed to the platform */
		syncedAt: timestamp('synced_at', { withTimezone: true }),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		// One media file per platform per location (avoid duplicate uploads)
		uniqueIndex('uq_location_photos_media_platform').on(t.mediaId, t.platform),
		index('idx_location_photos_location_id').on(t.locationId),
		index('idx_location_photos_platform').on(t.platform),
		index('idx_location_photos_sync_status').on(t.syncStatus)
	]
);

export type LocationPhoto = typeof locationPhotos.$inferSelect;
export type NewLocationPhoto = typeof locationPhotos.$inferInsert;
