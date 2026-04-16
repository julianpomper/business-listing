/**
 * GET /api/connect/facebook — initiate Facebook OAuth flow
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getFacebookAdapter();
	const redirectUri = `${event.url.origin}/api/connect/facebook/callback`;
	const state = Buffer.from(JSON.stringify({ accountId: user.accountId })).toString('base64url');

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });
	redirect(302, authUrl);
}
