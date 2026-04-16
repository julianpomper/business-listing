/**
 * POST /api/setup/keycloak
 *
 * Handles two actions:
 *   { action: 'verify' }                                     — ping Keycloak OIDC discovery
 *   { action: 'create-user', email, password, name }         — create initial admin in Keycloak
 */

import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import {
	isSetupComplete,
	verifyKeycloakConnection,
	createKeycloakAdminUser
} from '$lib/server/setup.js';

const VerifySchema = z.object({
	action: z.literal('verify')
});

const CreateUserSchema = z.object({
	action: z.literal('create-user'),
	email: z.string().email().max(254),
	password: z.string().min(8).max(128),
	name: z.string().min(1).max(200)
});

export const POST = async (event: RequestEvent) => {
	if (await isSetupComplete()) {
		throw error(403, 'Setup already complete');
	}

	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		throw error(400, 'Invalid JSON body');
	}

	const action = (body as Record<string, unknown>)?.action;

	if (action === 'verify') {
		const parsed = VerifySchema.safeParse(body);
		if (!parsed.success) {
			throw error(400, 'Invalid request');
		}
		const result = await verifyKeycloakConnection();
		return json(result);
	}

	if (action === 'create-user') {
		const parsed = CreateUserSchema.safeParse(body);
		if (!parsed.success) {
			throw error(400, JSON.stringify({ error: 'Validation failed', details: parsed.error.flatten() }));
		}

		const { email, password, name } = parsed.data;
		const result = await createKeycloakAdminUser(email, password, name);
		return json(result);
	}

	throw error(400, 'Invalid action. Use "verify" or "create-user".');
};
