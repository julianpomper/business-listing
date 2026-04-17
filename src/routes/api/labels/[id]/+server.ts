/**
 * PATCH  /api/labels/:id — rename or re-color a label
 * DELETE /api/labels/:id — delete a label (cascades assignments)
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locationLabels } from '$lib/server/db/schema/index.js';
import { eq, and } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, conflict, forbidden, internalError } from '$lib/server/api/errors.js';
import { UpdateLabelSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

export async function PATCH(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const labelId = event.params.id!;
	const body = await parseBody(event.request, UpdateLabelSchema);

	try {
		const [updated] = await db
			.update(locationLabels)
			.set({ ...body, updatedAt: new Date() })
			.where(and(eq(locationLabels.id, labelId), eq(locationLabels.accountId, user.accountId)))
			.returning();

		if (!updated) throw notFound('Label');

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'update',
			entityType: 'label',
			entityId: updated.id,
			after: JSON.stringify(updated),
			...requestContext(event.request)
		});

		return json({ data: updated });
	} catch (err: unknown) {
		if (err instanceof Error && err.message.includes('uq_location_labels_account_name')) {
			throw conflict('A label with this name already exists');
		}
		// Re-throw SvelteKit HTTP errors (notFound, conflict, etc.)
		if (err && typeof err === 'object' && 'status' in err) throw err;
		console.error('[PATCH /api/labels/:id]', err);
		throw internalError();
	}
}

export async function DELETE(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const labelId = event.params.id!;

	try {
		const [deleted] = await db
			.delete(locationLabels)
			.where(and(eq(locationLabels.id, labelId), eq(locationLabels.accountId, user.accountId)))
			.returning({ id: locationLabels.id });

		if (!deleted) throw notFound('Label');

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'delete',
			entityType: 'label',
			entityId: deleted.id,
			...requestContext(event.request)
		});

		return json({ data: { id: deleted.id } });
	} catch (err: unknown) {
		if (err && typeof err === 'object' && 'status' in err) throw err;
		console.error('[DELETE /api/labels/:id]', err);
		throw internalError();
	}
}
