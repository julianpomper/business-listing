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

import { redirect, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildAuthorizationUrl,
	generateRandomState,
	setOidcStateCookie
} from '$lib/server/auth/index.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import type { OidcState } from '$lib/types/auth.js';

export const GET: RequestHandler = async ({ url, cookies, locals, request }) => {
	// Rate-limit login initiations per IP — 30 per 10 minutes
	const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
	const rl = await checkRateLimit({ key: `auth:login:${clientIp}`, limit: 30, windowSecs: 600 });
	if (!rl.allowed) {
		throw error(429, 'Too many requests');
	}

	// Already authenticated — send to the dashboard
	if (locals.user) {
		throw redirect(302, '/');
	}

	const returnTo = url.searchParams.get('returnTo') ?? '/';
	// Validate returnTo to prevent open redirect — only allow relative paths
	const safeReturnTo = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';

	// Separate CSRF state (echoed back in the callback) from OIDC nonce (embedded in token)
	const csrfState = generateRandomState();
	const oidcNonce = generateRandomState();
	const state: OidcState = { nonce: csrfState, oidcNonce, returnTo: safeReturnTo };

	// Build the callback URL this server is reachable at
	const callbackUrl = new URL('/auth/callback', url.origin).toString();

	setOidcStateCookie(cookies, state);

	const authUrl = buildAuthorizationUrl(callbackUrl, csrfState, oidcNonce);
	throw redirect(302, authUrl.toString());
};
