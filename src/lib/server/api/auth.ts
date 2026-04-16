import type { RequestEvent } from '@sveltejs/kit';
import { unauthorized, forbidden } from './errors.js';

/**
 * Require an authenticated user from request locals.
 * Locals.user is populated by the Keycloak JWT middleware (EAS-7).
 * Throws a 401 response if not authenticated.
 */
export function requireAuth(event: RequestEvent) {
	const user = event.locals.user;
	if (!user) {
		throw unauthorized();
	}
	return user;
}

/**
 * Require the user to have one of the specified roles.
 * Throws 403 if the role requirement is not met.
 */
export function requireRole(
	event: RequestEvent,
	...roles: Array<'owner' | 'admin' | 'editor' | 'viewer'>
) {
	const user = requireAuth(event);
	if (!roles.includes(user.role)) {
		throw forbidden();
	}
	return user;
}

/**
 * Enforce API key scopes for API-key-authenticated requests.
 *
 * - Session-authenticated requests (apiKeyScopes is null/undefined) pass through.
 * - API keys with scope ["*"] pass through.
 * - API keys must include the required scope; throws 403 otherwise.
 *
 * Call after requireAuth so event.locals.user is guaranteed to exist.
 */
export function requireApiKeyScope(event: RequestEvent, scope: string): void {
	const user = event.locals.user;
	if (!user) return; // requireAuth should have already thrown — belt-and-suspenders
	const scopes = user.apiKeyScopes;
	if (!scopes) return; // session auth — no scope restriction
	if (scopes.includes('*')) return; // full-access key
	if (!scopes.includes(scope)) {
		throw forbidden();
	}
}
