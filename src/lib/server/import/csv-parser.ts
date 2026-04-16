/**
 * CSV import parser.
 *
 * Uses papaparse for robust CSV handling (quoted fields, various line endings,
 * BOM stripping, etc.).  Normalises the parsed rows into our location schema,
 * reports per-row validation errors, and returns a preview result the caller
 * can present to the user before committing.
 */

import Papa from 'papaparse';
import type { CreateLocationInput } from '$lib/server/api/schemas.js';

// ─── Security helpers ─────────────────────────────────────────────────────

/**
 * Sanitise a CSV cell value against formula injection.
 *
 * Spreadsheet applications (Excel, Google Sheets, LibreOffice) treat cells
 * that begin with `=`, `+`, `-`, or `@` as formulas.  If location data is
 * ever exported back to CSV these cells could execute arbitrary DDE/formula
 * payloads and exfiltrate data.
 *
 * We prefix such values with a single quote, which most spreadsheet tools
 * interpret as "display as text" and which is invisible in the stored string.
 * A leading single-quote is harmless in all our schema fields (name, address,
 * etc.) and preserves the original value for display purposes.
 */
const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

export function sanitizeCsvCell(value: string): string {
	if (!value) return value;
	if (FORMULA_PREFIXES.has(value[0])) {
		return `'${value}`;
	}
	return value;
}

// ─── Column mapping ────────────────────────────────────────────────────────

/**
 * Maps well-known CSV header names (case-insensitive, trimmed) to our
 * CreateLocationInput field names.
 */
const HEADER_ALIASES: Record<string, keyof CsvRow> = {
	// name
	name: 'name',
	'business name': 'name',
	'location name': 'name',
	title: 'name',

	// address
	address: 'streetAddress',
	'street address': 'streetAddress',
	street: 'streetAddress',
	'address 1': 'streetAddress',
	'address line 1': 'streetAddress',

	'address 2': 'addressLine2',
	'address line 2': 'addressLine2',
	suite: 'addressLine2',
	unit: 'addressLine2',

	city: 'city',
	state: 'state',
	province: 'state',
	region: 'state',

	zip: 'postalCode',
	'zip code': 'postalCode',
	postal: 'postalCode',
	'postal code': 'postalCode',

	country: 'countryCode',
	'country code': 'countryCode',

	// contact
	phone: 'phone',
	'phone number': 'phone',
	telephone: 'phone',
	tel: 'phone',

	email: 'email',
	'email address': 'email',

	website: 'website',
	url: 'website',
	'website url': 'website',

	// meta
	description: 'description',
	'store code': 'storeCode',
	'store id': 'storeCode',
	timezone: 'timezone',

	// geo
	latitude: 'latitude',
	lat: 'latitude',
	longitude: 'longitude',
	lng: 'longitude',
	lon: 'longitude',
	long: 'longitude'
};

/** Subset of CreateLocationInput that CSV rows can populate */
export interface CsvRow {
	name?: string;
	streetAddress?: string;
	addressLine2?: string;
	city?: string;
	state?: string;
	postalCode?: string;
	countryCode?: string;
	phone?: string;
	email?: string;
	website?: string;
	description?: string;
	storeCode?: string;
	timezone?: string;
	latitude?: string;
	longitude?: string;
}

export interface CsvRowError {
	row: number;
	field?: string;
	message: string;
}

export interface ParsedCsvRow {
	rowNumber: number;
	data: CreateLocationInput;
	errors: CsvRowError[];
	/** True when row has errors that prevent import */
	invalid: boolean;
}

export interface CsvParseResult {
	rows: ParsedCsvRow[];
	/** Column headers detected in the file */
	headers: string[];
	/** Map of original header → our field name (null = unmapped) */
	columnMapping: Record<string, keyof CsvRow | null>;
	totalRows: number;
	validRows: number;
	invalidRows: number;
}

// ─── Main parser ──────────────────────────────────────────────────────────

/**
 * Parse a CSV string and return a preview result.
 * This function is pure — it does not touch the database.
 */
export function parseCsv(csvText: string): CsvParseResult {
	const result = Papa.parse<Record<string, string>>(csvText, {
		header: true,
		skipEmptyLines: true,
		transformHeader: (h) => h.trim()
	});

	const rawHeaders = result.meta.fields ?? [];

	// Build column mapping
	const columnMapping: Record<string, keyof CsvRow | null> = {};
	for (const header of rawHeaders) {
		const normalized = header.toLowerCase().trim();
		columnMapping[header] = HEADER_ALIASES[normalized] ?? null;
	}

	const rows: ParsedCsvRow[] = [];

	for (let i = 0; i < result.data.length; i++) {
		const raw = result.data[i];
		const rowNumber = i + 2; // 1-indexed, +1 for header row
		const errors: CsvRowError[] = [];

		// Map raw fields → CsvRow using column mapping
		const mapped: CsvRow = {};
		for (const [header, fieldName] of Object.entries(columnMapping)) {
			if (fieldName && raw[header] !== undefined) {
				const trimmed = raw[header].trim();
				if (trimmed) {
					// Only apply formula-injection sanitization to text fields.
					// Numeric fields (latitude, longitude) must not be prefixed with ' since
					// that would break parseFloat() downstream.
					const isNumericField = fieldName === 'latitude' || fieldName === 'longitude';
					const val = isNumericField ? trimmed : sanitizeCsvCell(trimmed);
					(mapped as Record<string, string>)[fieldName] = val;
				}
			}
		}

		// Validate required fields
		if (!mapped.name) {
			errors.push({ row: rowNumber, field: 'name', message: 'Name is required' });
		}

		// Validate latitude/longitude if present
		if (mapped.latitude !== undefined) {
			const lat = parseFloat(mapped.latitude);
			if (isNaN(lat) || lat < -90 || lat > 90) {
				errors.push({ row: rowNumber, field: 'latitude', message: `Invalid latitude: ${mapped.latitude}` });
				delete mapped.latitude;
			}
		}
		if (mapped.longitude !== undefined) {
			const lng = parseFloat(mapped.longitude);
			if (isNaN(lng) || lng < -180 || lng > 180) {
				errors.push({ row: rowNumber, field: 'longitude', message: `Invalid longitude: ${mapped.longitude}` });
				delete mapped.longitude;
			}
		}

		// Validate website format
		if (mapped.website) {
			if (!/^https?:\/\//i.test(mapped.website)) {
				// Try to fix it
				mapped.website = `https://${mapped.website}`;
			}
			try {
				new URL(mapped.website);
			} catch {
				errors.push({ row: rowNumber, field: 'website', message: `Invalid website URL: ${mapped.website}` });
				delete mapped.website;
			}
		}

		// Validate email format
		if (mapped.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mapped.email)) {
			errors.push({ row: rowNumber, field: 'email', message: `Invalid email: ${mapped.email}` });
			delete mapped.email;
		}

		// Normalise country code to uppercase 2-letter
		if (mapped.countryCode) {
			mapped.countryCode = mapped.countryCode.toUpperCase().slice(0, 2);
		}

		// Build the CreateLocationInput (coerce numeric fields)
		const data: CreateLocationInput = {
			name: mapped.name ?? '',
			streetAddress: mapped.streetAddress,
			addressLine2: mapped.addressLine2,
			city: mapped.city,
			state: mapped.state,
			postalCode: mapped.postalCode,
			countryCode: mapped.countryCode ?? 'US',
			phone: mapped.phone,
			email: mapped.email,
			website: mapped.website,
			description: mapped.description,
			storeCode: mapped.storeCode,
			timezone: mapped.timezone ?? 'America/New_York',
			latitude: mapped.latitude !== undefined ? parseFloat(mapped.latitude) : undefined,
			longitude: mapped.longitude !== undefined ? parseFloat(mapped.longitude) : undefined,
			status: 'draft',
			isServiceAreaBusiness: false
		};

		rows.push({
			rowNumber,
			data,
			errors,
			invalid: errors.some((e) => e.field === 'name') // only name errors block import
		});
	}

	// Parse errors from papaparse itself
	for (const parseError of result.errors) {
		const rowNumber = (parseError.row ?? 0) + 2;
		const existing = rows.find((r) => r.rowNumber === rowNumber);
		if (existing) {
			existing.errors.push({ row: rowNumber, message: parseError.message });
		}
	}

	const validRows = rows.filter((r) => !r.invalid).length;

	return {
		rows,
		headers: rawHeaders,
		columnMapping,
		totalRows: rows.length,
		validRows,
		invalidRows: rows.length - validRows
	};
}
