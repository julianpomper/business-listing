import { optionalAuth } from '$lib/server/auth/guards.js';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = optionalAuth(event);
	return { user };
};
