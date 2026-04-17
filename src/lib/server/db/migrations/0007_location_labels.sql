-- Location labels (named groups/tags for locations)
CREATE TABLE IF NOT EXISTS "location_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"name" varchar(100) NOT NULL,
	"color" varchar(7),
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_location_labels_account_name" UNIQUE ("account_id", "name")
);
--> statement-breakpoint

-- Indexes for location_labels
CREATE INDEX IF NOT EXISTS "idx_location_labels_account_id" ON "location_labels" ("account_id");
--> statement-breakpoint

-- Many-to-many: location ↔ label
CREATE TABLE IF NOT EXISTS "location_label_assignments" (
	"location_id" uuid NOT NULL REFERENCES "locations"("id") ON DELETE CASCADE,
	"label_id" uuid NOT NULL REFERENCES "location_labels"("id") ON DELETE CASCADE,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_label_assignments_pkey" PRIMARY KEY ("location_id", "label_id")
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_label_assignments_label_id" ON "location_label_assignments" ("label_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_label_assignments_location_id" ON "location_label_assignments" ("location_id");
