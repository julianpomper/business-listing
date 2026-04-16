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
import { clearSessionCookie, getSessionCookie, buildLogoutUrl } from '$lib/server/auth/index.js';

export const GET: RequestHandler = async ({ url, cookies }) => {
	// Read id_token before clearing the session (used as id_token_hint for proper OIDC logout)
	const session = getSessionCookie(cookies);
	const idToken = session?.idToken;

	// Clear the local session cookie
	clearSessionCookie(cookies);

	// Build the Keycloak end-session URL with id_token_hint for reliable SSO termination
	const postLogoutUri = new URL('/', url.origin).toString();
	const logoutUrl = buildLogoutUrl(idToken, postLogoutUri);

	throw redirect(302, logoutUrl.toString());
};
