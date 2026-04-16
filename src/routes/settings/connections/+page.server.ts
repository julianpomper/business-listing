import type { PageServerLoad, Actions } from './$types.js';
import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections, auditLogs } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth } from '$lib/server/auth/guards.js';
import { encryptToken } from '$lib/server/crypto.js';
import { checkRateLimit } from '$lib/server/api/rateLimiter.js';
import { z } from 'zod';

const API_KEY_PLATFORMS = ['bing', 'yelp', 'tripadvisor', 'foursquare'] as const;
type ApiKeyPlatform = (typeof API_KEY_PLATFORMS)[number];

const ConnectApiKeySchema = z.object({
	platform: z.enum(API_KEY_PLATFORMS),
	apiKey: z.string().min(1, 'API key is required').max(512),
	apiSecret: z.string().max(512).optional()
});

export const load: PageServerLoad = async (event) => {
	const user = requireAuth(event);

	const connections = await db
		.select({
			id: platformConnections.id,
			platform: platformConnections.platform,
			status: platformConnections.status,
			externalAccountId: platformConnections.externalAccountId,
			externalAccountName: platformConnections.externalAccountName,
			tokenExpiresAt: platformConnections.tokenExpiresAt,
			scopes: platformConnections.scopes,
			lastRefreshedAt: platformConnections.lastRefreshedAt,
			lastErrorAt: platformConnections.lastErrorAt,
			lastErrorMessage: platformConnections.lastErrorMessage,
			createdAt: platformConnections.createdAt
		})
		.from(platformConnections)
		.where(eq(platformConnections.accountId, user.accountId));

	// Index by platform for easy lookup
	const byPlatform = Object.fromEntries(connections.map((c) => [c.platform, c]));

	return { connections, byPlatform, user };
};

export const actions: Actions = {
	disconnect: async (event) => {
		const user = requireAuth(event);

		if (!['owner', 'admin'].includes(user.role)) {
			return fail(403, { error: 'Only owners and admins can remove connections.' });
		}

		const formData = await event.request.formData();
		const id = formData.get('id') as string;

		if (!id) {
			return fail(400, { error: 'Missing connection id.' });
		}

		const [conn] = await db
			.select({ id: platformConnections.id, platform: platformConnections.platform })
			.from(platformConnections)
			.where(
				and(eq(platformConnections.id, id), eq(platformConnections.accountId, user.accountId))
			)
			.limit(1);

		if (!conn) {
			return fail(404, { error: 'Connection not found.' });
		}

		await db.delete(platformConnections).where(eq(platformConnections.id, id));

		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: 'delete',
				entityType: 'platform_connection',
				entityId: id,
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log platform_connection delete:', err));

		return { success: true, disconnectedPlatform: conn.platform };
	},

	connectApiKey: async (event) => {
		const user = requireAuth(event);

		if (!['owner', 'admin'].includes(user.role)) {
			return fail(403, { error: 'Only owners and admins can add connections.' });
		}

		// Rate limit: 10 connection attempts per account per hour
		const rl = await checkRateLimit({
			key: `connections:create:${user.accountId}`,
			limit: 10,
			windowSecs: 3600
		});
		if (!rl.allowed) {
			return fail(429, { error: 'Too many connection attempts. Try again later.' });
		}

		const formData = await event.request.formData();
		const parsed = ConnectApiKeySchema.safeParse({
			platform: formData.get('platform'),
			apiKey: formData.get('apiKey'),
			apiSecret: formData.get('apiSecret') || undefined
		});

		if (!parsed.success) {
			const firstError = Object.values(parsed.error.flatten().fieldErrors).flat()[0];
			return fail(400, { error: firstError ?? 'Invalid input.' });
		}

		const { platform, apiKey, apiSecret } = parsed.data;

		// Check if connection already exists for this platform
		const [existing] = await db
			.select({ id: platformConnections.id })
			.from(platformConnections)
			.where(
				and(
					eq(platformConnections.accountId, user.accountId),
					eq(platformConnections.platform, platform as ApiKeyPlatform)
				)
			)
			.limit(1);

		const apiKeyEncrypted = await encryptToken(apiKey);
		const apiSecretEncrypted = apiSecret ? await encryptToken(apiSecret) : null;

		if (existing) {
			// Update existing connection
			await db
				.update(platformConnections)
				.set({
					apiKeyEncrypted,
					apiSecretEncrypted,
					status: 'active',
					lastErrorAt: null,
					lastErrorMessage: null,
					updatedAt: new Date()
				})
				.where(eq(platformConnections.id, existing.id));
		} else {
			await db.insert(platformConnections).values({
				accountId: user.accountId,
				platform: platform as ApiKeyPlatform,
				status: 'active',
				apiKeyEncrypted,
				apiSecretEncrypted
			});
		}

		db.insert(auditLogs)
			.values({
				accountId: user.accountId,
				userId: user.id,
				action: existing ? 'update' : 'create',
				entityType: 'platform_connection',
				entityId: existing?.id ?? 'new',
				ipAddress: event.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
				userAgent: event.request.headers.get('user-agent') ?? null
			})
			.catch((err) => console.error('[audit] Failed to log platform_connection upsert:', err));

		return { success: true, connectedPlatform: platform };
	}
};
