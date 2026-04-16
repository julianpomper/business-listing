/**
 * Tests for EAS-98: audit_logs FK ON DELETE RESTRICT
 *
 * Covers:
 * - Schema source: accountId FK must declare onDelete 'restrict', not 'cascade'
 * - Migration SQL: 0005 must drop the old cascade constraint and add restrict
 * - Migration journal: 0005 must be registered in meta/_journal.json
 * - Migration completeness: all .sql files must have journal entries
 *
 * Why journal tests matter:
 *   drizzle-orm/postgres-js/migrator reads ONLY meta/_journal.json to find
 *   migrations to apply. A migration file that exists on disk but is absent
 *   from the journal will NEVER be run — the FK constraint change is a no-op
 *   at the database level without a corresponding journal entry.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── Path helpers ──────────────────────────────────────────────────────────────

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Test file is at: src/lib/server/db/__tests__/
// Migrations are at: src/lib/server/db/migrations/
const migrationsDir = path.resolve(__dirname, '../migrations');
const journalPath = path.join(migrationsDir, 'meta', '_journal.json');
const migration0005Path = path.join(migrationsDir, '0005_audit_logs_restrict_fk.sql');
const schemaPath = path.resolve(__dirname, '../schema/audit_logs.ts');

// ── 1. Schema source definition ───────────────────────────────────────────────

describe('audit_logs schema definition', () => {
	it('schema source file exists', () => {
		expect(fs.existsSync(schemaPath)).toBe(true);
	});

	it('accountId FK declares onDelete restrict', () => {
		const source = fs.readFileSync(schemaPath, 'utf-8');
		// Must contain the restrict declaration
		expect(source).toContain("onDelete: 'restrict'");
	});

	it('accountId FK does NOT declare onDelete cascade', () => {
		const source = fs.readFileSync(schemaPath, 'utf-8');
		// The accountId .references() call must not use cascade
		// (userId may use set null; we target only the restrict-vs-cascade concern)
		const accountIdBlock = source.match(
			/accountId[\s\S]*?\.references\([\s\S]*?\{[\s\S]*?onDelete[\s\S]*?\}/
		)?.[0];
		expect(accountIdBlock).toBeDefined();
		expect(accountIdBlock).not.toContain("onDelete: 'cascade'");
	});

	it('userId FK still uses onDelete set null (unchanged)', () => {
		const source = fs.readFileSync(schemaPath, 'utf-8');
		expect(source).toContain("onDelete: 'set null'");
	});
});

// ── 2. Migration SQL content ──────────────────────────────────────────────────

describe('0005_audit_logs_restrict_fk.sql content', () => {
	it('migration file exists', () => {
		expect(fs.existsSync(migration0005Path)).toBe(true);
	});

	it('drops the old cascade FK constraint', () => {
		const sql = fs.readFileSync(migration0005Path, 'utf-8');
		expect(sql).toContain('DROP CONSTRAINT "audit_logs_account_id_accounts_id_fk"');
	});

	it('adds new FK constraint with ON DELETE restrict', () => {
		const sql = fs.readFileSync(migration0005Path, 'utf-8');
		expect(sql).toContain('ADD CONSTRAINT "audit_logs_account_id_accounts_id_fk"');
		expect(sql).toContain('REFERENCES "public"."accounts"("id")');
		expect(sql).toMatch(/ON DELETE restrict/i);
	});

	it('ADD CONSTRAINT line does NOT use cascade', () => {
		const sql = fs.readFileSync(migration0005Path, 'utf-8');
		const addLine = sql
			.split('\n')
			.find((line) => line.includes('ADD CONSTRAINT "audit_logs_account_id_accounts_id_fk"'));
		expect(addLine).toBeDefined();
		expect(addLine!.toLowerCase()).not.toContain('cascade');
	});

	it('uses Drizzle statement-breakpoint separator', () => {
		const sql = fs.readFileSync(migration0005Path, 'utf-8');
		expect(sql).toContain('--> statement-breakpoint');
	});
});

// ── 3. Migration journal registration ────────────────────────────────────────

describe('meta/_journal.json registration', () => {
	it('journal file exists', () => {
		expect(fs.existsSync(journalPath)).toBe(true);
	});

	it('journal contains an entry for 0005_audit_logs_restrict_fk', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
			entries: Array<{ idx: number; tag: string }>;
		};

		const entry = journal.entries.find((e) => e.tag === '0005_audit_logs_restrict_fk');
		expect(
			entry,
			'Migration 0005_audit_logs_restrict_fk is missing from meta/_journal.json. ' +
				'The Drizzle migrator (drizzle-orm/postgres-js/migrator) iterates ONLY over ' +
				'journal entries — this migration will NEVER be applied to the database without ' +
				'a journal entry. The FK constraint change is a no-op at the DB level.'
		).toBeDefined();
	});

	it('journal entry for 0005 has the expected idx', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
			entries: Array<{ idx: number; tag: string }>;
		};
		const entry = journal.entries.find((e) => e.tag === '0005_audit_logs_restrict_fk');
		if (entry) {
			// idx should correspond to the file number prefix
			expect(entry.idx).toBe(5);
		}
	});
});

// ── 4. Migration completeness: all SQL files must be in journal ───────────────

describe('migration journal completeness', () => {
	it('every .sql file in migrations/ has a corresponding journal entry', () => {
		const journal = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as {
			entries: Array<{ idx: number; tag: string }>;
		};

		const journalTags = new Set(journal.entries.map((e) => e.tag));

		const sqlFiles = fs
			.readdirSync(migrationsDir)
			.filter((f) => f.endsWith('.sql'))
			.map((f) => f.replace('.sql', ''));

		const missingFromJournal = sqlFiles.filter((tag) => !journalTags.has(tag));

		expect(
			missingFromJournal,
			`These migration files exist on disk but are NOT registered in meta/_journal.json ` +
				`and will NEVER be applied by the Drizzle migrator: ${missingFromJournal.join(', ')}`
		).toEqual([]);
	});
});
