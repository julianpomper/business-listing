/**
 * SvelteKit server hooks — run on every request before route handlers.
 *
 * Responsibilities:
 * 1. Check if initial setup is complete; redirect to /setup if not.
 * 2. If the Authorization header carries a listify_ API key, validate it
 *    against the database and populate locals.user (API key auth path).
 * 3. Otherwise, read the session cookie and verify the Keycloak access token
 *    (JWT + JWKS), with silent refresh on expiry.
 * 4. Populate `event.locals.user` with the authenticated user (or null).
 * 5. Update the session cookie with refreshed tokens when applicable.
 */

import { type Handle, redirect } from '@sveltejs/kit';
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
import { isSetupComplete } from '$lib/server/setup.js';
import { isApiKeyFormat, hashApiKey } from '$lib/server/api-keys.js';
import { db } from '$lib/server/db.js';
import { apiKeys, users } from '$lib/server/db/schema/index.js';
import { eq, and, isNull, or, gte } from 'drizzle-orm';

/** Paths that are always accessible regardless of setup state. */
const SETUP_BYPASS_PREFIXES = ['/setup', '/api/setup'];

export const handle: Handle = async ({ event, resolve }) => {
	// Default: no authenticated user
	event.locals.user = null;

	const pathname = event.url.pathname;
	const isBypassPath = SETUP_BYPASS_PREFIXES.some((p) => pathname.startsWith(p));

	// ── Setup gate: redirect to /setup if not yet configured ──
	if (!isBypassPath) {
		const complete = await isSetupComplete();
		if (!complete) {
			throw redirect(302, '/setup');
		}
	}

	// ── API key auth path (Bearer listify_...) ──
	const authHeader = event.request.headers.get('authorization') ?? '';
	if (authHeader.startsWith('Bearer ')) {
		const token = authHeader.slice(7);
		if (isApiKeyFormat(token)) {
			await hydrateUserFromApiKey(event, token);
			return resolve(event);
		}
	}

	// ── Session cookie / Keycloak JWT auth path ──
	const session = getSessionCookie(event.cookies);
	if (session) {
		await hydrateUserFromSession(event, session);
	}

	return resolve(event);
};

/**
 * Validate an API key against the database and populate locals.user.
 * Silently does nothing (leaves user null) on any failure so the request
 * continues as anonymous — route guards will emit the appropriate 401.
 */
async function hydrateUserFromApiKey(
	event: Parameters<Handle>[0]['event'],
	key: string
): Promise<void> {
	try {
		const hash = hashApiKey(key);
		const now = new Date();

		const row = await db.query.apiKeys.findFirst({
			where: and(
				eq(apiKeys.keyHash, hash),
				isNull(apiKeys.revokedAt),
				// expiresAt is null (never expires) OR expiresAt > now
				or(isNull(apiKeys.expiresAt), gte(apiKeys.expiresAt, now))
			),
			columns: {
				id: true,
				accountId: true,
				scopes: true
			}
		});

		if (!row) return;

		// Load the account owner (first active owner) to get a user context.
		// For service-to-service calls, we use a synthetic user derived from the
		// account — scopes are stored on the key itself.
		const user = await db.query.users.findFirst({
			where: and(eq(users.accountId, row.accountId), eq(users.isActive, true)),
			columns: {
				id: true,
				accountId: true,
				keycloakId: true,
				email: true,
				name: true,
				role: true
			},
			orderBy: (u, { asc }) => [asc(u.createdAt)]
		});

		if (!user || !user.keycloakId) return;

		// Parse scopes from JSON; fall back to full access on parse error.
		let parsedScopes: string[] | null = null;
		try {
			parsedScopes = JSON.parse(row.scopes) as string[];
		} catch {
			parsedScopes = ['*'];
		}

		event.locals.user = {
			id: user.id,
			accountId: user.accountId,
			keycloakId: user.keycloakId,
			email: user.email,
			name: user.name ?? null,
			role: user.role,
			// Expose scopes so route handlers can enforce fine-grained permissions.
			// ["*"] means full access; any other value restricts the key's capabilities.
			apiKeyScopes: parsedScopes
		};

		// Fire-and-forget last_used_at update
		db.update(apiKeys)
			.set({ lastUsedAt: now, updatedAt: now })
			.where(eq(apiKeys.id, row.id))
			.catch(() => undefined);
	} catch (err) {
		console.error('[auth] API key validation failed:', err);
	}
}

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
