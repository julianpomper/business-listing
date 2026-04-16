/**
 * GET /login
 *
 * Initiates the Keycloak OIDC authorization code flow.
 * Stores a signed OIDC state in a short-lived cookie and redirects the browser
 * to the Keycloak authorization endpoint.
 *
 * Query params:
 *   returnTo  (optional) — URL-encoded path to redirect back to after login
 */

import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildAuthorizationUrl,
	generateRandomState,
	setOidcStateCookie
} from '$lib/server/auth/index.js';
import type { OidcState } from '$lib/types/auth.js';

export const GET: RequestHandler = async ({ url, cookies, locals }) => {
	// Already authenticated — send to the dashboard
	if (locals.user) {
		throw redirect(302, '/');
	}

	const returnTo = url.searchParams.get('returnTo') ?? '/';
	// Validate returnTo to prevent open redirect — only allow relative paths
	const safeReturnTo = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';

	const nonce = generateRandomState();
	const state: OidcState = { nonce, returnTo: safeReturnTo };

	// Build the callback URL this server is reachable at
	const callbackUrl = new URL('/auth/callback', url.origin).toString();

	setOidcStateCookie(cookies, state);

	const authUrl = buildAuthorizationUrl(callbackUrl, nonce);
	throw redirect(302, authUrl.toString());
};
