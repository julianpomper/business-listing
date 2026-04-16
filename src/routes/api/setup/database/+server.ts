/**
 * POST /api/setup/database
 *
 * Handles two actions:
 *   { action: 'verify' }  — check if the DB is reachable
 *   { action: 'migrate' } — run pending Drizzle migrations
 *
 * Only callable before setup is complete (guarded by isSetupComplete check).
 */

import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import {
	isSetupComplete,
	verifyDatabaseConnection,
	runMigrations
} from '$lib/server/setup.js';

export const POST = async (event: RequestEvent) => {
	// Reject once setup is complete
	if (await isSetupComplete()) {
		throw error(403, 'Setup already complete');
	}

	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		throw error(400, 'Invalid JSON body');
	}

	const action = (body as Record<string, unknown>)?.action as string | undefined;

	if (action === 'verify') {
		const result = await verifyDatabaseConnection();
		return json(result);
	}

	if (action === 'migrate') {
		const result = await runMigrations();
		return json(result);
	}

	throw error(400, 'Invalid action. Use "verify" or "migrate".');
};
