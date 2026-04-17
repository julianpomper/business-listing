import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	integer,
	pgEnum,
	index
} from 'drizzle-orm/pg-core';
import { locations } from './locations.js';
import { platformEnum } from './platform_connections.js';

export const syncJobTypeEnum = pgEnum('sync_job_type', [
	'full_sync',
	'partial_update',
	'photo_upload',
	'delete_photo',
	'hours_update',
	'delete_listing'
]);

export const syncJobStatusEnum = pgEnum('sync_job_status', [
	'pending',
	'active',
	'completed',
	'failed',
	'cancelled'
]);

// BullMQ job metadata — mirrors job state for visibility/audit
// Actual job payloads live in Valkey; this table is the durable record
export const syncQueue = pgTable('sync_queue', {
	id: uuid('id').primaryKey().defaultRandom(),
	locationId: uuid('location_id')
		.notNull()
		.references(() => locations.id, { onDelete: 'cascade' }),
	platform: platformEnum('platform').notNull(),
	jobType: syncJobTypeEnum('job_type').notNull(),
	status: syncJobStatusEnum('status').notNull().default('pending'),

	// BullMQ job ID in Valkey
	bullJobId: varchar('bull_job_id', { length: 255 }),

	// Retry tracking
	attempts: integer('attempts').notNull().default(0),
	maxAttempts: integer('max_attempts').notNull().default(3),

	// Payload sent to the BullMQ worker (JSON)
	payload: text('payload'),

	// Error details on failure
	errorMessage: text('error_message'),
	errorStack: text('error_stack'),

	scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull().defaultNow(),
	startedAt: timestamp('started_at', { withTimezone: true }),
	completedAt: timestamp('completed_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
},
(t) => [
	index('idx_sync_queue_location_id').on(t.locationId),
	index('idx_sync_queue_status').on(t.status),
	index('idx_sync_queue_pending').on(t.status, t.scheduledAt)
]);

export type SyncQueueJob = typeof syncQueue.$inferSelect;
export type NewSyncQueueJob = typeof syncQueue.$inferInsert;
