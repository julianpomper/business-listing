/**
 * Listing health score calculator — pure functions, no DB dependencies.
 *
 * Score breakdown (0–100):
 *   name          5   non-empty, length >= 3
 *   address      20   street + city + state + postal all present
 *   phone        15   non-empty
 *   website      10   non-empty
 *   description  10   present and >= 50 chars
 *   category     15   primary category assigned
 *   hours        15   regular hours set for at least 5 days
 *   photos       10   at least 1 photo in 'ready' state
 */

export type Platform = 'google' | 'facebook' | 'apple' | 'bing' | 'yelp' | 'tripadvisor' | 'foursquare';
export type FieldKey = 'name' | 'address' | 'phone' | 'website' | 'description' | 'category' | 'hours' | 'photos';
export type Requirement = 'required' | 'recommended' | 'optional';

// ─── Field weights ────────────────────────────────────────────────────────────

export const FIELD_WEIGHTS: Record<FieldKey, number> = {
	name: 5,
	address: 20,
	phone: 15,
	website: 10,
	description: 10,
	category: 15,
	hours: 15,
	photos: 10
};

// ─── Platform-specific requirements ──────────────────────────────────────────

export const PLATFORM_REQUIREMENTS: Record<Platform, Record<FieldKey, Requirement>> = {
	google: {
		name: 'required',
		address: 'required',
		phone: 'recommended',
		website: 'recommended',
		description: 'recommended',
		category: 'required',
		hours: 'required',
		photos: 'recommended'
	},
	facebook: {
		name: 'required',
		address: 'required',
		phone: 'recommended',
		website: 'recommended',
		description: 'recommended',
		category: 'recommended',
		hours: 'recommended',
		photos: 'recommended'
	},
	apple: {
		name: 'required',
		address: 'required',
		phone: 'required',
		website: 'recommended',
		description: 'optional',
		category: 'required',
		hours: 'recommended',
		photos: 'optional'
	},
	bing: {
		name: 'required',
		address: 'required',
		phone: 'recommended',
		website: 'required',
		description: 'recommended',
		category: 'recommended',
		hours: 'recommended',
		photos: 'optional'
	},
	yelp: {
		name: 'required',
		address: 'required',
		phone: 'required',
		website: 'recommended',
		description: 'recommended',
		category: 'required',
		hours: 'recommended',
		photos: 'recommended'
	},
	tripadvisor: {
		name: 'required',
		address: 'required',
		phone: 'recommended',
		website: 'recommended',
		description: 'recommended',
		category: 'optional',
		hours: 'recommended',
		photos: 'recommended'
	},
	foursquare: {
		name: 'required',
		address: 'required',
		phone: 'recommended',
		website: 'recommended',
		description: 'optional',
		category: 'recommended',
		hours: 'recommended',
		photos: 'optional'
	}
};

// ─── Score input types ────────────────────────────────────────────────────────

export interface LocationFields {
	name: string;
	streetAddress: string | null;
	city: string | null;
	state: string | null;
	postalCode: string | null;
	phone: string | null;
	website: string | null;
	description: string | null;
	categoryId: string | null;
}

export interface FieldScore {
	key: FieldKey;
	weight: number;
	earned: number;
	present: boolean;
	label: string;
}

export interface LocationHealthScore {
	score: number;
	maxScore: number;
	grade: 'excellent' | 'good' | 'fair' | 'poor';
	fields: FieldScore[];
	missingRequired: FieldKey[];
	missingRecommended: FieldKey[];
}

export interface PlatformHealthScore {
	platform: Platform;
	score: number;
	maxScore: number;
	missingRequired: FieldKey[];
	missingRecommended: FieldKey[];
}

// ─── Score calculation ────────────────────────────────────────────────────────

export const FIELD_LABELS: Record<FieldKey, string> = {
	name: 'Business name',
	address: 'Full address',
	phone: 'Phone number',
	website: 'Website URL',
	description: 'Business description (50+ chars)',
	category: 'Primary category',
	hours: 'Opening hours (5+ days)',
	photos: 'Photos'
};

export function isFieldPresent(key: FieldKey, location: LocationFields, hoursCount: number, photoCount: number): boolean {
	switch (key) {
		case 'name':
			return location.name.trim().length >= 3;
		case 'address':
			return !!(location.streetAddress?.trim() && location.city?.trim() && location.state?.trim() && location.postalCode?.trim());
		case 'phone':
			return !!location.phone?.trim();
		case 'website':
			return !!location.website?.trim();
		case 'description':
			return (location.description?.trim().length ?? 0) >= 50;
		case 'category':
			return !!location.categoryId;
		case 'hours':
			return hoursCount >= 5;
		case 'photos':
			return photoCount >= 1;
	}
}

export function calculateLocationHealth(
	location: LocationFields,
	hoursCount: number,
	photoCount: number
): LocationHealthScore {
	const fields: FieldScore[] = (Object.keys(FIELD_WEIGHTS) as FieldKey[]).map((key) => {
		const present = isFieldPresent(key, location, hoursCount, photoCount);
		const weight = FIELD_WEIGHTS[key];
		return {
			key,
			weight,
			earned: present ? weight : 0,
			present,
			label: FIELD_LABELS[key]
		};
	});

	const score = fields.reduce((sum, f) => sum + f.earned, 0);
	const maxScore = 100;

	const grade: LocationHealthScore['grade'] =
		score >= 85 ? 'excellent' : score >= 65 ? 'good' : score >= 40 ? 'fair' : 'poor';

	const OVERALL_REQUIRED: FieldKey[] = ['name', 'address', 'category'];
	const OVERALL_RECOMMENDED: FieldKey[] = ['phone', 'website', 'hours', 'description', 'photos'];

	const missingRequired = OVERALL_REQUIRED.filter(
		(k) => !fields.find((f) => f.key === k)?.present
	);
	const missingRecommended = OVERALL_RECOMMENDED.filter(
		(k) => !fields.find((f) => f.key === k)?.present
	);

	return { score, maxScore, grade, fields, missingRequired, missingRecommended };
}

export function calculatePlatformHealth(
	location: LocationFields,
	hoursCount: number,
	photoCount: number,
	platform: Platform
): PlatformHealthScore {
	const reqs = PLATFORM_REQUIREMENTS[platform];
	const requiredFields = (Object.keys(reqs) as FieldKey[]).filter((k) => reqs[k] === 'required');
	const recommendedFields = (Object.keys(reqs) as FieldKey[]).filter((k) => reqs[k] === 'recommended');

	// Platform score: only based on the fields that matter for this platform
	const relevantFields = [...requiredFields, ...recommendedFields];
	// Required fields worth 2x recommended
	const totalWeight = requiredFields.length * 2 + recommendedFields.length;
	let earned = 0;

	const missingRequired: FieldKey[] = [];
	const missingRecommended: FieldKey[] = [];

	for (const key of requiredFields) {
		if (isFieldPresent(key, location, hoursCount, photoCount)) {
			earned += 2;
		} else {
			missingRequired.push(key);
		}
	}

	for (const key of recommendedFields) {
		if (isFieldPresent(key, location, hoursCount, photoCount)) {
			earned += 1;
		} else {
			missingRecommended.push(key);
		}
	}

	// Normalize to 0-100
	const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 100;

	return { platform, score, maxScore: 100, missingRequired, missingRecommended };
}

export function gradeColor(grade: LocationHealthScore['grade']): string {
	switch (grade) {
		case 'excellent': return 'green';
		case 'good': return 'blue';
		case 'fair': return 'yellow';
		case 'poor': return 'red';
	}
}
