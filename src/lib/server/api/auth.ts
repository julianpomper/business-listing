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
