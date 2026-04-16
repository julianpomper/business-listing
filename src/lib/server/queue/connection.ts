/**
 * BullMQ / Valkey connection factory.
 *
 * BullMQ accepts either a plain options object (passed to ioredis internally)
 * or an ioredis `Redis` instance. We parse `VALKEY_URL` (redis:// scheme) to
 * extract host/port/db so we don't need ioredis as a direct dependency.
 */

import type { RedisOptions } from 'bullmq';

// BullMQ's ConnectionOptions is a union of RedisOptions | ClusterOptions.
// We always use standalone Redis/Valkey, so we return the more specific type.
function parseRedisUrl(url: string): RedisOptions {
	try {
		const parsed = new URL(url);
		return {
			host: parsed.hostname || 'localhost',
			port: parseInt(parsed.port || '6379', 10),
			db: parsed.pathname ? parseInt(parsed.pathname.slice(1) || '0', 10) : 0,
			password: parsed.password || undefined,
			username: parsed.username || undefined,
			// Valkey/Redis ≥ 6 TLS
			tls: parsed.protocol === 'rediss:' ? {} : undefined,
			// BullMQ keeps long-lived connections; disable auto-reconnect timeout
			maxRetriesPerRequest: null,
			enableReadyCheck: false
		};
	} catch {
		// Fallback to defaults
		return {
			host: 'localhost',
			port: 6379,
			maxRetriesPerRequest: null,
			enableReadyCheck: false
		};
	}
}

let _connectionOptions: RedisOptions | null = null;

/** Returns parsed Valkey connection options (singleton). */
export function getConnectionOptions(): RedisOptions {
	if (!_connectionOptions) {
		const url = process.env.VALKEY_URL ?? 'redis://localhost:6379';
		_connectionOptions = parseRedisUrl(url);
	}
	return _connectionOptions;
}

/** Reset cached options (useful in tests). */
export function resetConnectionOptions(): void {
	_connectionOptions = null;
}
