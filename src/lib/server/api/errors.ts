import { json } from '@sveltejs/kit';

export type ApiError = {
	error: string;
	details?: unknown;
};

export function apiError(status: number, message: string, details?: unknown) {
	return json({ error: message, details } satisfies ApiError, { status });
}

export const unauthorized = () => apiError(401, 'Unauthorized');
export const forbidden = () => apiError(403, 'Forbidden');
export const notFound = (resource = 'Resource') => apiError(404, `${resource} not found`);
export const badRequest = (message: string, details?: unknown) =>
	apiError(400, message, details);
export const conflict = (message: string) => apiError(409, message);
export const internalError = () => apiError(500, 'Internal server error');
export const tooManyRequests = (message = 'Too many requests') => apiError(429, message);
