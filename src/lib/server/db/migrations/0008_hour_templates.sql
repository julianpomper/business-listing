-- Create reusable business hour templates
CREATE TABLE "hour_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"name" varchar(255) NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_hour_templates_account_id" ON "hour_templates" ("account_id");
--> statement-breakpoint

-- Individual hour entries within a template (mirrors opening_hours structure)
CREATE TABLE "template_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL REFERENCES "hour_templates"("id") ON DELETE CASCADE,
	"type" "opening_hours_type" DEFAULT 'regular' NOT NULL,
	"day_of_week" smallint,
	"open_time" varchar(5),
	"close_time" varchar(5),
	"is_closed" boolean DEFAULT false NOT NULL,
	"is_24_hours" boolean DEFAULT false NOT NULL,
	"special_date" varchar(10),
	"label" varchar(255),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
