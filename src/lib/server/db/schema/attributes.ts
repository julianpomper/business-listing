import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	boolean,
	pgEnum
} from 'drizzle-orm/pg-core';

export const attributeTypeEnum = pgEnum('attribute_type', [
	'boolean',
	'text',
	'url',
	'phone',
	'hours',
	'enum',
	'multi_enum'
]);

export const attributes = pgTable('attributes', {
	id: uuid('id').primaryKey().defaultRandom(),
	// Attribute key — unique identifier used across platforms
	key: varchar('key', { length: 100 }).notNull().unique(),
	label: varchar('label', { length: 255 }).notNull(),
	type: attributeTypeEnum('type').notNull(),
	// JSON array of allowed values for enum/multi_enum types
	allowedValues: text('allowed_values'),
	// Which platforms support this attribute
	platforms: text('platforms'), // JSON array: ['google','facebook',...]
	isRequired: boolean('is_required').notNull().default(false),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export type Attribute = typeof attributes.$inferSelect;
export type NewAttribute = typeof attributes.$inferInsert;
