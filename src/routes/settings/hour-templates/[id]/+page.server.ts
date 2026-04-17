import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { hourTemplates, templateHours } from '$lib/server/db/schema/index.js';
import { eq, and, asc } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);
	const { id } = event.params;

	const [template] = await db
		.select()
		.from(hourTemplates)
		.where(and(eq(hourTemplates.id, id), eq(hourTemplates.accountId, user.accountId)))
		.limit(1);

	if (!template) throw error(404, 'Hour template not found');

	const hours = await db
		.select()
		.from(templateHours)
		.where(eq(templateHours.templateId, id))
		.orderBy(asc(templateHours.type), asc(templateHours.sortOrder), asc(templateHours.dayOfWeek));

	return { template, hours };
};
