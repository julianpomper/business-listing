/**
 * GET  /api/hour-templates — list all templates for the authenticated account
 * POST /api/hour-templates — create a new template
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { hourTemplates } from '$lib/server/db/schema/index.js';
import { eq, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { CreateHourTemplateSchema } from '$lib/server/api/schemas.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const rows = await db
			.select()
			.from(hourTemplates)
			.where(eq(hourTemplates.accountId, user.accountId))
			.orderBy(asc(hourTemplates.name));

		return json({ data: rows });
	} catch (err) {
		console.error('[GET /api/hour-templates]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const body = await parseBody(event.request, CreateHourTemplateSchema);

	try {
		const [template] = await db
			.insert(hourTemplates)
			.values({ ...body, accountId: user.accountId })
			.returning();

		return json({ data: template }, { status: 201 });
	} catch (err) {
		console.error('[POST /api/hour-templates]', err);
		throw internalError();
	}
}
