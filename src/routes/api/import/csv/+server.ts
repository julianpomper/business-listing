/**
 * POST /api/import/csv
 *
 * Accept a CSV file upload (multipart/form-data, field "file"),
 * parse it server-side, and return a preview of the rows with
 * column mapping and validation errors.
 *
 * Does NOT write any locations — the caller must POST to
 * /api/import/csv/confirm to commit the import.
 */

import { json } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { requireAuth } from '$lib/server/api/auth.js';
import { badRequest, internalError } from '$lib/server/api/errors.js';
import { parseCsv } from '$lib/server/import/csv-parser.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_PREVIEW_ROWS = 100; // number of rows to include in preview payload

export async function POST(event: RequestEvent) {
	requireAuth(event);

	const contentType = event.request.headers.get('content-type') ?? '';
	if (!contentType.includes('multipart/form-data')) {
		throw badRequest('Expected multipart/form-data');
	}

	let formData: FormData;
	try {
		formData = await event.request.formData();
	} catch {
		throw badRequest('Failed to parse form data');
	}

	const file = formData.get('file');
	if (!file || !(file instanceof File)) {
		throw badRequest('Missing "file" field');
	}

	if (!file.name.toLowerCase().endsWith('.csv')) {
		throw badRequest('File must be a .csv');
	}

	if (file.size > MAX_FILE_SIZE) {
		throw badRequest(`File too large (max ${MAX_FILE_SIZE / 1024 / 1024} MB)`);
	}

	let csvText: string;
	try {
		csvText = await file.text();
	} catch {
		throw internalError();
	}

	try {
		const result = parseCsv(csvText);

		// Return a trimmed preview for the response payload; full data is in the confirm step
		const preview = {
			headers: result.headers,
			columnMapping: result.columnMapping,
			totalRows: result.totalRows,
			validRows: result.validRows,
			invalidRows: result.invalidRows,
			// Include first N rows for the preview table
			rows: result.rows.slice(0, MAX_PREVIEW_ROWS).map((r) => ({
				rowNumber: r.rowNumber,
				data: r.data,
				errors: r.errors,
				invalid: r.invalid
			})),
			// Pass back the raw CSV text so the confirm step doesn't need another upload
			csvText
		};

		return json({ data: preview });
	} catch (err) {
		console.error('[POST /api/import/csv]', err);
		throw internalError();
	}
}
