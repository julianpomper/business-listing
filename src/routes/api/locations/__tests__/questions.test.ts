/**
 * Integration tests for Q&A API endpoints:
 *   GET  /api/locations/[id]/questions         (list from DB)
 *   POST /api/locations/[id]/questions         (sync from Google)
 *   GET  /api/locations/[id]/questions/[qId]/answers?suggested=true
 *   POST /api/locations/[id]/questions/[qId]/answers (post answer)
 *   PATCH /api/locations/[id]/questions/[qId]/answers (update answer)
 *   DELETE /api/locations/[id]/questions/[qId]/answers (delete answer)
 *
 * DB, adapters, and crypto are fully mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import type { AuthUser } from '$lib/types/auth.js';

// ── DB mock ────────────────────────────────────────────────────────────────────

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock('$lib/server/db.js', () => ({
	db: {
		select: mockSelect,
		insert: mockInsert,
		update: mockUpdate,
		delete: mockDelete
	}
}));

vi.mock('$lib/server/db/schema/index.js', () => ({
	locations: { id: 'loc_id', accountId: 'loc_accountId', name: 'loc_name', phone: 'loc_phone', website: 'loc_website', streetAddress: 'loc_street', city: 'loc_city', state: 'loc_state', postalCode: 'loc_postal' },
	platformListings: { locationId: 'pl_locationId', platform: 'pl_platform', externalId: 'pl_externalId' },
	platformConnections: { accountId: 'pc_accountId', platform: 'pc_platform', status: 'pc_status', accessTokenEncrypted: 'pc_token' },
	googleQuestions: {
		id: 'gq_id',
		locationId: 'gq_locationId',
		externalId: 'gq_externalId',
		authorName: 'gq_authorName',
		authorPhotoUrl: 'gq_authorPhotoUrl',
		authorType: 'gq_authorType',
		upvoteCount: 'gq_upvoteCount',
		text: 'gq_text',
		totalAnswerCount: 'gq_totalAnswerCount',
		hasOwnerAnswer: 'gq_hasOwnerAnswer',
		questionCreatedAt: 'gq_questionCreatedAt',
		questionUpdatedAt: 'gq_questionUpdatedAt',
		syncedAt: 'gq_syncedAt'
	},
	googleAnswers: {
		id: 'ga_id',
		questionId: 'ga_questionId',
		externalId: 'ga_externalId',
		authorType: 'ga_authorType',
		upvoteCount: 'ga_upvoteCount',
		text: 'ga_text',
		isOwnerAnswer: 'ga_isOwnerAnswer',
		authoredByUserId: 'ga_authoredByUserId'
	}
}));

vi.mock('$lib/server/api/auth.js', () => ({
	requireAuth: vi.fn()
}));

vi.mock('$lib/server/api/errors.js', () => ({
	notFound: (msg: string) => new Response(JSON.stringify({ error: `${msg} not found` }), { status: 404 }),
	internalError: () => new Response(JSON.stringify({ error: 'Internal error' }), { status: 500 }),
	forbidden: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
	badRequest: (msg: string) => new Response(JSON.stringify({ error: msg }), { status: 400 }),
	tooManyRequests: (msg: string) => new Response(JSON.stringify({ error: msg }), { status: 429 })
}));

vi.mock('$lib/server/api/rateLimiter.js', () => ({
	checkRateLimit: vi.fn().mockResolvedValue({ allowed: true })
}));

vi.mock('$lib/server/api/validate.js', () => ({
	parseQuery: vi.fn().mockReturnValue({
		page: 1,
		pageSize: 20,
		unanswered: false,
		sort: 'newest'
	})
}));

vi.mock('$lib/server/adapters/google/index.js', () => ({
	getGoogleAdapter: vi.fn().mockReturnValue({
		fetchQuestions: vi.fn().mockResolvedValue([]),
		answerQuestion: vi.fn().mockResolvedValue({ success: true, externalId: 'ext-answer-id' }),
		updateAnswer: vi.fn().mockResolvedValue({ success: true }),
		deleteAnswer: vi.fn().mockResolvedValue({ success: true })
	})
}));

vi.mock('$lib/server/crypto.js', () => ({
	decryptToken: vi.fn().mockResolvedValue('mock-access-token')
}));

vi.mock('drizzle-orm', async (importOriginal) => {
	const actual = await importOriginal<typeof import('drizzle-orm')>();
	return {
		...actual,
		eq: vi.fn((_col, _val) => ({ type: 'eq' })),
		and: vi.fn((...args) => ({ type: 'and', args })),
		desc: vi.fn((col) => ({ type: 'desc', col })),
		asc: vi.fn((col) => ({ type: 'asc', col })),
		count: vi.fn(() => 'count(*)'),
		inArray: vi.fn((_col, _vals) => ({ type: 'inArray' }))
	};
});

// ── Helpers ───────────────────────────────────────────────────────────────────

const { requireAuth } = await import('$lib/server/api/auth.js');

function buildChain(returnValues: unknown[]) {
	let index = 0;
	const chain = {
		from: vi.fn().mockReturnThis(),
		innerJoin: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		orderBy: vi.fn().mockReturnThis(),
		limit: vi.fn().mockReturnThis(),
		offset: vi.fn().mockReturnThis(),
		groupBy: vi.fn().mockImplementation(() => {
			return Promise.resolve(returnValues[index++] ?? []);
		}),
		then: (res: (v: unknown) => unknown) => {
			const val = returnValues[index++] ?? [];
			return Promise.resolve(val).then(res);
		}
	};
	return chain;
}

function buildInsertChain(returnValue: unknown) {
	return {
		values: vi.fn().mockReturnThis(),
		onConflictDoUpdate: vi.fn().mockReturnThis(),
		returning: vi.fn().mockResolvedValue(returnValue)
	};
}

function buildUpdateChain(returnValue: unknown) {
	return {
		set: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		returning: vi.fn().mockResolvedValue(returnValue)
	};
}

function buildDeleteChain() {
	return {
		where: vi.fn().mockResolvedValue(undefined)
	};
}

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
	return {
		id: 'user-uuid',
		accountId: 'account-uuid',
		email: 'test@example.com',
		role: 'admin',
		keycloakId: 'kc-uuid',
		...overrides
	} as AuthUser;
}

function makeEvent(params: Record<string, string>, url: string, body?: unknown): RequestEvent {
	return {
		params,
		url: new URL(`http://localhost${url}`),
		request: {
			json: vi.fn().mockResolvedValue(body ?? {}),
			headers: new Headers()
		},
		locals: {}
	} as unknown as RequestEvent;
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('GET /api/locations/[id]/questions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 404 when location does not belong to account', async () => {
		// Location query returns empty (not found)
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([])
		});

		const { GET } = await import('../[id]/questions/+server.js');
		const event = makeEvent({ id: 'loc-uuid' }, '/api/locations/loc-uuid/questions');

		const res = await GET(event).catch((r) => r);
		expect(res.status).toBe(404);
	});

	it('returns paginated questions list', async () => {
		const mockLocation = { id: 'loc-uuid' };
		const mockQuestion = {
			id: 'q-uuid',
			locationId: 'loc-uuid',
			externalId: 'accounts/1/locations/2/questions/3',
			authorName: 'Jane',
			authorType: 'REGULAR_USER',
			upvoteCount: 2,
			text: 'What are your hours?',
			totalAnswerCount: 1,
			hasOwnerAnswer: true,
			questionCreatedAt: new Date('2026-01-10'),
			questionUpdatedAt: null,
			syncedAt: new Date()
		};

		// First select: location lookup
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([mockLocation])
			})
			// Second select: questions list
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				orderBy: vi.fn().mockReturnThis(),
				limit: vi.fn().mockReturnThis(),
				offset: vi.fn().mockResolvedValue([mockQuestion])
			})
			// Third select: count
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockResolvedValue([{ total: 1 }])
			})
			// Fourth select: answers
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockResolvedValue([])
			});

		const { GET } = await import('../[id]/questions/+server.js');
		const event = makeEvent({ id: 'loc-uuid' }, '/api/locations/loc-uuid/questions');

		const res = await GET(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.meta.total).toBe(1);
	});
});

describe('POST /api/locations/[id]/questions (sync)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 403 for viewer role', async () => {
		vi.mocked(requireAuth).mockReturnValue(makeUser({ role: 'viewer' }));

		const { POST } = await import('../[id]/questions/+server.js');
		const event = makeEvent({ id: 'loc-uuid' }, '/api/locations/loc-uuid/questions');

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(403);
	});

	it('returns 422 when no Google listing exists', async () => {
		// Location found
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }])
			})
			// No listing found
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([])
			});

		const { POST } = await import('../[id]/questions/+server.js');
		const event = makeEvent({ id: 'loc-uuid' }, '/api/locations/loc-uuid/questions');

		const res = await POST(event);
		expect(res.status).toBe(422);
	});
});

describe('POST /api/locations/[id]/questions/[qId]/answers', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 403 for viewer role', async () => {
		vi.mocked(requireAuth).mockReturnValue(makeUser({ role: 'viewer' }));

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Our answer.' }
		);

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(403);
	});

	it('returns 400 when text is missing', async () => {
		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{} // no text
		);

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(400);
	});

	it('returns 400 when owner answer already exists', async () => {
		// Location found
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }])
			})
			// Question with hasOwnerAnswer = true
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{
					id: 'q-uuid',
					externalId: 'accounts/1/questions/q1',
					hasOwnerAnswer: true
				}])
			});

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Another answer.' }
		);

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(400);
	});
});

describe('DELETE /api/locations/[id]/questions/[qId]/answers', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 400 when no owner answer exists', async () => {
		// Location found
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }])
			})
			// Question found
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{
					id: 'q-uuid',
					externalId: 'accounts/1/questions/q1',
					hasOwnerAnswer: false
				}])
			})
			// No owner answer
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([])
			});

		const { DELETE } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers'
		);

		const res = await DELETE(event).catch((r) => r);
		expect(res.status).toBe(400);
	});
});
