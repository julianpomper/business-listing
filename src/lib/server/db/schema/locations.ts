import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	boolean,
	doublePrecision,
	pgEnum,
	index
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { categories } from './categories.js';

export const locationStatusEnum = pgEnum('location_status', [
	'draft',
	'active',
	'suspended',
	'closed'
]);

// Normalized to schema.org/LocalBusiness — source of truth for all listings
export const locations = pgTable('locations', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'cascade' }),
	categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),

	// Core identity
	name: varchar('name', { length: 255 }).notNull(),
	description: text('description'),
	status: locationStatusEnum('status').notNull().default('draft'),

	// schema.org/PostalAddress
	streetAddress: varchar('street_address', { length: 255 }),
	addressLine2: varchar('address_line2', { length: 255 }),
	city: varchar('city', { length: 100 }),
	state: varchar('state', { length: 100 }),
	postalCode: varchar('postal_code', { length: 20 }),
	countryCode: varchar('country_code', { length: 2 }).notNull().default('US'),

	// Geo coordinates
	latitude: doublePrecision('latitude'),
	longitude: doublePrecision('longitude'),

	// Contact
	phone: varchar('phone', { length: 30 }),
	phoneFormatted: varchar('phone_formatted', { length: 50 }),
	website: text('website'),
	email: varchar('email', { length: 255 }),

	// Social
	facebookUrl: text('facebook_url'),
	twitterUrl: text('twitter_url'),
	instagramUrl: text('instagram_url'),

	// Business metadata
	storeCode: varchar('store_code', { length: 100 }), // internal reference
	timezone: varchar('timezone', { length: 100 }).notNull().default('America/New_York'),
	isServiceAreaBusiness: boolean('is_service_area_business').notNull().default(false),
	serviceAreaDescription: text('service_area_description'),

	// Additional categories (comma-separated IDs or JSON)
	additionalCategoryIds: text('additional_category_ids'),

	// Google-specific fields
	googlePlaceId: varchar('google_place_id', { length: 255 }),
	googleMapsUrl: text('google_maps_url'),

	// Sync state
	lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
},
(t) => [
	index('idx_locations_account_id').on(t.accountId),
	index('idx_locations_status').on(t.status),
	index('idx_locations_account_status').on(t.accountId, t.status),
	index('idx_locations_google_place_id').on(t.googlePlaceId)
]);

export type Location = typeof locations.$inferSelect;
export type NewLocation = typeof locations.$inferInsert;
