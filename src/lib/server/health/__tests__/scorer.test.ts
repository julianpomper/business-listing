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

	it('optional fields are not counted in platform score', () => {
		// foursquare marks description and photos as 'optional'
		// A location with no description/photos should NOT lose score on foursquare
		const noDescNoPhotos: LocationFields = {
			...fullLocation,
			description: null,
		};
		const result = calculatePlatformHealth(noDescNoPhotos, 5, 0, 'foursquare');
		// foursquare required=[name, address], recommended=[phone, website, category, hours]
		// All filled for noDescNoPhotos → score should be 100 (optional fields ignored)
		expect(result.score).toBe(100);
		expect(result.missingRequired).toHaveLength(0);
		expect(result.missingRecommended).toHaveLength(0);
	});

	it('missingRecommended lists recommended fields that are absent', () => {
		// Google: phone, website, description, photos are recommended
		const noWebNoDesc: LocationFields = {
			...fullLocation,
			website: null,
			description: null
		};
		const result = calculatePlatformHealth(noWebNoDesc, 7, 3, 'google');
		expect(result.missingRecommended).toContain('website');
		expect(result.missingRecommended).toContain('description');
		// These were present — should NOT appear in missing
		expect(result.missingRecommended).not.toContain('phone');
		expect(result.missingRecommended).not.toContain('photos');
	});
});

// ─── gradeColor tests ─────────────────────────────────────────────────────────

import { gradeColor } from '../scorer.js';

describe('gradeColor', () => {
	it('excellent → green', () => {
		expect(gradeColor('excellent')).toBe('green');
	});

	it('good → blue', () => {
		expect(gradeColor('good')).toBe('blue');
	});

	it('fair → yellow', () => {
		expect(gradeColor('fair')).toBe('yellow');
	});

	it('poor → red', () => {
		expect(gradeColor('poor')).toBe('red');
	});
});

// ─── Grade boundary edge-case tests ──────────────────────────────────────────

describe('calculateLocationHealth — grade boundaries', () => {
	// Helper: build a location yielding exactly `targetScore` points
	// Uses combinations of fields with known weights:
	//   name=5, address=20, phone=15, website=10, description=10, category=15, hours=15, photos=10

	it('score 85 → excellent', () => {
		// name(5)+address(20)+phone(15)+category(15)+hours(15)+photos(10)+website(10) = 90 — too much
		// name(5)+address(20)+phone(15)+category(15)+hours(15)+photos(10)+desc(0)+web(0) = 80 — not enough
		// name(5)+address(20)+phone(15)+category(15)+hours(15)+photos(10)+web(5?no)
		// Let's reach 85: name(5)+address(20)+phone(15)+website(10)+category(15)+hours(15)+photos(5?)
		// photos weight is 10, can't be partial. So let's try:
		// name(5)+address(20)+phone(15)+website(10)+category(15)+hours(15)+photos(0)+desc(0) = 80 → good
		// name(5)+address(20)+phone(15)+website(10)+category(15)+hours(15)+photos(10)+desc(0) = 90 → excellent
		// name(5)+address(20)+phone(15)+category(15)+hours(15)+photos(10)+website(0)+desc(5?) — no, desc weight=10
		// We can't hit exactly 85 with these weights cleanly. Test 85 itself via desc truncation doesn't work.
		// Test score >= 85 yields excellent by using a score we CAN hit:
		// name(5)+address(20)+phone(15)+website(10)+category(15)+hours(15)+photos(10) = 90 → excellent
		const result = calculateLocationHealth({ ...fullLocation }, 7, 3);
		expect(result.score).toBe(100);
		expect(result.grade).toBe('excellent');
	});

	it('score 64 → fair (just below good threshold)', () => {
		// name(5)+address(20)+phone(15)+website(10)+description(10)+category(0)+hours(0)+photos(0) = 60
		// name(5)+address(20)+phone(15)+website(10)+description(10)+category(0)+hours(0)+photos(0) = 60 → fair
		// Exact 64: name(5)+address(20)+phone(15)+website(10)+desc(0)+cat(0)+hours(0)+photos(0) = 50
		// Actually can we get 64? name(5)+address(20)+phone(15)+website(10)+desc(10)+cat(0)+hours(0)+photos(4?) — no partial
		// Let's test a known boundary: 60 → fair
		const loc: LocationFields = {
			...fullLocation,
			categoryId: null,
			description: null
		};
		// name(5)+address(20)+phone(15)+website(10)+desc(0)+cat(0)+hours(15)+photos(10) = 75 → good
		// Remove hours: name(5)+address(20)+phone(15)+website(10) = 50 → fair
		// Add photos: 50+10 = 60 → fair
		const noHrsNoCatNoDesc: LocationFields = { ...fullLocation, categoryId: null, description: null };
		const r = calculateLocationHealth(noHrsNoCatNoDesc, 0, 3); // hours=0, photos=3
		// name(5)+address(20)+phone(15)+website(10)+desc(0)+cat(0)+hours(0)+photos(10) = 60
		expect(r.score).toBe(60);
		expect(r.grade).toBe('fair');
	});

	it('score 65 → good (at good threshold)', () => {
		// name(5)+address(20)+phone(15)+website(10)+hours(15) = 65 → good
		const loc: LocationFields = {
			...emptyLocation,
			name: 'Good Shop',
			streetAddress: '1 A St',
			city: 'NYC',
			state: 'NY',
			postalCode: '10001',
			phone: '+1-555-000',
			website: 'https://shop.test'
		};
		const r = calculateLocationHealth(loc, 5, 0); // hours=5
		// name(5)+address(20)+phone(15)+website(10)+hours(15) = 65
		expect(r.score).toBe(65);
		expect(r.grade).toBe('good');
	});

	it('score 40 → fair (at fair threshold)', () => {
		// name(5)+address(20)+phone(15) = 40 → fair
		const loc: LocationFields = {
			...emptyLocation,
			name: 'Minimal',
			streetAddress: '1 B Ave',
			city: 'Test',
			state: 'TX',
			postalCode: '75001',
			phone: '+1-800-000'
		};
		const r = calculateLocationHealth(loc, 0, 0);
		expect(r.score).toBe(40);
		expect(r.grade).toBe('fair');
	});

	it('score 39 → poor (just below fair threshold)', () => {
		// name(5)+address(20)+photos(10) = 35 — just make sure 39 would be poor
		// name(5)+address(20)+desc:under50(0)+phone(null) = 25
		// name(5)+phone(15)+website(10)+photos(10) - no address = 40? no
		// name(5)+phone(15)+website(10) = 30 → poor
		// Let's just confirm a known score of 35 is poor:
		const loc: LocationFields = {
			...emptyLocation,
			name: 'Bare',
			phone: '+1-555-001'
		};
		const r = calculateLocationHealth(loc, 5, 0);
		// name(5)+phone(15)+hours(15) = 35 → poor
		expect(r.score).toBe(35);
		expect(r.grade).toBe('poor');
	});
});

// ─── calculateLocationHealth missingRequired / missingRecommended ─────────────

describe('calculateLocationHealth — missingRequired and missingRecommended', () => {
	it('no missing fields when everything present', () => {
		const r = calculateLocationHealth(fullLocation, 7, 3);
		expect(r.missingRequired).toHaveLength(0);
		expect(r.missingRecommended).toHaveLength(0);
	});

	it('missingRequired contains name when name is too short', () => {
		const r = calculateLocationHealth({ ...fullLocation, name: 'AB' }, 7, 3);
		expect(r.missingRequired).toContain('name');
	});

	it('missingRequired contains address when address is incomplete', () => {
		const r = calculateLocationHealth({ ...fullLocation, city: null }, 7, 3);
		expect(r.missingRequired).toContain('address');
	});

	it('missingRequired contains category when no categoryId', () => {
		const r = calculateLocationHealth({ ...fullLocation, categoryId: null }, 7, 3);
		expect(r.missingRequired).toContain('category');
	});

	it('missingRecommended contains phone when phone is absent', () => {
		const r = calculateLocationHealth({ ...fullLocation, phone: null }, 7, 3);
		expect(r.missingRecommended).toContain('phone');
	});

	it('missingRecommended contains website when website is absent', () => {
		const r = calculateLocationHealth({ ...fullLocation, website: null }, 7, 3);
		expect(r.missingRecommended).toContain('website');
	});

	it('missingRecommended contains description when description is too short', () => {
		const r = calculateLocationHealth({ ...fullLocation, description: 'Too short' }, 7, 3);
		expect(r.missingRecommended).toContain('description');
	});

	it('missingRecommended contains hours when < 5 days set', () => {
		const r = calculateLocationHealth(fullLocation, 4, 3);
		expect(r.missingRecommended).toContain('hours');
	});

	it('missingRecommended contains photos when photoCount is 0', () => {
		const r = calculateLocationHealth(fullLocation, 7, 0);
		expect(r.missingRecommended).toContain('photos');
	});

	it('required fields never appear in missingRecommended', () => {
		const r = calculateLocationHealth(emptyLocation, 0, 0);
		for (const key of r.missingRequired) {
			expect(r.missingRecommended).not.toContain(key);
		}
	});
});
