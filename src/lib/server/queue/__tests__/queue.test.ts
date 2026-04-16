/**
 * Unit tests for the sync queue infrastructure.
 * These tests cover pure logic — no live Valkey or DB connections required.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// ─── Connection parsing ───────────────────────────────────────────────────────

describe('getConnectionOptions', () => {
	beforeEach(() => {
		// Dynamic import to reset the module cache
		vi.resetModules();
	});

	it('parses a standard redis URL', async () => {
		process.env.VALKEY_URL = 'redis://localhost:6379';
		const { getConnectionOptions, resetConnectionOptions } = await import('../connection.js');
		resetConnectionOptions();
		const opts = getConnectionOptions();
		expect(opts.host).toBe('localhost');
		expect(opts.port).toBe(6379);
		expect(opts.tls).toBeUndefined();
	});

	it('parses a redis URL with password', async () => {
		process.env.VALKEY_URL = 'redis://:s3cret@valkey:6380/1';
		const { getConnectionOptions, resetConnectionOptions } = await import('../connection.js');
		resetConnectionOptions();
		const opts = getConnectionOptions();
		expect(opts.host).toBe('valkey');
		expect(opts.port).toBe(6380);
		expect(opts.password).toBe('s3cret');
		expect(opts.db).toBe(1);
	});

	it('uses TLS for rediss:// scheme', async () => {
		process.env.VALKEY_URL = 'rediss://valkey:6380';
		const { getConnectionOptions, resetConnectionOptions } = await import('../connection.js');
		resetConnectionOptions();
		const opts = getConnectionOptions();
		expect(opts.tls).toBeDefined();
	});

	it('falls back to defaults for an invalid URL', async () => {
		process.env.VALKEY_URL = 'not-a-url';
		const { getConnectionOptions, resetConnectionOptions } = await import('../connection.js');
		resetConnectionOptions();
		const opts = getConnectionOptions();
		expect(opts.host).toBe('localhost');
		expect(opts.port).toBe(6379);
	});
});

// ─── Adapter registry ─────────────────────────────────────────────────────────

describe('Adapter registry', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it('throws for unknown platform', async () => {
		// Use a fresh isolated registry
		const registryMod = await import('../../adapters/registry.js');
		registryMod.resetAdapterInstances();
		expect(() => registryMod.getAdapter('unknown-platform')).toThrow(
			'No adapter registered for platform: unknown-platform'
		);
	});

	it('registers and retrieves an adapter', async () => {
		const registryMod = await import('../../adapters/registry.js');
		registryMod.resetAdapterInstances();

		const mockAdapter = {
			platform: 'test' as never,
			getAuthorizationUrl: vi.fn(),
			exchangeCode: vi.fn(),
			refreshAccessToken: vi.fn(),
			upsertLocation: vi.fn(),
			deleteLocation: vi.fn(),
			fetchListing: vi.fn(),
			fetchReviews: vi.fn(),
			replyToReview: vi.fn()
		};

		registryMod.registerAdapter('test' as never, () => mockAdapter);
		const retrieved = registryMod.getAdapter('test');
		expect(retrieved).toBe(mockAdapter);
		// Second call returns same instance (singleton)
		const again = registryMod.getAdapter('test');
		expect(again).toBe(mockAdapter);
	});

	it('returns registered platforms list', async () => {
		const registryMod = await import('../../adapters/registry.js');
		const platforms = registryMod.getRegisteredPlatforms();
		// At minimum google and facebook are registered
		expect(platforms).toContain('google');
		expect(platforms).toContain('facebook');
	});
});

// ─── Error type hierarchy ─────────────────────────────────────────────────────

describe('Processor error types', () => {
	it('RateLimitError has correct name and optional retryAfterMs', async () => {
		const { RateLimitError } = await import('../processor.js');
		const err = new RateLimitError('rate limited', 5000);
		expect(err.name).toBe('RateLimitError');
		expect(err.retryAfterMs).toBe(5000);
		expect(err).toBeInstanceOf(Error);
	});

	it('AuthError has correct name', async () => {
		const { AuthError } = await import('../processor.js');
		const err = new AuthError('bad creds');
		expect(err.name).toBe('AuthError');
		expect(err.message).toBe('bad creds');
	});

	it('ValidationError has correct name', async () => {
		const { ValidationError } = await import('../processor.js');
		const err = new ValidationError('invalid location');
		expect(err.name).toBe('ValidationError');
	});

	it('NetworkError has correct name', async () => {
		const { NetworkError } = await import('../processor.js');
		const err = new NetworkError('connection reset');
		expect(err.name).toBe('NetworkError');
	});
});

// ─── Bull-board adapter route matching ───────────────────────────────────────

describe('SvelteKitBullBoardAdapter', () => {
	it('serves 404 for unknown paths without board initialization', async () => {
		const { SvelteKitBullBoardAdapter } = await import('../bull-board.js');
		const adapter = new SvelteKitBullBoardAdapter({ basePath: '/admin/queue' });
		const req = new Request('http://localhost/admin/queue/unknown-path');
		const res = await adapter.handleRequest(req, '/unknown-path');
		expect(res.status).toBe(404);
	});

	it('stores basePath correctly', async () => {
		const { SvelteKitBullBoardAdapter } = await import('../bull-board.js');
		const adapter = new SvelteKitBullBoardAdapter({ basePath: '/admin/queue/' });
		// Trailing slash should be stripped
		expect(adapter.basePath).toBe('/admin/queue');
	});

	it('responds to API routes after setApiRoutes', async () => {
		const { SvelteKitBullBoardAdapter } = await import('../bull-board.js');
		const adapter = new SvelteKitBullBoardAdapter({ basePath: '/admin/queue' });

		adapter.setQueues({} as never);
		adapter.setUIConfig({} as never);
		adapter.setApiRoutes([
			{
				method: 'get',
				route: '/api/test',
				handler: async () => ({ status: 200, body: { ok: true } })
			}
		]);

		const req = new Request('http://localhost/admin/queue/api/test');
		const res = await adapter.handleRequest(req, '/api/test');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toEqual({ ok: true });
	});

	it('extracts route params correctly', async () => {
		const { SvelteKitBullBoardAdapter } = await import('../bull-board.js');
		const adapter = new SvelteKitBullBoardAdapter({ basePath: '/admin/queue' });

		adapter.setQueues({} as never);
		adapter.setUIConfig({} as never);

		let capturedParams: Record<string, string> = {};
		adapter.setApiRoutes([
			{
				method: 'get',
				route: '/api/queues/:queueName/:jobId',
				handler: async (req) => {
					capturedParams = req!.params;
					return { status: 200, body: { ok: true } };
				}
			}
		]);

		const req = new Request('http://localhost/admin/queue/api/queues/sync-queue/job-123');
		await adapter.handleRequest(req, '/api/queues/sync-queue/job-123');
		expect(capturedParams.queueName).toBe('sync-queue');
		expect(capturedParams.jobId).toBe('job-123');
	});
});
