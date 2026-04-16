/**
 * GET /auth/callback
 *
 * OAuth2 authorization code callback from Keycloak.
 *
 * Flow:
 * 1. Validate the `state` parameter against the OIDC state cookie (CSRF check).
 * 2. Exchange the `code` for access + refresh tokens.
 * 3. Verify the access token and resolve (or error on missing) the internal user.
 * 4. Persist the token pair in an encrypted session cookie.
 * 5. Redirect to the original `returnTo` URL.
 */

import { redirect, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	getOidcStateCookie,
	clearOidcStateCookie,
	exchangeCodeForTokens,
	verifyAccessToken,
	resolveUserFromClaims,
	setSessionCookie,
	OidcError,
	JwtVerificationError
} from '$lib/server/auth/index.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import type { SessionData } from '$lib/types/auth.js';

export const GET: RequestHandler = async ({ url, cookies, request }) => {
	// Rate-limit callback attempts per IP — 20 per 10 minutes
	const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
	const rl = await checkRateLimit({ key: `auth:callback:${clientIp}`, limit: 20, windowSecs: 600 });
	if (!rl.allowed) {
		throw error(429, 'Too many requests');
	}

	const code = url.searchParams.get('code');
	const stateParam = url.searchParams.get('state');
	const errorParam = url.searchParams.get('error');
	const errorDescription = url.searchParams.get('error_description');

	// ── Keycloak returned an error (e.g. user cancelled login) ──
	if (errorParam) {
		console.error(`[auth/callback] Keycloak error: ${errorParam} — ${errorDescription}`);
		throw redirect(302, '/login');
	}

	if (!code || !stateParam) {
		throw error(400, 'Missing code or state parameter');
	}

	// ── CSRF check: state must match the cookie nonce ──
	const storedState = getOidcStateCookie(cookies);
	clearOidcStateCookie(cookies);

	if (!storedState || storedState.nonce !== stateParam) {
		throw error(400, 'Invalid state — possible CSRF attack');
	}

	// ── Exchange code for tokens ──
	const callbackUrl = new URL('/auth/callback', url.origin).toString();

	let tokens;
	try {
		tokens = await exchangeCodeForTokens(code, callbackUrl);
	} catch (err) {
		if (err instanceof OidcError) {
			console.error('[auth/callback] Token exchange failed:', err.message);
			throw error(502, 'Authentication failed — could not obtain tokens');
		}
		throw err;
	}

	// ── Verify the access token and resolve the internal user ──
	let claims;
	try {
		claims = await verifyAccessToken(tokens.access_token);
	} catch (err) {
		if (err instanceof JwtVerificationError) {
			console.error('[auth/callback] Access token verification failed:', err.message);
			throw error(502, 'Authentication failed — invalid token received');
		}
		throw err;
	}

	// ── OIDC nonce verification (token replay protection) ──
	// oidcNonce is set for all logins initiated after this security fix.
	// We skip the check for old sessions without oidcNonce for backward compatibility,
	// but new sessions always include it.
	if (storedState.oidcNonce) {
		if (!claims.nonce || claims.nonce !== storedState.oidcNonce) {
			console.error('[auth/callback] OIDC nonce mismatch — possible token replay attack');
			throw error(400, 'Authentication failed — nonce mismatch');
		}
	}

	const user = await resolveUserFromClaims(claims);
	if (!user) {
		// Valid Keycloak login but no matching internal user — could mean:
		// - First-time login before the setup wizard ran
		// - Account provisioning pending
		throw redirect(302, '/setup?reason=no_account');
	}

	// ── Persist session ──
	const now = Date.now();
	const session: SessionData = {
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token,
		idToken: tokens.id_token,
		accessTokenExpiresAt: now + tokens.expires_in * 1000,
		refreshTokenExpiresAt: now + tokens.refresh_expires_in * 1000,
		sessionState: tokens.session_state
	};
	setSessionCookie(cookies, session);

	// ── Redirect to original destination ──
	const returnTo =
		storedState.returnTo && storedState.returnTo.startsWith('/') ? storedState.returnTo : '/';
	throw redirect(302, returnTo);
};
