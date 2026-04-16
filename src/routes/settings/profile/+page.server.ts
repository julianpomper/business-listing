import type { Actions } from '@sveltejs/kit';
import { fail } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/index.js';
import { eq } from 'drizzle-orm';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';
import { UpdateProfileSchema } from '$lib/server/api/schemas.js';

export const load = async (event) => {
	const user = requireAuth(event);

	const profile = await db.query.users.findFirst({
		where: eq(users.id, user.id),
		columns: {
			id: true,
			email: true,
			name: true,
			role: true,
			avatarUrl: true,
			lastLoginAt: true,
			createdAt: true
		}
	});

	return { profile };
};

export const actions: Actions = {
	update: async (event) => {
		const user = requireAuth(event);
		const formData = await event.request.formData();

		const raw = {
			name: formData.get('name')?.toString().trim() || undefined,
			email: formData.get('email')?.toString().trim() || undefined
		};

		const parsed = UpdateProfileSchema.safeParse(raw);
		if (!parsed.success) {
			return fail(400, { error: parsed.error.flatten().fieldErrors });
		}

		const body = parsed.data;

		// Sync to Keycloak
		try {
			const admin = getKeycloakAdminClient();
			if (user.keycloakId && (body.email !== undefined || body.name !== undefined)) {
				const nameParts = (body.name ?? user.name ?? '').split(' ');
				await admin.updateUser(user.keycloakId, {
					email: body.email,
					firstName: nameParts[0],
					lastName: nameParts.slice(1).join(' ') || undefined
				});
			}
		} catch (err) {
			console.error('[profile update] Keycloak sync error', err);
			// Continue to update DB regardless
		}

		// Update DB
		const updates: Record<string, unknown> = { updatedAt: new Date() };
		if (body.name !== undefined) updates.name = body.name;
		if (body.email !== undefined) updates.email = body.email;

		await db.update(users).set(updates).where(eq(users.id, user.id));

		return { success: true };
	}
};
