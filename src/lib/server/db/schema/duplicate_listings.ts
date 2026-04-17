import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	doublePrecision,
	pgEnum,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { accounts } from './accounts.js';
import { platformEnum } from './platform_connections.js';

export const duplicateStatusEnum = pgEnum('duplicate_status', [
	'detected',    // found by automated scan, awaiting review
	'confirmed',   // operator confirmed it is a duplicate
	'suppressed',  // suppression requested/completed on the platform
	'dismissed',   // operator dismissed (not a duplicate)
	'error'        // suppression attempt failed
]);

/**
 * Tracks duplicate listings discovered on external platforms for a location.
 * Each row represents one potential duplicate found on one platform.
 */
export const duplicateListings = pgTable(
	'duplicate_listings',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		accountId: uuid('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),

		platform: platformEnum('platform').notNull(),

		/** External ID of the *duplicate* listing on the platform */
		duplicateExternalId: varchar('duplicate_external_id', { length: 512 }).notNull(),

		/** Snapshot of duplicate listing's name at detection time */
		duplicateName: varchar('duplicate_name', { length: 255 }),

		/** Snapshot of duplicate listing's address at detection time */
		duplicateAddress: text('duplicate_address'),

		/** Public URL of the duplicate on the platform */
		duplicateUrl: text('duplicate_url'),

		/**
		 * Similarity score 0.0–1.0 from fuzzy name+address matching.
		 * Higher = more similar to the canonical location.
		 */
		similarityScore: doublePrecision('similarity_score'),

		status: duplicateStatusEnum('status').notNull().default('detected'),

		/** Last error message from suppression attempt */
		errorMessage: text('error_message'),

		/** Raw platform metadata at detection time (JSON) */
		metadata: text('metadata'),

		detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
		resolvedAt: timestamp('resolved_at', { withTimezone: true }),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('idx_dup_listings_location_id').on(t.locationId),
		index('idx_dup_listings_account_id').on(t.accountId),
		index('idx_dup_listings_status').on(t.status),
		index('idx_dup_listings_platform_ext').on(t.platform, t.duplicateExternalId)
	]
);

export type DuplicateListing = typeof duplicateListings.$inferSelect;
export type NewDuplicateListing = typeof duplicateListings.$inferInsert;
