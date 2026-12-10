import fs from 'fs';
import os from 'os';
import path from 'path';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type {
  BackupRecord,
  BackupVerificationResult,
  TestRestoreResult,
} from '../../../shared/types/system.ts';
import { createSqlExecutor, type SqlClient, type SqlExecutor } from '../../db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../../db/migrator.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { isSameOrSubPath, readManifestIfPresent, type DataRootPaths } from '../../storage/dataRoot.ts';

const BACKUP_TABLES = [
  'schema_migrations',
  'system_meta',
  'users',
  'notifications',
  'user_departments',
  'user_sessions',
  'login_attempts',
  'audit_logs',
  'system_settings',
  'app_configurations',
  'customers',
  'customer_contacts',
  'orders',
  'order_stations',
  'order_items',
  'order_attachments',
  'order_tasks',
  'sn_switchgear_inventory',
  'sn_switchgear_allocations',
  'door_orders',
  'bom_rule_version_counter',
  'bom_rule_sets',
  'bom_manual_exceptions',
  'bom_calculations',
] as const;

const EXTERNAL_SUBDIRS = ['files', 'documents', 'templates'] as const;

interface BackupManifestFileEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupPackageManifest {
  backupId: string;
  backupType: 'manual' | 'scheduled' | 'pre_restore';
  createdAt: string;
  installationId: string;
  schemaVersion: string;
  dbEngine: 'postgres' | 'pglite';
  dbSnapshotRelativePath: string;
  dbSnapshotSha256: string;
  dbRowCounts: Record<string, number>;
  files: BackupManifestFileEntry[];
  fileCount: number;
  totalBytes: number;
  packageChecksumSha256: string;
}

interface DbSnapshotPayload {
  capturedAt: string;
  dbEngine: string;
  installationId: string;
  tables: Record<string, Array<Record<string, unknown>>>;
}

interface BackupRow {
  id: string;
  backup_type: 'manual' | 'scheduled' | 'pre_restore';
  target_root: string;
  manifest_path: string;
  db_snapshot_path: string;
  files_archive_path: string;
  checksum_sha256: string;
  db_row_counts: Record<string, number> | null;
  file_count: number;
  total_bytes: string | number;
  status: 'CREATED' | 'VERIFIED' | 'TEST_RESTORED' | 'FAILED';
  verified_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  notes: string | null;
}

function mapBackupRow(row: BackupRow): BackupRecord {
  return {
    id: row.id,
    backupType: row.backup_type,
    targetRoot: row.target_root,
    manifestPath: row.manifest_path,
    dbSnapshotPath: row.db_snapshot_path,
    filesArchivePath: row.files_archive_path,
    checksumSha256: row.checksum_sha256,
    dbRowCounts: row.db_row_counts ?? {},
    fileCount: Number(row.file_count || 0),
    totalBytes: Number(row.total_bytes || 0),
    status: row.status,
    verifiedAt: row.verified_at ? new Date(String(row.verified_at)).toISOString() : null,
    createdByUserId: row.created_by_user_id,
    createdAt: new Date(String(row.created_at)).toISOString(),
    notes: row.notes ?? null,
  };
}

export function assertValidBackupId(backupId: string): string {
  const cleaned = String(backupId || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(cleaned)) {
    throw new Error('Nieprawidłowy identyfikator kopii zapasowej.');
  }
  return cleaned;
}

function sha256Buffer(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function sha256File(filePath: string): string {
  return sha256Buffer(fs.readFileSync(filePath));
}

function writeAtomicText(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, content, 'utf-8');
  fs.renameSync(tempPath, filePath);
}

function collectFilesRecursively(baseDir: string, currentDir: string, relativePrefix: string): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.name.endsWith('.tmp') || entry.name === 'storage.lock') continue;
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.posix.join(relativePrefix, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(baseDir, fullPath, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results;
}

function computePackageChecksum(
  dbSnapshotSha256: string,
  files: BackupManifestFileEntry[],
): string {
  const sorted = [...files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const canonical = JSON.stringify({ dbSnapshotSha256, files: sorted });
  return sha256Buffer(canonical);
}

async function runConsistentReadSnapshot(
  db: SqlExecutor,
  installationId: string,
): Promise<DbSnapshotPayload> {
  const readTables = async (client: SqlClient) => {
    const tables: Record<string, Array<Record<string, unknown>>> = {};
    for (const table of BACKUP_TABLES) {
      const res = await client.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
      tables[table] = res.rows;
    }
    return tables;
  };

  const tables =
    db.engine === 'postgres'
      ? await db.transaction(async (tx) => {
          await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
          return readTables(tx);
        })
      : await db.transaction(async (tx) => readTables(tx));

  return {
    capturedAt: new Date().toISOString(),
    dbEngine: db.engine,
    installationId,
    tables,
  };
}

export async function listBackups(db: SqlClient): Promise<BackupRecord[]> {
  const res = await db.query<BackupRow>(
    `SELECT id, backup_type, target_root, manifest_path, db_snapshot_path, files_archive_path,
            checksum_sha256, db_row_counts, file_count, total_bytes, status,
            verified_at::text AS verified_at, created_by_user_id, created_at::text AS created_at, notes
     FROM system_backups
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
  );
  return res.rows.map(mapBackupRow);
}

export async function createBackup(
  db: SqlExecutor,
  paths: DataRootPaths,
  options: {
    backupType?: 'manual' | 'scheduled' | 'pre_restore';
    actor?: AuthUser | null;
    notes?: string;
  } = {},
): Promise<BackupRecord> {
  if (isSameOrSubPath(paths.dataRoot, paths.backupRoot) || isSameOrSubPath(paths.backupRoot, paths.dataRoot)) {
    throw new Error('ENCO_FLOW_BACKUP_ROOT musi znajdować się poza ENCO_FLOW_DATA_ROOT.');
  }

  const backupType = options.backupType ?? 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `bkp_${stamp}_${randomUUID().slice(0, 8)}`;

  const manifestOnDisk = readManifestIfPresent(paths.manifestFile);
  const metaRes = await db.query<{ installation_id: string; schema_version: string }>(
    `SELECT installation_id, schema_version FROM system_meta WHERE id = 1`,
  );
  const installationId = metaRes.rows[0]?.installation_id || manifestOnDisk?.installationId || 'unknown';
  const schemaVersion = metaRes.rows[0]?.schema_version || manifestOnDisk?.schemaVersion || '0001_init_foundation';

  // 1. Spójna migawka bazy PostgreSQL (REPEATABLE READ)
  const snapshot = await runConsistentReadSnapshot(db, installationId);
  const dbSnapshotPath = path.join(paths.backupRoot, 'db', `${backupId}.json`);
  const dbSnapshotContent = JSON.stringify(snapshot, null, 2);
  writeAtomicText(dbSnapshotPath, dbSnapshotContent);
  const dbSnapshotSha256 = sha256Buffer(dbSnapshotContent);

  const dbRowCounts: Record<string, number> = {};
  for (const [table, rows] of Object.entries(snapshot.tables)) {
    dbRowCounts[table] = rows.length;
  }

  // 2. Spójna kopia plików zewnętrznych z ENCO_FLOW_DATA_ROOT (bez katalogu temp i storage.lock)
  const filesArchiveDir = path.join(paths.backupRoot, 'files', backupId);
  fs.mkdirSync(filesArchiveDir, { recursive: true });

  const relativeFiles: string[] = [];
  for (const sub of EXTERNAL_SUBDIRS) {
    relativeFiles.push(...collectFilesRecursively(paths.dataRoot, path.join(paths.dataRoot, sub), sub));
  }
  if (fs.existsSync(paths.manifestFile)) {
    relativeFiles.push('system/manifest.json');
  }
  relativeFiles.sort();

  const fileEntries: BackupManifestFileEntry[] = [];
  let totalBytes = Buffer.byteLength(dbSnapshotContent, 'utf-8');

  for (const rel of relativeFiles) {
    const srcPath = path.resolve(paths.dataRoot, ...rel.split('/'));
    const dstPath = path.resolve(filesArchiveDir, ...rel.split('/'));
    if (!srcPath.startsWith(paths.dataRoot + path.sep) || !dstPath.startsWith(filesArchiveDir + path.sep)) {
      continue;
    }
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.copyFileSync(srcPath, dstPath);
    const stat = fs.statSync(dstPath);
    const sha256 = sha256File(dstPath);
    totalBytes += stat.size;
    fileEntries.push({
      relativePath: rel,
      sizeBytes: stat.size,
      sha256,
    });
  }

  const packageChecksumSha256 = computePackageChecksum(dbSnapshotSha256, fileEntries);
  const manifestPath = path.join(paths.backupRoot, 'manifests', `${backupId}.json`);

  const manifest: BackupPackageManifest = {
    backupId,
    backupType,
    createdAt: snapshot.capturedAt,
    installationId,
    schemaVersion,
    dbEngine: db.engine,
    dbSnapshotRelativePath: path.posix.join('db', `${backupId}.json`),
    dbSnapshotSha256,
    dbRowCounts,
    files: fileEntries,
    fileCount: fileEntries.length,
    totalBytes,
    packageChecksumSha256,
  };
  writeAtomicText(manifestPath, JSON.stringify(manifest, null, 2));

  const inserted = await db.transaction(async (tx) => {
    const res = await tx.query<BackupRow>(
      `INSERT INTO system_backups (
         id, backup_type, target_root, manifest_path, db_snapshot_path, files_archive_path,
         checksum_sha256, db_row_counts, file_count, total_bytes, status, created_by_user_id, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, 'CREATED', $11, $12)
       RETURNING id, backup_type, target_root, manifest_path, db_snapshot_path, files_archive_path,
                 checksum_sha256, db_row_counts, file_count, total_bytes, status,
                 verified_at::text AS verified_at, created_by_user_id, created_at::text AS created_at, notes`,
      [
        backupId,
        backupType,
        paths.backupRoot,
        manifestPath,
        dbSnapshotPath,
        filesArchiveDir,
        packageChecksumSha256,
        JSON.stringify(dbRowCounts),
        fileEntries.length,
        totalBytes,
        options.actor?.id ?? null,
        options.notes ?? null,
      ],
    );

    await recordAuditEvent(tx, {
      actorUserId: options.actor?.id ?? null,
      actorUsername: options.actor?.username ?? 'system',
      actorDisplayName: options.actor?.displayName ?? 'ENCO Flow System',
      actionType: 'BACKUP_CREATED',
      entityType: 'backup',
      entityId: backupId,
      afterState: {
        backupType,
        checksumSha256: packageChecksumSha256,
        fileCount: fileEntries.length,
        totalBytes,
        dbRowCounts,
      },
      metadata: { targetRoot: paths.backupRoot, notes: options.notes ?? null },
    });

    return mapBackupRow(res.rows[0]);
  });

  return inserted;
}

function readBackupManifest(paths: DataRootPaths, rawBackupId: string): {
  backupId: string;
  manifestPath: string;
  manifest: BackupPackageManifest;
  dbSnapshotPath: string;
  filesArchiveDir: string;
} {
  const backupId = assertValidBackupId(rawBackupId);
  const manifestPath = path.resolve(paths.backupRoot, 'manifests', `${backupId}.json`);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Nie znaleziono manifestu kopii zapasowej: ${backupId}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupPackageManifest;
  const dbSnapshotPath = path.resolve(paths.backupRoot, 'db', `${backupId}.json`);
  const filesArchiveDir = path.resolve(paths.backupRoot, 'files', backupId);
  return { backupId, manifestPath, manifest, dbSnapshotPath, filesArchiveDir };
}

export function verifyBackupPackageOnDisk(
  paths: DataRootPaths,
  rawBackupId: string,
): { result: BackupVerificationResult; manifest: BackupPackageManifest; dbSnapshot: DbSnapshotPayload } {
  const { backupId, manifest, dbSnapshotPath, filesArchiveDir } = readBackupManifest(paths, rawBackupId);
  const missingFiles: string[] = [];
  const corruptedFiles: string[] = [];

  if (!fs.existsSync(dbSnapshotPath)) {
    missingFiles.push(manifest.dbSnapshotRelativePath || `db/${backupId}.json`);
  } else {
    const actualDbHash = sha256File(dbSnapshotPath);
    if (actualDbHash !== manifest.dbSnapshotSha256) {
      corruptedFiles.push(manifest.dbSnapshotRelativePath || `db/${backupId}.json`);
    }
  }

  for (const file of manifest.files || []) {
    const fullPath = path.resolve(filesArchiveDir, ...file.relativePath.split('/'));
    if (!fullPath.startsWith(filesArchiveDir + path.sep) && fullPath !== filesArchiveDir) {
      corruptedFiles.push(file.relativePath);
      continue;
    }
    if (!fs.existsSync(fullPath)) {
      missingFiles.push(file.relativePath);
      continue;
    }
    const actualSha = sha256File(fullPath);
    if (actualSha !== file.sha256) {
      corruptedFiles.push(file.relativePath);
    }
  }

  const recomputedPackage = computePackageChecksum(manifest.dbSnapshotSha256, manifest.files || []);
  const checksumMatch = recomputedPackage === manifest.packageChecksumSha256;
  const valid = checksumMatch && missingFiles.length === 0 && corruptedFiles.length === 0;
  const verifiedAt = new Date().toISOString();

  const dbSnapshot: DbSnapshotPayload = fs.existsSync(dbSnapshotPath)
    ? (JSON.parse(fs.readFileSync(dbSnapshotPath, 'utf-8')) as DbSnapshotPayload)
    : { capturedAt: '', dbEngine: '', installationId: '', tables: {} };

  const details = valid
    ? `Integralność potwierdzona (${manifest.files.length} plików + migawka DB, SHA-256=${manifest.packageChecksumSha256.slice(0, 12)}…).`
    : `Błąd integralności: brakujących=${missingFiles.length}, uszkodzonych=${corruptedFiles.length}, zgodność sumy pakietu=${checksumMatch}.`;

  return {
    result: {
      backupId,
      valid,
      checksumMatch,
      missingFiles,
      corruptedFiles,
      checkedFiles: (manifest.files || []).length + 1,
      verifiedAt,
      details,
    },
    manifest,
    dbSnapshot,
  };
}

export async function verifyBackupIntegrity(
  db: SqlExecutor,
  paths: DataRootPaths,
  rawBackupId: string,
  actor?: AuthUser | null,
): Promise<BackupVerificationResult> {
  const { result } = verifyBackupPackageOnDisk(paths, rawBackupId);

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE system_backups
       SET status = CASE WHEN $2 THEN 'VERIFIED' ELSE 'FAILED' END,
           verified_at = NOW()
       WHERE id = $1`,
      [result.backupId, result.valid],
    );

    await recordAuditEvent(tx, {
      actorUserId: actor?.id ?? null,
      actorUsername: actor?.username ?? 'system',
      actorDisplayName: actor?.displayName ?? 'ENCO Flow System',
      actionType: result.valid ? 'BACKUP_VERIFIED' : 'BACKUP_VERIFICATION_FAILED',
      entityType: 'backup',
      entityId: result.backupId,
      afterState: {
        valid: result.valid,
        checksumMatch: result.checksumMatch,
        missingFiles: result.missingFiles,
        corruptedFiles: result.corruptedFiles,
      },
    });
  });

  return result;
}

async function importSnapshotTablesIntoDb(
  tx: SqlClient,
  snapshot: DbSnapshotPayload,
): Promise<Record<string, number>> {
  const restoredCounts: Record<string, number> = {};

  // Delete in dependency-safe order (all referencing rows before their parents).
  // Keep system_backups untouched so the restore operation and backup history remain available.
  await tx.exec(`
    DELETE FROM bom_calculations;
    DELETE FROM bom_manual_exceptions;
    DELETE FROM bom_rule_sets;
    DELETE FROM bom_rule_version_counter;
    DELETE FROM sn_switchgear_allocations;
    DELETE FROM order_attachments;
    DELETE FROM order_items;
    DELETE FROM order_tasks;
    DELETE FROM order_stations;
    DELETE FROM sn_switchgear_inventory;
    DELETE FROM door_orders;
    DELETE FROM orders;
    DELETE FROM customer_contacts;
    DELETE FROM customers;
    DELETE FROM notifications;
    DELETE FROM user_sessions;
    DELETE FROM user_departments;
    DELETE FROM login_attempts;
    DELETE FROM audit_logs;
    DELETE FROM system_settings;
    DELETE FROM app_configurations;
    DELETE FROM users;
    DELETE FROM system_meta;
  `);

  const insertRows = async (tableName: string, rows: Array<Record<string, unknown>>) => {
    let inserted = 0;
    for (const row of rows) {
      const cols = Object.keys(row);
      if (cols.length === 0) continue;
      const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
      const colNames = cols.map((c) => `"${c.replace(/"/g, '')}"`).join(', ');
      const values = cols.map((c) => {
        const val = row[c];
        if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
          return JSON.stringify(val);
        }
        return val;
      });
      await tx.query(`INSERT INTO ${tableName} (${colNames}) VALUES (${placeholders})`, values);
      inserted += 1;
    }
    restoredCounts[tableName] = inserted;
  };

  // Restore in parent-first order to satisfy foreign-key dependencies.
  await insertRows('system_meta', snapshot.tables.system_meta || []);
  await insertRows('users', snapshot.tables.users || []);
  await insertRows('bom_rule_sets', snapshot.tables.bom_rule_sets || []);
  await insertRows('notifications', snapshot.tables.notifications || []);
  await insertRows('user_departments', snapshot.tables.user_departments || []);
  await insertRows('user_sessions', snapshot.tables.user_sessions || []);
  await insertRows('login_attempts', snapshot.tables.login_attempts || []);
  await insertRows('audit_logs', snapshot.tables.audit_logs || []);
  await insertRows('system_settings', snapshot.tables.system_settings || []);
  await insertRows('bom_rule_version_counter', snapshot.tables.bom_rule_version_counter || []);
  await insertRows('app_configurations', snapshot.tables.app_configurations || []);
  await insertRows('customers', snapshot.tables.customers || []);
  await insertRows('customer_contacts', snapshot.tables.customer_contacts || []);
  await insertRows('orders', snapshot.tables.orders || []);
  await insertRows('order_stations', snapshot.tables.order_stations || []);
  await insertRows('bom_manual_exceptions', snapshot.tables.bom_manual_exceptions || []);
  await insertRows('order_items', snapshot.tables.order_items || []);
  await insertRows('order_attachments', snapshot.tables.order_attachments || []);
  await insertRows('order_tasks', snapshot.tables.order_tasks || []);
  await insertRows('sn_switchgear_inventory', snapshot.tables.sn_switchgear_inventory || []);
  await insertRows('sn_switchgear_allocations', snapshot.tables.sn_switchgear_allocations || []);
  await insertRows('door_orders', snapshot.tables.door_orders || []);
  await insertRows('bom_calculations', snapshot.tables.bom_calculations || []);
  restoredCounts.schema_migrations = (snapshot.tables.schema_migrations || []).length;

  // Synchronize serial sequence for audit_logs after explicit ID inserts
  await tx.exec(
    `SELECT setval(pg_get_serial_sequence('audit_logs', 'id'), COALESCE((SELECT MAX(id) FROM audit_logs), 1), (SELECT COUNT(*) > 0 FROM audit_logs))`,
  );

  return restoredCounts;
}

export async function testRestoreBackup(
  db: SqlExecutor,
  paths: DataRootPaths,
  rawBackupId: string,
  actor?: AuthUser | null,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<TestRestoreResult> {
  const startedMs = Date.now();
  const { result: verification, manifest, dbSnapshot } = verifyBackupPackageOnDisk(paths, rawBackupId);
  if (!verification.valid) {
    await db.query(`UPDATE system_backups SET status = 'FAILED', verified_at = NOW() WHERE id = $1`, [verification.backupId]);
    await recordAuditEvent(db, {
      actorUserId: actor?.id ?? null,
      actorUsername: actor?.username ?? 'system',
      actorDisplayName: actor?.displayName ?? 'ENCO Flow System',
      actionType: 'BACKUP_TEST_RESTORE_FAILED',
      entityType: 'backup',
      entityId: verification.backupId,
      afterState: { details: verification.details },
    });
    return {
      backupId: verification.backupId,
      passed: false,
      verifiedChecksum: false,
      restoredTables: {},
      restoredFiles: 0,
      durationMs: Date.now() - startedMs,
      details: verification.details,
    };
  }

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-test-restore-'));
  const sandboxDb = createSqlExecutor({ mode: 'pglite' });
  const filesArchiveDir = path.resolve(paths.backupRoot, 'files', verification.backupId);

  try {
    // 1. Testowo odtwórz i zweryfikuj wszystkie pliki zewnętrzne w izolowanym katalogu roboczym
    let restoredFiles = 0;
    for (const file of manifest.files || []) {
      const srcPath = path.resolve(filesArchiveDir, ...file.relativePath.split('/'));
      const dstPath = path.resolve(sandboxDir, ...file.relativePath.split('/'));
      fs.mkdirSync(path.dirname(dstPath), { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
      if (sha256File(dstPath) !== file.sha256) {
        throw new Error(`Niezgodność SHA-256 po odtworzeniu pliku testowego: ${file.relativePath}`);
      }
      restoredFiles += 1;
    }

    // 2. Testowo odtwórz schemat i tabele PostgreSQL w izolowanej bazie testowej
    await runMigrations(sandboxDb, migrationsDir);
    const restoredTables = await sandboxDb.transaction(async (tx) => importSnapshotTablesIntoDb(tx, dbSnapshot));

    for (const table of BACKUP_TABLES) {
      const expected = manifest.dbRowCounts[table] ?? 0;
      const actual = restoredTables[table] ?? 0;
      if (expected !== actual) {
        throw new Error(`Rozbieżność liczby wierszy w tabeli ${table}: oczekiwano ${expected}, odtworzono ${actual}.`);
      }
    }

    const durationMs = Date.now() - startedMs;
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE system_backups SET status = 'TEST_RESTORED', verified_at = NOW() WHERE id = $1`,
        [verification.backupId],
      );
      await recordAuditEvent(tx, {
        actorUserId: actor?.id ?? null,
        actorUsername: actor?.username ?? 'system',
        actorDisplayName: actor?.displayName ?? 'ENCO Flow System',
        actionType: 'BACKUP_TEST_RESTORED',
        entityType: 'backup',
        entityId: verification.backupId,
        afterState: { restoredTables, restoredFiles, durationMs },
      });
    });

    return {
      backupId: verification.backupId,
      passed: true,
      verifiedChecksum: true,
      restoredTables,
      restoredFiles,
      durationMs,
      details: `Testowe odtwarzanie w izolowanym środowisku zakończone sukcesem (${restoredFiles} plików, wszystkie tabele zgodne w ${durationMs} ms).`,
    };
  } catch (err: any) {
    const durationMs = Date.now() - startedMs;
    const msg = err instanceof Error ? err.message : String(err);
    await db.query(`UPDATE system_backups SET status = 'FAILED', verified_at = NOW() WHERE id = $1`, [verification.backupId]).catch(() => undefined);
    await recordAuditEvent(db, {
      actorUserId: actor?.id ?? null,
      actorUsername: actor?.username ?? 'system',
      actorDisplayName: actor?.displayName ?? 'ENCO Flow System',
      actionType: 'BACKUP_TEST_RESTORE_FAILED',
      entityType: 'backup',
      entityId: verification.backupId,
      afterState: { error: msg, durationMs },
    }).catch(() => undefined);
    return {
      backupId: verification.backupId,
      passed: false,
      verifiedChecksum: verification.checksumMatch,
      restoredTables: {},
      restoredFiles: 0,
      durationMs,
      details: `Test odtwarzania nie powiódł się: ${msg}`,
    };
  } finally {
    await sandboxDb.close().catch(() => undefined);
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

export async function restoreBackup(
  db: SqlExecutor,
  paths: DataRootPaths,
  rawBackupId: string,
  actor?: AuthUser | null,
): Promise<{
  backupId: string;
  preRestoreBackupId: string;
  restoredTables: Record<string, number>;
  restoredFiles: number;
}> {
  const { result: verification, manifest, dbSnapshot } = verifyBackupPackageOnDisk(paths, rawBackupId);
  if (!verification.valid) {
    throw new Error(`Przerwano przywracanie — kopia ${verification.backupId} nie przeszła weryfikacji integralności: ${verification.details}`);
  }

  // 1. Automatyczna kopia bezpieczeństwa przed przywróceniem
  const preRestore = await createBackup(db, paths, {
    backupType: 'pre_restore',
    actor,
    notes: `Automatyczna kopia przed przywróceniem ${verification.backupId}`,
  });

  const filesArchiveDir = path.resolve(paths.backupRoot, 'files', verification.backupId);
  const stagingRoot = path.join(paths.tempDir, `restore-stage-${randomUUID().slice(0, 8)}`);
  fs.mkdirSync(stagingRoot, { recursive: true });

  try {
    // 2. Przygotuj i zweryfikuj katalog docelowy w stagingu przed podmianą plików
    let restoredFiles = 0;
    for (const sub of EXTERNAL_SUBDIRS) {
      fs.mkdirSync(path.join(stagingRoot, sub), { recursive: true });
    }
    for (const file of manifest.files || []) {
      const srcPath = path.resolve(filesArchiveDir, ...file.relativePath.split('/'));
      const dstPath = path.resolve(stagingRoot, ...file.relativePath.split('/'));
      fs.mkdirSync(path.dirname(dstPath), { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
      if (sha256File(dstPath) !== file.sha256) {
        throw new Error(`Uszkodzony plik podczas przygotowania odtwarzania: ${file.relativePath}`);
      }
      restoredFiles += 1;
    }

    // 3. Przywróć transakcyjnie bazę PostgreSQL (przed podmianą katalogów na dysku)
    const restoredTables = await db.transaction(async (tx) => {
      const counts = await importSnapshotTablesIntoDb(tx, dbSnapshot);
      await recordAuditEvent(tx, {
        actorUserId: actor?.id ?? null,
        actorUsername: actor?.username ?? 'system',
        actorDisplayName: actor?.displayName ?? 'ENCO Flow System',
        actionType: 'BACKUP_RESTORED',
        entityType: 'backup',
        entityId: verification.backupId,
        afterState: {
          preRestoreBackupId: preRestore.id,
          restoredTables: counts,
          restoredFiles,
        },
      });
      return counts;
    });

    // 4. Atomowa podmiana podkatalogów files / documents / templates / manifest
    for (const sub of EXTERNAL_SUBDIRS) {
      const liveSub = path.join(paths.dataRoot, sub);
      const stagedSub = path.join(stagingRoot, sub);
      const oldSub = path.join(paths.tempDir, `old-${sub}-${Date.now()}`);
      if (fs.existsSync(liveSub)) {
        fs.renameSync(liveSub, oldSub);
      }
      fs.renameSync(stagedSub, liveSub);
      if (fs.existsSync(oldSub)) {
        fs.rmSync(oldSub, { recursive: true, force: true });
      }
    }
    const stagedManifest = path.join(stagingRoot, 'system', 'manifest.json');
    if (fs.existsSync(stagedManifest)) {
      const tmpManifest = `${paths.manifestFile}.${process.pid}.${Date.now()}.tmp`;
      fs.copyFileSync(stagedManifest, tmpManifest);
      fs.renameSync(tmpManifest, paths.manifestFile);
    }

    return {
      backupId: verification.backupId,
      preRestoreBackupId: preRestore.id,
      restoredTables,
      restoredFiles,
    };
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}
