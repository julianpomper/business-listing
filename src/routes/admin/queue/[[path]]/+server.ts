/**
 * Admin queue dashboard — bull-board UI.
 * Mounted at /admin/queue and /admin/queue/* (catch-all).
 *
 * Access is restricted to authenticated users with owner or admin role.
 *
 * The bull-board SvelteKit adapter (getBullBoardAdapter) handles:
 *  - HTML entry point (SPA shell)
 *  - Static assets (JS/CSS from @bull-board/ui)
 *  - API routes (queue management, job retry, etc.)
 */

import type { RequestEvent } from '@sveltejs/kit';
import { getBullBoardAdapter } from '$lib/server/queue/bull-board.js';
import { requireRole } from '$lib/server/api/auth.js';

export async function GET(event: RequestEvent) {
	requireRole(event, 'owner', 'admin');
	return handleBoard(event);
}

export async function POST(event: RequestEvent) {
	requireRole(event, 'owner', 'admin');
	return handleBoard(event);
}

export async function PUT(event: RequestEvent) {
	requireRole(event, 'owner', 'admin');
	return handleBoard(event);
}

export async function PATCH(event: RequestEvent) {
	requireRole(event, 'owner', 'admin');
	return handleBoard(event);
}

export async function DELETE(event: RequestEvent) {
	requireRole(event, 'owner', 'admin');
	return handleBoard(event);
}

function handleBoard(event: RequestEvent): Promise<Response> {
	const adapter = getBullBoardAdapter();
	// event.params.path is the [[path]] catch-all (may be undefined for /admin/queue)
	const subPath = '/' + (event.params.path ?? '');
	return adapter.handleRequest(event.request, subPath);
}
