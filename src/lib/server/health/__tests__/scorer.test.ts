import { describe, it, expect } from 'vitest';
import {
	calculateLocationHealth,
	calculatePlatformHealth,
	isFieldPresent,
	FIELD_WEIGHTS,
	PLATFORM_REQUIREMENTS,
	type LocationFields
} from '../scorer.js';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const fullLocation: LocationFields = {
	name: 'Acme Bakery',
	streetAddress: '123 Main St',
	city: 'Springfield',
	state: 'IL',
	postalCode: '62701',
	phone: '+1-555-123-4567',
	website: 'https://acmebakery.com',
	description: 'A wonderful bakery located in the heart of Springfield, offering fresh baked goods daily.',
	categoryId: 'cat-uuid-123'
};

const emptyLocation: LocationFields = {
	name: '',
	streetAddress: null,
	city: null,
	state: null,
	postalCode: null,
	phone: null,
	website: null,
	description: null,
	categoryId: null
};

const partialLocation: LocationFields = {
	name: 'My Shop',
	streetAddress: '456 Oak Ave',
	city: 'Chicago',
	state: null, // missing
	postalCode: null, // missing
	phone: '+1-312-000-0000',
	website: null,
	description: 'Short', // too short
	categoryId: null
};

// ─── isFieldPresent tests ─────────────────────────────────────────────────────

describe('isFieldPresent', () => {
	it('name: requires length >= 3', () => {
		expect(isFieldPresent('name', { ...emptyLocation, name: 'AB' }, 0, 0)).toBe(false);
		expect(isFieldPresent('name', { ...emptyLocation, name: 'ABC' }, 0, 0)).toBe(true);
	});

	it('address: requires all 4 parts', () => {
		expect(isFieldPresent('address', fullLocation, 0, 0)).toBe(true);
		expect(isFieldPresent('address', { ...fullLocation, city: null }, 0, 0)).toBe(false);
		expect(isFieldPresent('address', { ...fullLocation, state: null }, 0, 0)).toBe(false);
		expect(isFieldPresent('address', { ...fullLocation, postalCode: null }, 0, 0)).toBe(false);
		expect(isFieldPresent('address', { ...fullLocation, streetAddress: null }, 0, 0)).toBe(false);
	});

	it('phone: present when non-empty', () => {
		expect(isFieldPresent('phone', fullLocation, 0, 0)).toBe(true);
		expect(isFieldPresent('phone', { ...fullLocation, phone: null }, 0, 0)).toBe(false);
		expect(isFieldPresent('phone', { ...fullLocation, phone: '   ' }, 0, 0)).toBe(false);
	});

	it('website: present when non-empty', () => {
		expect(isFieldPresent('website', fullLocation, 0, 0)).toBe(true);
		expect(isFieldPresent('website', { ...fullLocation, website: null }, 0, 0)).toBe(false);
	});

	it('description: requires >= 50 chars', () => {
		const short = { ...fullLocation, description: 'Short description.' };
		const exact = { ...fullLocation, description: 'A'.repeat(50) };
		const long = { ...fullLocation, description: 'A'.repeat(51) };
		expect(isFieldPresent('description', short, 0, 0)).toBe(false);
		expect(isFieldPresent('description', exact, 0, 0)).toBe(true);
		expect(isFieldPresent('description', long, 0, 0)).toBe(true);
		expect(isFieldPresent('description', { ...fullLocation, description: null }, 0, 0)).toBe(false);
	});

	it('category: present when categoryId is set', () => {
		expect(isFieldPresent('category', fullLocation, 0, 0)).toBe(true);
		expect(isFieldPresent('category', { ...fullLocation, categoryId: null }, 0, 0)).toBe(false);
	});

	it('hours: requires >= 5 days', () => {
		expect(isFieldPresent('hours', fullLocation, 4, 0)).toBe(false);
		expect(isFieldPresent('hours', fullLocation, 5, 0)).toBe(true);
		expect(isFieldPresent('hours', fullLocation, 7, 0)).toBe(true);
	});

	it('photos: requires >= 1', () => {
		expect(isFieldPresent('photos', fullLocation, 0, 0)).toBe(false);
		expect(isFieldPresent('photos', fullLocation, 0, 1)).toBe(true);
	});
});

// ─── calculateLocationHealth tests ───────────────────────────────────────────

describe('calculateLocationHealth', () => {
	it('perfect location scores 100', () => {
		const result = calculateLocationHealth(fullLocation, 7, 3);
		expect(result.score).toBe(100);
		expect(result.grade).toBe('excellent');
		expect(result.fields.every((f) => f.present)).toBe(true);
	});

	it('empty location scores 0', () => {
		const result = calculateLocationHealth(emptyLocation, 0, 0);
		expect(result.score).toBe(0);
		expect(result.grade).toBe('poor');
		expect(result.fields.every((f) => !f.present)).toBe(true);
	});

	it('partial location scores proportionally', () => {
		// partialLocation: name(5) + phone(15) = 20 earned
		const result = calculateLocationHealth(partialLocation, 0, 0);
		expect(result.score).toBe(FIELD_WEIGHTS.name + FIELD_WEIGHTS.phone);
		expect(result.grade).toBe('poor');
	});

	it('score reflects actual earned weights', () => {
		const result = calculateLocationHealth(fullLocation, 7, 3);
		const manualSum = result.fields.reduce((sum, f) => sum + f.earned, 0);
		expect(result.score).toBe(manualSum);
	});

	it('grades: excellent >= 85, good >= 65, fair >= 40, poor < 40', () => {
		const score85 = calculateLocationHealth(fullLocation, 7, 3);
		expect(score85.grade).toBe('excellent');

		// Only name + address + phone + category = 5+20+15+15 = 55 → fair (but let's check 65+)
		const score65Location: LocationFields = {
			...fullLocation,
			website: null,
			description: null,
			categoryId: null
		};
		// name(5)+address(20)+phone(15)+website(0)+desc(0)+cat(0)+hours(15)+photos(10) = 65
		const score65 = calculateLocationHealth(score65Location, 7, 2);
		expect(score65.score).toBe(65);
		expect(score65.grade).toBe('good');

		// name + phone + hours = 5+15+15 = 35 → poor
		const score35Location: LocationFields = {
			...emptyLocation,
			name: 'Test',
			phone: '+1-555-000',
		};
		const score35 = calculateLocationHealth(score35Location, 5, 0);
		expect(score35.score).toBe(35);
		expect(score35.grade).toBe('poor');
	});

	it('maxScore is always 100', () => {
		const r1 = calculateLocationHealth(fullLocation, 7, 5);
		const r2 = calculateLocationHealth(emptyLocation, 0, 0);
		expect(r1.maxScore).toBe(100);
		expect(r2.maxScore).toBe(100);
	});
});

// ─── calculatePlatformHealth tests ───────────────────────────────────────────

describe('calculatePlatformHealth', () => {
	it('perfect location scores 100 on all platforms', () => {
		const platforms = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'] as const;
		for (const platform of platforms) {
			const result = calculatePlatformHealth(fullLocation, 7, 3, platform);
			expect(result.score).toBe(100);
			expect(result.missingRequired).toHaveLength(0);
			expect(result.missingRecommended).toHaveLength(0);
		}
	});

	it('empty location has all required fields missing', () => {
		const google = calculatePlatformHealth(emptyLocation, 0, 0, 'google');
		const required = Object.entries(PLATFORM_REQUIREMENTS.google)
			.filter(([, r]) => r === 'required')
			.map(([k]) => k);
		expect(google.missingRequired).toEqual(expect.arrayContaining(required));
	});

	it('google: name, address, category, hours are required', () => {
		const result = calculatePlatformHealth(emptyLocation, 0, 0, 'google');
		expect(result.missingRequired).toContain('name');
		expect(result.missingRequired).toContain('address');
		expect(result.missingRequired).toContain('category');
		expect(result.missingRequired).toContain('hours');
	});

	it('apple: phone is required', () => {
		const result = calculatePlatformHealth(emptyLocation, 0, 0, 'apple');
		expect(result.missingRequired).toContain('phone');
	});

	it('bing: website is required', () => {
		const result = calculatePlatformHealth(emptyLocation, 0, 0, 'bing');
		expect(result.missingRequired).toContain('website');
	});

	it('yelp: phone and category are required', () => {
		const result = calculatePlatformHealth(emptyLocation, 0, 0, 'yelp');
		expect(result.missingRequired).toContain('phone');
		expect(result.missingRequired).toContain('category');
	});

	it('platform score is 0 when all fields missing', () => {
		const result = calculatePlatformHealth(emptyLocation, 0, 0, 'google');
		expect(result.score).toBe(0);
	});

	it('platform score is normalized to 0-100', () => {
		const platforms = ['google', 'facebook', 'apple', 'bing', 'yelp'] as const;
		for (const platform of platforms) {
			const r = calculatePlatformHealth(partialLocation, 0, 0, platform);
			expect(r.score).toBeGreaterThanOrEqual(0);
			expect(r.score).toBeLessThanOrEqual(100);
		}
	});

	it('platform field requirements match PLATFORM_REQUIREMENTS map', () => {
		const googleRequired = Object.entries(PLATFORM_REQUIREMENTS.google)
			.filter(([, r]) => r === 'required')
			.map(([k]) => k)
			.sort();
		// Verify the constants are exported correctly
		expect(googleRequired).toEqual(expect.arrayContaining(['name', 'address', 'category', 'hours']));
	});
});
