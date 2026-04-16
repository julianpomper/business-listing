import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	integer,
	pgEnum
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { accounts } from './accounts.js';

export const mediaTypeEnum = pgEnum('media_type', [
	'photo',
	'logo',
	'cover',
	'video',
	'menu',
	'document'
]);

export const mediaStatusEnum = pgEnum('media_status', [
	'pending',
	'processing',
	'ready',
	'error',
	'deleted'
]);

export const media = pgTable('media', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'cascade' }),
	locationId: uuid('location_id').references(() => locations.id, { onDelete: 'cascade' }),

	type: mediaTypeEnum('type').notNull().default('photo'),
	status: mediaStatusEnum('status').notNull().default('pending'),

	// MinIO object key (bucket key, not full URL — URL derived at runtime)
	objectKey: text('object_key').notNull(),
	bucketName: varchar('bucket_name', { length: 100 }).notNull(),
	contentType: varchar('content_type', { length: 100 }),
	fileSizeBytes: integer('file_size_bytes'),

	// Image dimensions
	widthPx: integer('width_px'),
	heightPx: integer('height_px'),

	// Display metadata
	altText: text('alt_text'),
	caption: text('caption'),
	sortOrder: integer('sort_order').notNull().default(0),

	// Original filename from upload
	originalFilename: varchar('original_filename', { length: 255 }),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export type Media = typeof media.$inferSelect;
export type NewMedia = typeof media.$inferInsert;
