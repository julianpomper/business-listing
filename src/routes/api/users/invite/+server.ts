/**
 * POST /api/users/invite — invite a new user to the account
 *
 * Flow:
 * 1. Require owner or admin role.
 * 2. Validate the email is not already in this account.
 * 3. Create (or reuse) the user in Keycloak with requiredActions = [UPDATE_PASSWORD, VERIFY_EMAIL].
 * 4. Trigger Keycloak's execute-actions-email so the user receives an invitation link.
 * 5. Insert a pending DB user row with isActive = false (activated on first login).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { users, auditLogs } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireRole } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { badRequest, conflict, internalError, tooManyRequests } from '$lib/server/api/errors.js';
import { InviteUserSchema } from '$lib/server/api/schemas.js';
import { getKeycloakAdminClient } from '$lib/server/keycloak-admin.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';

export async function POST(event: RequestEvent) {
	const currentUser = requireRole(event, 'owner', 'admin');

	// Rate limit: max 10 invites per account per hour
	const rl = await checkRateLimit({
		key: `invite:${currentUser.accountId}`,
		limit: 10,
		windowSecs: 3600
	});
	if (!rl.allowed) {
		throw tooManyRequests('Invite limit reached. Try again later.');
	}

	const body = await parseBody(event.request, InviteUserSchema);

	// Check if user already exists in this account
	const existing = await db.query.users.findFirst({
		where: and(
			eq(users.accountId, currentUser.accountId),
			eq(users.email, body.email)
		),
		columns: { id: true, isActive: true }
	});

	if (existing) {
		throw conflict('A user with this email already exists in this account');
	}

	const admin = getKeycloakAdminClient();

	let keycloakId: string;
	try {
		// Check if Keycloak user already exists (e.g. part of another account)
		const kcUser = await admin.getUserByEmail(body.email);
		if (kcUser) {
			keycloakId = kcUser.id;
		} else {
			const [firstName, ...rest] = (body.name ?? body.email.split('@')[0]).trim().split(' ');
			keycloakId = await admin.createUser({
				email: body.email,
				firstName,
				lastName: rest.join(' ') || undefined,
				enabled: true
			});
		}

		// Assign the listflow realm role matching the requested role
		const roleName = `listflow-${body.role}`;
		await admin.assignRealmRole(keycloakId, roleName).catch(() => {
			// Non-fatal: role may not exist in Keycloak; we still track it in DB
			console.warn(`[invite] Could not assign Keycloak role ${roleName} to ${keycloakId}`);
		});

		// Send invitation email (set password + verify email)
		await admin.sendRequiredActions(keycloakId, ['UPDATE_PASSWORD', 'VERIFY_EMAIL']);
	} catch (err) {
		if (err instanceof Error && err.message.includes('already exists')) {
			throw conflict(err.message);
		}
		console.error('[POST /api/users/invite] Keycloak error', err);
		throw badRequest('Failed to create user in identity provider. Please try again.');
	}

	// Persist the user row (isActive = false until first login)
	try {
		const [newUser] = await db
			.insert(users)
			.values({
				accountId: currentUser.accountId,
				keycloakId,
				email: body.email,
				name: body.name ?? null,
				role: body.role,
				isActive: false
			})
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				role: users.role,
				isActive: users.isActive,
				createdAt: users.createdAt
			});

		// Audit log: user invited
		db.insert(auditLogs)
			.values({
				accountId: currentUser.accountId,
				userId: currentUser.id,
				action: 'create',
				entityType: 'user',
				entityId: newUser.id,
				metadata: JSON.stringify({ invitedEmail: newUser.email, role: newUser.role }),
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log user invite:', err));

		return json({ data: newUser }, { status: 201 });
	} catch (err) {
		console.error('[POST /api/users/invite] DB error', err);
		throw internalError();
	}
}
