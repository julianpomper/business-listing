/**
 * OIDC flow helpers: build authorization URLs, exchange codes for tokens,
 * refresh tokens, and construct logout URLs.
 */

import type { KeycloakTokenResponse } from '$lib/types/auth.js';
import { getKeycloakConfig } from './config.js';

export class OidcError extends Error {
	constructor(
		message: string,
		public readonly statusCode?: number
	) {
		super(message);
		this.name = 'OidcError';
	}
}

/**
 * Generate a cryptographically random string for use as a state/nonce parameter.
 */
export function generateRandomState(length = 32): string {
	const bytes = new Uint8Array(length);
	crypto.getRandomValues(bytes);
	return Buffer.from(bytes).toString('base64url');
}

/**
 * Build the Keycloak authorization URL to redirect the browser to.
 *
 * @param redirectUri  The callback URL registered with Keycloak
 * @param state        CSRF state (should be stored in a short-lived cookie and compared in callback)
 * @param nonce        OIDC nonce for token replay protection — embedded by Keycloak in the
 *                     returned access/ID token and must be verified in the callback.
 */
export function buildAuthorizationUrl(redirectUri: string, state: string, nonce?: string): URL {
	const config = getKeycloakConfig();
	const url = new URL(config.authorizationEndpoint);
	url.searchParams.set('client_id', config.clientId);
	url.searchParams.set('redirect_uri', redirectUri);
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('scope', 'openid profile email');
	url.searchParams.set('state', state);
	if (nonce) {
		url.searchParams.set('nonce', nonce);
	}
	return url;
}

/**
 * Exchange an authorization code for access + refresh tokens.
 * Called from the /auth/callback route.
 */
export async function exchangeCodeForTokens(
	code: string,
	redirectUri: string
): Promise<KeycloakTokenResponse> {
	const config = getKeycloakConfig();

	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		client_id: config.clientId,
		client_secret: config.clientSecret,
		code,
		redirect_uri: redirectUri
	});

	const res = await fetch(config.tokenEndpoint, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		throw new OidcError(`Token exchange failed (${res.status}): ${text}`, res.status);
	}

	return (await res.json()) as KeycloakTokenResponse;
}

/**
 * Refresh an expired access token using the stored refresh token.
 * Returns a new token pair on success, or throws `OidcError` when the
 * refresh token is also expired or revoked.
 */
export async function refreshAccessToken(refreshToken: string): Promise<KeycloakTokenResponse> {
	const config = getKeycloakConfig();

	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		client_id: config.clientId,
		client_secret: config.clientSecret,
		refresh_token: refreshToken
	});

	const res = await fetch(config.tokenEndpoint, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		throw new OidcError(`Token refresh failed (${res.status}): ${text}`, res.status);
	}

	return (await res.json()) as KeycloakTokenResponse;
}

/**
 * Build the Keycloak end-session URL to redirect the browser to on logout.
 * This invalidates the Keycloak session (SSO logout).
 *
 * @param idToken      id_token stored during login (optional but recommended by spec)
 * @param postLogoutUri  URL to redirect back to after Keycloak logout
 */
export function buildLogoutUrl(idToken: string | undefined, postLogoutUri: string): URL {
	const config = getKeycloakConfig();
	const url = new URL(config.endSessionEndpoint);
	if (idToken) {
		url.searchParams.set('id_token_hint', idToken);
	}
	url.searchParams.set('post_logout_redirect_uri', postLogoutUri);
	url.searchParams.set('client_id', config.clientId);
	return url;
}
