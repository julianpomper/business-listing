ALTER TYPE "sync_job_type" ADD VALUE IF NOT EXISTS 'delete_photo';
--> statement-breakpoint
CREATE TYPE "photo_category" AS ENUM (
  'EXTERIOR',
  'INTERIOR',
  'PRODUCT',
  'AT_WORK',
  'FOOD_AND_DRINK',
  'MENU',
  'COMMON_AREA',
  'ROOMS',
  'TEAMS',
  'ADDITIONAL',
  'LOGO',
  'COVER'
);
--> statement-breakpoint
CREATE TYPE "photo_sync_status" AS ENUM (
  'pending',
  'uploading',
  'synced',
  'rejected',
  'pending_delete',
  'deleted'
);
--> statement-breakpoint
CREATE TABLE "location_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "media_id" uuid NOT NULL,
  "location_id" uuid NOT NULL,
  "platform" "platform" NOT NULL,
  "category" "photo_category" DEFAULT 'ADDITIONAL' NOT NULL,
  "external_id" varchar(512),
  "sync_status" "photo_sync_status" DEFAULT 'pending' NOT NULL,
  "sync_error" text,
  "synced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "location_photos_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE cascade,
  CONSTRAINT "location_photos_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_location_photos_media_platform" ON "location_photos" ("media_id", "platform");
--> statement-breakpoint
CREATE INDEX "idx_location_photos_location_id" ON "location_photos" ("location_id");
--> statement-breakpoint
CREATE INDEX "idx_location_photos_platform" ON "location_photos" ("platform");
--> statement-breakpoint
CREATE INDEX "idx_location_photos_sync_status" ON "location_photos" ("sync_status");
