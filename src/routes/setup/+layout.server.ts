/**
 * Setup route group guard.
 *
 * If setup is already complete (an account exists in the DB),
 * redirect all /setup/* requests to the dashboard.
 */

import { redirect } from '@sveltejs/kit';
import type { ServerLoadEvent } from '@sveltejs/kit';
import { isSetupComplete } from '$lib/server/setup.js';

export const load = async (_event: ServerLoadEvent) => {
	const complete = await isSetupComplete();
	if (complete) {
		throw redirect(302, '/');
	}
	return {};
};
