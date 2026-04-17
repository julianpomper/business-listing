/**
 * Tests for Google Q&A adapter mapping logic and suggested answer generation.
 *
 * The adapter's API calls require live Google credentials, so we test the
 * pure mapping functions and business logic extracted here.
 */

import { describe, it, expect } from 'vitest';
import type { AdapterQuestion, AdapterAnswer, QAAuthor } from '../types.js';

// ─── Mapping helpers (mirror adapter private methods for testability) ──────────

function gbpToAnswer(a: Record<string, unknown>): AdapterAnswer {
	const author = a.author as Record<string, string> | undefined;
	return {
		externalId: a.name as string,
		author: {
			displayName: author?.displayName,
			profilePhotoUrl: author?.profilePhotoUrl,
			type: (author?.type as 'MERCHANT' | 'REGULAR_USER') ?? 'REGULAR_USER'
		},
		upvoteCount: (a.upvoteCount as number) ?? 0,
		text: a.text as string,
		createdAt: a.createTime ? new Date(a.createTime as string) : undefined,
		updatedAt: a.updateTime ? new Date(a.updateTime as string) : undefined
	};
}

function gbpToQuestion(q: Record<string, unknown>): AdapterQuestion {
	const author = q.author as Record<string, string> | undefined;
	const topAnswersRaw = (q.topAnswers ?? []) as Record<string, unknown>[];
	return {
		externalId: q.name as string,
		author: {
			displayName: author?.displayName,
			profilePhotoUrl: author?.profilePhotoUrl,
			type: (author?.type as 'MERCHANT' | 'REGULAR_USER') ?? 'REGULAR_USER'
		},
		upvoteCount: (q.upvoteCount as number) ?? 0,
		text: q.text as string,
		totalAnswerCount: (q.totalAnswerCount as number) ?? 0,
		topAnswers: topAnswersRaw.map(gbpToAnswer),
		createdAt: q.createTime ? new Date(q.createTime as string) : undefined,
		updatedAt: q.updateTime ? new Date(q.updateTime as string) : undefined
	};
}

// ─── Suggested answer generation (mirror route logic) ─────────────────────────

type LocationRow = {
	name: string;
	phone?: string | null;
	website?: string | null;
	streetAddress?: string | null;
	city?: string | null;
	state?: string | null;
	postalCode?: string | null;
};

function buildSuggestedAnswer(questionText: string, location: LocationRow): string | null {
	const q = questionText.toLowerCase();

	if (/hours|open|close|schedule|time/.test(q)) {
		return `Thank you for your question! For our current hours, please visit our website${location.website ? ` at ${location.website}` : ''} or give us a call${location.phone ? ` at ${location.phone}` : ''}. Our hours may vary during holidays.`;
	}

	if (/where|address|location|directions|parking|find/.test(q)) {
		const addr = [location.streetAddress, location.city, location.state, location.postalCode]
			.filter(Boolean)
			.join(', ');
		if (addr) {
			return `We are located at ${addr}. ${location.website ? `For directions, you can also visit ${location.website}.` : 'We look forward to seeing you!'}`;
		}
		return null;
	}

	if (/phone|call|contact|reach|speak/.test(q)) {
		if (location.phone) {
			return `You can reach us by phone at ${location.phone}.${location.website ? ` You can also contact us through our website at ${location.website}.` : ''}`;
		}
		return null;
	}

	if (/website|online|booking|appointment|reservation/.test(q)) {
		if (location.website) {
			return `You can visit our website at ${location.website} for more information and to make bookings or appointments.`;
		}
		return null;
	}

	return `Thank you for your question! Please feel free to${location.phone ? ` call us at ${location.phone}` : ''}${location.website ? ` or visit ${location.website}` : ''} for more information. We look forward to hearing from you!`;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('Google Q&A — answer mapping', () => {
	it('maps a GBP answer with all fields', () => {
		const raw = {
			name: 'accounts/123/locations/456/questions/789/answers/abc',
			author: {
				displayName: 'Acme Cafe',
				profilePhotoUrl: 'https://example.com/photo.jpg',
				type: 'MERCHANT'
			},
			upvoteCount: 5,
			text: 'We are open 9am to 5pm on weekdays.',
			createTime: '2026-01-10T08:00:00Z',
			updateTime: '2026-01-11T09:00:00Z'
		};

		const result = gbpToAnswer(raw);

		expect(result.externalId).toBe(raw.name);
		expect(result.author.displayName).toBe('Acme Cafe');
		expect(result.author.type).toBe('MERCHANT');
		expect(result.upvoteCount).toBe(5);
		expect(result.text).toBe('We are open 9am to 5pm on weekdays.');
		expect(result.createdAt).toBeInstanceOf(Date);
		expect(result.updatedAt).toBeInstanceOf(Date);
	});

	it('defaults authorType to REGULAR_USER when missing', () => {
		const raw = {
			name: 'accounts/1/locations/2/questions/3/answers/4',
			author: { displayName: 'A User' },
			upvoteCount: 0,
			text: 'Great place!'
		};

		const result = gbpToAnswer(raw);
		expect(result.author.type).toBe('REGULAR_USER');
	});

	it('handles missing author fields gracefully', () => {
		const raw = {
			name: 'accounts/1/locations/2/questions/3/answers/5',
			upvoteCount: 1,
			text: 'Nice!'
		};

		const result = gbpToAnswer(raw);
		expect(result.author.displayName).toBeUndefined();
		expect(result.author.profilePhotoUrl).toBeUndefined();
		expect(result.author.type).toBe('REGULAR_USER');
	});

	it('handles missing timestamps', () => {
		const raw = {
			name: 'accounts/1/locations/2/questions/3/answers/6',
			author: { type: 'MERCHANT' },
			upvoteCount: 0,
			text: 'We are open!'
		};

		const result = gbpToAnswer(raw);
		expect(result.createdAt).toBeUndefined();
		expect(result.updatedAt).toBeUndefined();
	});
});

describe('Google Q&A — question mapping', () => {
	it('maps a GBP question with top answers', () => {
		const raw = {
			name: 'accounts/123/locations/456/questions/789',
			author: {
				displayName: 'Jane Doe',
				type: 'REGULAR_USER'
			},
			upvoteCount: 3,
			text: 'What are your hours?',
			totalAnswerCount: 2,
			topAnswers: [
				{
					name: 'accounts/123/locations/456/questions/789/answers/001',
					author: { displayName: 'Acme Cafe', type: 'MERCHANT' },
					upvoteCount: 1,
					text: 'We are open 9-5 Mon-Fri.',
					createTime: '2026-01-12T10:00:00Z'
				}
			],
			createTime: '2026-01-10T09:00:00Z',
			updateTime: '2026-01-12T10:30:00Z'
		};

		const result = gbpToQuestion(raw);

		expect(result.externalId).toBe(raw.name);
		expect(result.author.displayName).toBe('Jane Doe');
		expect(result.author.type).toBe('REGULAR_USER');
		expect(result.upvoteCount).toBe(3);
		expect(result.text).toBe('What are your hours?');
		expect(result.totalAnswerCount).toBe(2);
		expect(result.topAnswers).toHaveLength(1);
		expect(result.topAnswers[0].author.type).toBe('MERCHANT');
		expect(result.createdAt).toBeInstanceOf(Date);
	});

	it('maps a question with no top answers', () => {
		const raw = {
			name: 'accounts/1/locations/2/questions/3',
			author: { type: 'REGULAR_USER' },
			upvoteCount: 0,
			text: 'Do you have vegan options?',
			totalAnswerCount: 0
		};

		const result = gbpToQuestion(raw);
		expect(result.topAnswers).toHaveLength(0);
		expect(result.totalAnswerCount).toBe(0);
	});

	it('identifies owner answer correctly from topAnswers', () => {
		const raw = {
			name: 'accounts/1/locations/2/questions/4',
			author: { type: 'REGULAR_USER' },
			upvoteCount: 2,
			text: 'Is parking available?',
			totalAnswerCount: 1,
			topAnswers: [
				{
					name: 'accounts/1/locations/2/questions/4/answers/1',
					author: { displayName: 'Business Owner', type: 'MERCHANT' },
					upvoteCount: 0,
					text: 'Yes, free parking is available in the lot behind us.'
				}
			]
		};

		const result = gbpToQuestion(raw);
		const ownerAnswer = result.topAnswers.find((a) => a.author.type === 'MERCHANT');
		expect(ownerAnswer).toBeDefined();
		expect(ownerAnswer?.text).toBe('Yes, free parking is available in the lot behind us.');
	});
});

describe('Suggested answer generation', () => {
	const location: LocationRow = {
		name: 'Acme Cafe',
		phone: '+1-555-0100',
		website: 'https://acmecafe.example.com',
		streetAddress: '123 Main St',
		city: 'Portland',
		state: 'OR',
		postalCode: '97201'
	};

	it('generates hours-related answer', () => {
		const result = buildSuggestedAnswer('What are your hours?', location);
		expect(result).not.toBeNull();
		expect(result).toContain('hours');
		expect(result).toContain(location.website!);
		expect(result).toContain(location.phone!);
	});

	it('generates address/directions answer', () => {
		const result = buildSuggestedAnswer('Where are you located?', location);
		expect(result).not.toBeNull();
		expect(result).toContain('123 Main St');
		expect(result).toContain('Portland');
	});

	it('generates phone/contact answer', () => {
		const result = buildSuggestedAnswer('How do I reach you by phone?', location);
		expect(result).not.toBeNull();
		expect(result).toContain(location.phone!);
	});

	it('generates website/booking answer', () => {
		const result = buildSuggestedAnswer('Do you have online reservations?', location);
		expect(result).not.toBeNull();
		expect(result).toContain(location.website!);
	});

	it('returns null for address question when address is missing', () => {
		const minimal: LocationRow = { name: 'No Address Cafe' };
		const result = buildSuggestedAnswer('Where are you located?', minimal);
		expect(result).toBeNull();
	});

	it('returns null for phone question when phone is missing', () => {
		const minimal: LocationRow = { name: 'No Phone Cafe', website: 'https://cafe.example.com' };
		const result = buildSuggestedAnswer('What is your phone number?', minimal);
		expect(result).toBeNull();
	});

	it('generates generic fallback for unrecognized questions', () => {
		const result = buildSuggestedAnswer('Do you have a loyalty program?', location);
		expect(result).not.toBeNull();
		expect(result).toContain('Thank you for your question');
	});

	it('schedules / time variants trigger hours pattern', () => {
		for (const q of ['When do you close?', 'What time do you open?', 'Schedule please']) {
			const result = buildSuggestedAnswer(q, location);
			expect(result).not.toBeNull();
			expect(result).toContain('hours');
		}
	});
});

describe('hasOwnerAnswer detection', () => {
	it('returns true when topAnswers contains a MERCHANT answer', () => {
		const q = gbpToQuestion({
			name: 'accounts/1/locations/2/questions/5',
			author: { type: 'REGULAR_USER' },
			upvoteCount: 0,
			text: 'Test?',
			totalAnswerCount: 1,
			topAnswers: [
				{
					name: 'accounts/1/locations/2/questions/5/answers/1',
					author: { type: 'MERCHANT' },
					upvoteCount: 0,
					text: 'Yes!'
				}
			]
		});
		const hasOwner = q.topAnswers.some((a) => a.author.type === 'MERCHANT');
		expect(hasOwner).toBe(true);
	});

	it('returns false when all topAnswers are REGULAR_USER', () => {
		const q = gbpToQuestion({
			name: 'accounts/1/locations/2/questions/6',
			author: { type: 'REGULAR_USER' },
			upvoteCount: 0,
			text: 'Test?',
			totalAnswerCount: 1,
			topAnswers: [
				{
					name: 'accounts/1/locations/2/questions/6/answers/1',
					author: { type: 'REGULAR_USER' },
					upvoteCount: 0,
					text: 'Some user answer.'
				}
			]
		});
		const hasOwner = q.topAnswers.some((a) => a.author.type === 'MERCHANT');
		expect(hasOwner).toBe(false);
	});

	it('returns false when there are no answers', () => {
		const q = gbpToQuestion({
			name: 'accounts/1/locations/2/questions/7',
			author: { type: 'REGULAR_USER' },
			upvoteCount: 0,
			text: 'Test?',
			totalAnswerCount: 0
		});
		const hasOwner = q.topAnswers.some((a) => a.author.type === 'MERCHANT');
		expect(hasOwner).toBe(false);
	});
});

// ─── externalId validation helpers (mirror adapter private methods) ───────────
// Each segment uses [^/\s]+ to disallow embedded slashes and whitespace,
// which prevents both extra path segments and HTTP header injection.

function isValidQuestionId(externalId: string): boolean {
	return /^accounts\/[^/\s]+\/locations\/[^/\s]+\/questions\/[^/\s]+$/.test(externalId);
}

function isValidAnswerId(externalId: string): boolean {
	return /^accounts\/[^/\s]+\/locations\/[^/\s]+\/questions\/[^/\s]+\/answers\/[^/\s]+$/.test(externalId);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('GBP externalId validation — question IDs', () => {
	it('accepts valid question resource name', () => {
		expect(isValidQuestionId('accounts/123/locations/456/questions/789')).toBe(true);
	});

	it('accepts question resource name with alphanumeric segments', () => {
		expect(isValidQuestionId('accounts/abc123/locations/def456/questions/ghi789')).toBe(true);
	});

	it('rejects answer resource name passed as question ID (extra segments)', () => {
		expect(isValidQuestionId('accounts/123/locations/456/questions/789/answers/abc')).toBe(false);
	});

	it('rejects empty string', () => {
		expect(isValidQuestionId('')).toBe(false);
	});

	it('rejects trailing path injection after question segment', () => {
		expect(isValidQuestionId('accounts/123/locations/456/questions/789/../../../other')).toBe(false);
	});

	it('rejects bare location name (missing questions segment)', () => {
		expect(isValidQuestionId('accounts/123/locations/456')).toBe(false);
	});

	it('rejects newline injection in question segment', () => {
		expect(isValidQuestionId('accounts/123/locations/456/questions/789\nHTTP/1.1')).toBe(false);
	});

	it('rejects space in segment', () => {
		expect(isValidQuestionId('accounts/123/locations/456/questions/789 evil')).toBe(false);
	});

	it('rejects completely arbitrary string', () => {
		expect(isValidQuestionId('../../etc/passwd')).toBe(false);
	});
});

describe('GBP externalId validation — answer IDs', () => {
	it('accepts valid answer resource name', () => {
		expect(isValidAnswerId('accounts/123/locations/456/questions/789/answers/abc')).toBe(true);
	});

	it('accepts answer resource name with alphanumeric segments', () => {
		expect(isValidAnswerId('accounts/abc/locations/def/questions/ghi/answers/jkl')).toBe(true);
	});

	it('rejects question resource name (missing answers segment)', () => {
		expect(isValidAnswerId('accounts/123/locations/456/questions/789')).toBe(false);
	});

	it('rejects empty string', () => {
		expect(isValidAnswerId('')).toBe(false);
	});

	it('rejects trailing path injection after answer segment', () => {
		expect(isValidAnswerId('accounts/123/locations/456/questions/789/answers/abc/../../../other')).toBe(false);
	});

	it('rejects bare location name', () => {
		expect(isValidAnswerId('accounts/123/locations/456')).toBe(false);
	});

	it('rejects newline injection in answer segment', () => {
		expect(isValidAnswerId('accounts/123/locations/456/questions/789/answers/abc\nHTTP/1.1')).toBe(false);
	});

	it('rejects space in segment', () => {
		expect(isValidAnswerId('accounts/123/locations/456/questions/789/answers/abc evil')).toBe(false);
	});

	it('rejects completely arbitrary string', () => {
		expect(isValidAnswerId('../../etc/passwd')).toBe(false);
	});
});
