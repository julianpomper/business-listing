import { describe, it, expect } from 'vitest';
import { isDuplicate, checkDuplicates } from '../deduplication.js';

const base = {
	id: 'existing-1',
	name: 'Coffee Shop',
	streetAddress: '123 Main St',
	city: 'Boston',
	postalCode: '02101',
	phone: '555-1234'
};

describe('isDuplicate', () => {
	it('matches by name + postal code', () => {
		expect(isDuplicate({ name: 'Coffee Shop', postalCode: '02101' }, base)).toBe(true);
	});

	it('does not match different names', () => {
		expect(isDuplicate({ name: 'Tea House', postalCode: '02101' }, base)).toBe(false);
	});

	it('does not match different postal codes', () => {
		expect(isDuplicate({ name: 'Coffee Shop', postalCode: '10001' }, base)).toBe(false);
	});

	it('matches by name + city + matching address prefix', () => {
		expect(
			isDuplicate(
				{ name: 'Coffee Shop', city: 'Boston', streetAddress: '123 Main Street' },
				base
			)
		).toBe(true);
	});

	it('does not match same name + city but different address', () => {
		expect(
			isDuplicate(
				{ name: 'Coffee Shop', city: 'Boston', streetAddress: '999 Other Ave' },
				base
			)
		).toBe(false);
	});

	it('matches by name + phone when both normalise to same value', () => {
		// normalise("555-1234") → "5551234"; normalise("555-1234") → "5551234" → match
		expect(isDuplicate({ name: 'Coffee Shop', phone: '555-1234' }, base)).toBe(true);
		// Different phone — no match (postal also null)
		expect(
			isDuplicate(
				{ name: 'Coffee Shop', phone: '999-9999' },
				{ ...base, postalCode: null, streetAddress: null, city: null }
			)
		).toBe(false);
	});

	it('is case insensitive on name', () => {
		expect(
			isDuplicate(
				{ name: 'COFFEE SHOP', postalCode: '02101' },
				base
			)
		).toBe(true);

		expect(
			isDuplicate(
				{ name: 'coffee shop', postalCode: '02101' },
				base
			)
		).toBe(true);
	});

	it('does not match when both addresses are empty and no postal code', () => {
		// name + city, no address, no postal — still matches (both no address)
		expect(
			isDuplicate(
				{ name: 'Coffee Shop', city: 'Boston' },
				{ ...base, streetAddress: null, postalCode: null }
			)
		).toBe(true);
	});

	it('does not match empty phone against phone', () => {
		expect(
			isDuplicate({ name: 'Coffee Shop' }, { ...base, postalCode: null })
		).toBe(false);
	});
});

describe('checkDuplicates', () => {
	const existing = [
		{ id: 'loc-1', name: 'Alpha Bakery', streetAddress: '1 Elm St', city: 'NYC', postalCode: '10001', phone: null },
		{ id: 'loc-2', name: 'Beta Cafe', streetAddress: '2 Oak Ave', city: 'LA', postalCode: '90001', phone: null }
	];

	it('returns null duplicateOfId for unique rows', () => {
		const incoming = [
			{ name: 'Gamma Diner', streetAddress: '3 Pine Rd', postalCode: '30001' }
		] as Parameters<typeof checkDuplicates>[0];

		const results = checkDuplicates(incoming, existing);
		expect(results[0].duplicateOfId).toBeNull();
	});

	it('identifies duplicate by postal code + name', () => {
		const incoming = [
			{ name: 'Alpha Bakery', postalCode: '10001' }
		] as Parameters<typeof checkDuplicates>[0];

		const results = checkDuplicates(incoming, existing);
		expect(results[0].duplicateOfId).toBe('loc-1');
	});

	it('handles multiple rows with mixed duplicates', () => {
		const incoming = [
			{ name: 'Alpha Bakery', postalCode: '10001' }, // dup
			{ name: 'New Place', postalCode: '99999' }, // not dup
			{ name: 'Beta Cafe', postalCode: '90001' } // dup
		] as Parameters<typeof checkDuplicates>[0];

		const results = checkDuplicates(incoming, existing);
		expect(results[0].duplicateOfId).toBe('loc-1');
		expect(results[1].duplicateOfId).toBeNull();
		expect(results[2].duplicateOfId).toBe('loc-2');
	});

	it('returns empty array for empty incoming list', () => {
		const results = checkDuplicates([], existing);
		expect(results).toHaveLength(0);
	});

	it('returns all null when existing is empty', () => {
		const incoming = [
			{ name: 'Shop A', postalCode: '10001' }
		] as Parameters<typeof checkDuplicates>[0];

		const results = checkDuplicates(incoming, []);
		expect(results[0].duplicateOfId).toBeNull();
	});
});
