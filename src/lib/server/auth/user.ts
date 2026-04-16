/**
 * Resolve or provision an internal user record from a verified Keycloak token.
 *
 * On first login the user record is created (JIT provisioning).
 * On subsequent requests the user's last_login_at is updated and the
 * current DB row is returned.
 */

import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/users.js';
import type { KeycloakTokenClaims, AuthUser, UserRole } from '$lib/types/auth.js';

/**
 * Derive the user's application role from Keycloak realm roles.
 *
 * Priority order: owner > admin > editor > viewer (default).
 * Keycloak roles should be named exactly: listflow-owner, listflow-admin, etc.
 * or bare: owner, admin, editor, viewer.
 */
export function deriveRoleFromClaims(claims: KeycloakTokenClaims): UserRole {
	const realmRoles = claims.realm_access?.roles ?? [];

	const normalize = (r: string) => r.replace(/^listflow-/, '');
	const normalized = realmRoles.map(normalize);

	if (normalized.includes('owner')) return 'owner';
	if (normalized.includes('admin')) return 'admin';
	if (normalized.includes('editor')) return 'editor';
	return 'viewer';
}

/**
 * Look up the internal user by their Keycloak subject (sub) claim.
 * Returns null if the user has not been provisioned yet.
 */
export async function findUserByKeycloakId(keycloakId: string): Promise<AuthUser | null> {
	const row = await db.query.users.findFirst({
		where: eq(users.keycloakId, keycloakId),
		columns: {
			id: true,
			accountId: true,
			keycloakId: true,
			email: true,
			name: true,
			role: true,
			isActive: true
		}
	});

	if (!row || !row.isActive || !row.keycloakId) return null;

	return {
		id: row.id,
		accountId: row.accountId,
		keycloakId: row.keycloakId,
		email: row.email,
		name: row.name ?? null,
		role: row.role
	};
}

/**
 * Update the user's last login timestamp and sync the email from Keycloak.
 */
export async function touchUserLogin(userId: string, email: string): Promise<void> {
	await db
		.update(users)
		.set({ lastLoginAt: new Date(), email, updatedAt: new Date() })
		.where(eq(users.id, userId));
}

/**
 * Resolve a user from verified JWT claims.
 *
 * - If the user exists and is active: update last_login_at and return.
 * - If the user does not exist: returns null (the setup wizard or admin must
 *   provision the user; auto-provisioning is intentionally not done here to
 *   avoid unbounded account creation).
 */
export async function resolveUserFromClaims(
	claims: KeycloakTokenClaims
): Promise<AuthUser | null> {
	const user = await findUserByKeycloakId(claims.sub);
	if (!user) return null;

	// Fire-and-forget — not awaited so it doesn't add latency to every request
	touchUserLogin(user.id, claims.email).catch(() => undefined);

	return user;
}
