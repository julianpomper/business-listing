-- Migration: location_analytics time-series table (EAS-83)
CREATE TABLE IF NOT EXISTS "location_analytics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"date" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"website_clicks" integer DEFAULT 0 NOT NULL,
	"call_clicks" integer DEFAULT 0 NOT NULL,
	"direction_requests" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_analytics_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_location_analytics_location_platform_date"
	ON "location_analytics" ("location_id", "platform", "date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_location_analytics_location_id"
	ON "location_analytics" ("location_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_location_analytics_date"
	ON "location_analytics" ("date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_location_analytics_platform"
	ON "location_analytics" ("platform");
