/**
 * GET  /api/labels — list all labels for the authenticated account
 * POST /api/labels — create a new label
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locationLabels } from '$lib/server/db/schema/index.js';
import { eq, asc, count } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { internalError, conflict, forbidden } from '$lib/server/api/errors.js';
import { CreateLabelSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);

	try {
		const rows = await db
			.select()
			.from(locationLabels)
			.where(eq(locationLabels.accountId, user.accountId))
			.orderBy(asc(locationLabels.name));

		return json({ data: rows });
	} catch (err) {
		console.error('[GET /api/labels]', err);
		throw internalError();
	}
}

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, CreateLabelSchema);

	try {
		const [label] = await db
			.insert(locationLabels)
			.values({ ...body, accountId: user.accountId })
			.returning();

		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'create',
			entityType: 'label',
			entityId: label.id,
			after: JSON.stringify(label),
			...requestContext(event.request)
		});

		return json({ data: label }, { status: 201 });
	} catch (err: unknown) {
		// Unique constraint violation (duplicate name for account)
		if (err instanceof Error && err.message.includes('uq_location_labels_account_name')) {
			throw conflict('A label with this name already exists');
		}
		console.error('[POST /api/labels]', err);
		throw internalError();
	}
}
