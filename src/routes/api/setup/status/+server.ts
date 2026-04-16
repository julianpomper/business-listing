/**
 * GET /api/setup/status
 *
 * Returns whether initial setup has been completed.
 * Used by hooks and other parts of the app to determine if setup is needed.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { isSetupComplete } from '$lib/server/setup.js';

export const GET = async (_event: RequestEvent) => {
	const complete = await isSetupComplete();
	return json({ complete });
};
