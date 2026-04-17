-- Migration: profile protection and change monitoring
-- Adds protection settings to platform_listings and a new listing_change_events table.

-- ─── Extend platform_listings ─────────────────────────────────────────────────

ALTER TABLE "platform_listings"
  ADD COLUMN IF NOT EXISTS "protection_enabled"      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "auto_revert_enabled"     BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "polling_interval_hours"  INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS "last_polled_at"          TIMESTAMPTZ;

-- ─── Change event status enum ─────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "change_event_status" AS ENUM (
    'pending',
    'acknowledged',
    'reverted',
    'auto_reverted'
  );
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ─── listing_change_events ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "listing_change_events" (
  "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "location_id"           UUID NOT NULL REFERENCES "locations"("id") ON DELETE CASCADE,
  "platform"              "platform" NOT NULL,
  "field_diffs"           TEXT NOT NULL,
  "snapshot_before"       TEXT,
  "snapshot_after"        TEXT,
  "status"                "change_event_status" NOT NULL DEFAULT 'pending',
  "reverted_at"           TIMESTAMPTZ,
  "reverted_by_user_id"   UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "notification_sent_at"  TIMESTAMPTZ,
  "detected_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
  "created_at"            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_change_events_location_id"  ON "listing_change_events" ("location_id");
CREATE INDEX IF NOT EXISTS "idx_change_events_status"       ON "listing_change_events" ("status");
CREATE INDEX IF NOT EXISTS "idx_change_events_detected_at"  ON "listing_change_events" ("detected_at");
