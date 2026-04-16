import type { ZodSchema } from 'zod';
import { badRequest } from './errors.js';

/**
 * Parse and validate JSON request body against a Zod schema.
 * Throws a 400 response with validation errors if invalid.
 */
export async function parseBody<T>(request: Request, schema: ZodSchema<T>): Promise<T> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		throw badRequest('Request body must be valid JSON');
	}

	const result = schema.safeParse(body);
	if (!result.success) {
		throw badRequest('Validation failed', result.error.flatten());
	}
	return result.data;
}

/**
 * Parse query parameters from a URL.
 */
export function parseQuery<T>(url: URL, schema: ZodSchema<T>): T {
	const params = Object.fromEntries(url.searchParams.entries());
	const result = schema.safeParse(params);
	if (!result.success) {
		throw badRequest('Invalid query parameters', result.error.flatten());
	}
	return result.data;
}
