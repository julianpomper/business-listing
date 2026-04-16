DO $$ BEGIN
  CREATE TYPE "import_job_type" AS ENUM ('csv', 'platform_pull');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "import_job_status" AS ENUM ('pending', 'processing', 'done', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"type" "import_job_type" NOT NULL,
	"platform" "platform",
	"status" "import_job_status" NOT NULL DEFAULT 'pending',
	"filename" varchar(255),
	"total_rows" integer NOT NULL DEFAULT 0,
	"imported_rows" integer NOT NULL DEFAULT 0,
	"skipped_rows" integer NOT NULL DEFAULT 0,
	"failed_rows" integer NOT NULL DEFAULT 0,
	"errors" text,
	"bull_job_id" varchar(255),
	"created_at" timestamp with time zone NOT NULL DEFAULT now(),
	"completed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "idx_import_jobs_account_id" ON "import_jobs" ("account_id");
CREATE INDEX IF NOT EXISTS "idx_import_jobs_status" ON "import_jobs" ("status");
CREATE INDEX IF NOT EXISTS "idx_import_jobs_created_at" ON "import_jobs" ("created_at");
