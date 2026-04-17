/**
 * Unit tests for the poll processor's diff logic.
 * No live DB or Valkey connections required — we test pure functions only.
 */

import { describe, it, expect } from 'vitest';
import { diffSnapshots } from '../poll-processor.js';
import type { AdapterLocation } from '../../adapters/types.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeLocation(overrides: Partial<AdapterLocation> = {}): AdapterLocation {
	return {
		id: 'loc-1',
		name: 'Acme Bakery',
		countryCode: 'US',
		timezone: 'America/New_York',
		isServiceAreaBusiness: false,
		description: 'Fresh bread daily',
		streetAddress: '123 Main St',
		city: 'Springfield',
		state: 'IL',
		postalCode: '62701',
		phone: '+1-555-123-4567',
		website: 'https://acme.example.com',
		email: 'hello@acme.example.com',
		...overrides
	};
}

// ─── diffSnapshots ────────────────────────────────────────────────────────────

describe('diffSnapshots', () => {
	it('returns empty array when snapshots are identical', () => {
		const loc = makeLocation();
		expect(diffSnapshots(loc, loc)).toEqual([]);
	});

	it('detects a changed name', () => {
		const before = makeLocation({ name: 'Acme Bakery' });
		const after = makeLocation({ name: 'Acme Cakes' });
		const diffs = diffSnapshots(before, after);
		expect(diffs).toHaveLength(1);
		expect(diffs[0].field).toBe('name');
		expect(diffs[0].before).toBe('Acme Bakery');
		expect(diffs[0].after).toBe('Acme Cakes');
	});

	it('detects a changed phone number', () => {
		const before = makeLocation({ phone: '+1-555-111-2222' });
		const after = makeLocation({ phone: '+1-555-999-8888' });
		const diffs = diffSnapshots(before, after);
		expect(diffs).toHaveLength(1);
		expect(diffs[0].field).toBe('phone');
	});

	it('detects multiple changed fields', () => {
		const before = makeLocation({ name: 'Old Name', phone: '111' });
		const after = makeLocation({ name: 'New Name', phone: '222' });
		const diffs = diffSnapshots(before, after);
		expect(diffs.map((d) => d.field)).toContain('name');
		expect(diffs.map((d) => d.field)).toContain('phone');
	});

	it('is case and whitespace insensitive for string fields', () => {
		const before = makeLocation({ name: '  Acme Bakery  ' });
		const after = makeLocation({ name: 'acme bakery' });
		// normalised the same → no diff
		expect(diffSnapshots(before, after)).toHaveLength(0);
	});

	it('treats null and undefined as equivalent (no diff)', () => {
		const before = makeLocation({ description: null });
		const after = makeLocation({ description: undefined });
		expect(diffSnapshots(before, after)).toHaveLength(0);
	});

	it('detects a field changing from value to null', () => {
		const before = makeLocation({ website: 'https://acme.example.com' });
		const after = makeLocation({ website: null });
		const diffs = diffSnapshots(before, after);
		expect(diffs).toHaveLength(1);
		expect(diffs[0].field).toBe('website');
		expect(diffs[0].before).toBe('https://acme.example.com');
		expect(diffs[0].after).toBeNull();
	});

	it('detects a change in isServiceAreaBusiness boolean', () => {
		const before = makeLocation({ isServiceAreaBusiness: false });
		const after = makeLocation({ isServiceAreaBusiness: true });
		const diffs = diffSnapshots(before, after);
		expect(diffs).toHaveLength(1);
		expect(diffs[0].field).toBe('isServiceAreaBusiness');
	});

	it('detects opening hours changes', () => {
		const before = makeLocation({
			openingHours: [{ dayOfWeek: 1, openTime: '09:00', closeTime: '17:00', isClosed: false, is24Hours: false }]
		});
		const after = makeLocation({
			openingHours: [{ dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, is24Hours: false }]
		});
		const diffs = diffSnapshots(before, after);
		const hoursDiff = diffs.find((d) => d.field === 'openingHours');
		expect(hoursDiff).toBeDefined();
	});

	it('does not diff non-monitored fields (id, timezone, etc.)', () => {
		const before = makeLocation({ id: 'loc-1', timezone: 'America/New_York' });
		const after = makeLocation({ id: 'loc-2', timezone: 'America/Chicago' });
		// id and timezone are not in DIFFABLE_FIELDS
		expect(diffSnapshots(before, after)).toHaveLength(0);
	});

	it('detects changed address fields independently', () => {
		const before = makeLocation({ streetAddress: '123 Main St', city: 'Springfield' });
		const after = makeLocation({ streetAddress: '456 Oak Ave', city: 'Shelbyville' });
		const diffs = diffSnapshots(before, after);
		const fields = diffs.map((d) => d.field);
		expect(fields).toContain('streetAddress');
		expect(fields).toContain('city');
	});
});
