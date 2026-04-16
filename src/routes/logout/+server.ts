/**
 * GET /logout
 *
 * Clears the local session cookie and redirects the browser to Keycloak's
 * end-session endpoint, which terminates the SSO session.
 *
 * After Keycloak logout, the browser is redirected back to the app root.
 */

import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { clearSessionCookie, buildLogoutUrl } from '$lib/server/auth/index.js';

export const GET: RequestHandler = async ({ url, cookies }) => {
	// Clear the local session cookie first
	clearSessionCookie(cookies);

	// Build the Keycloak end-session URL (no id_token_hint — we don't store the id_token separately)
	const postLogoutUri = new URL('/', url.origin).toString();
	const logoutUrl = buildLogoutUrl(undefined, postLogoutUri);

	throw redirect(302, logoutUrl.toString());
};
