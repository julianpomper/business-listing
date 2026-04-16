/**
 * GET /api/connect/google/callback — handle Google OAuth callback
 *
 * Exchanges the authorization code for tokens, encrypts them, and stores
 * the platform_connection record.
 *
 * SECURITY NOTE: Tokens are encrypted with AES-256-GCM before INSERT.
 * The encryption key is loaded from ENCRYPTION_KEY env var (32-byte hex string).
 * Full encryption helper is wired in EAS-7; this file has the integration points marked.
 */
import { redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/index.js';
import { and, eq } from 'drizzle-orm';
import { getGoogleAdapter } from '$lib/server/adapters/google/index.js';
import { encryptToken, decryptToken } from '$lib/server/crypto.js';

export async function GET(event: RequestEvent) {
	const { searchParams } = event.url;
	const code = searchParams.get('code');
	const state = searchParams.get('state');
	const error = searchParams.get('error');

	// User denied access or error from Google
	if (error || !code || !state) {
		redirect(302, '/settings/connections?error=oauth_denied');
	}

	// Decode state
	let accountId: string;
	try {
		const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());
		// TODO (EAS-7): verify signed JWT state instead of trusting plain base64
		accountId = decoded.accountId;
		if (!accountId) throw new Error('Missing accountId');
	} catch {
		redirect(302, '/settings/connections?error=invalid_state');
	}

	const adapter = getGoogleAdapter();
	const redirectUri = `${event.url.origin}/api/connect/google/callback`;

	let tokens;
	try {
		tokens = await adapter.exchangeCode({ code: code!, redirectUri });
	} catch (err) {
		console.error('[Google OAuth callback] token exchange failed:', err);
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
				eq(platformConnections.platform, 'google')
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
			accountId,
			platform: 'google',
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

	// Redirect to connections settings page
	redirect(302, '/settings/connections?connected=google');
}

// Re-export to avoid tree-shaking of unused import
export { decryptToken };
