/**
 * Server-side session management using signed, httpOnly cookies.
 *
 * We store the Keycloak token pair directly in encrypted cookies — no
 * server-side session store is required. The access token is verified
 * on every request via JWKS.
 *
 * Cookie layout:
 *   lf_session   — AES-GCM encrypted SessionData JSON (base64url)
 *   lf_oidc_state — Short-lived OIDC state (nonce + returnTo) during login flow
 */

import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'crypto';
import type { Cookies } from '@sveltejs/kit';
import type { SessionData, OidcState } from '$lib/types/auth.js';

const SESSION_COOKIE = 'lf_session';
const OIDC_STATE_COOKIE = 'lf_oidc_state';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit IV for GCM

/** Minimum allowed length for SESSION_SECRET to ensure sufficient entropy. */
const MIN_SECRET_LENGTH = 32;

function getEncryptionKey(): Buffer {
	const secret = process.env.SESSION_SECRET;
	if (!secret) {
		throw new Error('SESSION_SECRET env var must be set for cookie encryption');
	}
	if (secret.length < MIN_SECRET_LENGTH) {
		throw new Error(
			`SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters long for adequate entropy`
		);
	}
	// Use HKDF-SHA256 to derive a proper 32-byte key regardless of input entropy.
	// The info parameter binds the key to this specific algorithm context.
	return Buffer.from(
		hkdfSync('sha256', Buffer.from(secret, 'utf-8'), 'listflow-session', 'aes-256-gcm', 32)
	);
}

function encrypt(plaintext: string): string {
	const key = getEncryptionKey();
	const iv = randomBytes(IV_LENGTH);
	const cipher = createCipheriv(ALGORITHM, key, iv);
	const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	// Format: iv(12) + tag(16) + ciphertext — all base64url encoded together
	return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function decrypt(data: string): string {
	const key = getEncryptionKey();
	const buf = Buffer.from(data, 'base64url');
	const iv = buf.subarray(0, IV_LENGTH);
	const tag = buf.subarray(IV_LENGTH, IV_LENGTH + 16);
	const ciphertext = buf.subarray(IV_LENGTH + 16);
	const decipher = createDecipheriv(ALGORITHM, key, iv);
	decipher.setAuthTag(tag);
	return decipher.update(ciphertext) + decipher.final('utf-8');
}

/**
 * Whether to set the Secure flag on cookies.
 * Enabled when NODE_ENV=production OR when the FORCE_SECURE_COOKIES env var is set,
 * so that staging/preview environments over HTTPS can opt in without NODE_ENV=production.
 */
const IS_SECURE =
	process.env.NODE_ENV === 'production' || process.env.FORCE_SECURE_COOKIES === 'true';

const BASE_COOKIE_OPTIONS = {
	httpOnly: true,
	secure: IS_SECURE,
	sameSite: 'lax' as const,
	path: '/'
};

/** Stricter options for short-lived CSRF-protection cookies. */
const CSRF_COOKIE_OPTIONS = {
	httpOnly: true,
	secure: IS_SECURE,
	sameSite: 'strict' as const,
	path: '/'
};

// ─── Session cookie ───────────────────────────────────────────────────────────

/** Persist session data in an encrypted httpOnly cookie. */
export function setSessionCookie(cookies: Cookies, session: SessionData): void {
	const encrypted = encrypt(JSON.stringify(session));
	const maxAge = Math.floor((session.refreshTokenExpiresAt - Date.now()) / 1000);
	cookies.set(SESSION_COOKIE, encrypted, {
		...BASE_COOKIE_OPTIONS,
		maxAge: Math.max(maxAge, 0)
	});
}

/** Read and decrypt the session cookie. Returns null if absent or tampered. */
export function getSessionCookie(cookies: Cookies): SessionData | null {
	const raw = cookies.get(SESSION_COOKIE);
	if (!raw) return null;
	try {
		return JSON.parse(decrypt(raw)) as SessionData;
	} catch {
		return null;
	}
}

/** Delete the session cookie (logout). */
export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

// ─── OIDC state cookie ────────────────────────────────────────────────────────

/** Store OIDC state in a short-lived (5 min) cookie during the login flow. */
export function setOidcStateCookie(cookies: Cookies, state: OidcState): void {
	cookies.set(OIDC_STATE_COOKIE, encrypt(JSON.stringify(state)), {
		...CSRF_COOKIE_OPTIONS,
		maxAge: 5 * 60 // 5 minutes
	});
}

/** Read and verify the OIDC state cookie. Returns null if absent or tampered. */
export function getOidcStateCookie(cookies: Cookies): OidcState | null {
	const raw = cookies.get(OIDC_STATE_COOKIE);
	if (!raw) return null;
	try {
		return JSON.parse(decrypt(raw)) as OidcState;
	} catch {
		return null;
	}
}

/** Delete the OIDC state cookie after the callback is processed. */
export function clearOidcStateCookie(cookies: Cookies): void {
	cookies.delete(OIDC_STATE_COOKIE, { path: '/', sameSite: 'strict' });
}
