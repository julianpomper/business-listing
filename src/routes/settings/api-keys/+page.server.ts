import type { PageServerLoad, Actions } from './$types.js';
import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { apiKeys } from '$lib/server/db/schema/index.js';
import { eq, and, isNull, desc } from 'drizzle-orm';
import { requireAuth } from '$lib/server/auth/guards.js';
import { generateApiKey } from '$lib/server/api-keys.js';
import { CreateApiKeySchema } from '$lib/server/api/schemas.js';

export const load: PageServerLoad = async (event) => {
	const user = requireAuth(event);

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

	return {
		keys: rows.map((r) => ({
			...r,
			scopes: JSON.parse(r.scopes) as string[]
		}))
	};
};

export const actions: Actions = {
	create: async (event) => {
		const user = requireAuth(event);
		const formData = await event.request.formData();

		const name = formData.get('name') as string;
		const expiresAt = formData.get('expiresAt') as string | null;

		const parsed = CreateApiKeySchema.safeParse({
			name,
			expiresAt: expiresAt || undefined
		});

		if (!parsed.success) {
			return fail(400, { error: parsed.error.flatten().fieldErrors.name?.[0] ?? 'Invalid input' });
		}

		const { key, hash, prefix } = generateApiKey();

		await db.insert(apiKeys).values({
			accountId: user.accountId,
			name: parsed.data.name,
			keyHash: hash,
			keyPrefix: prefix,
			scopes: JSON.stringify(parsed.data.scopes),
			expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null
		});

		// Return the full key once so the page can show it in a modal
		return { success: true, createdKey: key, createdName: parsed.data.name };
	},

	revoke: async (event) => {
		const user = requireAuth(event);
		const formData = await event.request.formData();
		const id = formData.get('id') as string;

		if (!id) {
			return fail(400, { error: 'Missing key id' });
		}

		await db
			.update(apiKeys)
			.set({ revokedAt: new Date(), updatedAt: new Date() })
			.where(and(eq(apiKeys.id, id), eq(apiKeys.accountId, user.accountId), isNull(apiKeys.revokedAt)));

		return { success: true };
	}
};
