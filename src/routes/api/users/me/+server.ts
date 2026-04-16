/**
 * GET  /api/users/me  — return the current user's profile
 * PATCH /api/users/me — update the current user's own name or email
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/index.js';
import { eq } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { UpdateProfileSchema } from '$lib/server/api/schemas.js';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const row = await db.query.users.findFirst({
		where: eq(users.id, user.id),
		columns: {
			id: true,
			email: true,
			name: true,
			role: true,
			isActive: true,
			avatarUrl: true,
			lastLoginAt: true,
			createdAt: true
		}
	});

	return json({ data: row ?? null });
}

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	const body = await parseBody(event.request, UpdateProfileSchema);

	const admin = getKeycloakAdminClient();

	try {
		if (user.keycloakId && (body.email !== undefined || body.name !== undefined)) {
			const nameParts = (body.name ?? user.name ?? '').split(' ');
			await admin.updateUser(user.keycloakId, {
				email: body.email,
				firstName: nameParts[0],
				lastName: nameParts.slice(1).join(' ') || undefined
			});
		}
	} catch (err) {
		console.error('[PATCH /api/users/me] Keycloak sync error', err);
		// Non-fatal: persist DB update anyway
	}

	const updates: Record<string, unknown> = { updatedAt: new Date() };
	if (body.name !== undefined) updates.name = body.name;
	if (body.email !== undefined) updates.email = body.email;

	try {
		const [updated] = await db
			.update(users)
			.set(updates)
			.where(eq(users.id, user.id))
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				role: users.role,
				avatarUrl: users.avatarUrl
			});

		return json({ data: updated });
	} catch (err) {
		console.error('[PATCH /api/users/me] DB error', err);
		throw internalError();
	}
}
