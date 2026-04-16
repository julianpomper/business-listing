import {
	pgTable,
	uuid,
	varchar,
	timestamp,
	boolean,
	smallint,
	pgEnum
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';

export const openingHoursTypeEnum = pgEnum('opening_hours_type', ['regular', 'special', 'holiday']);

export const openingHours = pgTable('opening_hours', {
	id: uuid('id').primaryKey().defaultRandom(),
	locationId: uuid('location_id')
		.notNull()
		.references(() => locations.id, { onDelete: 'cascade' }),
	type: openingHoursTypeEnum('type').notNull().default('regular'),

	// For regular hours: 0=Sunday, 1=Monday, ..., 6=Saturday
	dayOfWeek: smallint('day_of_week'), // null for special/holiday

	// Times stored as HH:MM strings (e.g. "09:00", "17:30")
	openTime: varchar('open_time', { length: 5 }),
	closeTime: varchar('close_time', { length: 5 }),

	isClosed: boolean('is_closed').notNull().default(false),
	is24Hours: boolean('is_24_hours').notNull().default(false),

	// For special/holiday hours
	specialDate: varchar('special_date', { length: 10 }), // YYYY-MM-DD
	label: varchar('label', { length: 255 }), // e.g. "Christmas Day"

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export type OpeningHours = typeof openingHours.$inferSelect;
export type NewOpeningHours = typeof openingHours.$inferInsert;
