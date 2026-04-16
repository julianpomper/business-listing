import { pgTable, uuid, varchar, text, timestamp, pgEnum, index } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { users } from './users.js';

export const auditActionEnum = pgEnum('audit_action', [
	'create',
	'update',
	'delete',
	'sync_started',
	'sync_completed',
	'sync_failed',
	'login',
	'logout',
	'token_refresh',
	'platform_connected',
	'platform_disconnected'
]);

export const auditLogs = pgTable('audit_logs', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'restrict' }),
	userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),

	action: auditActionEnum('action').notNull(),

	// What entity was affected
	entityType: varchar('entity_type', { length: 100 }).notNull(), // e.g. 'location', 'platform_connection'
	entityId: uuid('entity_id'),

	// JSON diff or context
	before: text('before'),
	after: text('after'),
	metadata: text('metadata'),

	// Request context
	ipAddress: varchar('ip_address', { length: 45 }),
	userAgent: text('user_agent'),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
},
(t) => [
	index('idx_audit_logs_account_id').on(t.accountId),
	index('idx_audit_logs_entity').on(t.entityType, t.entityId),
	index('idx_audit_logs_created_at').on(t.createdAt)
]);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
