import { pgTable, uuid, varchar, text, timestamp, integer } from 'drizzle-orm/pg-core';

export const categories = pgTable('categories', {
	id: uuid('id').primaryKey().defaultRandom(),
	// Google category ID (gcid:xxx) — primary key in taxonomy
	googleId: varchar('google_id', { length: 100 }).unique(),
	name: varchar('name', { length: 255 }).notNull(),
	fullName: text('full_name'), // breadcrumb path e.g. "Food > Restaurant > Pizza"
	parentId: uuid('parent_id'), // self-referential, set FK in migration
	// Cross-platform category mappings (stored as JSON)
	facebookCategoryId: varchar('facebook_category_id', { length: 100 }),
	yelpCategoryAlias: varchar('yelp_category_alias', { length: 100 }),
	// Ordering / depth for display
	depth: integer('depth').notNull().default(0),
	sortOrder: integer('sort_order').notNull().default(0),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
