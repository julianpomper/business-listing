/**
 * Type-safe session and auth types for Keycloak integration.
 * These types flow from Keycloak JWT claims → internal user context → page data.
 */

/** Roles as defined in Keycloak realm roles and mirrored in users.role */
export type UserRole = 'owner' | 'admin' | 'editor' | 'viewer';

/**
 * Internal authenticated user — populated from DB lookup after JWT verification.
 * This is what lives in locals.user and page data.
 */
export interface AuthUser {
	/** Internal UUID from users table */
	id: string;
	/** Account/tenant UUID */
	accountId: string;
	/** Keycloak subject (sub) claim */
	keycloakId: string;
	email: string;
	name: string | null;
	role: UserRole;
	/**
	 * API key scopes when the request is authenticated via API key.
	 * null = authenticated via Keycloak session (full role access).
	 * ["*"] = full access API key.
	 * ["read"] / other values = constrained key (route handlers should check).
	 */
	apiKeyScopes?: string[] | null;
}

/**
 * Raw Keycloak JWT claims (access token payload).
 * Only the fields we care about are declared here.
 */
export interface KeycloakTokenClaims {
	/** Subject — Keycloak user UUID */
	sub: string;
	email: string;
	email_verified: boolean;
	preferred_username?: string;
	name?: string;
	given_name?: string;
	family_name?: string;
	/** Realm-level roles */
	realm_access?: {
		roles: string[];
	};
	/** Client-level roles */
	resource_access?: Record<string, { roles: string[] }>;
	/** Issuer — must match expected Keycloak realm URL */
	iss: string;
	/** Audience */
	aud: string | string[];
	/** Expiry (Unix epoch seconds) */
	exp: number;
	/** Issued at */
	iat: number;
	/** JWT ID */
	jti?: string;
	/** Session ID (used for logout) */
	sid?: string;
	/**
	 * OIDC nonce — present when a nonce was included in the authorization request.
	 * Used to bind the token to a specific login session and prevent replay attacks.
	 */
	nonce?: string;
}

/**
 * Token pair returned from Keycloak token endpoint.
 */
export interface KeycloakTokenResponse {
	access_token: string;
	refresh_token: string;
	id_token?: string;
	token_type: string;
	expires_in: number;
	refresh_expires_in: number;
	session_state?: string;
}

/**
 * Session data stored in encrypted httpOnly cookies.
 */
export interface SessionData {
	/** Keycloak access token (JWT) */
	accessToken: string;
	/** Keycloak refresh token (opaque) */
	refreshToken: string;
	/** Keycloak id_token — used as id_token_hint in OIDC end-session logout */
	idToken?: string;
	/** Unix epoch ms when the access token expires */
	accessTokenExpiresAt: number;
	/** Unix epoch ms when the refresh token expires */
	refreshTokenExpiresAt: number;
	/** Keycloak session ID for logout */
	sessionState?: string;
}

/**
 * OIDC state parameter — stored in a short-lived cookie during the auth flow
 * to prevent CSRF and track post-login redirect.
 */
export interface OidcState {
	/** Random nonce used as the OAuth `state` parameter for CSRF protection */
	nonce: string;
	/**
	 * Separate OIDC nonce sent in the authorization URL and embedded in the
	 * returned access/ID token for token replay protection.
	 * Optional for backward compatibility with existing sessions.
	 */
	oidcNonce?: string;
	/** URL to redirect to after successful login */
	returnTo: string;
}
