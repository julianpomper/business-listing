/**
 * GET /api/connect/facebook — initiate Facebook OAuth flow
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';
import { signOAuthState } from '$lib/server/crypto.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getFacebookAdapter();
	const redirectUri = `${event.url.origin}/api/connect/facebook/callback`;
	// State is HMAC-SHA256 signed with SESSION_SECRET to prevent CSRF.
	const state = signOAuthState({ accountId: user.accountId });

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });
	redirect(302, authUrl);
}
