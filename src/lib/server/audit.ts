/**
 * Shared audit log helper.
 *
 * Provides a single entry point for writing audit log entries throughout the
 * application. Failures are non-fatal: they are logged to stderr but never
 * propagate to the caller so that a broken audit sink cannot break a user
 * operation.
 */
import { db } from '$lib/server/db.js';
import { auditLogs } from '$lib/server/db/schema/index.js';
import type { NewAuditLog } from '$lib/server/db/schema/audit_logs.js';

export type AuditParams = Omit<NewAuditLog, 'id' | 'createdAt'>;

/**
 * Write a single audit log entry. Fire-and-forget — errors are swallowed.
 */
export function writeAuditLog(params: AuditParams): void {
	db.insert(auditLogs)
		.values(params)
		.catch((err) => console.error('[audit] Failed to write audit log:', err));
}

/**
 * Convenience: write an audit log entry and await it.
 * Use when you need to ensure the entry lands before responding to the caller.
 */
export async function writeAuditLogAsync(params: AuditParams): Promise<void> {
	try {
		await db.insert(auditLogs).values(params);
	} catch (err) {
		console.error('[audit] Failed to write audit log:', err);
	}
}

/**
 * Extract request context (IP + user-agent) from a fetch Request object.
 */
export function requestContext(request: Request) {
	return {
		ipAddress:
			request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
			request.headers.get('x-real-ip') ??
			null,
		userAgent: request.headers.get('user-agent') ?? null
	};
}
