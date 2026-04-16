/**
 * Public API for the server-side auth module.
 * Import from '$lib/server/auth' in server-only files.
 */

export { getKeycloakConfig, resetKeycloakConfig } from './config.js';
export { verifyAccessToken, isTokenExpired, decodeTokenUnsafe, JwtVerificationError, resetJwks } from './jwks.js';
export {
	buildAuthorizationUrl,
	buildLogoutUrl,
	exchangeCodeForTokens,
	refreshAccessToken,
	generateRandomState,
	OidcError
} from './oidc.js';
export {
	setSessionCookie,
	getSessionCookie,
	clearSessionCookie,
	setOidcStateCookie,
	getOidcStateCookie,
	clearOidcStateCookie
} from './session.js';
export { resolveUserFromClaims, findUserByKeycloakId, deriveRoleFromClaims } from './user.js';
export { requireAuth, requireRole, optionalAuth } from './guards.js';
