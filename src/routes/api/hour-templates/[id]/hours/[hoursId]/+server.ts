/**
 * PUT    /api/hour-templates/[id]/hours/[hoursId] — update a template hour entry
 * DELETE /api/hour-templates/[id]/hours/[hoursId] — remove a template hour entry
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { hourTemplates, templateHours } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { UpdateTemplateHoursSchema } from '$lib/server/api/schemas.js';

async function getOwnedEntry(accountId: string, templateId: string, hoursId: string) {
	// Join via template to verify ownership
	const [template] = await db
		.select()
		.from(hourTemplates)
		.where(and(eq(hourTemplates.id, templateId), eq(hourTemplates.accountId, accountId)))
		.limit(1);
	if (!template) return null;

	const [entry] = await db
		.select()
		.from(templateHours)
		.where(and(eq(templateHours.id, hoursId), eq(templateHours.templateId, templateId)))
		.limit(1);
	return entry ?? null;
}

export async function PUT(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id, hoursId } = event.params as { id: string; hoursId: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, UpdateTemplateHoursSchema);

	try {
		const entry = await getOwnedEntry(user.accountId, id, hoursId);
		if (!entry) throw notFound('Template hour entry');

		const [updated] = await db
			.update(templateHours)
			.set({ ...body, updatedAt: new Date() })
			.where(and(eq(templateHours.id, hoursId), eq(templateHours.templateId, id)))
			.returning();

		// Touch template updatedAt
		await db
			.update(hourTemplates)
			.set({ updatedAt: new Date() })
			.where(eq(hourTemplates.id, id));

		return json({ data: updated });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[PUT /api/hour-templates/[id]/hours/[hoursId]]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id, hoursId } = event.params as { id: string; hoursId: string };

	if (user.role === 'viewer') throw forbidden();

	try {
		const entry = await getOwnedEntry(user.accountId, id, hoursId);
		if (!entry) throw notFound('Template hour entry');

		await db
			.delete(templateHours)
			.where(and(eq(templateHours.id, hoursId), eq(templateHours.templateId, id)));

		// Touch template updatedAt
		await db
			.update(hourTemplates)
			.set({ updatedAt: new Date() })
			.where(eq(hourTemplates.id, id));

		return new Response(null, { status: 204 });
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[DELETE /api/hour-templates/[id]/hours/[hoursId]]', err);
		throw internalError();
	}
}
