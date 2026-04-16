/**
 * Token bucket rate limiter for platform API calls.
 * Enforces per-entity rate limits using in-memory buckets.
 *
 * For multi-instance deployments, replace with a Valkey-backed implementation.
 */

interface BucketState {
	tokens: number;
	lastRefill: number;
}

export class RateLimiter {
	private readonly tokensPerMs: number;
	private readonly burst: number;
	private readonly buckets = new Map<string, BucketState>();

	constructor({ tokensPerSecond, burst }: { tokensPerSecond: number; burst: number }) {
		this.tokensPerMs = tokensPerSecond / 1000;
		this.burst = burst;
	}

	/**
	 * Consume one token for the given key.
	 * If no token available, waits until one is available (up to 60s).
	 */
	async consume(key: string): Promise<void> {
		const maxWaitMs = 60_000;
		const startTime = Date.now();

		while (true) {
			const bucket = this.getOrCreate(key);
			this.refill(bucket);

			if (bucket.tokens >= 1) {
				bucket.tokens -= 1;
				return;
			}

			const waitTime = Date.now() - startTime;
			if (waitTime >= maxWaitMs) {
				throw new Error(`Rate limit exceeded for key: ${key}`);
			}

			// Wait until next token is available
			const msUntilToken = (1 - bucket.tokens) / this.tokensPerMs;
			await sleep(Math.min(msUntilToken, maxWaitMs - waitTime));
		}
	}

	private getOrCreate(key: string): BucketState {
		let bucket = this.buckets.get(key);
		if (!bucket) {
			bucket = { tokens: this.burst, lastRefill: Date.now() };
			this.buckets.set(key, bucket);
		}
		return bucket;
	}

	private refill(bucket: BucketState): void {
		const now = Date.now();
		const elapsed = now - bucket.lastRefill;
		bucket.tokens = Math.min(this.burst, bucket.tokens + elapsed * this.tokensPerMs);
		bucket.lastRefill = now;
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
