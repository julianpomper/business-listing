import { describe, it, expect } from 'vitest';
import { parseCsv, sanitizeCsvCell } from '../csv-parser.js';

describe('sanitizeCsvCell', () => {
	it.each(['=', '+', '-', '@', '\t', '\r'])('prefixes formula trigger char %s with single quote', (ch) => {
		const val = `${ch}FORMULA`;
		expect(sanitizeCsvCell(val)).toBe(`'${val}`);
	});

	it('leaves safe values unchanged', () => {
		expect(sanitizeCsvCell('Normal text')).toBe('Normal text');
		expect(sanitizeCsvCell('123 Main St')).toBe('123 Main St');
		expect(sanitizeCsvCell('')).toBe('');
	});
});

describe('parseCsv', () => {
	it('parses a minimal CSV with name only', () => {
		const csv = `name\nCoffee Shop\nBakery`;
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(2);
		expect(result.validRows).toBe(2);
		expect(result.rows[0].data.name).toBe('Coffee Shop');
		expect(result.rows[1].data.name).toBe('Bakery');
	});

	it('maps common column aliases', () => {
		const csv = `business name,street address,zip code,phone number\nAcme Corp,123 Main St,10001,555-1234`;
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(1);
		expect(result.rows[0].data.name).toBe('Acme Corp');
		expect(result.rows[0].data.streetAddress).toBe('123 Main St');
		expect(result.rows[0].data.postalCode).toBe('10001');
		expect(result.rows[0].data.phone).toBe('555-1234');
	});

	it('marks rows with missing name as invalid', () => {
		const csv = `name,city\n,New York\nValid Shop,Boston`;
		const result = parseCsv(csv);
		expect(result.invalidRows).toBe(1);
		expect(result.rows[0].invalid).toBe(true);
		expect(result.rows[0].errors[0].field).toBe('name');
		expect(result.rows[1].invalid).toBe(false);
	});

	it('validates latitude range', () => {
		const csv = `name,latitude\nShop A,999\nShop B,40.7128`;
		const result = parseCsv(csv);
		// Shop A has invalid lat but name is fine, so not fully invalid
		const shopA = result.rows[0];
		expect(shopA.invalid).toBe(false);
		expect(shopA.errors.some((e) => e.field === 'latitude')).toBe(true);
		expect(shopA.data.latitude).toBeUndefined();

		const shopB = result.rows[1];
		expect(shopB.data.latitude).toBe(40.7128);
	});

	it('validates longitude range', () => {
		const csv = `name,longitude\nShop A,-999\nShop B,-74.006`;
		const result = parseCsv(csv);
		expect(result.rows[0].errors.some((e) => e.field === 'longitude')).toBe(true);
		expect(result.rows[1].data.longitude).toBe(-74.006);
	});

	it('auto-prefixes website with https://', () => {
		const csv = `name,website\nShop,example.com`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.website).toBe('https://example.com');
	});

	it('rejects completely invalid website URLs', () => {
		const csv = `name,website\nShop,not a url!!!`;
		const result = parseCsv(csv);
		expect(result.rows[0].errors.some((e) => e.field === 'website')).toBe(true);
		expect(result.rows[0].data.website).toBeUndefined();
	});

	it('validates email format', () => {
		const csv = `name,email\nShop A,bad-email\nShop B,good@example.com`;
		const result = parseCsv(csv);
		expect(result.rows[0].errors.some((e) => e.field === 'email')).toBe(true);
		expect(result.rows[0].data.email).toBeUndefined();
		expect(result.rows[1].data.email).toBe('good@example.com');
	});

	it('uppercases country code', () => {
		const csv = `name,country\nShop,gb`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.countryCode).toBe('GB');
	});

	it('defaults countryCode to US when not provided', () => {
		const csv = `name\nShop`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.countryCode).toBe('US');
	});

	it('defaults timezone to America/New_York when not provided', () => {
		const csv = `name\nShop`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.timezone).toBe('America/New_York');
	});

	it('handles quoted fields with commas', () => {
		const csv = `name,city\n"Smith, Jones & Co",New York`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.name).toBe('Smith, Jones & Co');
	});

	it('strips empty rows', () => {
		const csv = `name\nShop A\n\nShop B`;
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(2);
	});

	it('builds correct columnMapping', () => {
		const csv = `name,zip,unknown_field\nShop,10001,foo`;
		const result = parseCsv(csv);
		expect(result.columnMapping['name']).toBe('name');
		expect(result.columnMapping['zip']).toBe('postalCode');
		expect(result.columnMapping['unknown_field']).toBeNull();
	});

	it('assigns sequential row numbers starting at 2 (header is row 1)', () => {
		const csv = `name\nFirst\nSecond\nThird`;
		const result = parseCsv(csv);
		expect(result.rows[0].rowNumber).toBe(2);
		expect(result.rows[1].rowNumber).toBe(3);
		expect(result.rows[2].rowNumber).toBe(4);
	});

	it('sanitizes formula injection prefixes in cell values', () => {
		const csv = `name,city\n=CMD|'/C calc'!A0,Boston\n+evil,LA\n@SUM(1+1),Chicago\n-1+2,Denver`;
		const result = parseCsv(csv);
		// All four rows should have sanitized names
		expect(result.rows[0].data.name).toBe("'=CMD|'/C calc'!A0");
		expect(result.rows[1].data.name).toBe("'+evil");
		expect(result.rows[2].data.name).toBe("'@SUM(1+1)");
		expect(result.rows[3].data.name).toBe("'-1+2");
	});

	it('does not sanitize normal cell values', () => {
		const csv = `name\nNormal Business\n123 Main St Bakery`;
		const result = parseCsv(csv);
		expect(result.rows[0].data.name).toBe('Normal Business');
		expect(result.rows[1].data.name).toBe('123 Main St Bakery');
	});

	it('handles large CSV with 500 rows', () => {
		const header = 'name,city,state';
		const rows = Array.from({ length: 500 }, (_, i) => `Location ${i + 1},City ${i + 1},CA`);
		const csv = [header, ...rows].join('\n');
		const result = parseCsv(csv);
		expect(result.totalRows).toBe(500);
		expect(result.validRows).toBe(500);
		expect(result.invalidRows).toBe(0);
	});
});
