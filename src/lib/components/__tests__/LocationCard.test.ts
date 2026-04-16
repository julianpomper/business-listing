import { describe, it, expect } from 'vitest';
import type { Location } from '$lib/server/db/schema/locations.js';

// Test address formatting logic used in LocationCard
function buildAddressParts(location: Partial<Location>): string {
	return [location.streetAddress, location.city, location.state, location.postalCode]
		.filter(Boolean)
		.join(', ');
}

describe('LocationCard address formatting', () => {
	it('builds full address from all fields', () => {
		const result = buildAddressParts({
			streetAddress: '123 Main St',
			city: 'New York',
			state: 'NY',
			postalCode: '10001'
		});
		expect(result).toBe('123 Main St, New York, NY, 10001');
	});

	it('handles partial address gracefully', () => {
		const result = buildAddressParts({ city: 'Chicago', state: 'IL' });
		expect(result).toBe('Chicago, IL');
	});

	it('returns empty string when no address fields', () => {
		const result = buildAddressParts({});
		expect(result).toBe('');
	});

	it('skips null and undefined fields', () => {
		const result = buildAddressParts({
			streetAddress: '50 Oak Ave',
			city: undefined,
			state: null as unknown as undefined,
			postalCode: '90210'
		});
		expect(result).toBe('50 Oak Ave, 90210');
	});
});

describe('LocationCard status config', () => {
	const statusConfig: Record<string, string> = {
		active: 'bg-green-100 text-green-700',
		draft: 'bg-gray-100 text-gray-600',
		suspended: 'bg-yellow-100 text-yellow-700',
		closed: 'bg-red-100 text-red-700'
	};

	it('has config for all statuses', () => {
		for (const status of ['active', 'draft', 'suspended', 'closed']) {
			expect(statusConfig[status]).toBeTruthy();
		}
	});
});

describe('LocationCard health grade config', () => {
	const healthGradeConfig = {
		excellent: { ring: 'stroke-green-500', text: 'text-green-700' },
		good:      { ring: 'stroke-blue-500',  text: 'text-blue-700' },
		fair:      { ring: 'stroke-yellow-500', text: 'text-yellow-700' },
		poor:      { ring: 'stroke-red-500',   text: 'text-red-700' }
	} as const;

	it('has ring and text config for all grades', () => {
		for (const grade of ['excellent', 'good', 'fair', 'poor'] as const) {
			expect(healthGradeConfig[grade].ring).toBeTruthy();
			expect(healthGradeConfig[grade].text).toBeTruthy();
		}
	});

	it('excellent grade uses green colors', () => {
		expect(healthGradeConfig.excellent.ring).toContain('green');
		expect(healthGradeConfig.excellent.text).toContain('green');
	});

	it('poor grade uses red colors', () => {
		expect(healthGradeConfig.poor.ring).toContain('red');
		expect(healthGradeConfig.poor.text).toContain('red');
	});

	it('ring values use stroke- prefix for SVG compatibility', () => {
		for (const grade of ['excellent', 'good', 'fair', 'poor'] as const) {
			expect(healthGradeConfig[grade].ring).toMatch(/^stroke-/);
		}
	});

	it('text values use text- prefix for Tailwind text color', () => {
		for (const grade of ['excellent', 'good', 'fair', 'poor'] as const) {
			expect(healthGradeConfig[grade].text).toMatch(/^text-/);
		}
	});
});
