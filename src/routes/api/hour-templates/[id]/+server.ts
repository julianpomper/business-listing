/**
 * GET    /api/hour-templates/[id] — get template with its hours
 * PATCH  /api/hour-templates/[id] — update template name/description
 * DELETE /api/hour-templates/[id] — delete template and all its hours
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { hourTemplates, templateHours } from '$lib/server/db/schema/index.js';
import { eq, and, asc } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { UpdateHourTemplateSchema } from '$lib/server/api/schemas.js';

async function getOwnedTemplate(accountId: string, id: string) {
	const [template] = await db
		.select()
		.from(hourTemplates)
		.where(and(eq(hourTemplates.id, id), eq(hourTemplates.accountId, accountId)))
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

		return json({ data: { ...template, hours } });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[GET /api/hour-templates/[id]]', err);
		throw internalError();
	}
}

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, UpdateHourTemplateSchema);

	try {
		const existing = await getOwnedTemplate(user.accountId, id);
		if (!existing) throw notFound('Hour template');

		const [updated] = await db
			.update(hourTemplates)
			.set({ ...body, updatedAt: new Date() })
			.where(and(eq(hourTemplates.id, id), eq(hourTemplates.accountId, user.accountId)))
			.returning();

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PATCH /api/hour-templates/[id]]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id } = event.params as { id: string };

	if (user.role === 'viewer') throw forbidden();

	try {
		const existing = await getOwnedTemplate(user.accountId, id);
		if (!existing) throw notFound('Hour template');

		await db
			.delete(hourTemplates)
			.where(and(eq(hourTemplates.id, id), eq(hourTemplates.accountId, user.accountId)));

		return new Response(null, { status: 204 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/hour-templates/[id]]', err);
		throw internalError();
	}
}
