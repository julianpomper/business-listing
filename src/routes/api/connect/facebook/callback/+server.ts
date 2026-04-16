/**
 * GET /api/connect/facebook/callback — handle Facebook OAuth callback
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/index.js';
import { and, eq } from 'drizzle-orm';
import { getFacebookAdapter } from '$lib/server/adapters/facebook/index.js';
import { encryptToken, verifyOAuthState } from '$lib/server/crypto.js';

export async function GET(event: RequestEvent) {
	const { searchParams } = event.url;
	const code = searchParams.get('code');
	const state = searchParams.get('state');
	const error = searchParams.get('error');

	if (error || !code || !state) {
		redirect(302, '/settings/connections?error=oauth_denied');
	}

	// Verify HMAC-signed state (prevents CSRF / forged accountId)
	const statePayload = verifyOAuthState(state);
	if (!statePayload || typeof statePayload.accountId !== 'string' || !statePayload.accountId) {
		redirect(302, '/settings/connections?error=invalid_state');
	}
	const accountId = statePayload.accountId as string;

	const adapter = getFacebookAdapter();
	const redirectUri = `${event.url.origin}/api/connect/facebook/callback`;

	let tokens;
	try {
		tokens = await adapter.exchangeCode({ code: code!, redirectUri });
	} catch (err) {
		console.error('[Facebook OAuth callback] token exchange failed:', err);
		redirect(302, '/settings/connections?error=token_exchange');
	}

	const accessTokenEncrypted = await encryptToken(tokens!.accessToken);

	const existing = await db
		.select({ id: platformConnections.id })
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, accountId),
				eq(platformConnections.platform, 'facebook')
			)
		)
		.limit(1);

	if (existing.length > 0) {
		await db
			.update(platformConnections)
			.set({
				accessTokenEncrypted,
				refreshTokenEncrypted: null, // Facebook doesn't use refresh tokens
				tokenExpiresAt: tokens!.expiresAt ?? null,
				scopes: tokens!.scopes ?? null,
				status: 'active',
				externalAccountId: tokens!.externalAccountId ?? null,
				externalAccountName: tokens!.externalAccountName ?? null,
				lastRefreshedAt: new Date(),
				updatedAt: new Date()
			})
			.where(eq(platformConnections.id, existing[0].id));
	} else {
		await db.insert(platformConnections).values({
			accountId,
			platform: 'facebook',
			status: 'active',
			accessTokenEncrypted,
			tokenExpiresAt: tokens!.expiresAt ?? null,
			scopes: tokens!.scopes ?? null,
			externalAccountId: tokens!.externalAccountId ?? null,
			externalAccountName: tokens!.externalAccountName ?? null,
			lastRefreshedAt: new Date()
		});
	}

	redirect(302, '/settings/connections?connected=facebook');
}
