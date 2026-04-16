import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	pgEnum,
	unique
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { platformEnum } from './platform_connections.js';

export const listingSyncStatusEnum = pgEnum('listing_sync_status', [
	'not_synced',
	'syncing',
	'synced',
	'error',
	'pending_review' // platform is reviewing the listing
]);

// Per-platform state for each location
export const platformListings = pgTable(
	'platform_listings',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		platform: platformEnum('platform').notNull(),

		// External ID on the platform (e.g. Google location name "accounts/123/locations/456")
		externalId: varchar('external_id', { length: 512 }),

		// Public URL for the listing on the platform
		listingUrl: text('listing_url'),

		syncStatus: listingSyncStatusEnum('sync_status').notNull().default('not_synced'),

		// Snapshot of last successful sync payload (JSON)
		lastSyncedPayload: text('last_synced_payload'),
		lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),

		lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
		lastErrorMessage: text('last_error_message'),

		// Platform may have additional metadata (JSON)
		platformMetadata: text('platform_metadata'),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [unique('uq_platform_listing').on(t.locationId, t.platform)]
);

export type PlatformListing = typeof platformListings.$inferSelect;
export type NewPlatformListing = typeof platformListings.$inferInsert;
