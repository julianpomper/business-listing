import {
	pgTable,
	uuid,
	timestamp,
	text,
	pgEnum,
	integer,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { users } from './users.js';
import { platformEnum } from './platform_connections.js';

export const changeEventStatusEnum = pgEnum('change_event_status', [
	'pending',      // detected, not yet actioned
	'acknowledged', // operator has seen it
	'reverted',     // operator manually triggered a revert push
	'auto_reverted' // auto-revert was applied on detection
]);

/**
 * Records a detected external change to a platform listing.
 * Created when the poll worker fetches the current platform state and finds
 * it differs from the last-synced snapshot stored in platform_listings.
 */
export const listingChangeEvents = pgTable(
	'listing_change_events',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),

		platform: platformEnum('platform').notNull(),

		/** JSON array of { field: string; before: unknown; after: unknown } */
		fieldDiffs: text('field_diffs').notNull(),

		/** Full platform payload snapshot before the external change */
		snapshotBefore: text('snapshot_before'),

		/** Full platform payload snapshot after the external change (what platform returned) */
		snapshotAfter: text('snapshot_after'),

		status: changeEventStatusEnum('status').notNull().default('pending'),

		/** If reverted, when the revert sync was triggered */
		revertedAt: timestamp('reverted_at', { withTimezone: true }),

		/** User who triggered a manual revert (null for auto-reverts) */
		revertedByUserId: uuid('reverted_by_user_id').references(() => users.id, {
			onDelete: 'set null'
		}),

		/** When the in-app / webhook notification was sent */
		notificationSentAt: timestamp('notification_sent_at', { withTimezone: true }),

		detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('idx_change_events_location_id').on(t.locationId),
		index('idx_change_events_status').on(t.status),
		index('idx_change_events_detected_at').on(t.detectedAt)
	]
);

export type ListingChangeEvent = typeof listingChangeEvents.$inferSelect;
export type NewListingChangeEvent = typeof listingChangeEvents.$inferInsert;

// ─── Protection settings are stored on platform_listings ─────────────────────
// The following columns are added to platform_listings via migration:
//   protection_enabled      BOOLEAN DEFAULT false
//   auto_revert_enabled     BOOLEAN DEFAULT false
//   polling_interval_hours  INTEGER DEFAULT 24
//   last_polled_at          TIMESTAMPTZ
// They are referenced here for documentation only; the authoritative
// definition is in platform_listings.ts after the migration is applied.

/** Polling job payload */
export interface PollJobData {
	locationId: string;
	platform: string;
	platformListingId: string;
}

/** A single field-level diff entry */
export interface FieldDiff {
	field: string;
	before: unknown;
	after: unknown;
}
