/**
 * Unit tests for the MinIO wrapper (EAS-53).
 * The MinIO Client is mocked so tests run without infrastructure.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Hoisted mock setup so constants are available when vi.mock runs ──────────

const {
	mockBucketExists,
	mockMakeBucket,
	mockPutObject,
	mockPresignedGetObject,
	mockRemoveObject,
	mockStatObject,
	mockMinioInstance
} = vi.hoisted(() => {
	const mockBucketExists = vi.fn();
	const mockMakeBucket = vi.fn();
	const mockPutObject = vi.fn();
	const mockPresignedGetObject = vi.fn();
	const mockRemoveObject = vi.fn();
	const mockStatObject = vi.fn();
	const mockMinioInstance = {
		bucketExists: mockBucketExists,
		makeBucket: mockMakeBucket,
		putObject: mockPutObject,
		presignedGetObject: mockPresignedGetObject,
		removeObject: mockRemoveObject,
		statObject: mockStatObject
	};
	return {
		mockBucketExists,
		mockMakeBucket,
		mockPutObject,
		mockPresignedGetObject,
		mockRemoveObject,
		mockStatObject,
		mockMinioInstance
	};
});

vi.mock('minio', () => {
	function Client() {
		return mockMinioInstance;
	}
	return { Client };
});

// Import after mocking
import {
	ensureMediaBucket,
	uploadObject,
	getPresignedUrl,
	deleteObject,
	objectExists,
	resetMinioClient
} from '../minio.js';

// Set required env vars for all tests in this file
beforeEach(() => {
	process.env.MINIO_ACCESS_KEY = 'test-access-key';
	process.env.MINIO_SECRET_KEY = 'test-secret-key';
});
afterEach(() => {
	delete process.env.MINIO_ACCESS_KEY;
	delete process.env.MINIO_SECRET_KEY;
});

describe('ensureMediaBucket', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetMinioClient();
	});

	it('creates bucket if it does not exist', async () => {
		mockBucketExists.mockResolvedValue(false);
		mockMakeBucket.mockResolvedValue(undefined);

		await ensureMediaBucket();

		expect(mockBucketExists).toHaveBeenCalledOnce();
		expect(mockMakeBucket).toHaveBeenCalledOnce();
	});

	it('skips bucket creation if already exists', async () => {
		mockBucketExists.mockResolvedValue(true);

		await ensureMediaBucket();

		expect(mockMakeBucket).not.toHaveBeenCalled();
	});
});

describe('uploadObject', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetMinioClient();
		mockBucketExists.mockResolvedValue(true);
	});

	it('calls putObject and returns upload result', async () => {
		mockPutObject.mockResolvedValue({ etag: 'abc123' });

		const buf = Buffer.from('fake-image-data');
		const result = await uploadObject({
			objectKey: 'accounts/acc-1/locations/loc-1/test.jpg',
			data: buf,
			contentType: 'image/jpeg'
		});

		expect(result.etag).toBe('abc123');
		expect(result.objectKey).toBe('accounts/acc-1/locations/loc-1/test.jpg');
		expect(result.fileSizeBytes).toBe(buf.length);
		expect(mockPutObject).toHaveBeenCalledWith(
			expect.any(String),
			'accounts/acc-1/locations/loc-1/test.jpg',
			buf,
			buf.length,
			expect.objectContaining({ 'Content-Type': 'image/jpeg' })
		);
	});
});

describe('getPresignedUrl', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetMinioClient();
	});

	it('returns presigned URL from MinIO', async () => {
		mockPresignedGetObject.mockResolvedValue('https://minio:9000/bucket/key?X-Amz-Signature=abc');

		const url = await getPresignedUrl('accounts/acc-1/test.jpg', 3600);

		expect(url).toContain('X-Amz-Signature');
		expect(mockPresignedGetObject).toHaveBeenCalledWith(
			expect.any(String),
			'accounts/acc-1/test.jpg',
			3600
		);
	});
});

describe('deleteObject', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetMinioClient();
	});

	it('calls removeObject', async () => {
		mockRemoveObject.mockResolvedValue(undefined);

		await deleteObject('accounts/acc-1/test.jpg');

		expect(mockRemoveObject).toHaveBeenCalledWith(
			expect.any(String),
			'accounts/acc-1/test.jpg'
		);
	});

	it('does not throw when object is already gone (NoSuchKey)', async () => {
		const err = Object.assign(new Error('NoSuchKey'), { code: 'NoSuchKey' });
		mockRemoveObject.mockRejectedValue(err);

		await expect(deleteObject('accounts/acc-1/gone.jpg')).resolves.not.toThrow();
	});

	it('re-throws non-NoSuchKey errors', async () => {
		const err = Object.assign(new Error('AccessDenied'), { code: 'AccessDenied' });
		mockRemoveObject.mockRejectedValue(err);

		await expect(deleteObject('accounts/acc-1/test.jpg')).rejects.toThrow('AccessDenied');
	});
});

describe('objectExists', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetMinioClient();
	});

	it('returns true when stat succeeds', async () => {
		mockStatObject.mockResolvedValue({ size: 1024 });

		const result = await objectExists('accounts/acc-1/test.jpg');
		expect(result).toBe(true);
	});

	it('returns false when stat throws', async () => {
		mockStatObject.mockRejectedValue(new Error('Not found'));

		const result = await objectExists('accounts/acc-1/missing.jpg');
		expect(result).toBe(false);
	});
});
