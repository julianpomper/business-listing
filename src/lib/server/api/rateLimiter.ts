/**
 * Simple fixed-window rate limiter backed by Valkey/Redis.
 *
 * Uses INCR + EXPIRE to count requests within a time window.
 * Returns 429 Too Many Requests when the limit is exceeded.
 */
import Redis from 'ioredis';

let _client: Redis | null = null;

function getClient(): Redis {
	if (!_client) {
		const url = process.env.VALKEY_URL ?? 'redis://localhost:6379';
		_client = new Redis(url, {
			maxRetriesPerRequest: 1,
			enableReadyCheck: false,
			lazyConnect: true
		});
		_client.on('error', (err) => {
			// Log but don't crash — rate limiting is defense-in-depth
			console.error('[rateLimiter] Redis error:', err.message);
		});
	}
	return _client;
}

/** Reset client (for tests). */
export function resetRateLimiterClient(): void {
	if (_client) {
		_client.disconnect();
		_client = null;
	}
}

export interface RateLimitOptions {
	/** Unique key suffix (e.g. `${userId}:${locationId}`) */
	key: string;
	/** Max requests allowed within the window */
	limit: number;
	/** Window duration in seconds */
	windowSecs: number;
}

export interface RateLimitResult {
	allowed: boolean;
	remaining: number;
	resetInSecs: number;
}

/**
 * Check and increment a rate limit counter.
 * Falls back to allowing the request if Redis is unavailable.
 */
export async function checkRateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
	const redisKey = `rl:${opts.key}`;
	try {
		const client = getClient();
		const count = await client.incr(redisKey);
		if (count === 1) {
			// First request in window — set expiry
			await client.expire(redisKey, opts.windowSecs);
		}
		const ttl = await client.ttl(redisKey);
		const remaining = Math.max(0, opts.limit - count);
		return {
			allowed: count <= opts.limit,
			remaining,
			resetInSecs: ttl > 0 ? ttl : opts.windowSecs
		};
	} catch (err) {
		console.error('[rateLimiter] check failed, allowing request:', err);
		// Fail open — don't break the endpoint if Redis is down
		return { allowed: true, remaining: opts.limit, resetInSecs: opts.windowSecs };
	}
}
