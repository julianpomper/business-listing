/**
 * API key generation and validation helpers.
 *
 * Key format:  listify_<base62 32 chars>
 * Example:     listify_4aB7xZ2qRmK9pLvW3cXn6tYeHs1oDf8u
 *
 * The full key is NEVER stored.  Only the SHA-256 hex hash is persisted
 * so that a stolen DB dump cannot be used to authenticate.
 *
 * SHA-256 is appropriate here (vs. bcrypt) because the key itself is a
 * cryptographically random 192-bit secret — not a low-entropy password.
 * Fast lookup is desirable on every authenticated request.
 */

import { createHash, randomBytes } from 'node:crypto';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const KEY_PREFIX_SENTINEL = 'listify_';
/** Number of base62 chars in the random portion */
const KEY_RANDOM_LEN = 32;
/** How many chars of the random portion to store as "display prefix" */
const DISPLAY_PREFIX_LEN = 10;

/**
 * Convert a Buffer of random bytes into a base62 string of exactly `length`
 * characters.  Uses BigInt arithmetic; safe for Node 16+.
 */
function bytesToBase62(buf: Buffer, length: number): string {
	let n = BigInt('0x' + buf.toString('hex'));
	let result = '';
	while (result.length < length) {
		result = BASE62[Number(n % 62n)] + result;
		n = n / 62n;
	}
	return result.slice(-length);
}

export interface GeneratedApiKey {
	/** The full key — shown to the user ONCE and never stored */
	key: string;
	/** SHA-256 hex of the full key — the only thing we store */
	hash: string;
	/** First DISPLAY_PREFIX_LEN chars of the random portion for display */
	prefix: string;
}

/**
 * Generate a new API key.
 * The caller is responsible for storing `hash` and `prefix`; `key` must
 * be shown to the user immediately and then discarded.
 */
export function generateApiKey(): GeneratedApiKey {
	// 192 bits of entropy → 32 base62 chars (62^32 ≈ 2^190)
	const raw = randomBytes(24);
	const random = bytesToBase62(raw, KEY_RANDOM_LEN);
	const key = KEY_PREFIX_SENTINEL + random;
	const hash = hashApiKey(key);
	const prefix = KEY_PREFIX_SENTINEL + random.slice(0, DISPLAY_PREFIX_LEN) + '...';
	return { key, hash, prefix };
}

/**
 * Return the SHA-256 hex hash of an API key string.
 * Used both at creation time and on every inbound request.
 */
export function hashApiKey(key: string): string {
	return createHash('sha256').update(key, 'utf8').digest('hex');
}

/**
 * Return true if the string looks like a ListFlow API key.
 * This is a cheap check before we hit the database.
 */
export function isApiKeyFormat(token: string): boolean {
	return (
		token.startsWith(KEY_PREFIX_SENTINEL) &&
		token.length === KEY_PREFIX_SENTINEL.length + KEY_RANDOM_LEN
	);
}
