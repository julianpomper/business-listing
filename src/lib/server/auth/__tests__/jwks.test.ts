import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { isTokenExpired, decodeTokenUnsafe, JwtVerificationError, resetJwks } from '../jwks.js';
import { resetKeycloakConfig } from '../config.js';

// ── Helpers ────────────────────────────────────────────────────────────────

async function makeToken(
	claims: Record<string, unknown>,
	privateKey: CryptoKey,
	kid: string,
	expiresIn = '5m'
): Promise<string> {
	return new SignJWT(claims)
		.setProtectedHeader({ alg: 'RS256', kid })
		.setIssuedAt()
		.setExpirationTime(expiresIn)
		.sign(privateKey);
}

// ── decodeTokenUnsafe ──────────────────────────────────────────────────────

describe('decodeTokenUnsafe', () => {
	it('decodes a valid JWT payload without verifying the signature', async () => {
		const { privateKey } = await generateKeyPair('RS256');
		const token = await makeToken({ sub: 'user-123', email: 'test@example.com' }, privateKey, 'k1');
		const payload = decodeTokenUnsafe(token);
		expect(payload).not.toBeNull();
		expect(payload!.sub).toBe('user-123');
	});

	it('returns null for a non-JWT string', () => {
		expect(decodeTokenUnsafe('not-a-jwt')).toBeNull();
	});

	it('returns null for an empty string', () => {
		expect(decodeTokenUnsafe('')).toBeNull();
	});
});

// ── isTokenExpired ─────────────────────────────────────────────────────────

describe('isTokenExpired', () => {
	it('returns true for a token with exp in the past', async () => {
		const { privateKey } = await generateKeyPair('RS256');
		// exp = 1 second in the past
		const token = await makeToken({ sub: 'u' }, privateKey, 'k1', '-1s');
		expect(isTokenExpired(token)).toBe(true);
	});

	it('returns false for a token with exp well in the future', async () => {
		const { privateKey } = await generateKeyPair('RS256');
		const token = await makeToken({ sub: 'u' }, privateKey, 'k1', '1h');
		expect(isTokenExpired(token)).toBe(false);
	});

	it('returns true for a token expiring within the buffer window', async () => {
		const { privateKey } = await generateKeyPair('RS256');
		// expires in 10s, but buffer is 30s → should be treated as expired
		const token = await makeToken({ sub: 'u' }, privateKey, 'k1', '10s');
		expect(isTokenExpired(token, 30)).toBe(true);
	});

	it('returns true for an invalid token', () => {
		expect(isTokenExpired('bad')).toBe(true);
	});
});

// ── verifyAccessToken (with mocked JWKS) ──────────────────────────────────

describe('verifyAccessToken', () => {
	beforeEach(() => {
		resetJwks();
		resetKeycloakConfig();
		process.env.KEYCLOAK_URL = 'http://kc.test';
		process.env.KEYCLOAK_REALM = 'realm1';
		process.env.KEYCLOAK_CLIENT_ID = 'app';
		process.env.KEYCLOAK_CLIENT_SECRET = 'secret';
	});

	it('verifies a correctly signed token and returns claims', async () => {
		const { privateKey, publicKey } = await generateKeyPair('RS256');
		const jwk = await exportJWK(publicKey);
		const kid = 'test-kid';

		// Intercept the JWKS fetch with our test public key
		vi.stubGlobal('fetch', async (input: string) => {
			if (String(input).includes('/certs')) {
				return new Response(
					JSON.stringify({ keys: [{ ...jwk, kid, use: 'sig', alg: 'RS256' }] }),
					{ headers: { 'Content-Type': 'application/json' } }
				);
			}
			throw new Error(`Unexpected fetch: ${input}`);
		});

		const token = await makeToken(
			{ sub: 'usr-1', email: 'a@b.com', iss: 'http://kc.test/realms/realm1', aud: 'app' },
			privateKey,
			kid
		);

		const { verifyAccessToken } = await import('../jwks.js');
		const claims = await verifyAccessToken(token);
		expect(claims.sub).toBe('usr-1');
		expect(claims.email).toBe('a@b.com');

		vi.unstubAllGlobals();
	});

	it('throws JwtVerificationError for a token signed with a different key', async () => {
		const { privateKey } = await generateKeyPair('RS256');
		const { publicKey: otherPublicKey } = await generateKeyPair('RS256');
		const otherJwk = await exportJWK(otherPublicKey);
		const kid = 'other-kid';

		vi.stubGlobal('fetch', async (input: string) => {
			if (String(input).includes('/certs')) {
				return new Response(
					JSON.stringify({ keys: [{ ...otherJwk, kid, use: 'sig', alg: 'RS256' }] }),
					{ headers: { 'Content-Type': 'application/json' } }
				);
			}
			throw new Error(`Unexpected fetch: ${input}`);
		});

		const token = await makeToken(
			{ sub: 'usr-1', iss: 'http://kc.test/realms/realm1' },
			privateKey,
			kid
		);

		resetJwks();
		const { verifyAccessToken } = await import('../jwks.js');
		await expect(verifyAccessToken(token)).rejects.toThrow(JwtVerificationError);

		vi.unstubAllGlobals();
	});
});
