/**
 * GET /api/locations/[id]/health — listing health report for a single location
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { notFound, internalError } from '$lib/server/api/errors.js';
import { getLocationHealth } from '$lib/server/health/index.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const report = await getLocationHealth(id, user.accountId);
		if (!report) throw notFound('Location');

		return json({ data: report });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/locations/[id]/health]', err);
		throw internalError();
	}
}
