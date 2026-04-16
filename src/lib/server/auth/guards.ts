/**
 * Route guard helpers for SvelteKit load functions and server routes.
 *
 * Usage in a +page.server.ts load function:
 *
 *   import { requireAuth } from '$lib/server/auth/guards.js';
 *
 *   export const load = async (event) => {
 *     const user = requireAuth(event);
 *     return { user };
 *   };
 *
 * Usage in an API +server.ts:
 *
 *   import { requireRole } from '$lib/server/auth/guards.js';
 *
 *   export const DELETE = async (event) => {
 *     requireRole(event, 'admin', 'owner');
 *     // ...
 *   };
 */

import { redirect, error } from '@sveltejs/kit';
import type { RequestEvent, ServerLoadEvent } from '@sveltejs/kit';
import type { AuthUser, UserRole } from '$lib/types/auth.js';

type AnyEvent = RequestEvent | ServerLoadEvent;

/**
 * Assert the request has a valid session and return the user.
 * Redirects to /login (for page loads) or throws 401 (for API routes).
 */
export function requireAuth(event: AnyEvent): AuthUser {
	const user = event.locals.user;
	if (!user) {
		// API routes: return 401 JSON
		if (event.url.pathname.startsWith('/api/')) {
			throw error(401, 'Unauthorized');
		}
		// Page routes: redirect to login with return URL
		const returnTo = encodeURIComponent(event.url.pathname + event.url.search);
		throw redirect(302, `/login?returnTo=${returnTo}`);
	}
	return user;
}

/**
 * Assert the user has one of the specified roles.
 * Throws 403 if authenticated but role check fails.
 */
export function requireRole(event: AnyEvent, ...roles: UserRole[]): AuthUser {
	const user = requireAuth(event);
	if (!roles.includes(user.role)) {
		throw error(403, 'Forbidden');
	}
	return user;
}

/**
 * Return the current user or null — never throws.
 * Useful for layouts that render differently for authenticated vs anonymous users.
 */
export function optionalAuth(event: AnyEvent): AuthUser | null {
	return event.locals.user ?? null;
}
