/**
 * Setup wizard service.
 *
 * Handles first-run detection, DB connectivity, migration execution,
 * Keycloak connectivity verification, and initial data provisioning.
 *
 * All functions are designed to be safe to call before setup is complete —
 * they catch connection errors and return structured results rather than throwing.
 */

import { sql, count } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { fileURLToPath } from 'url';
import path from 'path';
import * as schema from './db/schema/index.js';

// ── Setup completion ──────────────────────────────────────────────────────────

/**
 * Check if the initial setup has been completed.
 * Setup is considered complete when at least one account exists in the database.
 *
 * Returns false (not complete) if the DB is unreachable or tables don't exist yet.
 */
export async function isSetupComplete(): Promise<boolean> {
	const dbUrl = process.env.DATABASE_URL;
	if (!dbUrl) return false;

	let client: ReturnType<typeof postgres> | undefined;
	try {
		client = postgres(dbUrl, { max: 1, connect_timeout: 5 });
		const db = drizzle(client, { schema });
		const result = await db.select({ n: count() }).from(schema.accounts);
		return (result[0]?.n ?? 0) > 0;
	} catch {
		return false;
	} finally {
		await client?.end({ timeout: 2 });
	}
}

// ── Database step ─────────────────────────────────────────────────────────────

export interface DbCheckResult {
	ok: boolean;
	/** Error message if ok is false */
	error?: string;
}

/**
 * Verify the database connection is reachable using DATABASE_URL from env.
 */
export async function verifyDatabaseConnection(): Promise<DbCheckResult> {
	const dbUrl = process.env.DATABASE_URL;
	if (!dbUrl) {
		return { ok: false, error: 'DATABASE_URL environment variable is not set' };
	}

	let client: ReturnType<typeof postgres> | undefined;
	try {
		client = postgres(dbUrl, { max: 1, connect_timeout: 5 });
		const db = drizzle(client);
		await db.execute(sql`SELECT 1`);
		return { ok: true };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Unknown database error'
		};
	} finally {
		await client?.end({ timeout: 2 });
	}
}

/**
 * Run pending Drizzle migrations.
 * Assumes DATABASE_URL is set and the connection is reachable.
 */
export async function runMigrations(): Promise<DbCheckResult> {
	const dbUrl = process.env.DATABASE_URL;
	if (!dbUrl) {
		return { ok: false, error: 'DATABASE_URL environment variable is not set' };
	}

	let client: ReturnType<typeof postgres> | undefined;
	try {
		client = postgres(dbUrl, { max: 1 });
		const db = drizzle(client);

		const migrationsFolder = path.resolve(
			fileURLToPath(import.meta.url),
			'../db/migrations'
		);
		await migrate(db, { migrationsFolder });
		return { ok: true };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Migration failed'
		};
	} finally {
		await client?.end({ timeout: 2 });
	}
}

// ── Keycloak step ─────────────────────────────────────────────────────────────

export interface KeycloakCheckResult {
	ok: boolean;
	error?: string;
	/** Realm display name returned by Keycloak, if reachable */
	realmName?: string;
}

/**
 * Verify Keycloak is reachable by fetching the OIDC discovery document.
 * Uses KEYCLOAK_URL and KEYCLOAK_REALM from env.
 */
export async function verifyKeycloakConnection(): Promise<KeycloakCheckResult> {
	const kcUrl = process.env.KEYCLOAK_URL?.replace(/\/$/, '');
	const realm = process.env.KEYCLOAK_REALM;

	if (!kcUrl || !realm) {
		return {
			ok: false,
			error: 'KEYCLOAK_URL and KEYCLOAK_REALM environment variables are required'
		};
	}

	try {
		const discoveryUrl = `${kcUrl}/realms/${realm}/.well-known/openid-configuration`;
		const res = await fetch(discoveryUrl, { signal: AbortSignal.timeout(5000) });
		if (!res.ok) {
			return {
				ok: false,
				error: `Keycloak returned HTTP ${res.status} from discovery endpoint`
			};
		}
		const doc = (await res.json()) as { issuer?: string };
		return { ok: true, realmName: realm };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Failed to reach Keycloak'
		};
	}
}

export interface KeycloakUserResult {
	ok: boolean;
	error?: string;
	/** Keycloak user ID (UUID) if created successfully */
	keycloakUserId?: string;
}

/**
 * Create an initial admin user in Keycloak via the Admin REST API.
 *
 * Requires KEYCLOAK_ADMIN and KEYCLOAK_ADMIN_PASSWORD env vars (the master
 * realm admin credentials set when deploying Keycloak, e.g. in Docker Compose).
 */
export async function createKeycloakAdminUser(
	email: string,
	password: string,
	name: string
): Promise<KeycloakUserResult> {
	const kcUrl = process.env.KEYCLOAK_URL?.replace(/\/$/, '');
	const realm = process.env.KEYCLOAK_REALM;
	const adminUser = process.env.KEYCLOAK_ADMIN;
	const adminPass = process.env.KEYCLOAK_ADMIN_PASSWORD;

	if (!kcUrl || !realm || !adminUser || !adminPass) {
		return {
			ok: false,
			error:
				'KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_ADMIN, and KEYCLOAK_ADMIN_PASSWORD are required'
		};
	}

	// Step 1: Obtain admin access token from the master realm
	let adminToken: string;
	try {
		const tokenRes = await fetch(
			`${kcUrl}/realms/master/protocol/openid-connect/token`,
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({
					grant_type: 'password',
					client_id: 'admin-cli',
					username: adminUser,
					password: adminPass
				}),
				signal: AbortSignal.timeout(8000)
			}
		);
		if (!tokenRes.ok) {
			const text = await tokenRes.text().catch(() => '');
			console.error('[setup/keycloak] admin token error:', tokenRes.status, text);
			return { ok: false, error: `Failed to authenticate with Keycloak (HTTP ${tokenRes.status})` };
		}
		const tokenData = (await tokenRes.json()) as { access_token: string };
		adminToken = tokenData.access_token;
	} catch (err) {
		return {
			ok: false,
			error: `Failed to authenticate with Keycloak admin: ${err instanceof Error ? err.message : 'unknown error'}`
		};
	}

	// Step 2: Create the user in the target realm
	const [firstName, ...rest] = name.trim().split(' ');
	const lastName = rest.join(' ') || '';

	try {
		const createRes = await fetch(`${kcUrl}/admin/realms/${realm}/users`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${adminToken}`
			},
			body: JSON.stringify({
				username: email,
				email,
				firstName,
				lastName,
				enabled: true,
				emailVerified: true,
				credentials: [
					{
						type: 'password',
						value: password,
						temporary: false
					}
				],
				realmRoles: ['listflow-owner']
			}),
			signal: AbortSignal.timeout(8000)
		});

		if (createRes.status === 409) {
			return { ok: false, error: 'A user with this email already exists in Keycloak' };
		}

		if (!createRes.ok) {
			const text = await createRes.text().catch(() => '');
			console.error('[setup/keycloak] user creation error:', createRes.status, text);
			return { ok: false, error: `Failed to create user in Keycloak (HTTP ${createRes.status})` };
		}

		// Extract user ID from Location header (Keycloak standard)
		const location = createRes.headers.get('location') ?? '';
		const userId = location.split('/').pop() ?? '';

		if (!userId) {
			return { ok: false, error: 'User created but could not extract Keycloak user ID' };
		}

		// Step 3: Assign realm role
		await assignRealmRole(kcUrl, realm, adminToken, userId, 'listflow-owner');

		return { ok: true, keycloakUserId: userId };
	} catch (err) {
		return {
			ok: false,
			error: `Failed to create user: ${err instanceof Error ? err.message : 'unknown error'}`
		};
	}
}

async function assignRealmRole(
	kcUrl: string,
	realm: string,
	adminToken: string,
	userId: string,
	roleName: string
): Promise<void> {
	// Get role representation
	const roleRes = await fetch(
		`${kcUrl}/admin/realms/${realm}/roles/${encodeURIComponent(roleName)}`,
		{
			headers: { Authorization: `Bearer ${adminToken}` },
			signal: AbortSignal.timeout(5000)
		}
	);
	if (!roleRes.ok) {
		// Role may not exist yet — skip gracefully
		return;
	}
	const role = await roleRes.json();

	await fetch(`${kcUrl}/admin/realms/${realm}/users/${userId}/role-mappings/realm`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${adminToken}`
		},
		body: JSON.stringify([role]),
		signal: AbortSignal.timeout(5000)
	});
}

// ── Account step ──────────────────────────────────────────────────────────────

export interface AccountResult {
	ok: boolean;
	error?: string;
	accountId?: string;
	userId?: string;
}

/**
 * Create the initial account (organization) and owner user in the database.
 * Expects DB to be connected and migrations to be complete.
 */
export async function createInitialAccount(
	orgName: string,
	adminEmail: string,
	adminName: string,
	keycloakUserId: string
): Promise<AccountResult> {
	// Import db lazily to avoid the eager DATABASE_URL check in db.ts
	// when the module is used before setup is complete.
	const { db } = await import('./db.js');

	try {
		const slug = orgName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '')
			.slice(0, 100) || 'org';

		const [account] = await db
			.insert(schema.accounts)
			.values({ name: orgName, slug })
			.returning({ id: schema.accounts.id });

		if (!account) throw new Error('Failed to create account row');

		const [user] = await db
			.insert(schema.users)
			.values({
				accountId: account.id,
				keycloakId: keycloakUserId,
				email: adminEmail,
				name: adminName,
				role: 'owner',
				isActive: true
			})
			.returning({ id: schema.users.id });

		if (!user) throw new Error('Failed to create user row');

		return { ok: true, accountId: account.id, userId: user.id };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Failed to create account'
		};
	}
}
