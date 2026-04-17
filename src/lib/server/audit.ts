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
 *
 * TRUSTED-PROXY REQUIREMENT: `x-forwarded-for` and `x-real-ip` are read
 * verbatim. In production these headers must only be set by a trusted reverse
 * proxy (e.g. nginx, Caddy, or a cloud load balancer). If the application is
 * directly internet-facing without a proxy, clients can spoof these headers
 * and inject arbitrary IP values into the audit log. Configure your proxy to
 * overwrite (not append) these headers before forwarding requests to this
 * service.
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
