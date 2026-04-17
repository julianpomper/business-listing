/**
 * Facebook adapter — unit tests
 *
 * Tests cover:
 *   - replyToReview: posts a new comment via the Graph API
 *   - updateReply: must NOT silently create a duplicate; returns explicit error (EAS-120)
 *   - deleteReply: returns explicit "not supported" error
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

function setEnv() {
	process.env.FACEBOOK_APP_ID = 'test-app-id';
	process.env.FACEBOOK_APP_SECRET = 'test-app-secret';
}

function restoreEnv() {
	delete process.env.FACEBOOK_APP_ID;
	delete process.env.FACEBOOK_APP_SECRET;
	vi.unstubAllGlobals();
}

// ─── replyToReview ────────────────────────────────────────────────────────────

describe('FacebookAdapter — replyToReview', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success when the Graph API comment POST succeeds', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({ id: 'comment-id-abc' })
			})
		);

		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.replyToReview('story-id-123', 'Thank you for visiting!', {
			accessToken: 'page-access-token'
		});

		expect(result.success).toBe(true);
		expect(result.error).toBeUndefined();
	});

	it('POSTs to /{reviewExternalId}/comments with the reply message', async () => {
		const fetchSpy = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({})
		});
		vi.stubGlobal('fetch', fetchSpy);

		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		await adapter.replyToReview('story-456', 'We appreciate your feedback!', {
			accessToken: 'tok'
		});

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0];
		expect(url).toContain('/story-456/comments');
		expect((init as RequestInit).method).toBe('POST');
		const body = JSON.parse((init as RequestInit).body as string);
		expect(body.message).toBe('We appreciate your feedback!');
	});

	it('returns success=false when the Graph API call fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 403,
				json: async () => ({ error: { message: 'Permissions error' } })
			})
		);

		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.replyToReview('story-789', 'Reply text', {
			accessToken: 'tok'
		});

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Facebook reply failed/i);
	});

	it('returns success=false when accessToken is missing', async () => {
		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.replyToReview('story-id', 'Hello', {});
		expect(result.success).toBe(false);
		expect(result.error).toMatch(/access token/i);
	});

	it('returns success=false on network error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network failure')));

		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.replyToReview('story-id', 'Reply', { accessToken: 'tok' });
		expect(result.success).toBe(false);
	});
});

// ─── updateReply — EAS-120 ────────────────────────────────────────────────────

describe('FacebookAdapter — updateReply (EAS-120)', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success=false with an explanatory error message', async () => {
		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.updateReply('story-id-123', 'Updated reply text', {
			accessToken: 'tok'
		});

		expect(result.success).toBe(false);
		expect(result.error).toBeTruthy();
		expect(result.error).toMatch(/Facebook/i);
		expect(result.error).toMatch(/edit/i);
	});

	it('does NOT call the Graph API (no duplicate comment created)', async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal('fetch', fetchSpy);

		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		await adapter.updateReply('story-id-123', 'Updated reply', { accessToken: 'tok' });

		// fetch must not have been called — no duplicate comment should be posted
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('returns the same error regardless of credentials', async () => {
		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const withToken = await adapter.updateReply('id', 'text', { accessToken: 'tok' });
		const withoutToken = await adapter.updateReply('id', 'text', {});

		expect(withToken.success).toBe(false);
		expect(withoutToken.success).toBe(false);
		expect(withToken.error).toBe(withoutToken.error);
	});
});

// ─── deleteReply ──────────────────────────────────────────────────────────────

describe('FacebookAdapter — deleteReply', () => {
	beforeEach(setEnv);
	afterEach(restoreEnv);

	it('returns success=false with an explanatory error', async () => {
		const { FacebookAdapter } = await import('../facebook/index.js');
		const adapter = new FacebookAdapter();

		const result = await adapter.deleteReply('story-id-123', { accessToken: 'tok' });

		expect(result.success).toBe(false);
		expect(result.error).toMatch(/Facebook/i);
		expect(result.error).toMatch(/delet/i);
	});
});
