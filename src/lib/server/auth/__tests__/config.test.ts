import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resetKeycloakConfig } from '../config.js';

describe('getKeycloakConfig', () => {
	const origEnv = { ...process.env };

	beforeEach(() => {
		resetKeycloakConfig();
		process.env.KEYCLOAK_URL = 'http://localhost:8080';
		process.env.KEYCLOAK_REALM = 'testrealm';
		process.env.KEYCLOAK_CLIENT_ID = 'test-client';
		process.env.KEYCLOAK_CLIENT_SECRET = 'test-secret';
	});

	afterEach(() => {
		resetKeycloakConfig();
		process.env = { ...origEnv };
	});

	it('builds derived URLs from env vars', async () => {
		const { getKeycloakConfig } = await import('../config.js');
		const cfg = getKeycloakConfig();
		expect(cfg.issuer).toBe('http://localhost:8080/realms/testrealm');
		expect(cfg.jwksUri).toBe(
			'http://localhost:8080/realms/testrealm/protocol/openid-connect/certs'
		);
		expect(cfg.authorizationEndpoint).toBe(
			'http://localhost:8080/realms/testrealm/protocol/openid-connect/auth'
		);
		expect(cfg.tokenEndpoint).toBe(
			'http://localhost:8080/realms/testrealm/protocol/openid-connect/token'
		);
		expect(cfg.endSessionEndpoint).toBe(
			'http://localhost:8080/realms/testrealm/protocol/openid-connect/logout'
		);
	});

	it('strips trailing slash from KEYCLOAK_URL', async () => {
		process.env.KEYCLOAK_URL = 'http://localhost:8080/';
		resetKeycloakConfig();
		const { getKeycloakConfig } = await import('../config.js');
		const cfg = getKeycloakConfig();
		expect(cfg.issuer).toBe('http://localhost:8080/realms/testrealm');
	});

	it('throws when a required env var is missing', async () => {
		delete process.env.KEYCLOAK_URL;
		resetKeycloakConfig();
		const { getKeycloakConfig } = await import('../config.js');
		expect(() => getKeycloakConfig()).toThrow('KEYCLOAK_URL');
	});

	it('caches the config after first call', async () => {
		const { getKeycloakConfig } = await import('../config.js');
		const a = getKeycloakConfig();
		const b = getKeycloakConfig();
		expect(a).toBe(b);
	});
});
