import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	boolean,
	smallint,
	integer,
	index
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { openingHoursTypeEnum } from './opening_hours.js';

/**
 * Reusable business hour templates scoped to an account.
 * Templates can hold regular weekly hours, special dates, or holiday hours.
 * Applying a template to a location replaces that type's hours on the location.
 */
export const hourTemplates = pgTable(
	'hour_templates',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 255 }).notNull(),
		description: text('description'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('idx_hour_templates_account_id').on(t.accountId)]
);

/**
 * Individual hour entries belonging to a template.
 * Mirrors the shape of opening_hours but references a template instead of a location.
 */
export const templateHours = pgTable('template_hours', {
	id: uuid('id').primaryKey().defaultRandom(),
	templateId: uuid('template_id')
		.notNull()
		.references(() => hourTemplates.id, { onDelete: 'cascade' }),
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

	// Display ordering
	sortOrder: integer('sort_order').notNull().default(0),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export type HourTemplate = typeof hourTemplates.$inferSelect;
export type NewHourTemplate = typeof hourTemplates.$inferInsert;
export type TemplateHours = typeof templateHours.$inferSelect;
export type NewTemplateHours = typeof templateHours.$inferInsert;
