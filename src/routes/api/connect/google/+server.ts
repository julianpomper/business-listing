/**
 * GET /api/connect/google — initiate Google Business Profile OAuth flow
 *
 * Redirects the user to Google's consent screen.
 * State is a signed JWT carrying the user's account ID (anti-CSRF).
 * Full state signing is implemented in EAS-7; for now we use a plain
 * base64-encoded JSON token.
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	const adapter = getGoogleAdapter();

	const redirectUri = `${event.url.origin}/api/connect/google/callback`;

	// State encodes the user's account ID for the callback to look up.
	// TODO (EAS-7): replace with signed JWT to prevent CSRF.
	const state = Buffer.from(JSON.stringify({ accountId: user.accountId })).toString('base64url');

	const authUrl = adapter.getAuthorizationUrl({ redirectUri, state });

	redirect(302, authUrl);
}
