/**
 * Keycloak configuration loaded from environment variables.
 * All values are validated at startup — missing required vars throw early.
 */

function requireEnv(name: string): string {
	const val = process.env[name];
	if (!val) {
		throw new Error(`Missing required environment variable: ${name}`);
	}
	return val;
}

export interface KeycloakConfig {
	/** Base URL of the Keycloak server, e.g. http://localhost:8080 */
	url: string;
	/** Realm name, e.g. listflow */
	realm: string;
	/** OIDC client ID */
	clientId: string;
	/** OIDC client secret */
	clientSecret: string;
	/** Derived: issuer URL for JWT verification */
	issuer: string;
	/** Derived: JWKS endpoint for public key retrieval */
	jwksUri: string;
	/** Derived: authorization endpoint */
	authorizationEndpoint: string;
	/** Derived: token endpoint */
	tokenEndpoint: string;
	/** Derived: logout endpoint */
	endSessionEndpoint: string;
}

function buildConfig(): KeycloakConfig {
	const url = requireEnv('KEYCLOAK_URL').replace(/\/$/, '');
	const realm = requireEnv('KEYCLOAK_REALM');
	const base = `${url}/realms/${realm}`;

	return {
		url,
		realm,
		clientId: requireEnv('KEYCLOAK_CLIENT_ID'),
		clientSecret: requireEnv('KEYCLOAK_CLIENT_SECRET'),
		issuer: base,
		jwksUri: `${base}/protocol/openid-connect/certs`,
		authorizationEndpoint: `${base}/protocol/openid-connect/auth`,
		tokenEndpoint: `${base}/protocol/openid-connect/token`,
		endSessionEndpoint: `${base}/protocol/openid-connect/logout`
	};
}

/**
 * Lazily initialised config singleton.
 * Not constructed at module load time so tests can set env vars before importing.
 */
let _config: KeycloakConfig | undefined;

export function getKeycloakConfig(): KeycloakConfig {
	if (!_config) {
		_config = buildConfig();
	}
	return _config;
}

/** Reset the cached config — useful in tests to swap environment variables. */
export function resetKeycloakConfig(): void {
	_config = undefined;
}
