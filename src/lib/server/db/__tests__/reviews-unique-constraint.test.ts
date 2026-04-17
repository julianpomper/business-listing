/**
 * Tests for EAS-116: UNIQUE(location_id, platform, external_id) constraint on reviews table
 *
 * Covers:
 * - Schema source: reviews table must declare the unique constraint via Drizzle's unique()
 * - Migration SQL: 0006 must add the correct UNIQUE constraint
 * - Migration journal: 0006 must be registered in meta/_journal.json
 * - Migration completeness: all .sql files must have journal entries
 *
 * Why these tests matter:
 *   Without a DB-level unique constraint, concurrent sync runs can insert duplicate
 *   reviews for the same (location_id, platform, external_id) triple. The constraint
 *   is the last line of defence; the ON CONFLICT DO NOTHING in application code relies
 *   on it existing in the database.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const migrationsDir = path.resolve(__dirname, '../migrations');
const journalPath = path.join(migrationsDir, 'meta', '_journal.json');
const migration0006Path = path.join(migrationsDir, '0006_reviews_unique_constraint.sql');
const reviewsSchemaPath = path.resolve(__dirname, '../schema/reviews.ts');

// ── 1. Schema source definition ───────────────────────────────────────────────

describe('reviews schema definition (EAS-116)', () => {
	it('schema source file exists', () => {
		expect(fs.existsSync(reviewsSchemaPath)).toBe(true);
	});

	it('imports the unique helper from drizzle-orm/pg-core', () => {
		const source = fs.readFileSync(reviewsSchemaPath, 'utf-8');
		expect(source).toMatch(/unique\b/);
	});

	it('declares a unique constraint on (locationId, platform, externalId)', () => {
		const source = fs.readFileSync(reviewsSchemaPath, 'utf-8');
		// The constraint must reference all three columns
		expect(source).toContain('locationId');
		expect(source).toContain('platform');
		expect(source).toContain('externalId');
		// Drizzle unique() call must be present
		expect(source).toMatch(/unique\s*\(/);
	});

	it('constraint name matches the migration constraint name', () => {
		const source = fs.readFileSync(reviewsSchemaPath, 'utf-8');
		const migration = fs.readFileSync(migration0006Path, 'utf-8');

		// Extract constraint name from migration SQL
		const migMatch = migration.match(/ADD CONSTRAINT\s+"([^"]+)"/);
		expect(migMatch).not.toBeNull();
		const constraintName = migMatch![1];

		// The schema source must reference the same constraint name
		expect(source).toContain(constraintName);
	});
});

// ── 2. Migration SQL content ──────────────────────────────────────────────────

describe('0006_reviews_unique_constraint.sql content', () => {
	it('migration file exists', () => {
		expect(fs.existsSync(migration0006Path)).toBe(true);
	});

	it('adds a UNIQUE constraint (not a plain index)', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		expect(sql).toMatch(/ADD CONSTRAINT\s+".+"\s+UNIQUE/i);
	});

	it('constraint covers location_id column', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		expect(sql).toContain('"location_id"');
	});

	it('constraint covers platform column', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		expect(sql).toContain('"platform"');
	});

	it('constraint covers external_id column', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		expect(sql).toContain('"external_id"');
	});

	it('targets the reviews table', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		expect(sql).toMatch(/ALTER TABLE\s+"?reviews"?/i);
	});

	it('constraint name follows Drizzle naming convention (table_cols_unique)', () => {
		const sql = fs.readFileSync(migration0006Path, 'utf-8');
		const match = sql.match(/ADD CONSTRAINT\s+"([^"]+)"/);
		expect(match).not.toBeNull();
		const name = match![1];
		// Must mention reviews and unique
		expect(name).toContain('reviews');
		expect(name).toContain('unique');
	});
});

// ── 3. Migration journal registration ────────────────────────────────────────

describe('meta/_journal.json registration (EAS-116)', () => {
	it('journal file exists', () => {
		expect(fs.existsSync(journalPath)).toBe(true);
	});

	it('journal contains an entry for 0006_reviews_unique_constraint', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8'));
		const entry = journal.entries.find((e: { tag: string }) =>
			e.tag === '0006_reviews_unique_constraint'
		);
		expect(entry).toBeDefined();
	});

	it('journal entry for 0006 has idx 6', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8'));
		const entry = journal.entries.find((e: { tag: string }) =>
			e.tag === '0006_reviews_unique_constraint'
		);
		expect(entry?.idx).toBe(6);
	});
});

// ── 4. Migration journal completeness ────────────────────────────────────────

describe('migration journal completeness', () => {
	it('every .sql file in migrations/ has a corresponding journal entry', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8'));
		const journalTags: string[] = journal.entries.map((e: { tag: string }) => e.tag);

		const sqlFiles = fs
			.readdirSync(migrationsDir)
			.filter((f) => f.endsWith('.sql'))
			.map((f) => path.basename(f, '.sql'));

		for (const tag of sqlFiles) {
			expect(journalTags).toContain(tag);
		}
	});
});
