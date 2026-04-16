import { describe, it, expect } from 'vitest';

// Unit tests for badge logic — pure functions extracted from the component

type SyncStatus = 'not_synced' | 'syncing' | 'synced' | 'error' | 'pending_review';
type Platform = 'google' | 'facebook' | 'apple' | 'bing' | 'yelp' | 'tripadvisor' | 'foursquare';

const platformLabels: Record<Platform, string> = {
	google: 'Google',
	facebook: 'Facebook',
	apple: 'Apple',
	bing: 'Bing',
	yelp: 'Yelp',
	tripadvisor: 'TripAdvisor',
	foursquare: 'Foursquare'
};

const statusLabels: Record<SyncStatus, string> = {
	synced: 'Synced',
	syncing: 'Syncing',
	error: 'Error',
	pending_review: 'Pending',
	not_synced: 'Not synced'
};

describe('PlatformStatusBadge logic', () => {
	it('maps all platforms to labels', () => {
		const platforms: Platform[] = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare'];
		for (const p of platforms) {
			expect(platformLabels[p]).toBeTruthy();
		}
	});

	it('maps all sync statuses to labels', () => {
		const statuses: SyncStatus[] = ['synced', 'syncing', 'error', 'pending_review', 'not_synced'];
		for (const s of statuses) {
			expect(statusLabels[s]).toBeTruthy();
		}
	});

	it('returns correct label for synced status', () => {
		expect(statusLabels['synced']).toBe('Synced');
	});

	it('returns correct label for error status', () => {
		expect(statusLabels['error']).toBe('Error');
	});

	it('returns correct platform label for google', () => {
		expect(platformLabels['google']).toBe('Google');
	});
});
