/**
 * EAS-145 QA: Verify analytics queue exports exist in queues.ts
 *
 * These are NOT mocked — they import the real queues.ts to confirm the
 * ANALYTICS_QUEUE_NAME, AnalyticsJobData, and enqueueAnalyticsJob exports
 * are actually defined.
 *
 * Background: analytics-processor.ts, workers/analytics.ts and analytics.ts
 * all import these symbols from queues.ts. If they are missing the app will
 * fail at startup / at runtime when POST /api/analytics is called.
 */

import { describe, it, expect, vi } from 'vitest';

// BullMQ connects to Valkey on import — mock it so the test runs offline
vi.mock('bullmq', () => ({
	Queue: vi.fn().mockImplementation(() => ({
		add: vi.fn().mockResolvedValue({ id: 'job-1' }),
		close: vi.fn().mockResolvedValue(undefined)
	})),
	Worker: vi.fn()
}));

vi.mock('ioredis', () => ({
	default: vi.fn().mockImplementation(() => ({
		on: vi.fn(),
		quit: vi.fn()
	}))
}));

describe('queues.ts analytics exports', () => {
	it('exports ANALYTICS_QUEUE_NAME as a non-empty string', async () => {
		const queues = await import('../queues.js');
		expect((queues as Record<string, unknown>).ANALYTICS_QUEUE_NAME).toBeDefined();
		expect(typeof (queues as Record<string, unknown>).ANALYTICS_QUEUE_NAME).toBe('string');
		expect(((queues as Record<string, unknown>).ANALYTICS_QUEUE_NAME as string).length).toBeGreaterThan(0);
	});

	it('exports enqueueAnalyticsJob as a function', async () => {
		const queues = await import('../queues.js');
		expect((queues as Record<string, unknown>).enqueueAnalyticsJob).toBeDefined();
		expect(typeof (queues as Record<string, unknown>).enqueueAnalyticsJob).toBe('function');
	});
});
