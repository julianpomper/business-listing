import {
	pgTable,
	uuid,
	varchar,
	text,
	timestamp,
	boolean,
	pgEnum
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

export const platformEnum = pgEnum('platform', [
	'google',
	'facebook',
	'apple',
	'bing',
	'yelp',
	'tripadvisor',
	'foursquare'
]);

export const platformConnectionStatusEnum = pgEnum('platform_connection_status', [
	'active',
	'expired',
	'revoked',
	'error'
]);

// Stores OAuth tokens and API credentials per account per platform
// Sensitive fields encrypted using pgcrypto (encrypt/decrypt at app layer with DB key)
export const platformConnections = pgTable('platform_connections', {
	id: uuid('id').primaryKey().defaultRandom(),
	accountId: uuid('account_id')
		.notNull()
		.references(() => accounts.id, { onDelete: 'cascade' }),
	platform: platformEnum('platform').notNull(),
	status: platformConnectionStatusEnum('status').notNull().default('active'),

	// OAuth fields — encrypted at rest using app-level AES-256 before INSERT
	// Column type is TEXT to hold base64-encoded ciphertext
	accessTokenEncrypted: text('access_token_encrypted'),
	refreshTokenEncrypted: text('refresh_token_encrypted'),
	tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),

	// API key auth (for platforms without OAuth)
	apiKeyEncrypted: text('api_key_encrypted'),
	apiSecretEncrypted: text('api_secret_encrypted'),

	// Platform-specific account/page identifiers
	externalAccountId: varchar('external_account_id', { length: 255 }),
	externalAccountName: varchar('external_account_name', { length: 255 }),

	// Granted OAuth scopes (space-separated)
	scopes: text('scopes'),

	isDefault: boolean('is_default').notNull().default(false),
	lastRefreshedAt: timestamp('last_refreshed_at', { withTimezone: true }),
	lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
	lastErrorMessage: text('last_error_message'),

	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export type PlatformConnection = typeof platformConnections.$inferSelect;
export type NewPlatformConnection = typeof platformConnections.$inferInsert;
