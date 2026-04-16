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

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getAppleAdapter();

	const redirectUri = `${event.url.origin}/api/connect/apple/callback`;

	// State encodes the user's account ID for the callback to look up.
	// TODO (EAS-7): replace with signed JWT to prevent CSRF.
	const state = Buffer.from(JSON.stringify({ accountId: user.accountId })).toString('base64url');

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });

	redirect(302, authUrl);
}
