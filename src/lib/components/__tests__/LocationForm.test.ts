import { describe, it, expect } from 'vitest';

// Test form validation logic extracted from LocationForm

function validateLocationForm(data: {
	name?: string;
	website?: string;
	email?: string;
}): Record<string, string> {
	const errors: Record<string, string> = {};
	if (!data.name?.trim()) errors.name = 'Name is required';
	if (data.website && !data.website.startsWith('http')) errors.website = 'Must be a valid URL';
	if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
		errors.email = 'Must be a valid email';
	return errors;
}

describe('LocationForm validation', () => {
	it('requires name', () => {
		const errors = validateLocationForm({ name: '' });
		expect(errors.name).toBe('Name is required');
	});

	it('passes with valid name', () => {
		const errors = validateLocationForm({ name: 'Acme Coffee' });
		expect(errors.name).toBeUndefined();
	});

	it('rejects website without http prefix', () => {
		const errors = validateLocationForm({ name: 'Test', website: 'acme.com' });
		expect(errors.website).toBe('Must be a valid URL');
	});

	it('accepts valid https website', () => {
		const errors = validateLocationForm({ name: 'Test', website: 'https://acme.com' });
		expect(errors.website).toBeUndefined();
	});

	it('rejects invalid email', () => {
		const errors = validateLocationForm({ name: 'Test', email: 'not-an-email' });
		expect(errors.email).toBe('Must be a valid email');
	});

	it('accepts valid email', () => {
		const errors = validateLocationForm({ name: 'Test', email: 'test@example.com' });
		expect(errors.email).toBeUndefined();
	});

	it('returns no errors for valid complete form', () => {
		const errors = validateLocationForm({
			name: 'Acme',
			website: 'https://acme.com',
			email: 'info@acme.com'
		});
		expect(Object.keys(errors)).toHaveLength(0);
	});
});
