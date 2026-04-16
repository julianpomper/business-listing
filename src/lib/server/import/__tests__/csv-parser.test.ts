import { describe, it, expect } from 'vitest';
import { parseCsv } from '../csv-parser.js';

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
