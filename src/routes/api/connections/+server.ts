/**
 * GET  /api/connections — list platform connections for the authenticated account
 * POST /api/connections — add a new platform connection (OAuth or API key)
 *
 * NOTE: Encrypted token fields are NEVER returned in API responses.
 * OAuth token exchange is handled here; the actual token storage uses
 * app-layer AES-256 encryption before INSERT (encryption helper TBD in EAS-7/security pass).
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections } from '$lib/server/db/schema/index.js';
import { eq } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { internalError, forbidden } from '$lib/server/api/errors.js';
import { CreateConnectionSchema } from '$lib/server/api/schemas.js';

/** Strip encrypted fields before returning to client */
function sanitizeConnection(conn: typeof platformConnections.$inferSelect) {
	const {
		accessTokenEncrypted: _a,
		refreshTokenEncrypted: _r,
		apiKeyEncrypted: _k,
		apiSecretEncrypted: _s,
		...safe
	} = conn;
	return safe;
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const conns = await db
			.select()
			.from(platformConnections)
			.where(eq(platformConnections.accountId, user.accountId));

		return json({ data: conns.map(sanitizeConnection) });
	} catch (err) {
		console.error('[GET /api/connections]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'connections:write');

	// Only owners and admins can add connections
	if (!['owner', 'admin'].includes(user.role)) throw forbidden();

	const body = await parseBody(event.request, CreateConnectionSchema);

	try {
		// TODO (EAS-7 / platform adapter tasks EAS-10/EAS-11):
		// - For OAuth platforms: exchange authCode for tokens via platform OAuth endpoint
		// - Encrypt tokens with AES-256 before storing
		// - For API key platforms: encrypt apiKey/apiSecret before storing
		// For now we store the connection record without credentials (placeholder)
		const [conn] = await db
			.insert(platformConnections)
			.values({
				accountId: user.accountId,
				platform: body.platform,
				status: 'active',
				externalAccountId: body.externalAccountId ?? null
			})
			.returning();

		return json({ data: sanitizeConnection(conn) }, { status: 201 });
	} catch (err) {
		console.error('[POST /api/connections]', err);
		throw internalError();
	}
}
