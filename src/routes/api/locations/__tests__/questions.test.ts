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
	},
	auditLogs: { id: 'al_id', accountId: 'al_accountId', userId: 'al_userId', action: 'al_action', entityType: 'al_entityType', entityId: 'al_entityId' }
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

	it('returns 500 when Google returns success but no externalId (L3 guard)', async () => {
		// Simulate Google returning success: true but no externalId (edge case).
		// Without this guard the route would store `local-${Date.now()}` which then
		// permanently breaks PATCH and DELETE (the adapter rejects non-GBP IDs).
		const { getGoogleAdapter } = await import('$lib/server/adapters/google/index.js');
		vi.mocked(getGoogleAdapter).mockReturnValueOnce({
			fetchQuestions: vi.fn(),
			answerQuestion: vi.fn().mockResolvedValue({ success: true, externalId: undefined }),
			updateAnswer: vi.fn(),
			deleteAnswer: vi.fn()
		} as ReturnType<typeof getGoogleAdapter>);

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'accounts/1/locations/2/questions/3', hasOwnerAnswer: false }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Our answer.' }
		);

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(500);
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

describe('PATCH /api/locations/[id]/questions/[qId]/answers', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 403 for viewer role', async () => {
		vi.mocked(requireAuth).mockReturnValue(makeUser({ role: 'viewer' }));

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Updated answer.' }
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(403);
	});

	it('returns 400 when text is missing', async () => {
		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{} // no text
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(400);
	});

	it('returns 400 when no existing owner answer found', async () => {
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
					locationId: 'loc-uuid',
					hasOwnerAnswer: false
				}])
			})
			// No owner answer
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([])
			});

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Updated answer.' }
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(400);
	});

	it('returns 404 when location not found', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([]) // location not found
		});

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'other-loc', questionId: 'q-uuid' },
			'/api/locations/other-loc/questions/q-uuid/answers',
			{ text: 'Updated answer.' }
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(404);
	});

	it('returns 429 when rate limit is exceeded', async () => {
		const { checkRateLimit } = await import('$lib/server/api/rateLimiter.js');
		vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date() });

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Updated answer.' }
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(429);
	});
});

describe('GET /api/locations/[id]/questions/[qId]/answers (suggested)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 404 when location not found', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([])
		});

		const { GET } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'no-loc', questionId: 'q-uuid' },
			'/api/locations/no-loc/questions/q-uuid/answers?suggested=true'
		);

		const res = await GET(event).catch((r) => r);
		expect(res.status).toBe(404);
	});

	it('returns suggested answer text when suggested=true', async () => {
		const mockLocation = {
			id: 'loc-uuid',
			accountId: 'account-uuid',
			name: 'Acme Cafe',
			phone: '+1-555-0100',
			website: 'https://acmecafe.example.com',
			streetAddress: '123 Main St',
			city: 'Portland',
			state: 'OR',
			postalCode: '97201'
		};

		const mockQuestion = {
			id: 'q-uuid',
			locationId: 'loc-uuid',
			text: 'What are your hours?',
			externalId: 'accounts/1/questions/q1',
			hasOwnerAnswer: false
		};

		mockSelect
			// Location lookup
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([mockLocation])
			})
			// Question lookup
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([mockQuestion])
			});

		const { GET } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers?suggested=true'
		);
		// Override URL to include suggested=true
		(event as unknown as { url: URL }).url = new URL(
			'http://localhost/api/locations/loc-uuid/questions/q-uuid/answers?suggested=true'
		);

		const res = await GET(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.suggested).not.toBeNull();
		expect(typeof body.data.suggested).toBe('string');
		expect(body.data.suggested).toContain('hours');
	});

	it('returns owner answers when suggested=false (default)', async () => {
		const mockLocation = { id: 'loc-uuid', accountId: 'account-uuid', name: 'Acme Cafe' };
		const mockQuestion = {
			id: 'q-uuid',
			locationId: 'loc-uuid',
			text: 'Do you have parking?',
			externalId: 'accounts/1/questions/q1',
			hasOwnerAnswer: true
		};
		const mockOwnerAnswer = {
			id: 'ans-1',
			questionId: 'q-uuid',
			text: 'Yes, free parking!',
			isOwnerAnswer: true,
			authorType: 'MERCHANT'
		};

		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([mockLocation])
			})
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([mockQuestion])
			})
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockResolvedValue([mockOwnerAnswer])
			});

		const { GET } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers'
		);

		const res = await GET(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(Array.isArray(body.data)).toBe(true);
		expect(body.data[0].isOwnerAnswer).toBe(true);
	});

	it('returns 404 when question not found', async () => {
		mockSelect
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid', accountId: 'account-uuid', name: 'Acme' }])
			})
			// Question not found
			.mockReturnValueOnce({
				from: vi.fn().mockReturnThis(),
				where: vi.fn().mockReturnThis(),
				limit: vi.fn().mockResolvedValue([])
			});

		const { GET } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'no-question' },
			'/api/locations/loc-uuid/questions/no-question/answers'
		);

		const res = await GET(event).catch((r) => r);
		expect(res.status).toBe(404);
	});
});

describe('POST /api/locations/[id]/questions (sync) — rate limit', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 429 when Q&A sync rate limit is exceeded', async () => {
		const { checkRateLimit } = await import('$lib/server/api/rateLimiter.js');
		vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date() });

		const { POST } = await import('../[id]/questions/+server.js');
		const event = makeEvent({ id: 'loc-uuid' }, '/api/locations/loc-uuid/questions');

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(429);
	});
});

describe('Audit log — Q&A answer mutations', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('writes audit log on successful POST answer', async () => {
		const mockAnswer = { id: 'ans-uuid', text: 'Our answer.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: false }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockInsert
			.mockReturnValueOnce(buildInsertChain([mockAnswer]))
			.mockReturnValueOnce(auditInsertChain);

		mockUpdate.mockReturnValue(buildUpdateChain([]));

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'Our answer.' }
		);

		const res = await POST(event);
		expect(res.status).toBe(201);
		expect(mockInsert).toHaveBeenCalledTimes(2);
		expect(auditInsertChain.values).toHaveBeenCalledWith(
			expect.objectContaining({ action: 'create', entityType: 'google_answer', entityId: 'ans-uuid' })
		);
	});

	it('writes audit log on successful PATCH answer', async () => {
		const existingAnswer = { id: 'ans-uuid', externalId: 'ext-ans', text: 'Old answer.' };
		const updatedAnswer = { id: 'ans-uuid', text: 'New answer.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: true }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([existingAnswer]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockUpdate.mockReturnValue(buildUpdateChain([updatedAnswer]));
		mockInsert.mockReturnValueOnce(auditInsertChain);

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'New answer.' }
		);

		const res = await PATCH(event);
		expect(res.status).toBe(200);
		expect(auditInsertChain.values).toHaveBeenCalledWith(
			expect.objectContaining({ action: 'update', entityType: 'google_answer', entityId: 'ans-uuid' })
		);
	});

	it('writes audit log on successful DELETE answer', async () => {
		const existingAnswer = { id: 'ans-uuid', externalId: 'ext-ans', text: 'An answer.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: true }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([existingAnswer]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockDelete.mockReturnValue(buildDeleteChain());
		mockUpdate.mockReturnValue(buildUpdateChain([]));
		mockInsert.mockReturnValueOnce(auditInsertChain);

		const { DELETE } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers'
		);

		const res = await DELETE(event);
		expect(res.status).toBe(200);
		expect(auditInsertChain.values).toHaveBeenCalledWith(
			expect.objectContaining({ action: 'delete', entityType: 'google_answer', entityId: 'ans-uuid' })
		);
	});

	it('includes correct after field in POST audit log', async () => {
		const mockAnswer = { id: 'ans-uuid', text: 'My new answer.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: false }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockInsert
			.mockReturnValueOnce(buildInsertChain([mockAnswer]))
			.mockReturnValueOnce(auditInsertChain);
		mockUpdate.mockReturnValue(buildUpdateChain([]));

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'My new answer.' }
		);

		await POST(event);
		const auditValues = auditInsertChain.values.mock.calls[0][0];
		expect(auditValues.after).toBe(JSON.stringify({ text: 'My new answer.' }));
		expect(auditValues.before).toBeUndefined();
		expect(JSON.parse(auditValues.metadata)).toMatchObject({ locationId: 'loc-uuid', questionId: 'q-uuid' });
		expect(auditValues.accountId).toBe('account-uuid');
		expect(auditValues.userId).toBe('user-uuid');
	});

	it('includes correct before/after fields in PATCH audit log', async () => {
		const existingAnswer = { id: 'ans-uuid', externalId: 'ext-ans', text: 'Old text.' };
		const updatedAnswer = { id: 'ans-uuid', text: 'New text.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: true }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([existingAnswer]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockUpdate.mockReturnValue(buildUpdateChain([updatedAnswer]));
		mockInsert.mockReturnValueOnce(auditInsertChain);

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'New text.' }
		);

		await PATCH(event);
		const auditValues = auditInsertChain.values.mock.calls[0][0];
		expect(auditValues.before).toBe(JSON.stringify({ text: 'Old text.' }));
		expect(auditValues.after).toBe(JSON.stringify({ text: 'New text.' }));
		expect(JSON.parse(auditValues.metadata)).toMatchObject({ locationId: 'loc-uuid', questionId: 'q-uuid' });
	});

	it('includes correct before field in DELETE audit log', async () => {
		const existingAnswer = { id: 'ans-uuid', externalId: 'ext-ans', text: 'Deleted answer.' };
		const auditInsertChain = { values: vi.fn().mockReturnThis(), catch: vi.fn() };

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: true }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([existingAnswer]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockDelete.mockReturnValue(buildDeleteChain());
		mockUpdate.mockReturnValue(buildUpdateChain([]));
		mockInsert.mockReturnValueOnce(auditInsertChain);

		const { DELETE } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers'
		);

		await DELETE(event);
		const auditValues = auditInsertChain.values.mock.calls[0][0];
		expect(auditValues.before).toBe(JSON.stringify({ text: 'Deleted answer.' }));
		expect(auditValues.after).toBeUndefined();
		expect(JSON.parse(auditValues.metadata)).toMatchObject({ locationId: 'loc-uuid', questionId: 'q-uuid' });
	});

	it('audit log failure does not fail POST (fire-and-forget)', async () => {
		const mockAnswer = { id: 'ans-uuid', text: 'My answer.' };
		// audit insert throws via .catch() handler — simulates DB failure in the log path
		const auditInsertChain = {
			values: vi.fn().mockReturnThis(),
			catch: vi.fn().mockImplementation((handler) => {
				handler(new Error('DB connection lost'));
			})
		};

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: false }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockInsert
			.mockReturnValueOnce(buildInsertChain([mockAnswer]))
			.mockReturnValueOnce(auditInsertChain);
		mockUpdate.mockReturnValue(buildUpdateChain([]));

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers',
			{ text: 'My answer.' }
		);

		// Should still return 201 even though audit log failed
		const res = await POST(event);
		expect(res.status).toBe(201);
	});

	it('audit log failure does not fail DELETE (fire-and-forget)', async () => {
		const existingAnswer = { id: 'ans-uuid', externalId: 'ext-ans', text: 'An answer.' };
		const auditInsertChain = {
			values: vi.fn().mockReturnThis(),
			catch: vi.fn().mockImplementation((handler) => {
				handler(new Error('DB connection lost'));
			})
		};

		mockSelect
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'loc-uuid' }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ id: 'q-uuid', externalId: 'ext-q', hasOwnerAnswer: true }]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([existingAnswer]) })
			.mockReturnValueOnce({ from: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue([{ accessTokenEncrypted: 'enc-token' }]) });

		mockDelete.mockReturnValue(buildDeleteChain());
		mockUpdate.mockReturnValue(buildUpdateChain([]));
		mockInsert.mockReturnValueOnce(auditInsertChain);

		const { DELETE } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'loc-uuid', questionId: 'q-uuid' },
			'/api/locations/loc-uuid/questions/q-uuid/answers'
		);

		// Should still return 200 even though audit log failed
		const res = await DELETE(event);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.data.deleted).toBe(true);
	});
});

describe('Cross-account isolation — Q&A answer mutations', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(requireAuth).mockReturnValue(makeUser());
	});

	it('returns 404 on POST when location belongs to different account', async () => {
		// Location query returns empty because accountId does not match
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([])
		});

		const { POST } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'other-account-loc', questionId: 'q-uuid' },
			'/api/locations/other-account-loc/questions/q-uuid/answers',
			{ text: 'Sneaky answer.' }
		);

		const res = await POST(event).catch((r) => r);
		expect(res.status).toBe(404);
	});

	it('returns 404 on PATCH when location belongs to different account', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([])
		});

		const { PATCH } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'other-account-loc', questionId: 'q-uuid' },
			'/api/locations/other-account-loc/questions/q-uuid/answers',
			{ text: 'Sneaky update.' }
		);

		const res = await PATCH(event).catch((r) => r);
		expect(res.status).toBe(404);
	});

	it('returns 404 on DELETE when location belongs to different account', async () => {
		mockSelect.mockReturnValue({
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockResolvedValue([])
		});

		const { DELETE } = await import('../[id]/questions/[questionId]/answers/+server.js');
		const event = makeEvent(
			{ id: 'other-account-loc', questionId: 'q-uuid' },
			'/api/locations/other-account-loc/questions/q-uuid/answers'
		);

		const res = await DELETE(event).catch((r) => r);
		expect(res.status).toBe(404);
	});
});
