import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'url';
import type { SqlExecutor } from './sqlExecutor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_MIGRATIONS_DIR = path.join(__dirname, 'migrations');

export interface MigrationRecord {
  version: string;
  checksum: string;
  applied_at: string;
}

export interface MigrationRunResult {
  appliedNow: string[];
  alreadyApplied: string[];
  allVersions: string[];
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf-8').digest('hex');
}

export function listMigrationFiles(migrationsDir: string = DEFAULT_MIGRATIONS_DIR): Array<{ version: string; sql: string; checksum: string }> {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Brak katalogu migracji SQL: ${migrationsDir}`);
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  return files.map((file) => {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    return {
      version: file.replace(/\.sql$/, ''),
      sql,
      checksum: sha256(sql),
    };
  });
}

export async function getAppliedMigrations(executor: SqlExecutor): Promise<MigrationRecord[]> {
  const tableCheck = await executor.query<{ exists: boolean }>(
    `SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'schema_migrations'
    ) AS exists`,
  );
  if (!tableCheck.rows[0]?.exists) {
    return [];
  }
  const result = await executor.query<{ version: string; checksum: string; applied_at: unknown }>(
    `SELECT version, checksum, applied_at::text AS applied_at FROM schema_migrations ORDER BY version ASC`,
  );
  return result.rows.map((r) => ({
    version: String(r.version),
    checksum: String(r.checksum),
    applied_at: String(r.applied_at),
  }));
}

export async function runMigrations(
  executor: SqlExecutor,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationRunResult> {
  const available = listMigrationFiles(migrationsDir);
  await executor.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const applied = await getAppliedMigrations(executor);
  const appliedMap = new Map(applied.map((row) => [row.version, row.checksum]));

  const appliedNow: string[] = [];
  const alreadyApplied: string[] = [];

  for (const migration of available) {
    const existingChecksum = appliedMap.get(migration.version);
    if (existingChecksum) {
      if (existingChecksum !== migration.checksum) {
        throw new Error(
          `Suma kontrolna zastosowanej migracji ${migration.version} uległa zmianie (baza: ${existingChecksum}, plik: ${migration.checksum}).`,
        );
      }
      alreadyApplied.push(migration.version);
      continue;
    }

    await executor.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.query(
        `INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)`,
        [migration.version, migration.checksum],
      );
    });
    appliedNow.push(migration.version);
  }

  return {
    appliedNow,
    alreadyApplied,
    allVersions: available.map((m) => m.version),
  };
}
