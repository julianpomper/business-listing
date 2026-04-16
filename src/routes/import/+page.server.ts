import type { PageServerLoad } from './$types.js';
import { redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { platformConnections, importJobs } from '$lib/server/db/schema/index.js';
import { eq, and, desc } from 'drizzle-orm';

export const load: PageServerLoad = async (event) => {
	const user = event.locals.user;
	if (!user) throw redirect(302, '/login');

	// Load active platform connections (for the pull tab)
	const connections = await db
		.select({
			id: platformConnections.id,
			platform: platformConnections.platform,
			externalAccountName: platformConnections.externalAccountName,
			status: platformConnections.status
		})
		.from(platformConnections)
		.where(
			and(
				eq(platformConnections.accountId, user.accountId),
				eq(platformConnections.status, 'active')
			)
		);

	// Load recent import history
	const recentImports = await db
		.select()
		.from(importJobs)
		.where(eq(importJobs.accountId, user.accountId))
		.orderBy(desc(importJobs.createdAt))
		.limit(20);

	return {
		connections,
		recentImports: recentImports.map((job) => ({
			...job,
			errors: job.errors ? JSON.parse(job.errors) : []
		}))
	};
};
