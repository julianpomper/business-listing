/**
 * GET  /api/hour-templates/[id]/hours — list all hour entries for a template
 * POST /api/hour-templates/[id]/hours — add a new hour entry to a template
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { hourTemplates, templateHours } from '$lib/server/db/schema/index.js';
import { eq, and, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { CreateTemplateHoursSchema } from '$lib/server/api/schemas.js';

async function getOwnedTemplate(accountId: string, templateId: string) {
	const [template] = await db
		.select()
		.from(hourTemplates)
		.where(and(eq(hourTemplates.id, templateId), eq(hourTemplates.accountId, accountId)))
		.limit(1);
	return template ?? null;
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const { id } = event.params as { id: string };

	try {
		const template = await getOwnedTemplate(user.accountId, id);
		if (!template) throw notFound('Hour template');

		const hours = await db
			.select()
			.from(templateHours)
			.where(eq(templateHours.templateId, id))
			.orderBy(asc(templateHours.type), asc(templateHours.sortOrder), asc(templateHours.dayOfWeek));

		return json({ data: hours });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/hour-templates/[id]/hours]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, CreateTemplateHoursSchema);

	try {
		const template = await getOwnedTemplate(user.accountId, id);
		if (!template) throw notFound('Hour template');

		const [entry] = await db
			.insert(templateHours)
			.values({ ...body, templateId: id })
			.returning();

		// Touch template updatedAt
		await db
			.update(hourTemplates)
			.set({ updatedAt: new Date() })
			.where(eq(hourTemplates.id, id));

		return json({ data: entry }, { status: 201 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/hour-templates/[id]/hours]', err);
		throw internalError();
	}
}
