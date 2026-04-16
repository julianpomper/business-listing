/**
 * POST /api/setup/keycloak
 *
 * Handles two actions:
 *   { action: 'verify' }                                     — ping Keycloak OIDC discovery
 *   { action: 'create-user', email, password, name }         — create initial admin in Keycloak
 */

import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import {
	isSetupComplete,
	verifyKeycloakConnection,
	createKeycloakAdminUser
} from '$lib/server/setup.js';

export const POST = async (event: RequestEvent) => {
	if (await isSetupComplete()) {
		throw error(403, 'Setup already complete');
	}

	const body = await event.request.json();
	const action = body?.action as string | undefined;

	if (action === 'verify') {
		const result = await verifyKeycloakConnection();
		return json(result);
	}

	if (action === 'create-user') {
		const { email, password, name } = body as {
			email?: string;
			password?: string;
			name?: string;
		};

		if (!email || !password || !name) {
			throw error(400, 'email, password, and name are required');
		}

		if (password.length < 8) {
			return json({ ok: false, error: 'Password must be at least 8 characters' });
		}

		const result = await createKeycloakAdminUser(email, password, name);
		return json(result);
	}

	throw error(400, 'Invalid action. Use "verify" or "create-user".');
};
