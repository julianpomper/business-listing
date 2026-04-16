/**
 * BullMQ job processor for the sync-queue.
 *
 * Each job: loads the platform connection credentials, decrypts them,
 * resolves the adapter via registry, and calls the appropriate adapter
 * method.  Updates the sync_queue DB row throughout.
 */

import type { Job } from 'bullmq';
import type { SyncJobData } from './queues.js';
import { db } from '$lib/server/db.js';
import { syncQueue, media } from '$lib/server/db/schema/index.js';
import { platformConnections } from '$lib/server/db/schema/platform_connections.js';
import { platformListings } from '$lib/server/db/schema/platform_listings.js';
import { locations } from '$lib/server/db/schema/locations.js';
import { eq, and } from 'drizzle-orm';
import { getAdapter } from '$lib/server/adapters/registry.js';
import { decryptToken } from '$lib/server/crypto.js';
import { getPresignedUrl } from '$lib/server/minio.js';
import type { AdapterCredentials, AdapterLocation, Platform } from '$lib/server/adapters/types.js';

// ─── Error types ─────────────────────────────────────────────────────────────

export class RateLimitError extends Error {
	readonly retryAfterMs?: number;
	constructor(message: string, retryAfterMs?: number) {
		super(message);
		this.name = 'RateLimitError';
		this.retryAfterMs = retryAfterMs;
	}
}

export class AuthError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'AuthError';
	}
}

export class ValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ValidationError';
	}
}

export class NetworkError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'NetworkError';
	}
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Build AdapterCredentials from a decrypted platform connection row */
async function buildCredentials(
	connection: typeof platformConnections.$inferSelect
): Promise<AdapterCredentials> {
	if (!process.env.ENCRYPTION_KEY) throw new AuthError('ENCRYPTION_KEY env var not set');

	const credentials: AdapterCredentials = {
		externalAccountId: connection.externalAccountId ?? undefined
	};

	if (connection.accessTokenEncrypted) {
		credentials.accessToken = await decryptToken(connection.accessTokenEncrypted);
	}
	if (connection.refreshTokenEncrypted) {
		credentials.refreshToken = await decryptToken(connection.refreshTokenEncrypted);
	}
	if (connection.apiKeyEncrypted) {
		credentials.apiKey = await decryptToken(connection.apiKeyEncrypted);
	}
	if (connection.apiSecretEncrypted) {
		credentials.apiSecret = await decryptToken(connection.apiSecretEncrypted);
	}

	return credentials;
}

/** Map a DB location row to the unified AdapterLocation shape */
function buildAdapterLocation(
	loc: typeof locations.$inferSelect,
	openingHours?: Array<{
		dayOfWeek: number;
		openTime: string;
		closeTime: string;
		isClosed: boolean;
		is24Hours: boolean;
	}>
): AdapterLocation {
	return {
		id: loc.id,
		name: loc.name,
		description: loc.description,
		streetAddress: loc.streetAddress,
		addressLine2: loc.addressLine2,
		city: loc.city,
		state: loc.state,
		postalCode: loc.postalCode,
		countryCode: loc.countryCode ?? 'US',
		latitude: loc.latitude ?? undefined,
		longitude: loc.longitude ?? undefined,
		phone: loc.phone,
		website: loc.website,
		email: loc.email,
		timezone: loc.timezone ?? 'UTC',
		isServiceAreaBusiness: loc.isServiceAreaBusiness ?? false,
		googlePlaceId: loc.googlePlaceId,
		openingHours
	};
}

// ─── Main processor ───────────────────────────────────────────────────────────

export async function processSyncJob(job: Job<SyncJobData>): Promise<void> {
	const { locationId, platform, syncQueueId } = job.data;

	// Mark as active in DB
	await db
		.update(syncQueue)
		.set({ status: 'active', startedAt: new Date(), attempts: job.attemptsMade + 1 })
		.where(eq(syncQueue.id, syncQueueId));

	try {
		// Load location
		const [location] = await db
			.select()
			.from(locations)
			.where(eq(locations.id, locationId));

		if (!location) {
			throw new ValidationError(`Location ${locationId} not found`);
		}

		// Load platform connection for this account+platform
		const [connection] = await db
			.select()
			.from(platformConnections)
			.where(
				and(
					eq(platformConnections.accountId, location.accountId),
					eq(platformConnections.platform, platform as Platform)
				)
			);

		if (!connection) {
			throw new AuthError(`No ${platform} connection for account ${location.accountId}`);
		}

		if (connection.status !== 'active') {
			throw new AuthError(`Platform connection is ${connection.status}, cannot sync`);
		}

		const credentials = await buildCredentials(connection);
		const adapter = getAdapter(platform);
		const adapterLocation = buildAdapterLocation(location);

		let result;

		switch (job.name) {
			case 'full_sync':
			case 'partial_update':
				result = await adapter.upsertLocation(adapterLocation, credentials);
				if (!result.success) {
					throw new NetworkError(result.error ?? 'Adapter upsert failed');
				}
				break;

			case 'delete_listing':
				if (!job.data.meta?.externalId) {
					throw new ValidationError('delete_listing requires meta.externalId');
				}
				result = await adapter.deleteLocation(
					job.data.meta.externalId as string,
					credentials
				);
				if (!result.success) {
					throw new NetworkError(result.error ?? 'Adapter delete failed');
				}
				break;

			case 'hours_update':
				// Hours update falls back to a full upsert
				result = await adapter.upsertLocation(adapterLocation, credentials);
				if (!result.success) {
					throw new NetworkError(result.error ?? 'Adapter upsert failed');
				}
				break;

			case 'photo_upload': {
				// photo_upload requires meta.mediaId to look up the media row
				const mediaId = job.data.meta?.mediaId as string | undefined;
				if (!mediaId) {
					throw new ValidationError('photo_upload requires meta.mediaId');
				}

				// Load the platform listing to get externalId
				const [listing] = await db
					.select({ externalId: platformListings.externalId })
					.from(platformListings)
					.where(
						and(
							eq(platformListings.locationId, locationId),
							eq(platformListings.platform, platform as Platform)
						)
					)
					.limit(1);

				if (!listing?.externalId) {
					throw new ValidationError(`No ${platform} listing found for location ${locationId}`);
				}

				// Load the media row — scope by accountId and locationId for defence-in-depth
				const [mediaRow] = await db
					.select()
					.from(media)
					.where(
						and(
							eq(media.id, mediaId),
							eq(media.locationId, locationId),
							eq(media.accountId, location.accountId)
						)
					)
					.limit(1);

				if (!mediaRow) {
					throw new ValidationError(`Media ${mediaId} not found`);
				}

				if (!adapter.uploadMedia) {
					// Platform doesn't support photo upload — mark as completed anyway
					break;
				}

				// Generate a short-lived presigned URL (15 min) for the platform to fetch
				const sourceUrl = await getPresignedUrl(mediaRow.objectKey, 900);

				const mediaResult = await adapter.uploadMedia(
					listing.externalId,
					{
						sourceUrl,
						type: (mediaRow.type as 'photo' | 'logo' | 'cover') ?? 'photo',
						altText: mediaRow.altText
					},
					credentials
				);

				if (!mediaResult.success) {
					throw new NetworkError(mediaResult.error ?? 'Media upload failed');
				}
				break;
			}

			default:
				throw new ValidationError(`Unknown job type: ${job.name}`);
		}

		// Mark completed
		await db
			.update(syncQueue)
			.set({ status: 'completed', completedAt: new Date() })
			.where(eq(syncQueue.id, syncQueueId));
	} catch (err) {
		const isTerminal =
			err instanceof AuthError || err instanceof ValidationError;

		// Log stack traces server-side only — never persist to DB (data exposure risk)
		console.error('[sync-worker] job error:', err);

		await db
			.update(syncQueue)
			.set({
				status: isTerminal ? 'failed' : 'pending', // pending = will retry
				errorMessage: err instanceof Error ? err.message : String(err)
			})
			.where(eq(syncQueue.id, syncQueueId));

		// Re-throw so BullMQ handles retry/dead-letter logic
		throw err;
	}
}
