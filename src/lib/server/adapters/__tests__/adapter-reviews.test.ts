import { describe, it, expect } from 'vitest';
import type { AdapterReview } from '../types.js';

// Test the review data mapping logic (pure functions)

function mapGbpStarRating(starRating: string | undefined): number | null {
	const starMap: Record<string, number | null> = {
		STAR_RATING_UNSPECIFIED: null,
		ONE: 1,
		TWO: 2,
		THREE: 3,
		FOUR: 4,
		FIVE: 5
	};
	return starRating != null && starRating in starMap ? starMap[starRating] : null;
}

function mapGbpReview(r: Record<string, unknown>): AdapterReview {
	const reviewer = r.reviewer as Record<string, string> | undefined;
	return {
		externalId: r.reviewId as string,
		reviewerName: reviewer?.displayName,
		reviewerPhotoUrl: reviewer?.profilePhotoUrl,
		rating: mapGbpStarRating(r.starRating as string | undefined),
		body: r.comment as string | undefined,
		isVerified: false,
		reviewedAt: r.createTime ? new Date(r.createTime as string) : undefined
	};
}

describe('Google review mapping', () => {
	it('maps star ratings correctly', () => {
		expect(mapGbpStarRating('FIVE')).toBe(5);
		expect(mapGbpStarRating('ONE')).toBe(1);
		expect(mapGbpStarRating('THREE')).toBe(3);
		expect(mapGbpStarRating('STAR_RATING_UNSPECIFIED')).toBeNull();
		expect(mapGbpStarRating(undefined)).toBeNull();
		expect(mapGbpStarRating('UNKNOWN_VALUE')).toBeNull();
	});

	it('maps a full GBP review to AdapterReview', () => {
		const gbpReview = {
			reviewId: 'review-abc-123',
			starRating: 'FOUR',
			comment: 'Great coffee!',
			createTime: '2026-01-15T10:00:00Z',
			reviewer: {
				displayName: 'Jane Smith',
				profilePhotoUrl: 'https://example.com/photo.jpg'
			}
		};

		const result = mapGbpReview(gbpReview);
		expect(result.externalId).toBe('review-abc-123');
		expect(result.rating).toBe(4);
		expect(result.body).toBe('Great coffee!');
		expect(result.reviewerName).toBe('Jane Smith');
		expect(result.reviewedAt).toBeInstanceOf(Date);
	});

	it('handles missing reviewer info', () => {
		const result = mapGbpReview({ reviewId: 'abc', starRating: 'THREE', comment: 'OK' });
		expect(result.reviewerName).toBeUndefined();
		expect(result.reviewerPhotoUrl).toBeUndefined();
		expect(result.rating).toBe(3);
	});

	it('handles missing comment', () => {
		const result = mapGbpReview({ reviewId: 'abc', starRating: 'FIVE' });
		expect(result.body).toBeUndefined();
	});
});

describe('Facebook review mapping', () => {
	function mapFbRating(r: Record<string, unknown>): AdapterReview {
		const reviewer = r.reviewer as Record<string, string> | undefined;
		return {
			externalId: r.open_graph_story
				? (r.open_graph_story as Record<string, string>).id
				: `page_${r.created_time}`,
			reviewerName: reviewer?.name,
			reviewerPhotoUrl: reviewer?.pic,
			rating: typeof r.rating === 'number' ? r.rating : undefined,
			body: r.review_text as string | undefined,
			isVerified: false,
			reviewedAt: r.created_time ? new Date(r.created_time as string) : undefined
		};
	}

	it('maps a Facebook rating to AdapterReview', () => {
		const fbRating = {
			rating: 5,
			review_text: 'Excellent service!',
			created_time: '2026-02-01T12:00:00Z',
			reviewer: { name: 'Bob Jones', pic: 'https://fb.com/pic.jpg' },
			open_graph_story: { id: 'story-id-456' }
		};

		const result = mapFbRating(fbRating);
		expect(result.externalId).toBe('story-id-456');
		expect(result.rating).toBe(5);
		expect(result.body).toBe('Excellent service!');
		expect(result.reviewerName).toBe('Bob Jones');
	});

	it('uses fallback externalId when no open_graph_story', () => {
		const result = mapFbRating({ rating: 4, created_time: '2026-01-01T00:00:00Z' });
		expect(result.externalId).toBe('page_2026-01-01T00:00:00Z');
	});
});
