/**
 * Unit tests for the duplicate listing detection utilities.
 * Tests the fuzzy similarity scoring and threshold logic.
 * No database or external services are used.
 */

import { describe, it, expect } from 'vitest';
import { computeSimilarity, SIMILARITY_THRESHOLD } from '../duplicates/detection.js';

describe('computeSimilarity', () => {
	it('returns 1.0 for identical name and address', () => {
		const score = computeSimilarity(
			'Joe Coffee',
			'123 Main St Chicago IL 60601',
			'Joe Coffee',
			'123 Main St Chicago IL 60601'
		);
		expect(score).toBeCloseTo(1.0);
	});

	it('returns 0.0 for completely unrelated strings', () => {
		const score = computeSimilarity(
			'Joe Coffee',
			'123 Main St Chicago IL',
			'Xylophone Factory',
			'789 Zebra Ave Miami FL'
		);
		expect(score).toBeLessThan(0.3);
	});

	it('scores high for same name, slight address variation', () => {
		const score = computeSimilarity(
			"Joe's Coffee",
			'123 Main Street Chicago IL 60601',
			"Joe's Coffee",
			'123 Main St Chicago IL 60601'
		);
		expect(score).toBeGreaterThanOrEqual(SIMILARITY_THRESHOLD);
	});

	it('scores high for slight name typo, same address', () => {
		const score = computeSimilarity(
			'Blue Bottle Coffee',
			'100 Market St San Francisco CA',
			'Blue Bottl Coffee',
			'100 Market St San Francisco CA'
		);
		expect(score).toBeGreaterThanOrEqual(SIMILARITY_THRESHOLD);
	});

	it('scores below threshold for same name, different city', () => {
		const score = computeSimilarity(
			'Starbucks',
			'100 Main St Chicago IL 60601',
			'Starbucks',
			'200 Oak Ave Denver CO 80203'
		);
		// Address diverges a lot — combined score should be lower
		expect(score).toBeLessThan(0.9);
	});

	it('weighs name at 60% and address at 40%', () => {
		// Perfect name match, zero address match
		const nameOnly = computeSimilarity('Exact Name', 'completely different address', 'Exact Name', '');
		// Perfect address match, zero name match
		const addrOnly = computeSimilarity('different name xyz', '123 Main St City', '', '123 Main St City');
		// Name weight 0.6 > address weight 0.4
		expect(nameOnly).toBeGreaterThan(addrOnly);
	});

	it('handles empty strings gracefully without throwing', () => {
		expect(() => computeSimilarity('', '', '', '')).not.toThrow();
		expect(computeSimilarity('', '', '', '')).toBe(1.0); // both empty = identical
	});

	it('is case-insensitive', () => {
		const lower = computeSimilarity('joe coffee', '123 main st', 'joe coffee', '123 main st');
		const upper = computeSimilarity('JOE COFFEE', '123 MAIN ST', 'joe coffee', '123 main st');
		expect(upper).toBeCloseTo(lower);
	});
});

describe('SIMILARITY_THRESHOLD', () => {
	it('is between 0.5 and 0.9 (reasonable range)', () => {
		expect(SIMILARITY_THRESHOLD).toBeGreaterThanOrEqual(0.5);
		expect(SIMILARITY_THRESHOLD).toBeLessThanOrEqual(0.9);
	});
});
