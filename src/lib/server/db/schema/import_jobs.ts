import {
	pgTable,
	uuid,
	varchar,
	text,
	integer,
	timestamp,
	pgEnum
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { users } from './users.js';
import { platformEnum } from './platform_connections.js';

export const importJobTypeEnum = pgEnum('import_job_type', ['csv', 'platform_pull']);
export const importJobStatusEnum = pgEnum('import_job_status', [
	'pending',
	'processing',
	'done',
	'failed'
]);

export const importJobs = pgTable('import_jobs', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'cascade' }),
	userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),

	type: importJobTypeEnum('type').notNull(),
	platform: platformEnum('platform'),

	status: importJobStatusEnum('status').notNull().default('pending'),

	// For CSV imports: the original filename
	filename: varchar('filename', { length: 255 }),

	// Counts (set when job completes)
	totalRows: integer('total_rows').notNull().default(0),
	importedRows: integer('imported_rows').notNull().default(0),
	skippedRows: integer('skipped_rows').notNull().default(0),
	failedRows: integer('failed_rows').notNull().default(0),

	// JSON array of per-row errors: Array<{row: number, field?: string, message: string}>
	errors: text('errors'),

	// BullMQ job ID for background processing
	bullJobId: varchar('bull_job_id', { length: 255 }),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	completedAt: timestamp('completed_at', { withTimezone: true })
});

export type ImportJob = typeof importJobs.$inferSelect;
export type NewImportJob = typeof importJobs.$inferInsert;
