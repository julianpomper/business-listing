-- Enable pg_trgm for fuzzy text similarity (used by the detection worker)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Enum for duplicate status lifecycle
DO $$ BEGIN
  CREATE TYPE "duplicate_status" AS ENUM (
    'detected',
    'confirmed',
    'suppressed',
    'dismissed',
    'error'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Duplicate listings table
CREATE TABLE IF NOT EXISTS "duplicate_listings" (
  "id"                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "location_id"            UUID NOT NULL REFERENCES "locations"("id") ON DELETE CASCADE,
  "account_id"             UUID NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
  "platform"               "platform" NOT NULL,
  "duplicate_external_id"  VARCHAR(512) NOT NULL,
  "duplicate_name"         VARCHAR(255),
  "duplicate_address"      TEXT,
  "duplicate_url"          TEXT,
  "similarity_score"       DOUBLE PRECISION,
  "status"                 "duplicate_status" NOT NULL DEFAULT 'detected',
  "error_message"          TEXT,
  "metadata"               TEXT,
  "detected_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "resolved_at"            TIMESTAMPTZ,
  "updated_at"             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS "idx_dup_listings_location_id"   ON "duplicate_listings" ("location_id");
CREATE INDEX IF NOT EXISTS "idx_dup_listings_account_id"    ON "duplicate_listings" ("account_id");
CREATE INDEX IF NOT EXISTS "idx_dup_listings_status"        ON "duplicate_listings" ("status");
CREATE INDEX IF NOT EXISTS "idx_dup_listings_platform_ext"  ON "duplicate_listings" ("platform", "duplicate_external_id");

-- Unique: one row per (location, platform, duplicate_external_id) — prevents re-inserting the same duplicate
ALTER TABLE "duplicate_listings"
  ADD CONSTRAINT "uq_dup_listing"
  UNIQUE ("location_id", "platform", "duplicate_external_id");
