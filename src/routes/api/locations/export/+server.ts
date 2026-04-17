/**
 * GET /api/locations/export — download locations as a CSV file
 *
 * Query params:
 *   ids    — comma-separated location UUIDs to export (optional; omit for all)
 *   q      — search filter applied when ids is not set
 *   status — status filter applied when ids is not set
 *
 * Returns a CSV file with Content-Disposition: attachment.
 * Max 10 000 rows per export to avoid runaway memory usage.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { db } from '$lib/server/db.js';
import { locations } from '$lib/server/db/schema/index.js';
import { eq, and, ilike, inArray } from 'drizzle-orm';
import { requireAuth } from '$lib/server/api/auth.js';
import { parseQuery } from '$lib/server/api/validate.js';
import { internalError } from '$lib/server/api/errors.js';
import { ExportLocationsQuerySchema } from '$lib/server/api/schemas.js';

const MAX_EXPORT_ROWS = 10_000;

const CSV_COLUMNS = [
	'id',
	'name',
	'status',
	'streetAddress',
	'addressLine2',
	'city',
	'state',
	'postalCode',
	'countryCode',
	'latitude',
	'longitude',
	'phone',
	'website',
	'email',
	'description',
	'storeCode',
	'timezone',
	'isServiceAreaBusiness',
	'facebookUrl',
	'twitterUrl',
	'instagramUrl',
	'googlePlaceId',
	'lastSyncedAt',
	'createdAt',
	'updatedAt'
] as const;

function escapeCsvField(value: unknown): string {
	if (value === null || value === undefined) return '';
	let str = String(value);
	// Neutralize spreadsheet formula injection: prefix values that start with a
	// formula-trigger character so Excel/Sheets do not evaluate them as formulas.
	if (str.length > 0 && ['=', '+', '-', '@', '\t', '\r'].includes(str[0])) {
		str = '\t' + str;
	}
	// Wrap in quotes if the value contains a comma, newline, or double-quote
	if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
		return `"${str.replace(/"/g, '""')}"`;
	}
	return str;
}

function rowsToCsv(rows: Record<string, unknown>[]): string {
	const header = CSV_COLUMNS.join(',');
	const lines = rows.map((row) =>
		CSV_COLUMNS.map((col) => escapeCsvField(row[col])).join(',')
	);
	return [header, ...lines].join('\r\n');
}

export async function GET(event: RequestEvent) {
	const user = requireAuth(event);
	const query = parseQuery(event.url, ExportLocationsQuerySchema);

	try {
		let rows;

		if (query.ids) {
			// Explicit selection: parse comma-separated UUIDs, cap at 100
			const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
			const idList = query.ids
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean)
				.slice(0, 100);

			const invalidIds = idList.filter((id) => !UUID_RE.test(id));
			if (invalidIds.length > 0) {
				return json({ error: 'Invalid id format — all ids must be UUIDs' }, { status: 400 });
			}

			if (idList.length === 0) {
				rows = [];
			} else {
				rows = await db
					.select()
					.from(locations)
					.where(
						and(
							eq(locations.accountId, user.accountId),
							inArray(locations.id, idList)
						)
					)
					.limit(MAX_EXPORT_ROWS);
			}
		} else {
			// Filter-based export (all matching locations)
			const conditions = [eq(locations.accountId, user.accountId)];
			if (query.status) conditions.push(eq(locations.status, query.status));
			if (query.q) conditions.push(ilike(locations.name, `%${query.q}%`));

			rows = await db
				.select()
				.from(locations)
				.where(and(...conditions))
				.limit(MAX_EXPORT_ROWS);
		}

		const csv = rowsToCsv(rows as Record<string, unknown>[]);
		const filename = `locations-${new Date().toISOString().slice(0, 10)}.csv`;

		return new Response(csv, {
			status: 200,
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Cache-Control': 'no-store'
			}
		});
	} catch (err) {
		console.error('[GET /api/locations/export]', err);
		throw internalError();
	}
}
