import { pgTable, uuid, varchar, text, timestamp, index, primaryKey, unique } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { locations } from './locations.js';

/**
 * Named labels / groups that operators can tag locations with.
 * e.g. "North Region", "Franchisee A", "Tier-1 stores"
 */
export const locationLabels = pgTable(
	'location_labels',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		name: varchar('name', { length: 100 }).notNull(),
		color: varchar('color', { length: 7 }), // optional hex color e.g. '#3b82f6'
		description: text('description'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('idx_location_labels_account_id').on(t.accountId),
		unique('uq_location_labels_account_name').on(t.accountId, t.name)
	]
);

/**
 * Many-to-many join: a location can have many labels, a label can cover many locations.
 */
export const locationLabelAssignments = pgTable(
	'location_label_assignments',
	{
		locationId: uuid('location_id')
			.notNull()
			.references(() => locations.id, { onDelete: 'cascade' }),
		labelId: uuid('label_id')
			.notNull()
			.references(() => locationLabels.id, { onDelete: 'cascade' }),
		assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		primaryKey({ columns: [t.locationId, t.labelId] }),
		index('idx_label_assignments_label_id').on(t.labelId),
		index('idx_label_assignments_location_id').on(t.locationId)
	]
);

export type LocationLabel = typeof locationLabels.$inferSelect;
export type NewLocationLabel = typeof locationLabels.$inferInsert;
export type LocationLabelAssignment = typeof locationLabelAssignments.$inferSelect;
