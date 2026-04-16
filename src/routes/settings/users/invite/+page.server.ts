import type { Actions } from '@sveltejs/kit';
import { fail, redirect } from '@sveltejs/kit';
import { requireRole } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { users } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';
import { InviteUserSchema } from '$lib/server/api/schemas.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';

export const load = async (event) => {
	requireRole(event, 'owner', 'admin');
	return {};
};

export const actions: Actions = {
	invite: async (event) => {
		const currentUser = requireRole(event, 'owner', 'admin');

		// Rate limit: max 10 invites per account per hour
		const rl = await checkRateLimit({
			key: `invite:${currentUser.accountId}`,
			limit: 10,
			windowSecs: 3600
		});
		if (!rl.allowed) {
			return fail(429, { errors: { email: ['Invite limit reached. Try again later.'] } });
		}

		const formData = await event.request.formData();

		const raw = {
			email: formData.get('email')?.toString().trim(),
			name: formData.get('name')?.toString().trim() || undefined,
			role: formData.get('role')?.toString() || 'viewer'
		};

		const parsed = InviteUserSchema.safeParse(raw);
		if (!parsed.success) {
			return fail(400, { fields: raw, errors: parsed.error.flatten().fieldErrors });
		}

		const { email, name, role } = parsed.data;

		// Check if user already in account
		const existing = await db.query.users.findFirst({
			where: and(eq(users.accountId, currentUser.accountId), eq(users.email, email)),
			columns: { id: true }
		});

		if (existing) {
			return fail(409, { fields: raw, errors: { email: ['A user with this email already exists in your account'] } });
		}

		const admin = getKeycloakAdminClient();

		let keycloakId: string;
		try {
			const kcUser = await admin.getUserByEmail(email);
			if (kcUser) {
				keycloakId = kcUser.id;
			} else {
				const [firstName, ...rest] = (name ?? email.split('@')[0]).trim().split(' ');
				keycloakId = await admin.createUser({
					email,
					firstName,
					lastName: rest.join(' ') || undefined,
					enabled: true
				});
			}

			const roleName = `listflow-${role}`;
			await admin.assignRealmRole(keycloakId, roleName).catch(() => {
				console.warn(`[invite] Could not assign role ${roleName}`);
			});

			await admin.sendRequiredActions(keycloakId, ['UPDATE_PASSWORD', 'VERIFY_EMAIL']);
		} catch (err) {
			console.error('[invite] Keycloak error', err);
			const message = err instanceof Error ? err.message : 'Failed to create user in identity provider';
			return fail(500, { fields: raw, errors: { email: [message] } });
		}

		// Insert DB record
		try {
			await db.insert(users).values({
				accountId: currentUser.accountId,
				keycloakId,
				email,
				name: name ?? null,
				role: role as 'admin' | 'editor' | 'viewer',
				isActive: false
			});
		} catch (err) {
			console.error('[invite] DB error', err);
			return fail(500, { fields: raw, errors: { email: ['Failed to save user. Please try again.'] } });
		}

		throw redirect(302, '/settings/users');
	}
};
