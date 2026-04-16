import type { Actions } from '@sveltejs/kit';
import { fail } from '@sveltejs/kit';
import { requireRole } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/index.js';
import { eq, and, asc, ne, count } from 'drizzle-orm';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';
import { UpdateUserSchema } from '$lib/server/api/schemas.js';

export const load = async (event) => {
	const user = requireRole(event, 'owner', 'admin');

	const accountUsers = await db
		.select({
			id: users.id,
			email: users.email,
			name: users.name,
			role: users.role,
			isActive: users.isActive,
			lastLoginAt: users.lastLoginAt,
			createdAt: users.createdAt
		})
		.from(users)
		.where(eq(users.accountId, user.accountId))
		.orderBy(asc(users.createdAt));

	return { accountUsers, currentUserId: user.id, currentRole: user.role };
};

export const actions: Actions = {
	updateRole: async (event) => {
		const currentUser = requireRole(event, 'owner', 'admin');
		const formData = await event.request.formData();
		const targetId = formData.get('userId')?.toString();
		const newRole = formData.get('role')?.toString();

		if (!targetId || !newRole) return fail(400, { error: 'Missing fields' });

		const parsed = UpdateUserSchema.safeParse({ role: newRole });
		if (!parsed.success) return fail(400, { error: 'Invalid role' });

		// Prevent self-demotion
		if (targetId === currentUser.id) {
			return fail(400, { error: 'You cannot change your own role' });
		}

		const target = await db.query.users.findFirst({
			where: and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId))
		});
		if (!target) return fail(404, { error: 'User not found' });

		// Admins cannot modify owners or promote to owner
		if (currentUser.role === 'admin') {
			if (target.role === 'owner') return fail(403, { error: 'Forbidden' });
			if (newRole === 'owner') return fail(403, { error: 'Admins cannot promote to owner' });
		}

		// Sync to Keycloak
		try {
			if (target.keycloakId && newRole !== target.role) {
				const admin = getKeycloakAdminClient();
				await admin.removeRealmRole(target.keycloakId, `listflow-${target.role}`).catch(() => undefined);
				await admin.assignRealmRole(target.keycloakId, `listflow-${newRole}`).catch(() => undefined);
			}
		} catch (err) {
			console.error('[settings/users updateRole] Keycloak error', err);
		}

		await db
			.update(users)
			.set({ role: newRole as 'admin' | 'editor' | 'viewer', updatedAt: new Date() })
			.where(and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId)));

		return { success: true };
	},

	toggleActive: async (event) => {
		const currentUser = requireRole(event, 'owner', 'admin');
		const formData = await event.request.formData();
		const targetId = formData.get('userId')?.toString();
		const activate = formData.get('activate') === 'true';

		if (!targetId) return fail(400, { error: 'Missing userId' });
		if (targetId === currentUser.id) return fail(400, { error: 'You cannot change your own status' });

		const target = await db.query.users.findFirst({
			where: and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId))
		});
		if (!target) return fail(404, { error: 'User not found' });

		if (currentUser.role === 'admin' && target.role === 'owner') {
			return fail(403, { error: 'Forbidden' });
		}

		try {
			if (target.keycloakId) {
				const admin = getKeycloakAdminClient();
				if (activate) {
					await admin.enableUser(target.keycloakId);
				} else {
					await admin.disableUser(target.keycloakId);
				}
			}
		} catch (err) {
			console.error('[settings/users toggleActive] Keycloak error', err);
		}

		await db
			.update(users)
			.set({ isActive: activate, updatedAt: new Date() })
			.where(and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId)));

		return { success: true };
	},

	removeUser: async (event) => {
		const currentUser = requireRole(event, 'owner', 'admin');
		const formData = await event.request.formData();
		const targetId = formData.get('userId')?.toString();

		if (!targetId) return fail(400, { error: 'Missing userId' });
		if (targetId === currentUser.id) return fail(400, { error: 'You cannot remove yourself' });

		const target = await db.query.users.findFirst({
			where: and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId))
		});
		if (!target) return fail(404, { error: 'User not found' });

		if (target.role === 'owner' && currentUser.role !== 'owner') {
			return fail(403, { error: 'Only owners can remove other owners' });
		}

		try {
			if (target.keycloakId) {
				// Only disable in Keycloak if the user has no other account memberships.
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
					const admin = getKeycloakAdminClient();
					await admin.disableUser(target.keycloakId);
				}
			}
		} catch (err) {
			console.error('[settings/users removeUser] Keycloak error', err);
		}

		await db
			.delete(users)
			.where(and(eq(users.id, targetId), eq(users.accountId, currentUser.accountId)));

		return { success: true };
	}
};
