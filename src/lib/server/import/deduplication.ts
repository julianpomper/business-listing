/**
 * Deduplication logic for import jobs.
 *
 * Compares incoming location data against existing locations in the account
 * to detect likely duplicates before inserting.
 */

import type { CreateLocationInput } from '$lib/server/api/schemas.js';

export interface DuplicateCheckInput {
	name: string;
	streetAddress?: string | null;
	city?: string | null;
	postalCode?: string | null;
	phone?: string | null;
}

export interface ExistingLocation {
	id: string;
	name: string;
	streetAddress?: string | null;
	city?: string | null;
	postalCode?: string | null;
	phone?: string | null;
}

/**
 * Normalise a string for comparison: lowercase, strip punctuation, collapse whitespace.
 */
function normalise(s: string | null | undefined): string {
	if (!s) return '';
	return s
		.toLowerCase()
		.replace(/[^\w\s]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Returns true if two locations are likely duplicates.
 *
 * Matching rules (in order of precision):
 * 1. Exact normalised name + exact normalised postal code → duplicate
 * 2. Exact normalised name + exact normalised city + similar address → duplicate
 * 3. Exact normalised phone (if both have one) + exact normalised name → duplicate
 */
export function isDuplicate(
	incoming: DuplicateCheckInput,
	existing: ExistingLocation
): boolean {
	const inName = normalise(incoming.name);
	const exName = normalise(existing.name);

	if (inName !== exName) return false;

	// Rule 1: name + postal code
	const inPostal = normalise(incoming.postalCode);
	const exPostal = normalise(existing.postalCode);
	if (inPostal && exPostal && inPostal === exPostal) return true;

	// Rule 2: name + city + address prefix
	const inCity = normalise(incoming.city);
	const exCity = normalise(existing.city);
	if (inCity && exCity && inCity === exCity) {
		const inAddr = normalise(incoming.streetAddress);
		const exAddr = normalise(existing.streetAddress);
		if (inAddr && exAddr) {
			// Match if addresses share the first 10 chars (handles "123 Main St" vs "123 Main Street")
			if (inAddr.slice(0, 10) === exAddr.slice(0, 10)) return true;
		} else if (!inAddr && !exAddr) {
			// Both have no address but same name + city → likely duplicate
			return true;
		}
	}

	// Rule 3: name + phone
	const inPhone = normalise(incoming.phone);
	const exPhone = normalise(existing.phone);
	if (inPhone && exPhone && inPhone === exPhone) return true;

	return false;
}

/**
 * Given a list of incoming rows and existing locations in the account,
 * marks each row as a duplicate or not.
 */
export function checkDuplicates(
	incoming: CreateLocationInput[],
	existing: ExistingLocation[]
): Array<{ index: number; duplicateOfId: string | null }> {
	return incoming.map((row, index) => {
		const found = existing.find((ex) => isDuplicate(row, ex));
		return { index, duplicateOfId: found?.id ?? null };
	});
}
