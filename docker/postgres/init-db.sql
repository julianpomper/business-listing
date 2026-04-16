-- ListFlow PostgreSQL initialization script
-- Runs once when the Postgres container is first created.
-- The POSTGRES_DB database is already created by the Docker entrypoint
-- using POSTGRES_DB / POSTGRES_USER / POSTGRES_PASSWORD env vars.
-- This script handles any additional setup needed on top of that.

-- Create a separate schema for Keycloak so it shares the same Postgres
-- instance without polluting the default public schema.
CREATE SCHEMA IF NOT EXISTS keycloak;

-- Grant the app user full access to both schemas.
-- (POSTGRES_USER is already the owner of POSTGRES_DB, so public schema
--  is already accessible. This makes the grant explicit and idempotent.)
DO $$
BEGIN
  -- Grant keycloak schema to the DB user (Keycloak uses KC_DB_USERNAME)
  EXECUTE format(
    'GRANT ALL PRIVILEGES ON SCHEMA keycloak TO %I',
    current_user
  );
END;
$$;

-- Enable useful extensions for the app schema
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";   -- for fuzzy text search on listings

-- Confirm initialization
DO $$
BEGIN
  RAISE NOTICE 'ListFlow database initialized successfully.';
END;
$$;
