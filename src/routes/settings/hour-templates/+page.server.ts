import { requireAuth } from '$lib/server/auth/guards.js';
import { db } from '$lib/server/db.js';
import { hourTemplates, templateHours } from '$lib/server/db/schema/index.js';
import { eq, asc, count } from 'drizzle-orm';
import type { ServerLoadEvent } from '@sveltejs/kit';

export const load = async (event: ServerLoadEvent) => {
	const user = requireAuth(event);

	const templates = await db
		.select()
		.from(hourTemplates)
		.where(eq(hourTemplates.accountId, user.accountId))
		.orderBy(asc(hourTemplates.name));

	// Attach entry counts
	const counts = await db
		.select({ templateId: templateHours.templateId, total: count() })
		.from(templateHours)
		.groupBy(templateHours.templateId);

	const countMap = Object.fromEntries(counts.map((c) => [c.templateId, Number(c.total)]));

	return {
		templates: templates.map((t) => ({ ...t, entryCount: countMap[t.id] ?? 0 }))
	};
};
