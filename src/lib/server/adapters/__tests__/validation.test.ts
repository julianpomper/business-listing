import { describe, it, expect } from 'vitest';
import {
	validateAllPlatforms,
	validateForPlatform,
	autoFormat,
	normalisePhone,
	enforceUrlProtocol,
	truncateDescription,
	type ValidatableLocation
} from '../validation.js';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const validLocation: ValidatableLocation = {
	name: 'Acme Coffee Shop',
	description: 'Great coffee in the heart of the city.',
	streetAddress: '123 Main St',
	city: 'Springfield',
	state: 'IL',
	postalCode: '62701',
	countryCode: 'US',
	phone: '+1 (217) 555-0199',
	website: 'https://acmecoffee.example.com',
	email: 'hello@acmecoffee.example.com',
	timezone: 'America/Chicago',
	isServiceAreaBusiness: false,
	categoryGoogleId: 'gcid:coffee_shop',
	latitude: 39.7817,
	longitude: -89.6501
};

const minimalLocation: ValidatableLocation = {
	name: 'Ghost Kitchen',
	countryCode: 'US',
	timezone: 'America/Chicago',
	isServiceAreaBusiness: true
};

// ─── normalisePhone ───────────────────────────────────────────────────────────

describe('normalisePhone', () => {
	it('formats a 10-digit US number with E.164-style prefix', () => {
		expect(normalisePhone('2175550199')).toBe('+1 (217) 555-0199');
	});

	it('formats an 11-digit US number starting with 1', () => {
		expect(normalisePhone('12175550199')).toBe('+1 (217) 555-0199');
	});

	it('leaves an already-formatted number unchanged', () => {
		expect(normalisePhone('+1 (217) 555-0199')).toBe('+1 (217) 555-0199');
	});

	it('strips non-numeric noise while preserving +', () => {
		const result = normalisePhone('+44 207 946 0000');
		expect(result).toContain('+44');
	});

	it('returns empty string for empty input', () => {
		expect(normalisePhone('')).toBe('');
	});
});

// ─── enforceUrlProtocol ────────────────────────────────────────────────────────

describe('enforceUrlProtocol', () => {
	it('prepends https:// by default when no protocol', () => {
		expect(enforceUrlProtocol('example.com')).toBe('https://example.com');
	});

	it('prepends http:// when preferHttps is false', () => {
		expect(enforceUrlProtocol('example.com', false)).toBe('http://example.com');
	});

	it('leaves https:// URLs unchanged', () => {
		expect(enforceUrlProtocol('https://example.com')).toBe('https://example.com');
	});

	it('leaves http:// URLs unchanged', () => {
		expect(enforceUrlProtocol('http://example.com')).toBe('http://example.com');
	});

	it('returns empty string for empty input', () => {
		expect(enforceUrlProtocol('')).toBe('');
	});
});

// ─── truncateDescription ──────────────────────────────────────────────────────

describe('truncateDescription', () => {
	it('returns text unchanged when within limit', () => {
		expect(truncateDescription('Hello world', 100)).toBe('Hello world');
	});

	it('truncates and appends ellipsis when over limit', () => {
		const result = truncateDescription('Hello world this is a long string', 10);
		expect(result.endsWith('…')).toBe(true);
		expect(result.length).toBeLessThanOrEqual(10);
	});

	it('handles exact-length strings without truncating', () => {
		const text = 'Hello';
		expect(truncateDescription(text, 5)).toBe('Hello');
	});

	it('returns empty string for empty input', () => {
		expect(truncateDescription('', 100)).toBe('');
	});
});

// ─── autoFormat ───────────────────────────────────────────────────────────────

describe('autoFormat', () => {
	it('normalises a bare phone number to E.164-ish format', () => {
		const loc: ValidatableLocation = { ...validLocation, phone: '2175550199' };
		const formatted = autoFormat(loc);
		expect(formatted.phone).toBe('+1 (217) 555-0199');
	});

	it('adds https:// to a website missing a protocol', () => {
		const loc: ValidatableLocation = { ...validLocation, website: 'acmecoffee.example.com' };
		const formatted = autoFormat(loc);
		expect(formatted.website).toBe('https://acmecoffee.example.com');
	});

	it('trims whitespace from name', () => {
		const loc: ValidatableLocation = { ...validLocation, name: '  Acme Coffee  ' };
		const formatted = autoFormat(loc);
		expect(formatted.name).toBe('Acme Coffee');
	});

	it('does not mutate the input object', () => {
		const loc: ValidatableLocation = { ...validLocation, phone: '2175550199' };
		autoFormat(loc);
		expect(loc.phone).toBe('2175550199');
	});
});

// ─── validateForPlatform ──────────────────────────────────────────────────────

describe('validateForPlatform — google', () => {
	it('passes a complete valid location', () => {
		const result = validateForPlatform(validLocation, 'google');
		expect(result.canSync).toBe(true);
		expect(result.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
	});

	it('errors when name is missing', () => {
		const loc = { ...validLocation, name: '' };
		const result = validateForPlatform(loc, 'google');
		expect(result.canSync).toBe(false);
		const nameError = result.issues.find((i) => i.field === 'name' && i.severity === 'error');
		expect(nameError).toBeDefined();
	});

	it('errors when name exceeds 750 chars', () => {
		const loc = { ...validLocation, name: 'A'.repeat(751) };
		const result = validateForPlatform(loc, 'google');
		expect(result.canSync).toBe(false);
		const nameError = result.issues.find((i) => i.field === 'name');
		expect(nameError?.suggestion).toHaveLength(750);
	});

	it('warns when description exceeds 750 chars', () => {
		const loc = { ...validLocation, description: 'B'.repeat(751) };
		const result = validateForPlatform(loc, 'google');
		// Description is warning-only for Google, still canSync
		expect(result.canSync).toBe(true);
		const descWarn = result.issues.find((i) => i.field === 'description' && i.severity === 'warning');
		expect(descWarn).toBeDefined();
		expect(descWarn?.suggestion?.endsWith('…')).toBe(true);
	});

	it('errors when Google category is missing', () => {
		const loc = { ...validLocation, categoryGoogleId: null };
		const result = validateForPlatform(loc, 'google');
		expect(result.canSync).toBe(false);
		const catError = result.issues.find((i) => i.field === 'categoryGoogleId');
		expect(catError).toBeDefined();
	});

	it('errors when website has no protocol', () => {
		const loc = { ...validLocation, website: 'acmecoffee.example.com' };
		const result = validateForPlatform(loc, 'google');
		expect(result.canSync).toBe(false);
		const urlError = result.issues.find((i) => i.field === 'website');
		expect(urlError?.suggestion).toBe('https://acmecoffee.example.com');
	});
});

describe('validateForPlatform — facebook', () => {
	it('errors when name exceeds 255 chars', () => {
		const loc = { ...validLocation, name: 'A'.repeat(256) };
		const result = validateForPlatform(loc, 'facebook');
		expect(result.canSync).toBe(false);
	});

	it('warns when description exceeds 255 chars', () => {
		const loc = { ...validLocation, description: 'D'.repeat(256) };
		const result = validateForPlatform(loc, 'facebook');
		expect(result.issues.find((i) => i.field === 'description' && i.severity === 'warning')).toBeDefined();
	});

	it('passes without a Google category (not required for Facebook)', () => {
		const loc = { ...validLocation, categoryGoogleId: null };
		const result = validateForPlatform(loc, 'facebook');
		// Facebook does not require Google category — should not produce a category error
		const catError = result.issues.find((i) => i.field === 'categoryGoogleId');
		expect(catError).toBeUndefined();
	});
});

describe('validateForPlatform — apple', () => {
	it('errors when name exceeds 100 chars', () => {
		const loc = { ...validLocation, name: 'A'.repeat(101) };
		const result = validateForPlatform(loc, 'apple');
		expect(result.canSync).toBe(false);
	});

	it('warns when website uses http instead of https', () => {
		const loc = { ...validLocation, website: 'http://acmecoffee.example.com' };
		const result = validateForPlatform(loc, 'apple');
		const warn = result.issues.find((i) => i.field === 'website' && i.severity === 'warning');
		expect(warn).toBeDefined();
		expect(warn?.suggestion).toBe('https://acmecoffee.example.com');
	});

	it('errors when address is missing and not a service-area business', () => {
		const loc = { ...validLocation, streetAddress: undefined, city: undefined };
		const result = validateForPlatform(loc, 'apple');
		expect(result.canSync).toBe(false);
		expect(result.issues.find((i) => i.field === 'streetAddress' && i.severity === 'error')).toBeDefined();
	});
});

describe('validateForPlatform — bing', () => {
	it('errors when name exceeds 80 chars', () => {
		const loc = { ...validLocation, name: 'A'.repeat(81) };
		const result = validateForPlatform(loc, 'bing');
		expect(result.canSync).toBe(false);
	});
});

describe('validateForPlatform — yelp', () => {
	it('errors when name exceeds 64 chars', () => {
		const loc = { ...validLocation, name: 'A'.repeat(65) };
		const result = validateForPlatform(loc, 'yelp');
		expect(result.canSync).toBe(false);
	});

	it('errors when address is missing and not a service-area business', () => {
		const loc = { ...minimalLocation, isServiceAreaBusiness: false };
		const result = validateForPlatform(loc, 'yelp');
		expect(result.issues.find((i) => i.field === 'streetAddress' && i.severity === 'error')).toBeDefined();
	});
});

describe('validateForPlatform — service-area business', () => {
	it('warns on platforms that do not support service-area businesses', () => {
		const loc = { ...minimalLocation };
		// Facebook does not support service-area — should warn
		const fbResult = validateForPlatform(loc, 'facebook');
		expect(fbResult.issues.find((i) => i.field === 'isServiceAreaBusiness' && i.severity === 'warning')).toBeDefined();
	});

	it('does not warn on google which supports service-area', () => {
		const loc = { ...validLocation, isServiceAreaBusiness: true, streetAddress: undefined, city: undefined };
		const googleResult = validateForPlatform(loc, 'google');
		expect(googleResult.issues.find((i) => i.field === 'isServiceAreaBusiness')).toBeUndefined();
	});
});

// ─── validateAllPlatforms ─────────────────────────────────────────────────────

describe('validateAllPlatforms', () => {
	it('returns a result for every platform by default', () => {
		const report = validateAllPlatforms(validLocation);
		expect(report.platforms).toHaveLength(7);
	});

	it('respects the platforms filter', () => {
		const report = validateAllPlatforms(validLocation, ['google', 'facebook']);
		expect(report.platforms).toHaveLength(2);
	});

	it('sets overallCanSync=true when at least one platform can sync', () => {
		// Even a minimal location should be syncable on Google (no address required for SABs)
		const report = validateAllPlatforms({
			...minimalLocation,
			categoryGoogleId: 'gcid:plumber'
		});
		expect(report.overallCanSync).toBe(true);
	});

	it('includes an auto-formatted location', () => {
		const loc: ValidatableLocation = { ...validLocation, phone: '2175550199' };
		const report = validateAllPlatforms(loc);
		expect(report.autoFormatted.phone).toBe('+1 (217) 555-0199');
	});

	it('overallCanSync=false when no platform can sync', () => {
		// A location with no name and no category won't sync anywhere
		const loc: ValidatableLocation = {
			name: '',
			countryCode: 'US',
			timezone: 'UTC',
			isServiceAreaBusiness: false
		};
		const report = validateAllPlatforms(loc);
		expect(report.overallCanSync).toBe(false);
	});
});
