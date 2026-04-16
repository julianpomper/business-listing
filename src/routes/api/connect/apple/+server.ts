/**
 * GET /api/connect/apple — initiate Apple Business Connect OAuth flow
 *
 * Redirects the user to Apple's authorization screen (Sign in with Apple).
 * Apple requires response_mode=form_post; the callback handles the POST.
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { getAppleAdapter } from '$lib/server/adapters/apple/index.js';
import { signOAuthState } from '$lib/server/crypto.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getAppleAdapter();

	const redirectUri = `${event.url.origin}/api/connect/apple/callback`;

	// State is HMAC-SHA256 signed with SESSION_SECRET to prevent CSRF.
	// Any attacker-forged accountId will fail signature verification on callback.
	const state = signOAuthState({ accountId: user.accountId });

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });

	redirect(302, authUrl);
}
