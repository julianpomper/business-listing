import { requireAuth } from '$lib/server/auth/guards.js';

export const load = async (event) => {
	const user = requireAuth(event);
	return { user };
};
