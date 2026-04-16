/**
 * GET /api/connect/bing/callback — handle Bing Places for Business OAuth callback
 *
 * Microsoft Identity Platform redirects here with `code` and `state` query params
 * (response_mode=query). Exchanges the authorization code for tokens, encrypts them,
 * and stores the platform_connection record.
 *
 * SECURITY NOTE: Tokens are encrypted with AES-256-GCM before INSERT.
 * The encryption key is loaded from ENCRYPTION_KEY env var (32-byte hex string).
 *
 * SECURITY NOTE: requireAuth + session accountId binding prevents tenant takeover.
 * An attacker who somehow obtained a valid state token for account A cannot use it
 * from account B's browser session, because the session accountId is verified against
 * the state's accountId before any tokens are stored.
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/index.js';
import { and, eq } from 'drizzle-orm';
import { getBingAdapter } from '$lib/server/adapters/bing/index.js';
import { encryptToken, verifyOAuthState } from '$lib/server/crypto.js';
import { requireAuth } from '$lib/server/auth/guards.js';

export async function GET(event: RequestEvent) {
	// Require an authenticated session — the OAuth redirect arrives in the user's
	// browser, so the session cookie is present. Rejects expired/absent sessions
	// before any token exchange occurs.
	const sessionUser = requireAuth(event);

	const { searchParams } = event.url;
	const code = searchParams.get('code');
	const state = searchParams.get('state');
	const error = searchParams.get('error');

	// User denied access or Microsoft returned an error
	if (error || !code || !state) {
		redirect(302, '/settings/connections?error=oauth_denied');
	}

	// Verify HMAC-signed state (prevents CSRF / forged accountId)
	const statePayload = verifyOAuthState(state);
	if (!statePayload || typeof statePayload.accountId !== 'string' || !statePayload.accountId) {
		redirect(302, '/settings/connections?error=invalid_state');
	}
	const accountId = statePayload.accountId as string;

	// Bind accountId to session: reject if the authenticated user's account does not
	// match the account encoded in the state. This is the primary tenant-isolation guard.
	if (sessionUser.accountId !== accountId) {
		redirect(302, '/settings/connections?error=account_mismatch');
	}

	const adapter = getBingAdapter();
	const redirectUri = `${event.url.origin}/api/connect/bing/callback`;

	let tokens;
	try {
		tokens = await adapter.exchangeCode({ code: code!, redirectUri });
	} catch (err) {
		console.error('[Bing OAuth callback] token exchange failed:', err);
		redirect(302, '/settings/connections?error=token_exchange');
	}

	// Encrypt tokens before storing
	const accessTokenEncrypted = await encryptToken(tokens!.accessToken);
	const refreshTokenEncrypted = tokens!.refreshToken
		? await encryptToken(tokens!.refreshToken)
		: null;

	// Upsert: if a connection for this account+platform already exists, update it
	const existing = await db
		.select({ id: platformConnections.id })
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.platform, 'bing')
			)
		)
		.limit(1);

	if (existing.length > 0) {
		await db
			.update(platformConnections)
			.set({
				accessTokenEncrypted,
				refreshTokenEncrypted,
				tokenExpiresAt: tokens!.expiresAt ?? null,
				scopes: tokens!.scopes ?? null,
				status: 'active',
				lastRefreshedAt: new Date(),
				updatedAt: new Date()
			})
			.where(eq(platformConnections.id, existing[0].id));
	} else {
		await db.insert(platformConnections).values({
			accountId: accountId,
			platform: 'bing',
			status: 'active',
			accessTokenEncrypted,
			refreshTokenEncrypted,
			tokenExpiresAt: tokens!.expiresAt ?? null,
			scopes: tokens!.scopes ?? null,
			externalAccountId: tokens!.externalAccountId ?? null,
			externalAccountName: tokens!.externalAccountName ?? null,
			lastRefreshedAt: new Date()
		});
	}

	redirect(302, '/settings/connections?connected=bing');
}
