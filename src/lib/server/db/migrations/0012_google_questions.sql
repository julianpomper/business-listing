-- Google Business Profile Q&A tables
-- google_questions: one row per question per location.
-- google_answers: one row per answer (top answers + owner answers we post).

CREATE TABLE "google_questions" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "location_id"           uuid NOT NULL REFERENCES "locations"("id") ON DELETE CASCADE,
  "external_id"           varchar(512) NOT NULL,
  "author_name"           varchar(255),
  "author_photo_url"      text,
  "author_type"           varchar(32) NOT NULL DEFAULT 'REGULAR_USER',
  "upvote_count"          integer NOT NULL DEFAULT 0,
  "text"                  text NOT NULL,
  "total_answer_count"    integer NOT NULL DEFAULT 0,
  "has_owner_answer"      boolean NOT NULL DEFAULT false,
  "question_created_at"   timestamptz,
  "question_updated_at"   timestamptz,
  "synced_at"             timestamptz NOT NULL DEFAULT now(),
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "google_questions_location_external_unique" UNIQUE ("location_id", "external_id")
);

CREATE INDEX "idx_google_questions_location_id" ON "google_questions" ("location_id");
CREATE INDEX "idx_google_questions_has_owner_answer" ON "google_questions" ("location_id", "has_owner_answer");

CREATE TABLE "google_answers" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "question_id"         uuid NOT NULL REFERENCES "google_questions"("id") ON DELETE CASCADE,
  "external_id"         varchar(512) NOT NULL,
  "author_name"         varchar(255),
  "author_photo_url"    text,
  "author_type"         varchar(32) NOT NULL DEFAULT 'REGULAR_USER',
  "upvote_count"        integer NOT NULL DEFAULT 0,
  "text"                text NOT NULL,
  "is_owner_answer"     boolean NOT NULL DEFAULT false,
  "authored_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "answer_created_at"   timestamptz,
  "answer_updated_at"   timestamptz,
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "updated_at"          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "google_answers_question_external_unique" UNIQUE ("question_id", "external_id")
);

CREATE INDEX "idx_google_answers_question_id" ON "google_answers" ("question_id");
CREATE INDEX "idx_google_answers_is_owner" ON "google_answers" ("question_id", "is_owner_answer");
