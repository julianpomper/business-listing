/**
 * Unit tests for the API key generation and validation utilities.
 * No database or external services are used.
 */

import { describe, it, expect } from 'vitest';
import { generateApiKey, hashApiKey, isApiKeyFormat } from '../api-keys.js';

describe('generateApiKey', () => {
	it('returns a key with the listify_ prefix', () => {
		const { key } = generateApiKey();
		expect(key.startsWith('listify_')).toBe(true);
	});

	it('returns a key with exactly 40 chars (8 prefix + 32 random)', () => {
		const { key } = generateApiKey();
		expect(key.length).toBe(40);
	});

	it('returns a 64-char hex hash', () => {
		const { hash } = generateApiKey();
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('hash matches a direct hashApiKey call on the same key', () => {
		const { key, hash } = generateApiKey();
		expect(hash).toBe(hashApiKey(key));
	});

	it('prefix contains the sentinel and trailing ellipsis', () => {
		const { prefix } = generateApiKey();
		expect(prefix.startsWith('listify_')).toBe(true);
		expect(prefix.endsWith('...')).toBe(true);
	});

	it('generates unique keys on each call', () => {
		const keys = new Set(Array.from({ length: 50 }, () => generateApiKey().key));
		expect(keys.size).toBe(50);
	});

	it('generates unique hashes on each call', () => {
		const hashes = new Set(Array.from({ length: 50 }, () => generateApiKey().hash));
		expect(hashes.size).toBe(50);
	});

	it('random portion consists only of base62 characters', () => {
		const { key } = generateApiKey();
		const random = key.slice('listify_'.length);
		expect(random).toMatch(/^[0-9A-Za-z]+$/);
	});
});

describe('hashApiKey', () => {
	it('returns the same hash for the same input', () => {
		const key = 'listify_testKey123';
		expect(hashApiKey(key)).toBe(hashApiKey(key));
	});

	it('returns different hashes for different inputs', () => {
		expect(hashApiKey('listify_keyA')).not.toBe(hashApiKey('listify_keyB'));
	});

	it('returns a 64-char hex string', () => {
		expect(hashApiKey('any-string')).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe('isApiKeyFormat', () => {
	it('returns true for a correctly-formatted key', () => {
		const { key } = generateApiKey();
		expect(isApiKeyFormat(key)).toBe(true);
	});

	it('returns false for a JWT-style token', () => {
		expect(isApiKeyFormat('eyJhbGciOiJSUzI1NiJ9.payload.signature')).toBe(false);
	});

	it('returns false for an empty string', () => {
		expect(isApiKeyFormat('')).toBe(false);
	});

	it('returns false when prefix is correct but random portion is too short', () => {
		expect(isApiKeyFormat('listify_tooshort')).toBe(false);
	});

	it('returns false when prefix is correct but random portion is too long', () => {
		expect(isApiKeyFormat('listify_' + 'a'.repeat(33))).toBe(false);
	});
});
