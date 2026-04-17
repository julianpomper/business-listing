-- Add UNIQUE(location_id, platform, external_id) constraint to reviews table
-- Prevents duplicate reviews from being imported for the same platform listing.
-- Uses CONCURRENTLY to avoid locking the table during index creation.
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_location_id_platform_external_id_unique" UNIQUE ("location_id", "platform", "external_id");
