import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	index
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

/**
 * API keys for programmatic / service-to-service access.
 *
 * The full key is NEVER stored — only its SHA-256 hex hash.
 * The key_prefix (first 10 chars after the "listify_" sentinel) is
 * stored in plain-text so users can identify keys without exposing the secret.
 *
 * Key format: listify_<base62 32 chars>
 * Example:    listify_4aB7xZ2qRm...
 */
export const apiKeys = pgTable(
	'api_keys',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		accountId: uuid('account_id')
			.notNull()
			.references(() => accounts.id, { onDelete: 'cascade' }),
		/** Human-readable label chosen by the user */
		name: varchar('name', { length: 255 }).notNull(),
		/** SHA-256 hex of the full key (64 chars) */
		keyHash: varchar('key_hash', { length: 64 }).notNull().unique(),
		/** Displayable prefix — first 10 chars of the base62 portion */
		keyPrefix: varchar('key_prefix', { length: 20 }).notNull(),
		/**
		 * Permission scopes — stored as a JSON array of strings.
		 * The special value ["*"] means full access (default).
		 */
		scopes: text('scopes').notNull().default('["*"]'),
		/** Optional hard expiry; null means the key never expires */
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		/** Updated on every successful request authenticated with this key */
		lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
		/** Non-null means the key has been revoked and must be rejected */
		revokedAt: timestamp('revoked_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		index('idx_api_keys_account_id').on(t.accountId),
		index('idx_api_keys_key_hash').on(t.keyHash)
	]
);

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;
