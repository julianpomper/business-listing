import { pgTable, uuid, text, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { attributes } from './attributes.js';

export const locationAttributes = pgTable(
	'location_attributes',
	{
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		attributeId: uuid('attribute_id')
			.notNull()
			.references(() => attributes.id, { onDelete: 'cascade' }),
		// Value encoded as JSON string to support all attribute types
		value: text('value').notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [primaryKey({ columns: [t.locationId, t.attributeId] })]
);

export type LocationAttribute = typeof locationAttributes.$inferSelect;
export type NewLocationAttribute = typeof locationAttributes.$inferInsert;
