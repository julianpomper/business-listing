/**
 * Platform adapter registry.
 *
 * Adapters are loaded lazily by platform slug.  This keeps adapter
 * constructors (which validate env vars) from running at import time in
 * environments that don't have all credentials set.
 */

import type { PlatformAdapter, Platform } from './types.js';

type AdapterFactory = () => PlatformAdapter;

const registry = new Map<string, AdapterFactory>();
const instances = new Map<string, PlatformAdapter>();

/** Register an adapter factory for a platform slug. */
export function registerAdapter(platform: Platform, factory: AdapterFactory): void {
	registry.set(platform, factory);
}

/**
 * Get the adapter for a platform (singleton per platform).
 * Throws if no adapter is registered for the given slug.
 */
export function getAdapter(platform: string): PlatformAdapter {
	if (!instances.has(platform)) {
		const factory = registry.get(platform);
		if (!factory) {
			throw new Error(`No adapter registered for platform: ${platform}`);
		}
		instances.set(platform, factory());
	}
	return instances.get(platform)!;
}

/** Returns all registered platform slugs. */
export function getRegisteredPlatforms(): string[] {
	return Array.from(registry.keys());
}

/** Reset instances (useful in tests). */
export function resetAdapterInstances(): void {
	instances.clear();
}

// ─── Default adapter registrations ───────────────────────────────────────────
// Adapters are registered here so any import of `registry` loads them.
// The factories are called lazily — env vars are only required when first used.

import { getGoogleAdapter } from './google/index.js';
import { getFacebookAdapter } from './facebook/index.js';
import { getAppleAdapter } from './apple/index.js';
import { getBingAdapter } from './bing/index.js';
import { getYelpAdapter } from './yelp/index.js';
import { getTripAdvisorAdapter } from './tripadvisor/index.js';
import { getFoursquareAdapter } from './foursquare/index.js';

registerAdapter('google', () => getGoogleAdapter());
registerAdapter('facebook', () => getFacebookAdapter());
registerAdapter('apple', () => getAppleAdapter());
registerAdapter('bing', () => getBingAdapter());
registerAdapter('yelp', () => getYelpAdapter());
registerAdapter('tripadvisor', () => getTripAdvisorAdapter());
registerAdapter('foursquare', () => getFoursquareAdapter());
