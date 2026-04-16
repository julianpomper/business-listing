/**
 * GET /api/health — account-wide listing health summary
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { internalError } from '$lib/server/api/errors.js';
import { getAccountHealthSummary } from '$lib/server/health/index.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const summary = await getAccountHealthSummary(user.accountId);
		return json({ data: summary });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/health]', err);
		throw internalError();
	}
}
