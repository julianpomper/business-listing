/**
 * Token encryption/decryption using AES-256-GCM.
 *
 * Encrypted tokens are stored as base64url strings in the format:
 *   {iv_hex}:{authTag_hex}:{ciphertext_hex}
 *
 * Environment variable required:
 *   ENCRYPTION_KEY — 64-char hex string (32 bytes)
 *   Generate with: openssl rand -hex 32
 *
 * OAuth state signing:
 *   signOAuthState / verifyOAuthState use HMAC-SHA256 keyed with SESSION_SECRET
 *   to produce tamper-proof state tokens for OAuth CSRF protection.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

function getKey(): Buffer {
	const hex = process.env.ENCRYPTION_KEY;
	if (!hex || hex.length !== 64) {
		throw new Error(
			'ENCRYPTION_KEY must be set to a 64-character hex string (32 bytes). ' +
				'Generate with: openssl rand -hex 32'
		);
	}
	return Buffer.from(hex, 'hex');
}

/**
 * Encrypt a plaintext string. Returns a colon-delimited string:
 * "{iv_hex}:{authTag_hex}:{ciphertext_hex}"
 */
export async function encryptToken(plaintext: string): Promise<string> {
	const key = getKey();
	const iv = randomBytes(12); // 96-bit IV for GCM
	const cipher = createCipheriv(ALGORITHM, key, iv);

	const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	const authTag = cipher.getAuthTag();

	return [iv.toString('hex'), authTag.toString('hex'), encrypted.toString('hex')].join(':');
}

/**
 * Decrypt a token produced by encryptToken.
 */
export async function decryptToken(ciphertext: string): Promise<string> {
	const key = getKey();
	const parts = ciphertext.split(':');
	if (parts.length !== 3) {
		throw new Error('Invalid ciphertext format');
	}

	const [ivHex, authTagHex, dataHex] = parts;
	const iv = Buffer.from(ivHex, 'hex');
	const authTag = Buffer.from(authTagHex, 'hex');
	const data = Buffer.from(dataHex, 'hex');

	const decipher = createDecipheriv(ALGORITHM, key, iv);
	decipher.setAuthTag(authTag);

	const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
	return decrypted.toString('utf8');
}

// ─── OAuth state signing ───────────────────────────────────────────────────────

function getSessionSecret(): string {
	const secret = process.env.SESSION_SECRET;
	if (!secret || secret.length < 32) {
		throw new Error('SESSION_SECRET must be set to at least 32 characters');
	}
	return secret;
}

/**
 * Create a tamper-proof OAuth state token.
 *
 * Format: {base64url_payload}.{base64url_hmac}
 *
 * The payload is HMAC-SHA256 signed with SESSION_SECRET so that any
 * alteration to the state (e.g. a forged accountId) is detected on callback.
 */
export function signOAuthState(data: Record<string, unknown>): string {
	const secret = getSessionSecret();
	const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
	const sig = createHmac('sha256', secret).update(payload).digest('base64url');
	return `${payload}.${sig}`;
}

/**
 * Verify a state token produced by signOAuthState.
 *
 * Returns the parsed payload on success, or null if the token is missing,
 * malformed, or the signature does not match (constant-time comparison).
 */
export function verifyOAuthState(state: string | null | undefined): Record<string, unknown> | null {
	if (!state) return null;
	try {
		const secret = getSessionSecret();
		const dotIndex = state.lastIndexOf('.');
		if (dotIndex === -1) return null;

		const payload = state.slice(0, dotIndex);
		const sig = state.slice(dotIndex + 1);

		const expected = createHmac('sha256', secret).update(payload).digest('base64url');

		// Constant-time comparison to prevent timing attacks
		if (expected.length !== sig.length) return null;
		let diff = 0;
		for (let i = 0; i < expected.length; i++) {
			diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
		}
		if (diff !== 0) return null;

		return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
			string,
			unknown
		>;
	} catch {
		return null;
	}
}
