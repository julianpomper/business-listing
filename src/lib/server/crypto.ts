/**
 * Token encryption/decryption using AES-256-GCM.
 *
 * Encrypted tokens are stored as base64url strings in the format:
 *   {iv_hex}:{authTag_hex}:{ciphertext_hex}
 *
 * Environment variable required:
 *   ENCRYPTION_KEY — 64-char hex string (32 bytes)
 *   Generate with: openssl rand -hex 32
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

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
