import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resetKeycloakConfig } from '../config.js';

beforeEach(() => {
	resetKeycloakConfig();
	process.env.KEYCLOAK_URL = 'http://kc.test';
	process.env.KEYCLOAK_REALM = 'realm1';
	process.env.KEYCLOAK_CLIENT_ID = 'myapp';
	process.env.KEYCLOAK_CLIENT_SECRET = 'mysecret';
});

describe('generateRandomState', () => {
	it('returns a non-empty base64url string', async () => {
		const { generateRandomState } = await import('../oidc.js');
		const s = generateRandomState();
		expect(typeof s).toBe('string');
		expect(s.length).toBeGreaterThan(10);
	});

	it('generates unique values each call', async () => {
		const { generateRandomState } = await import('../oidc.js');
		expect(generateRandomState()).not.toBe(generateRandomState());
	});
});

describe('buildAuthorizationUrl', () => {
	it('builds the correct authorization URL with required params', async () => {
		const { buildAuthorizationUrl } = await import('../oidc.js');
		const url = buildAuthorizationUrl('http://app.test/auth/callback', 'abc123');
		expect(url.origin).toBe('http://kc.test');
		expect(url.searchParams.get('client_id')).toBe('myapp');
		expect(url.searchParams.get('redirect_uri')).toBe('http://app.test/auth/callback');
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('scope')).toContain('openid');
		expect(url.searchParams.get('state')).toBe('abc123');
		expect(url.searchParams.get('nonce')).toBeNull(); // not set without nonce arg
	});

	it('includes the nonce parameter when provided', async () => {
		const { buildAuthorizationUrl } = await import('../oidc.js');
		const url = buildAuthorizationUrl('http://app.test/auth/callback', 'csrf-state', 'oidc-nonce');
		expect(url.searchParams.get('state')).toBe('csrf-state');
		expect(url.searchParams.get('nonce')).toBe('oidc-nonce');
	});
});

describe('buildLogoutUrl', () => {
	it('includes client_id and post_logout_redirect_uri', async () => {
		const { buildLogoutUrl } = await import('../oidc.js');
		const url = buildLogoutUrl(undefined, 'http://app.test/');
		expect(url.searchParams.get('client_id')).toBe('myapp');
		expect(url.searchParams.get('post_logout_redirect_uri')).toBe('http://app.test/');
	});

	it('includes id_token_hint when provided', async () => {
		const { buildLogoutUrl } = await import('../oidc.js');
		const url = buildLogoutUrl('some-id-token', 'http://app.test/');
		expect(url.searchParams.get('id_token_hint')).toBe('some-id-token');
	});
});

describe('exchangeCodeForTokens', () => {
	it('calls the token endpoint and returns parsed tokens', async () => {
		const mockResponse = {
			access_token: 'at',
			refresh_token: 'rt',
			token_type: 'Bearer',
			expires_in: 300,
			refresh_expires_in: 1800
		};
		vi.stubGlobal('fetch', async () => new Response(JSON.stringify(mockResponse), { status: 200 }));

		const { exchangeCodeForTokens } = await import('../oidc.js');
		const result = await exchangeCodeForTokens('code123', 'http://app.test/auth/callback');
		expect(result.access_token).toBe('at');
		expect(result.refresh_token).toBe('rt');

		vi.unstubAllGlobals();
	});

	it('throws OidcError when the token endpoint returns an error', async () => {
		vi.stubGlobal(
			'fetch',
			async () => new Response('invalid_grant', { status: 400 })
		);

		const { exchangeCodeForTokens, OidcError } = await import('../oidc.js');
		await expect(exchangeCodeForTokens('bad-code', 'http://app.test/auth/callback')).rejects.toThrow(
			OidcError
		);

		vi.unstubAllGlobals();
	});
});

describe('refreshAccessToken', () => {
	it('returns new tokens on success', async () => {
		const mockResponse = {
			access_token: 'new-at',
			refresh_token: 'new-rt',
			token_type: 'Bearer',
			expires_in: 300,
			refresh_expires_in: 1800
		};
		vi.stubGlobal('fetch', async () => new Response(JSON.stringify(mockResponse), { status: 200 }));

		const { refreshAccessToken } = await import('../oidc.js');
		const result = await refreshAccessToken('old-rt');
		expect(result.access_token).toBe('new-at');

		vi.unstubAllGlobals();
	});

	it('throws OidcError when the refresh token is invalid', async () => {
		vi.stubGlobal('fetch', async () => new Response('token_expired', { status: 401 }));

		const { refreshAccessToken, OidcError } = await import('../oidc.js');
		await expect(refreshAccessToken('expired-rt')).rejects.toThrow(OidcError);

		vi.unstubAllGlobals();
	});
});
