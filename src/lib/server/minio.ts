/**
 * MinIO client wrapper (EAS-53).
 *
 * All media objects are stored in a single bucket (MINIO_BUCKET_MEDIA).
 * The client is lazily instantiated and cached as a module-level singleton.
 * Pre-signed GET URLs are generated per-request so they can carry TTLs.
 */

import { Client as MinioClient } from 'minio';

let _client: MinioClient | null = null;

function getConfig() {
	const endpoint = process.env.MINIO_ENDPOINT ?? 'localhost';
	const port = parseInt(process.env.MINIO_PORT ?? '9000', 10);
	const useSSL = (process.env.MINIO_USE_SSL ?? 'false') === 'true';
	const accessKey = process.env.MINIO_ACCESS_KEY;
	const secretKey = process.env.MINIO_SECRET_KEY;
	if (!accessKey || !secretKey) {
		throw new Error('MINIO_ACCESS_KEY and MINIO_SECRET_KEY must be set');
	}
	return { endPoint: endpoint, port, useSSL, accessKey, secretKey };
}

export function getMinioClient(): MinioClient {
	if (!_client) {
		_client = new MinioClient(getConfig());
	}
	return _client;
}

/** Reset client (useful in tests). */
export function resetMinioClient(): void {
	_client = null;
}

export function getMediaBucket(): string {
	return process.env.MINIO_BUCKET_MEDIA ?? 'listflow-media';
}

/**
 * Ensure the media bucket exists.
 * Called during app startup / first media upload.
 */
export async function ensureMediaBucket(): Promise<void> {
	const client = getMinioClient();
	const bucket = getMediaBucket();
	const exists = await client.bucketExists(bucket);
	if (!exists) {
		await client.makeBucket(bucket);
	}
}

export interface UploadResult {
	objectKey: string;
	bucketName: string;
	etag: string;
	contentType: string;
	fileSizeBytes: number;
}

/**
 * Upload a file buffer to MinIO.
 * Returns the object key (path within the bucket), not a URL.
 * URLs are always generated via presigned URLs at read time.
 */
export async function uploadObject(params: {
	objectKey: string;
	data: Buffer;
	contentType: string;
	metadata?: Record<string, string>;
}): Promise<UploadResult> {
	const client = getMinioClient();
	const bucket = getMediaBucket();
	await ensureMediaBucket();

	const result = await client.putObject(bucket, params.objectKey, params.data, params.data.length, {
		'Content-Type': params.contentType,
		...params.metadata
	});

	return {
		objectKey: params.objectKey,
		bucketName: bucket,
		etag: result.etag,
		contentType: params.contentType,
		fileSizeBytes: params.data.length
	};
}

/**
 * Generate a pre-signed GET URL for an object.
 * Default TTL: 1 hour (3600 seconds). Override with expirySecs.
 */
export async function getPresignedUrl(
	objectKey: string,
	expirySecs = 3600
): Promise<string> {
	const client = getMinioClient();
	const bucket = getMediaBucket();
	return client.presignedGetObject(bucket, objectKey, expirySecs);
}

/**
 * Delete an object from MinIO.
 * Does not throw if the object does not exist.
 */
export async function deleteObject(objectKey: string): Promise<void> {
	const client = getMinioClient();
	const bucket = getMediaBucket();
	try {
		await client.removeObject(bucket, objectKey);
	} catch (err: unknown) {
		const code = (err as { code?: string }).code;
		// NoSuchKey is fine — already gone
		if (code !== 'NoSuchKey') throw err;
	}
}

/**
 * Check whether an object exists in the media bucket.
 */
export async function objectExists(objectKey: string): Promise<boolean> {
	const client = getMinioClient();
	const bucket = getMediaBucket();
	try {
		await client.statObject(bucket, objectKey);
		return true;
	} catch {
		return false;
	}
}
