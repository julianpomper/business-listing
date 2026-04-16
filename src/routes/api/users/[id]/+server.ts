/**
 * PATCH /api/users/[id] — update a user's role, status, name, or email
 * DELETE /api/users/[id] — remove a user from the account
 *
 * Access rules:
 * - Only owners and admins can modify users.
 * - An owner cannot demote themselves or deactivate themselves.
 * - Owners cannot be deleted by admins.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { users, auditLogs } from '$lib/server/db/schema/index.js';
import { eq, and, ne, count } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { badRequest, forbidden, notFound, internalError } from '$lib/server/api/errors.js';
import { UpdateUserSchema } from '$lib/server/api/schemas.js';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';

export async function PATCH(event: RequestEvent) {
	const currentUser = requireRole(event, 'owner', 'admin');
	const targetId = event.params.id!;
	const body = await parseBody(event.request, UpdateUserSchema);

	// Load the target user (must be in same account)
	const target = await db.query.users.findFirst({
		where: and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId))
	});

	if (!target) throw notFound('User');

	// Prevent self-demotion / self-deactivation
	if (target.id === currentUser.id) {
		if (body.role && body.role !== currentUser.role) {
			throw badRequest('You cannot change your own role');
		}
		if (body.isActive === false) {
			throw badRequest('You cannot deactivate your own account');
		}
	}

	// Admins cannot modify owners
	if (currentUser.role === 'admin' && target.role === 'owner') {
		throw forbidden();
	}

	// Admins cannot promote others to owner
	if (currentUser.role === 'admin' && body.role === 'owner') {
		throw badRequest('Admins cannot promote users to owner');
	}

	const admin = getKeycloakAdminClient();

	try {
		// Sync relevant changes to Keycloak
		if (target.keycloakId) {
			if (body.email !== undefined || body.name !== undefined) {
				const nameParts = (body.name ?? target.name ?? '').split(' ');
				await admin.updateUser(target.keycloakId, {
					email: body.email,
					firstName: nameParts[0],
					lastName: nameParts.slice(1).join(' ') || undefined
				});
			}

			if (body.isActive === true) {
				await admin.enableUser(target.keycloakId);
			} else if (body.isActive === false) {
				await admin.disableUser(target.keycloakId);
			}

			if (body.role && body.role !== target.role) {
				// Remove old role, assign new one
				const oldRoleName = `listflow-${target.role}`;
				const newRoleName = `listflow-${body.role}`;
				await admin.removeRealmRole(target.keycloakId, oldRoleName).catch(() => undefined);
				await admin.assignRealmRole(target.keycloakId, newRoleName).catch(() => {
					console.warn(`[PATCH /api/users/${targetId}] Could not assign role ${newRoleName}`);
				});
			}
		}
	} catch (err) {
		console.error(`[PATCH /api/users/${targetId}] Keycloak sync error`, err);
		// Non-fatal: continue with DB update even if Keycloak sync fails partially
	}

	// Update DB
	const updates: Partial<typeof target> = {};
	if (body.role !== undefined) updates.role = body.role as typeof target.role;
	if (body.isActive !== undefined) updates.isActive = body.isActive;
	if (body.name !== undefined) updates.name = body.name;
	if (body.email !== undefined) updates.email = body.email;

	const [updated] = await db
		.update(users)
		.set({ ...updates, updatedAt: new Date() })
		.where(and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId)))
		.returning({
			id: users.id,
			email: users.email,
			name: users.name,
			role: users.role,
			isActive: users.isActive,
			updatedAt: users.updatedAt
		});

	// Audit log: user updated (capture before/after for changed fields only)
	const changedFields = Object.keys(updates) as Array<keyof typeof updates>;
	if (changedFields.length > 0) {
		const beforeSnapshot: Record<string, unknown> = {};
		const afterSnapshot: Record<string, unknown> = {};
		for (const field of changedFields) {
			beforeSnapshot[field] = target[field as keyof typeof target];
			afterSnapshot[field] = updates[field];
		}
		db.insert(auditLogs)
			.values({
				accountId: currentUser.accountId,
				userId: currentUser.id,
				action: 'update',
				entityType: 'user',
				entityId: targetId,
				before: JSON.stringify(beforeSnapshot),
				after: JSON.stringify(afterSnapshot),
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log user update:', err));
	}

	return json({ data: updated });
}

export async function DELETE(event: RequestEvent) {
	const currentUser = requireRole(event, 'owner', 'admin');
	const targetId = event.params.id!;

	if (targetId === currentUser.id) {
		throw badRequest('You cannot remove yourself from the account');
	}

	const target = await db.query.users.findFirst({
		where: and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId))
	});

	if (!target) throw notFound('User');

	// Only owners can remove other owners
	if (target.role === 'owner' && currentUser.role !== 'owner') {
		throw forbidden();
	}

	const admin = getKeycloakAdminClient();

	try {
		if (target.keycloakId) {
			// Only disable in Keycloak if this user belongs to no other accounts.
			// A Keycloak user can be shared across accounts (invited by email reuse),
			// so disabling globally would lock them out of unrelated accounts.
			const [{ otherAccounts }] = await db
				.select({ otherAccounts: count() })
				.from(users)
				.where(
					and(
						eq(users.keycloakId, target.keycloakId),
						ne(users.accountId, currentUser.accountId)
					)
				);
			if (Number(otherAccounts) === 0) {
				await admin.disableUser(target.keycloakId);
			}
		}
	} catch (err) {
		console.error(`[DELETE /api/users/${targetId}] Keycloak error`, err);
		// Non-fatal: proceed with DB deletion
	}

	await db
		.delete(users)
		.where(and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId)));

	// Audit log: user deleted
	db.insert(auditLogs)
		.values({
			accountId: currentUser.accountId,
			userId: currentUser.id,
			action: 'delete',
			entityType: 'user',
			entityId: targetId,
			before: JSON.stringify({ email: target.email, role: target.role, name: target.name }),
			ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
			userAgent: event.request.headers.get('user-agent') ?? null
		})
		.catch((err) => console.error('[audit] Failed to log user delete:', err));

	return new Response(null, { status: 204 });
}
