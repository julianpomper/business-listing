/**
 * POST /api/setup/account
 *
 * Creates the initial organization account and owner user in the database.
 *
 * Body: { orgName, adminEmail, adminName, keycloakUserId }
 */

import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { isSetupComplete, createInitialAccount } from '$lib/server/setup.js';

export const POST = async (event: RequestEvent) => {
	if (await isSetupComplete()) {
		throw error(403, 'Setup already complete');
	}

	const body = await event.request.json();
	const { orgName, adminEmail, adminName, keycloakUserId } = body as {
		orgName?: string;
		adminEmail?: string;
		adminName?: string;
		keycloakUserId?: string;
	};

	if (!orgName || !adminEmail || !keycloakUserId) {
		throw error(400, 'orgName, adminEmail, and keycloakUserId are required');
	}

	const result = await createInitialAccount(
		orgName.trim(),
		adminEmail.trim(),
		(adminName ?? '').trim(),
		keycloakUserId.trim()
	);

	return json(result);
};
