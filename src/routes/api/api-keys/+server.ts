/**
 * GET  /api/api-keys  — list active API keys for the authenticated account
 * POST /api/api-keys  — create a new API key (full key returned ONCE)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { apiKeys } from '$lib/server/db/schema/index.js';
import { eq, and, isNull, desc } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { internalError, badRequest } from '$lib/server/api/errors.js';
import { CreateApiKeySchema } from '$lib/server/api/schemas.js';
import { generateApiKey } from '$lib/server/api-keys.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const rows = await db
			.select({
				id: apiKeys.id,
				name: apiKeys.name,
				keyPrefix: apiKeys.keyPrefix,
				scopes: apiKeys.scopes,
				expiresAt: apiKeys.expiresAt,
				lastUsedAt: apiKeys.lastUsedAt,
				createdAt: apiKeys.createdAt
			})
			.from(apiKeys)
			.where(and(eq(apiKeys.accountId, user.accountId), isNull(apiKeys.revokedAt)))
			.orderBy(desc(apiKeys.createdAt));

		return json({
			data: rows.map((r) => ({
				...r,
				scopes: JSON.parse(r.scopes) as string[]
			}))
		});
	} catch (err) {
		console.error('[GET /api/api-keys]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);

	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		throw badRequest('Invalid JSON body');
	}

	const parsed = CreateApiKeySchema.safeParse(body);
	if (!parsed.success) {
		throw badRequest('Validation failed', parsed.error.flatten());
	}

	const { name, scopes, expiresAt } = parsed.data;

	const { key, hash, prefix } = generateApiKey();

	try {
		const [created] = await db
			.insert(apiKeys)
			.values({
				accountId: user.accountId,
				name,
				keyHash: hash,
				keyPrefix: prefix,
				scopes: JSON.stringify(scopes),
				expiresAt: expiresAt ? new Date(expiresAt) : null
			})
			.returning({
				id: apiKeys.id,
				name: apiKeys.name,
				keyPrefix: apiKeys.keyPrefix,
				scopes: apiKeys.scopes,
				expiresAt: apiKeys.expiresAt,
				createdAt: apiKeys.createdAt
			});

		return json(
			{
				data: {
					...created,
					scopes: JSON.parse(created.scopes) as string[],
					// Full key returned once — never stored, never returned again
					key
				}
			},
			{ status: 201 }
		);
	} catch (err) {
		console.error('[POST /api/api-keys]', err);
		throw internalError();
	}
}
