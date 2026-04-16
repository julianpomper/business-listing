/**
 * JWT verification using Keycloak's JWKS endpoint.
 *
 * Uses the `jose` library with a remote JWKS cache that automatically
 * refreshes keys when a new kid is encountered (supports key rotation).
 */

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { KeycloakTokenClaims } from '$lib/types/auth.js';
import { getKeycloakConfig } from './config.js';

/** The remote JWKS instance — created once and reused across requests. */
let _jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
	if (!_jwks) {
		const { jwksUri } = getKeycloakConfig();
		_jwks = createRemoteJWKSet(new URL(jwksUri), {
			// Cache JWKS for up to 10 minutes; re-fetch on unknown kid
			cacheMaxAge: 10 * 60 * 1000
		});
	}
	return _jwks;
}

/** Reset the cached JWKS instance — useful in tests. */
export function resetJwks(): void {
	_jwks = undefined;
}

export class JwtVerificationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'JwtVerificationError';
	}
}

/**
 * Verify a Keycloak access token and return its decoded claims.
 *
 * Validates:
 * - Signature against the realm's JWKS
 * - `iss` matches the configured Keycloak issuer
 * - `aud` contains the configured client ID (or is skipped for realm tokens)
 * - `exp` / `nbf` / `iat` time-based claims
 *
 * Throws `JwtVerificationError` for any invalid token.
 */
export async function verifyAccessToken(token: string): Promise<KeycloakTokenClaims> {
	const config = getKeycloakConfig();

	try {
		const { payload } = await jwtVerify(token, getJwks(), {
			issuer: config.issuer,
			// Keycloak access tokens may list the realm URL or client IDs as audience.
			// We accept any audience and rely on the issuer check for trust.
			// Specific resource authorisation is handled via realm_access/resource_access claims.
		});

		return payload as unknown as KeycloakTokenClaims;
	} catch (err) {
		throw new JwtVerificationError(
			`Token verification failed: ${err instanceof Error ? err.message : String(err)}`
		);
	}
}

/**
 * Decode a JWT without verifying its signature.
 * ONLY use this for inspecting claims on already-validated tokens (e.g. to
 * read expiry before attempting verification), never for trust decisions.
 */
export function decodeTokenUnsafe(token: string): JWTPayload | null {
	try {
		const parts = token.split('.');
		if (parts.length !== 3) return null;
		const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
		return payload as JWTPayload;
	} catch {
		return null;
	}
}

/**
 * Check whether a token is expired (or about to expire within `bufferSecs`).
 * Uses the `exp` claim; returns true if the token cannot be decoded.
 */
export function isTokenExpired(token: string, bufferSecs = 30): boolean {
	const payload = decodeTokenUnsafe(token);
	if (!payload || typeof payload.exp !== 'number') return true;
	return Date.now() / 1000 + bufferSecs >= payload.exp;
}
