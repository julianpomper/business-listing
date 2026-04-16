#!/bin/sh
# MinIO bucket initialization script
# Runs via the minio-init one-shot container (minio/mc image).
# Environment variables (injected by docker-compose):
#   MINIO_ENDPOINT     - full URL of the MinIO server, e.g. http://minio:9000
#   MINIO_ACCESS_KEY   - root user / access key
#   MINIO_SECRET_KEY   - root password / secret key
#   MINIO_BUCKET_MEDIA - bucket name for business media uploads

set -e

ALIAS="listflow"
ENDPOINT="${MINIO_ENDPOINT:-http://minio:9000}"
ACCESS_KEY="${MINIO_ACCESS_KEY:-listflow}"
SECRET_KEY="${MINIO_SECRET_KEY:-changeme123}"
BUCKET_MEDIA="${MINIO_BUCKET_MEDIA:-listflow-media}"

echo "==> Waiting for MinIO at ${ENDPOINT}..."
until mc alias set "${ALIAS}" "${ENDPOINT}" "${ACCESS_KEY}" "${SECRET_KEY}" > /dev/null 2>&1; do
  echo "    MinIO not ready yet, retrying in 2s..."
  sleep 2
done
echo "==> MinIO is ready."

# Create buckets if they do not already exist
create_bucket() {
  BUCKET="$1"
  if mc ls "${ALIAS}/${BUCKET}" > /dev/null 2>&1; then
    echo "==> Bucket '${BUCKET}' already exists, skipping."
  else
    mc mb "${ALIAS}/${BUCKET}"
    echo "==> Bucket '${BUCKET}' created."
  fi
}

create_bucket "${BUCKET_MEDIA}"

# Set anonymous read policy on media bucket so served images don't require
# signed URLs (adjust this if you want private-only access).
mc anonymous set download "${ALIAS}/${BUCKET_MEDIA}"
echo "==> Anonymous download policy set on '${BUCKET_MEDIA}'."

echo "==> MinIO initialization complete."
