/**
 * SvelteKit server hooks — run on every request before route handlers.
 *
 * Responsibilities:
 * 1. Read the session cookie and verify the Keycloak access token (JWT + JWKS).
 * 2. If the access token is expired, attempt a silent refresh using the refresh token.
 * 3. Populate `event.locals.user` with the authenticated user (or null).
 * 4. Update the session cookie with refreshed tokens when applicable.
 */

import { type Handle } from '@sveltejs/kit';
import {
	getSessionCookie,
	setSessionCookie,
	clearSessionCookie,
	verifyAccessToken,
	isTokenExpired,
	refreshAccessToken,
	resolveUserFromClaims,
	JwtVerificationError,
	OidcError
} from '$lib/server/auth/index.js';
import type { SessionData } from '$lib/types/auth.js';

export const handle: Handle = async ({ event, resolve }) => {
	// Default: no authenticated user
	event.locals.user = null;

	const session = getSessionCookie(event.cookies);

	if (session) {
		await hydrateUserFromSession(event, session);
	}

	return resolve(event);
};

/**
 * Attempt to validate the session and populate locals.user.
 * Handles transparent token refresh when the access token is near expiry.
 */
async function hydrateUserFromSession(
	event: Parameters<Handle>[0]['event'],
	session: SessionData
): Promise<void> {
	let accessToken = session.accessToken;

	// ── Silent refresh if the access token is expired or close to expiry ──
	if (isTokenExpired(session.accessToken)) {
		// Check if the refresh token itself is expired
		if (Date.now() >= session.refreshTokenExpiresAt) {
			// Fully expired session — clear cookie and treat as anonymous
			clearSessionCookie(event.cookies);
			return;
		}

		try {
			const refreshed = await refreshAccessToken(session.refreshToken);
			const now = Date.now();
			const updatedSession: SessionData = {
				accessToken: refreshed.access_token,
				refreshToken: refreshed.refresh_token,
				accessTokenExpiresAt: now + refreshed.expires_in * 1000,
				refreshTokenExpiresAt: now + refreshed.refresh_expires_in * 1000,
				sessionState: refreshed.session_state
			};
			setSessionCookie(event.cookies, updatedSession);
			accessToken = refreshed.access_token;
		} catch (err) {
			if (err instanceof OidcError) {
				// Refresh token revoked or Keycloak session ended — clear and continue anonymous
				clearSessionCookie(event.cookies);
				return;
			}
			// Network / unexpected error — allow request to continue as anonymous
			// rather than hard-erroring, so the app stays usable during Keycloak downtime
			console.error('[auth] Token refresh failed:', err);
			return;
		}
	}

	// ── Verify the (possibly refreshed) access token ──
	try {
		const claims = await verifyAccessToken(accessToken);
		const user = await resolveUserFromClaims(claims);

		if (user) {
			event.locals.user = user;
		} else {
			// Token is valid but user not in DB — treat as anonymous
			// (setup wizard / admin must provision the user first)
			clearSessionCookie(event.cookies);
		}
	} catch (err) {
		if (err instanceof JwtVerificationError) {
			// Tampered or invalid token — clear it
			clearSessionCookie(event.cookies);
		} else {
			// DB or network error — log and continue as anonymous
			console.error('[auth] User resolution failed:', err);
		}
	}
}
