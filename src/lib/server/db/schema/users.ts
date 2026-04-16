import { pgTable, uuid, varchar, text, timestamp, boolean, pgEnum, index } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

export const userRoleEnum = pgEnum('user_role', ['owner', 'admin', 'editor', 'viewer']);

export const users = pgTable('users', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'cascade' }),
	// Keycloak subject (sub) — external identity reference
	keycloakId: varchar('keycloak_id', { length: 255 }).unique(),
	email: varchar('email', { length: 255 }).notNull(),
	name: varchar('name', { length: 255 }),
	role: userRoleEnum('role').notNull().default('viewer'),
	isActive: boolean('is_active').notNull().default(true),
	avatarUrl: text('avatar_url'),
	lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
},
(t) => [
	index('idx_users_account_id').on(t.accountId),
	index('idx_users_account_email').on(t.accountId, t.email)
]);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
