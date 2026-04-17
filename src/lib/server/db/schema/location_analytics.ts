import {
	pgTable,
	uuid,
	date,
	integer,
	timestamp,
	uniqueIndex,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { platformEnum } from './platform_connections.js';

/**
 * Time-series table for location performance metrics per platform per day.
 * Populated by the analytics-sync worker which calls the GBP Performance API
 * (and other platform analytics endpoints when available).
 *
 * Metrics:
 *   impressions       — total views of the listing (search + maps)
 *   websiteClicks     — clicks to the business website
 *   callClicks        — taps on the phone number
 *   directionRequests — requests for directions
 */
export const locationAnalytics = pgTable(
	'location_analytics',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		platform: platformEnum('platform').notNull(),

		/** UTC calendar date this row represents (e.g. 2024-03-15) */
		date: date('date').notNull(),

		impressions: integer('impressions').notNull().default(0),
		websiteClicks: integer('website_clicks').notNull().default(0),
		callClicks: integer('call_clicks').notNull().default(0),
		directionRequests: integer('direction_requests').notNull().default(0),

		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		// Enforce one row per location/platform/day — upsert replaces on conflict
		uniqueIndex('uq_location_analytics_location_platform_date').on(t.locationId, t.platform, t.date),
		index('idx_location_analytics_location_id').on(t.locationId),
		index('idx_location_analytics_date').on(t.date),
		index('idx_location_analytics_platform').on(t.platform)
	]
);

export type LocationAnalytics = typeof locationAnalytics.$inferSelect;
export type NewLocationAnalytics = typeof locationAnalytics.$inferInsert;
