/**
 * GET /api/connect/bing — initiate Bing Places for Business OAuth flow
 *
 * Redirects the user to the Microsoft Identity Platform consent screen.
 * State is a signed JWT carrying the user's account ID (anti-CSRF).
 * Callback is handled at GET /api/connect/bing/callback.
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/auth/guards.js';
import { getBingAdapter } from '$lib/server/adapters/bing/index.js';
import { signOAuthState } from '$lib/server/crypto.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getBingAdapter();

	const redirectUri = `${event.url.origin}/api/connect/bing/callback`;

	// State is HMAC-SHA256 signed with SESSION_SECRET to prevent CSRF.
	// Any attacker-forged accountId will fail signature verification on callback.
	const state = signOAuthState({ accountId: user.accountId });

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });

	redirect(302, authUrl);
}
