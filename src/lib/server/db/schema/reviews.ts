import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	smallint,
	boolean,
	pgEnum,
	unique
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { platformEnum } from './platform_connections.js';

export const reviewStatusEnum = pgEnum('review_status', [
	'new',
	'read',
	'replied',
	'flagged',
	'archived'
]);

export const reviews = pgTable(
	'reviews',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		platform: platformEnum('platform').notNull(),

		// External review ID on the platform
		externalId: varchar('external_id', { length: 512 }).notNull(),

		// Reviewer info
		reviewerName: varchar('reviewer_name', { length: 255 }),
		reviewerPhotoUrl: text('reviewer_photo_url'),

		// Rating (1-5, null if text-only)
		rating: smallint('rating'),

		// Review content
		body: text('body'),
		language: varchar('language', { length: 10 }).default('en'),

		status: reviewStatusEnum('status').notNull().default('new'),

		// Owner reply
		replyText: text('reply_text'),
		repliedAt: timestamp('replied_at', { withTimezone: true }),
		repliedByUserId: uuid('replied_by_user_id'),

		isVerified: boolean('is_verified').notNull().default(false),

		// When the review was originally posted on the platform
		reviewedAt: timestamp('reviewed_at', { withTimezone: true }),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		unique('reviews_location_id_platform_external_id_unique').on(
			table.locationId,
			table.platform,
			table.externalId
		)
	]
);

export type Review = typeof reviews.$inferSelect;
export type NewReview = typeof reviews.$inferInsert;
