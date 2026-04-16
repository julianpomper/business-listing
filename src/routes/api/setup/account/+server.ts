/**
 * POST /api/setup/account
 *
 * Creates the initial organization account and owner user in the database.
 *
 * Body: { orgName, adminEmail, adminName?, keycloakUserId }
 *
 * A module-level mutex prevents concurrent setup requests from creating
 * duplicate accounts (TOCTOU race condition fix).
 */

import { json, error } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { isSetupComplete, createInitialAccount } from '$lib/server/setup.js';

const AccountSchema = z.object({
	orgName: z.string().trim().min(1).max(200),
	adminEmail: z.string().trim().email().max(254),
	adminName: z.string().trim().max(200).optional(),
	keycloakUserId: z.string().trim().uuid()
});

/**
 * Module-level mutex for the setup account endpoint.
 *
 * Pattern: each request saves the current lock promise as its "previous holder"
 * and replaces the module-level lock with its OWN promise. It then awaits the
 * previous holder before doing any work, releasing its own lock in finally.
 *
 * This prevents TOCTOU races where two concurrent requests both pass the
 * isSetupComplete() check and attempt to create duplicate accounts.
 */
let setupLock: Promise<void> = Promise.resolve();

export const POST = async (event: RequestEvent) => {
	if (await isSetupComplete()) {
		throw error(403, 'Setup already complete');
	}

	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		throw error(400, 'Invalid JSON body');
	}

	const parsed = AccountSchema.safeParse(body);
	if (!parsed.success) {
		throw error(400, JSON.stringify({ error: 'Validation failed', details: parsed.error.flatten() }));
	}

	const { orgName, adminEmail, adminName, keycloakUserId } = parsed.data;

	// Acquire the setup lock — queue behind any concurrent in-flight setup request.
	// Save the previous promise as "wait for previous holder", then replace the
	// module-level lock with our own promise so the next request waits for us.
	const prevLock = setupLock;
	let releaseLock!: () => void;
	setupLock = new Promise<void>((resolve) => { releaseLock = resolve; });
	await prevLock;

	try {
		// Re-check inside the lock: another request may have completed setup
		// while we were waiting in the queue
		if (await isSetupComplete()) {
			throw error(403, 'Setup already complete');
		}

		const result = await createInitialAccount(
			orgName,
			adminEmail,
			adminName ?? '',
			keycloakUserId
		);

		return json(result);
	} finally {
		releaseLock();
	}
};
