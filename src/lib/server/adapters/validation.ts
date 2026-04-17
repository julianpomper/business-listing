/**
 * Per-platform data validation and auto-formatting for location sync.
 *
 * Each platform has its own field limits, required fields, phone formats,
 * and URL rules. This module surfaces field-level errors and warnings
 * BEFORE attempting a sync, and provides auto-format helpers to fix
 * common issues automatically.
 *
 * Platform limits sourced from:
 * - Google Business Profile: https://developers.google.com/my-business/reference/rest/v1/accounts.locations
 * - Facebook Graph API: https://developers.facebook.com/docs/pages-api
 * - Apple Business Connect: https://businessconnect.apple.com/documentation
 * - Bing Places: https://www.bingplaces.com/DashBoard/HelpSection
 * - Yelp Fusion API: https://docs.developer.yelp.com/reference/v3_business_info
 * - TripAdvisor Content API: https://tripadvisor-content-api.readme.io
 * - Foursquare Places API: https://location.foursquare.com/developer/reference
 */

import { z } from 'zod';
import type { Platform } from './types.js';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ValidationField {
	/** The field name as it appears in AdapterLocation / DB location */
	field: string;
	/** Human-readable label */
	label: string;
	/** Error (sync will fail) or warning (sync may succeed but quality is reduced) */
	severity: 'error' | 'warning';
	/** Description of why this field is invalid/suboptimal */
	message: string;
	/** Auto-fixed value, if fixable */
	suggestion?: string;
}

export interface PlatformValidationResult {
	platform: Platform;
	/** Human-readable platform display name */
	platformName: string;
	/** Whether the location passes the minimum required fields to sync */
	canSync: boolean;
	/** Field-level issues */
	issues: ValidationField[];
}

export interface ValidationReport {
	/** Overall readiness across all platforms */
	overallCanSync: boolean;
	/** Per-platform results */
	platforms: PlatformValidationResult[];
	/** Auto-formatted copy of the input (with fixable issues resolved) */
	autoFormatted: ValidatableLocation;
}

/** Subset of location fields relevant for validation (mirrors DB Location type) */
export interface ValidatableLocation {
	name: string;
	description?: string | null;
	streetAddress?: string | null;
	addressLine2?: string | null;
	city?: string | null;
	state?: string | null;
	postalCode?: string | null;
	countryCode: string;
	phone?: string | null;
	website?: string | null;
	email?: string | null;
	timezone: string;
	isServiceAreaBusiness: boolean;
	categoryGoogleId?: string | null;
	latitude?: number | null;
	longitude?: number | null;
}

// ─── Platform limits ──────────────────────────────────────────────────────────

interface PlatformLimits {
	nameMaxLen: number;
	descriptionMaxLen: number | null;
	phoneRequired: boolean;
	addressRequired: boolean;
	categoryRequired: boolean;
	urlMustBeHttps: boolean;
	/** Regex pattern the phone number must match (after basic normalisation) */
	phonePattern?: RegExp;
	/** Whether the platform supports service-area businesses (no storefront address) */
	supportsServiceArea: boolean;
}

const PLATFORM_LIMITS: Record<Platform, PlatformLimits> = {
	google: {
		nameMaxLen: 750,
		descriptionMaxLen: 750,
		phoneRequired: false,
		addressRequired: false, // service-area businesses can omit it
		categoryRequired: true,
		urlMustBeHttps: false,
		// GBP accepts E.164 but also many national formats — E.164 recommended
		phonePattern: /^\+?[\d\s\-().]{7,20}$/,
		supportsServiceArea: true
	},
	facebook: {
		nameMaxLen: 255,
		descriptionMaxLen: 255, // "about" field
		phoneRequired: false,
		addressRequired: false,
		categoryRequired: false,
		urlMustBeHttps: false,
		phonePattern: /^\+?[\d\s\-().]{7,20}$/,
		supportsServiceArea: false
	},
	apple: {
		nameMaxLen: 100,
		descriptionMaxLen: 4000,
		phoneRequired: false,
		addressRequired: true,
		categoryRequired: false,
		urlMustBeHttps: true,
		supportsServiceArea: false
	},
	bing: {
		nameMaxLen: 80,
		descriptionMaxLen: 1024,
		phoneRequired: false,
		addressRequired: true,
		categoryRequired: false,
		urlMustBeHttps: false,
		phonePattern: /^\+?[\d\s\-().]{7,20}$/,
		supportsServiceArea: false
	},
	yelp: {
		nameMaxLen: 64,
		descriptionMaxLen: null, // Yelp doesn't take a description in listings API
		phoneRequired: false,
		addressRequired: true,
		categoryRequired: false,
		urlMustBeHttps: false,
		// Yelp prefers E.164 format
		phonePattern: /^\+?1?[\d\s\-().]{10,15}$/,
		supportsServiceArea: false
	},
	tripadvisor: {
		nameMaxLen: 100,
		descriptionMaxLen: 5000,
		phoneRequired: false,
		addressRequired: true,
		categoryRequired: false,
		urlMustBeHttps: false,
		supportsServiceArea: false
	},
	foursquare: {
		nameMaxLen: 100,
		descriptionMaxLen: 300,
		phoneRequired: false,
		addressRequired: true,
		categoryRequired: false,
		urlMustBeHttps: false,
		supportsServiceArea: false
	}
};

const PLATFORM_NAMES: Record<Platform, string> = {
	google: 'Google Business Profile',
	facebook: 'Facebook / Meta',
	apple: 'Apple Business Connect',
	bing: 'Bing Places',
	yelp: 'Yelp',
	tripadvisor: 'TripAdvisor',
	foursquare: 'Foursquare'
};

// ─── Phone normalisation ──────────────────────────────────────────────────────

/**
 * Normalise a phone number to a consistent display format.
 * Strips excess whitespace/hyphens and tries to add + prefix for
 * international numbers. Returns the original string if it can't parse.
 */
export function normalisePhone(raw: string): string {
	if (!raw) return raw;
	// Remove common noise
	const stripped = raw.replace(/[^\d+\s\-().x]/gi, '').trim();
	// Strip extension (x<digits>) before digit-counting so "2175550199x42" is
	// recognised as a 10-digit US number, not a 12-digit unknown number.
	const withoutExt = stripped.replace(/x\d+$/i, '').trim();
	// If it looks like a US number (10 digits, no country code) add +1
	const digitsOnly = withoutExt.replace(/\D/g, '');
	if (digitsOnly.length === 10 && !withoutExt.startsWith('+')) {
		return `+1 (${digitsOnly.slice(0, 3)}) ${digitsOnly.slice(3, 6)}-${digitsOnly.slice(6)}`;
	}
	if (digitsOnly.length === 11 && digitsOnly.startsWith('1') && !withoutExt.startsWith('+')) {
		return `+1 (${digitsOnly.slice(1, 4)}) ${digitsOnly.slice(4, 7)}-${digitsOnly.slice(7)}`;
	}
	return stripped;
}

// ─── URL normalisation ────────────────────────────────────────────────────────

/**
 * Ensure a URL has an http/https protocol prefix.
 * Returns the original string if it already has a scheme or can't be parsed.
 */
export function enforceUrlProtocol(raw: string, preferHttps = true): string {
	if (!raw) return raw;
	// Already has any URI scheme (http, https, ftp, etc.) — leave it alone.
	if (/^[a-z][a-z0-9+\-.]*:\/\//i.test(raw)) return raw;
	return `${preferHttps ? 'https' : 'http'}://${raw}`;
}

// ─── Description truncation ───────────────────────────────────────────────────

/**
 * Truncate a string to maxLen characters, appending '…' if cut.
 */
export function truncateDescription(text: string, maxLen: number): string {
	if (!text || text.length <= maxLen) return text;
	return text.slice(0, maxLen - 1).trimEnd() + '…';
}

// ─── Core validator ───────────────────────────────────────────────────────────

function validateForPlatform(
	location: ValidatableLocation,
	platform: Platform
): PlatformValidationResult {
	const limits = PLATFORM_LIMITS[platform];
	const issues: ValidationField[] = [];

	// ── Name ──────────────────────────────────────────────────────────────────
	if (!location.name || location.name.trim().length === 0) {
		issues.push({
			field: 'name',
			label: 'Business name',
			severity: 'error',
			message: 'Business name is required.'
		});
	} else if (location.name.length > limits.nameMaxLen) {
		issues.push({
			field: 'name',
			label: 'Business name',
			severity: 'error',
			message: `Business name exceeds the ${limits.nameMaxLen}-character limit for ${PLATFORM_NAMES[platform]} (currently ${location.name.length} chars).`,
			suggestion: location.name.slice(0, limits.nameMaxLen)
		});
	}

	// ── Description ───────────────────────────────────────────────────────────
	if (limits.descriptionMaxLen !== null && location.description) {
		if (location.description.length > limits.descriptionMaxLen) {
			issues.push({
				field: 'description',
				label: 'Description',
				severity: 'warning',
				message: `Description exceeds the ${limits.descriptionMaxLen}-character limit for ${PLATFORM_NAMES[platform]} (currently ${location.description.length} chars). It will be truncated on sync.`,
				suggestion: truncateDescription(location.description, limits.descriptionMaxLen)
			});
		}
	}

	// ── Phone ─────────────────────────────────────────────────────────────────
	if (limits.phoneRequired && !location.phone) {
		issues.push({
			field: 'phone',
			label: 'Phone',
			severity: 'error',
			message: `Phone number is required for ${PLATFORM_NAMES[platform]}.`
		});
	} else if (location.phone && limits.phonePattern) {
		if (!limits.phonePattern.test(location.phone)) {
			const normalised = normalisePhone(location.phone);
			issues.push({
				field: 'phone',
				label: 'Phone',
				severity: 'warning',
				message: `Phone number format may not be accepted by ${PLATFORM_NAMES[platform]}. Use international format (e.g. +1 (555) 123-4567).`,
				suggestion: normalised !== location.phone ? normalised : undefined
			});
		}
	}

	// ── Website URL ───────────────────────────────────────────────────────────
	if (location.website) {
		if (!/^https?:\/\//i.test(location.website)) {
			// No http/https prefix — emit one error and stop; don't also run the
			// structural check (which would emit a second "not a valid URL" error
			// for the same field on the same input).
			issues.push({
				field: 'website',
				label: 'Website URL',
				severity: 'error',
				message: 'Website URL must include http:// or https:// protocol.',
				suggestion: enforceUrlProtocol(location.website)
			});
		} else {
			// Has http/https prefix — check https preference and structural validity.
			if (limits.urlMustBeHttps && /^http:\/\//i.test(location.website)) {
				issues.push({
					field: 'website',
					label: 'Website URL',
					severity: 'warning',
					message: `${PLATFORM_NAMES[platform]} prefers HTTPS URLs.`,
					suggestion: location.website.replace(/^http:\/\//i, 'https://')
				});
			}

			// Validate URL structure only when the protocol is already present.
			try {
				new URL(location.website);
			} catch {
				issues.push({
					field: 'website',
					label: 'Website URL',
					severity: 'error',
					message: 'Website URL is not a valid URL.'
				});
			}
		}
	}

	// ── Address ───────────────────────────────────────────────────────────────
	const hasAddress = !!(location.streetAddress && location.city && location.countryCode);
	const isServiceArea = location.isServiceAreaBusiness;

	if (limits.addressRequired && !hasAddress && !isServiceArea) {
		const missingFields: string[] = [];
		if (!location.streetAddress) missingFields.push('street address');
		if (!location.city) missingFields.push('city');
		if (!location.countryCode) missingFields.push('country code');
		issues.push({
			field: 'streetAddress',
			label: 'Address',
			severity: 'error',
			message: `${PLATFORM_NAMES[platform]} requires a complete address. Missing: ${missingFields.join(', ')}.`
		});
	}

	if (isServiceArea && !limits.supportsServiceArea) {
		issues.push({
			field: 'isServiceAreaBusiness',
			label: 'Service-area business',
			severity: 'warning',
			message: `${PLATFORM_NAMES[platform]} does not support service-area businesses. A physical address is required for a successful listing.`
		});
	}

	// ── Category (Google-specific) ────────────────────────────────────────────
	if (platform === 'google' && limits.categoryRequired && !location.categoryGoogleId) {
		issues.push({
			field: 'categoryGoogleId',
			label: 'Google category',
			severity: 'error',
			message: 'A primary Google Business Profile category is required for sync.'
		});
	}

	// ── Coordinates ───────────────────────────────────────────────────────────
	const hasCoordinates =
		location.latitude != null &&
		location.longitude != null &&
		Math.abs(location.latitude) <= 90 &&
		Math.abs(location.longitude) <= 180;

	if (!hasCoordinates && !isServiceArea) {
		issues.push({
			field: 'latitude',
			label: 'Map coordinates',
			severity: 'warning',
			message: 'Adding latitude/longitude improves pin placement accuracy on map-based platforms.'
		});
	}

	// ── Country code ──────────────────────────────────────────────────────────
	if (!location.countryCode || location.countryCode.length !== 2) {
		issues.push({
			field: 'countryCode',
			label: 'Country code',
			severity: 'error',
			message: 'A 2-letter ISO country code (e.g. US, GB) is required.'
		});
	}

	const hasErrors = issues.some((i) => i.severity === 'error');

	return {
		platform,
		platformName: PLATFORM_NAMES[platform],
		canSync: !hasErrors,
		issues
	};
}

// ─── Auto-format ──────────────────────────────────────────────────────────────

/**
 * Apply all safe auto-format fixes to a location.
 * Returns a new object — never mutates the input.
 */
export function autoFormat(location: ValidatableLocation): ValidatableLocation {
	const result = { ...location };

	// Normalise phone
	if (result.phone) {
		result.phone = normalisePhone(result.phone);
	}

	// Enforce URL protocol on website
	if (result.website && !/^https?:\/\//i.test(result.website)) {
		result.website = enforceUrlProtocol(result.website);
	}

	// Trim name
	if (result.name) {
		result.name = result.name.trim();
	}

	return result;
}

// ─── Zod schemas (exported for re-use in API validation) ─────────────────────

/** Loose phone schema — accepts any non-empty string in a plausible phone format */
export const PhoneSchema = z
	.string()
	.regex(/^\+?[\d\s\-().x]{7,25}$/, 'Invalid phone number format');

/** URL schema requiring http/https */
export const UrlSchema = z
	.string()
	.url()
	.refine((u) => /^https?:\/\//i.test(u), { message: 'URL must use http or https' });

/** Validate a location against all active platforms */
export function validateAllPlatforms(
	location: ValidatableLocation,
	platforms: Platform[] = ['google', 'facebook', 'apple', 'bing', 'yelp', 'tripadvisor', 'foursquare']
): ValidationReport {
	const results = platforms.map((p) => validateForPlatform(location, p));
	const formatted = autoFormat(location);

	return {
		overallCanSync: results.some((r) => r.canSync),
		platforms: results,
		autoFormatted: formatted
	};
}

/** Validate a location against a single platform */
export { validateForPlatform };
