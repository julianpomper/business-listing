/**
 * POST /api/hour-templates/[id]/apply/[locationId]
 *
 * Applies a business hour template to a location.
 *
 * Modes:
 *   - replace (default): delete all existing hours of the same type(s) present in
 *     the template, then insert the template entries. A template that mixes types
 *     (e.g. regular + holiday) will replace ALL those types on the location.
 *   - merge: insert template entries without removing existing ones.
 *
 * Returns the resulting list of opening_hours for the location.
 */
import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import {
	locations,
	hourTemplates,
	templateHours,
	openingHours
} from '$lib/server/db/schema/index.js';
import { eq, and, inArray } from 'drizzle-orm';
import { requireAuth, requireApiKeyScope } from '$lib/server/api/auth.js';
import { parseBody } from '$lib/server/api/validate.js';
import { notFound, internalError, forbidden } from '$lib/server/api/errors.js';
import { ApplyTemplateSchema } from '$lib/server/api/schemas.js';
import { writeAuditLog, requestContext } from '$lib/server/audit.js';

export async function POST(event: RequestEvent) {
	const user = requireAuth(event);
	requireApiKeyScope(event, 'locations:write');
	const { id: templateId, locationId } = event.params as { id: string; locationId: string };

	if (user.role === 'viewer') throw forbidden();

	const body = await parseBody(event.request, ApplyTemplateSchema);
	const { mode } = body;

	try {
		// Verify template ownership
		const [template] = await db
			.select()
			.from(hourTemplates)
			.where(and(eq(hourTemplates.id, templateId), eq(hourTemplates.accountId, user.accountId)))
			.limit(1);
		if (!template) throw notFound('Hour template');

		// Verify location ownership
		const [location] = await db
			.select()
			.from(locations)
			.where(and(eq(locations.id, locationId), eq(locations.accountId, user.accountId)))
			.limit(1);
		if (!location) throw notFound('Location');

		// Fetch all template hour entries
		const entries = await db
			.select()
			.from(templateHours)
			.where(eq(templateHours.templateId, templateId));

		await db.transaction(async (tx) => {
			if (mode === 'replace' && entries.length > 0) {
				// Find which types are present in the template
				const typesInTemplate = [...new Set(entries.map((e) => e.type))];

				// Delete all existing hours of those types on the location
				await tx
					.delete(openingHours)
					.where(
						and(
							eq(openingHours.locationId, locationId),
							inArray(openingHours.type, typesInTemplate)
						)
					);
			}

			if (entries.length > 0) {
				// Insert template entries as location opening hours
				await tx.insert(openingHours).values(
					entries.map(({ templateId: _t, id: _id, createdAt: _c, updatedAt: _u, ...rest }) => ({
						...rest,
						locationId
					}))
				);
			}

			// Touch location updatedAt
			await tx
				.update(locations)
				.set({ updatedAt: new Date() })
				.where(eq(locations.id, locationId));
		});

		// Return updated hours list
		const updatedHours = await db
			.select()
			.from(openingHours)
			.where(eq(openingHours.locationId, locationId));

		const typesApplied = [...new Set(entries.map((e) => e.type))];
		writeAuditLog({
			accountId: user.accountId,
			userId: user.id,
			action: 'location_hours_template_applied',
			entityType: 'location',
			entityId: locationId,
			metadata: JSON.stringify({
				templateId,
				templateName: template.name,
				mode,
				appliedCount: entries.length,
				typesApplied
			}),
			...requestContext(event.request)
		});

		return json({
			data: updatedHours,
			meta: {
				templateId,
				templateName: template.name,
				locationId,
				mode,
				appliedCount: entries.length
			}
		});
	} catch (err) {
		if (err instanceof Response) throw err;
		console.error('[POST /api/hour-templates/[id]/apply/[locationId]]', err);
		throw internalError();
	}
}
