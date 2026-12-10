import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'node:crypto';
import type {
  FailureReasonCode,
  RuntimeHealthState,
  StartupCheckItem,
  StartupScenario,
  StorageLockInfo,
} from '../../shared/types/system.ts';
import { createSqlExecutor, resolveDbConnectionConfig, type SqlExecutor } from '../db/sqlExecutor.ts';
import { runMigrations, getAppliedMigrations, DEFAULT_MIGRATIONS_DIR } from '../db/migrator.ts';
import {
  acquireFileStorageLock,
  buildDataRootPaths,
  cleanupExpiredTempFiles,
  ensureDataRootDirectoryTree,
  getDefaultDevExternalRoots,
  isSameOrSubPath,
  readManifestIfPresent,
  refreshFileStorageLock,
  releaseFileStorageLock,
  verifyDirectoryWritable,
  writeManifestAtomically,
  LockConflictError,
  type DataRootPaths,
  type InstallationManifest,
} from './dataRoot.ts';

export interface StartupContext {
  health: RuntimeHealthState;
  executor: SqlExecutor | null;
  paths: DataRootPaths | null;
  instanceId: string;
  lockHeartbeatTimer: NodeJS.Timeout | null;
  shutdown: () => Promise<void>;
}

export interface StartupOptions {
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  migrationsDir?: string;
  lockTtlMs?: number;
  heartbeatIntervalMs?: number;
  existingExecutor?: SqlExecutor;
}

interface SystemMetaRow {
  installation_id: string;
  schema_version: string;
  db_engine: string;
}

async function acquireDbInstanceLock(
  executor: SqlExecutor,
  instanceId: string,
  ttlMs: number,
): Promise<{ ok: true } | { ok: false; detail: string }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  const existing = await executor.query<{
    instance_id: string;
    hostname: string;
    pid: number;
    expires_at: string;
  }>(
    `SELECT instance_id, hostname, pid, expires_at::text AS expires_at
     FROM instance_locks WHERE lock_name = 'primary_runtime'`,
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    const rowExpiresMs = Date.parse(String(row.expires_at));
    if (row.instance_id !== instanceId && Number.isFinite(rowExpiresMs) && rowExpiresMs > now.getTime()) {
      return {
        ok: false,
        detail: `Aktywna blokada DB przez ${row.hostname} (PID ${row.pid}, wygasa ${row.expires_at}).`,
      };
    }
  }

  await executor.query(
    `INSERT INTO instance_locks (lock_name, instance_id, hostname, pid, acquired_at, heartbeat_at, expires_at)
     VALUES ('primary_runtime', $1, $2, $3, NOW(), NOW(), $4::timestamptz)
     ON CONFLICT (lock_name) DO UPDATE SET
       instance_id = EXCLUDED.instance_id,
       hostname = EXCLUDED.hostname,
       pid = EXCLUDED.pid,
       acquired_at = NOW(),
       heartbeat_at = NOW(),
       expires_at = EXCLUDED.expires_at`,
    [instanceId, os.hostname(), process.pid, expiresAt],
  );
  return { ok: true };
}

export async function initializeAndValidateEnvironment(options: StartupOptions = {}): Promise<StartupContext> {
  const env = options.env ?? process.env;
  const repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const lockTtlMs = options.lockTtlMs ?? 60_000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
  const isProd = env.NODE_ENV === 'production' || env.ENCO_FLOW_STRICT_ENV === 'true';
  const requireExplicitInit = env.ENCO_FLOW_REQUIRE_EXPLICIT_INIT === 'true';
  const allowInit = env.ENCO_FLOW_ALLOW_INIT === 'true' || !requireExplicitInit;

  const instanceId = randomUUID();
  const checks: StartupCheckItem[] = [];
  const startedAt = new Date().toISOString();

  let executor: SqlExecutor | null = options.existingExecutor ?? null;
  let paths: DataRootPaths | null = null;
  let activeLock: StorageLockInfo | undefined;
  let heartbeatTimer: NodeJS.Timeout | null = null;

  const fail = async (
    failureCode: FailureReasonCode,
    failureMessage: string,
    step: number,
    stepName: string,
    scenario: StartupScenario = 'FAILURE_FAIL_SAFE',
  ): Promise<StartupContext> => {
    checks.push({ step, name: stepName, ok: false, detail: failureMessage });
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (activeLock && paths) {
      releaseFileStorageLock(paths.lockFile, instanceId);
    }
    return {
      health: {
        status: 'fail_safe',
        scenario,
        failureCode,
        failureMessage,
        dbEngine: executor?.engine ?? 'postgres',
        dataRootPath: paths?.dataRoot,
        backupRootPath: paths?.backupRoot,
        backupOnSameRoot: paths ? isSameOrSubPath(paths.dataRoot, paths.backupRoot) : false,
        startedAt,
        checks,
        appliedMigrations: [],
      },
      executor,
      paths,
      instanceId,
      lockHeartbeatTimer: null,
      shutdown: async () => {
        if (executor && !options.existingExecutor) {
          await executor.close().catch(() => undefined);
        }
      },
    };
  };

  // Step 1: Resolve external directories (never default to repository directory in production)
  const defaults = getDefaultDevExternalRoots();
  const rawDataRoot = env.ENCO_FLOW_DATA_ROOT?.trim() || (isProd ? '' : defaults.dataRoot);
  const rawBackupRoot = env.ENCO_FLOW_BACKUP_ROOT?.trim() || (isProd ? '' : defaults.backupRoot);
  const rawPgDataDir = env.ENCO_FLOW_PGDATA_DIR?.trim() || (isProd ? undefined : defaults.pgDataDir);

  if (!rawDataRoot) {
    return fail(
      'MISSING_DATA_ROOT_ENV',
      'Brak wymaganej zmiennej środowiskowej ENCO_FLOW_DATA_ROOT w trybie produkcyjnym.',
      1,
      'Konfiguracja zmiennych środowiskowych',
    );
  }
  if (!rawBackupRoot) {
    return fail(
      'MISSING_BACKUP_ROOT_ENV',
      'Brak wymaganej zmiennej środowiskowej ENCO_FLOW_BACKUP_ROOT w trybie produkcyjnym.',
      1,
      'Konfiguracja zmiennych środowiskowych',
    );
  }

  paths = buildDataRootPaths(rawDataRoot, rawBackupRoot, rawPgDataDir);
  checks.push({
    step: 1,
    name: 'Konfiguracja zmiennych środowiskowych',
    ok: true,
    detail: `DATA_ROOT=${paths.dataRoot}, BACKUP_ROOT=${paths.backupRoot}`,
  });

  // Step 2: Enforce path separation (outside repository, separate from PGDATA, backup outside data root)
  if (isSameOrSubPath(repoRoot, paths.dataRoot) || isSameOrSubPath(paths.dataRoot, repoRoot)) {
    return fail(
      'PATH_CONFLICT_REPO',
      `ENCO_FLOW_DATA_ROOT (${paths.dataRoot}) nie może znajdować się w katalogu kodu aplikacji (${repoRoot}).`,
      2,
      'Izolacja ścieżek od kodu i bazy danych',
    );
  }
  if (isSameOrSubPath(repoRoot, paths.backupRoot)) {
    return fail(
      'PATH_CONFLICT_REPO',
      `ENCO_FLOW_BACKUP_ROOT (${paths.backupRoot}) nie może znajdować się w katalogu kodu aplikacji (${repoRoot}).`,
      2,
      'Izolacja ścieżek od kodu i bazy danych',
    );
  }
  if (isSameOrSubPath(paths.dataRoot, paths.backupRoot) || isSameOrSubPath(paths.backupRoot, paths.dataRoot)) {
    return fail(
      'BACKUP_INSIDE_DATA_ROOT',
      `ENCO_FLOW_BACKUP_ROOT (${paths.backupRoot}) musi być niezależną lokalizacją poza ENCO_FLOW_DATA_ROOT (${paths.dataRoot}).`,
      2,
      'Izolacja ścieżek od kodu i bazy danych',
    );
  }
  const pgDataToCheck = env.PGDATA?.trim() || paths.pgDataDir;
  if (
    pgDataToCheck &&
    (isSameOrSubPath(paths.filesDir, pgDataToCheck) ||
      isSameOrSubPath(paths.documentsDir, pgDataToCheck) ||
      isSameOrSubPath(pgDataToCheck, paths.filesDir) ||
      isSameOrSubPath(pgDataToCheck, paths.documentsDir))
  ) {
    return fail(
      'PATH_CONFLICT_DB',
      `Katalog danych PostgreSQL (${pgDataToCheck}) nie może pokrywać się z katalogiem plików/dokumentów aplikacji.`,
      2,
      'Izolacja ścieżek od kodu i bazy danych',
    );
  }
  checks.push({
    step: 2,
    name: 'Izolacja ścieżek od kodu i bazy danych',
    ok: true,
    detail: 'Katalog danych, katalog kopii zapasowych, kod aplikacji oraz dane PostgreSQL są rozdzielone.',
  });

  // Step 3: Probe PostgreSQL connectivity & existing system_meta (read-only)
  let dbMeta: SystemMetaRow | null = null;
  let dbReachable = false;
  try {
    if (!executor) {
      const dbConfig = resolveDbConnectionConfig(env, paths.pgDataDir);
      if (isProd && dbConfig.mode !== 'postgres') {
        return fail(
          'POSTGRES_REQUIRED_IN_PRODUCTION',
          'W środowisku produkcyjnym wymagane jest zewnętrzne PostgreSQL. Ustaw DATABASE_URL albo PGHOST, PGPORT, PGUSER, PGPASSWORD i PGDATABASE. Wbudowana baza PGlite nie może być używana jako baza produkcyjna.',
          3,
          'Wymagane zewnętrzne PostgreSQL',
        );
      }
      if (dbConfig.mode === 'pglite' && dbConfig.pgDataDir && !fs.existsSync(dbConfig.pgDataDir)) {
        // Do not pre-create PGDATA if manifest already exists without DB!
        // We check disk first before initializing embedded PGDATA.
      }
      const hasDiskManifestBeforeDb = fs.existsSync(paths.manifestFile);
      if (dbConfig.mode === 'pglite' && hasDiskManifestBeforeDb && dbConfig.pgDataDir && !fs.existsSync(dbConfig.pgDataDir)) {
        return fail(
          'MISSING_OR_UNREACHABLE_DB_FOR_EXISTING_DATA',
          `Wykryto istniejący manifest instalacji (${paths.manifestFile}), lecz brak katalogu bazy danych (${dbConfig.pgDataDir}). Zatrzymano w trybie Fail-Safe.`,
          3,
          'Połączenie z PostgreSQL i kontrola stanu bazy',
        );
      }
      executor = createSqlExecutor(dbConfig);
    }

    await executor.query('SELECT 1 AS ok');
    dbReachable = true;

    const metaTable = await executor.query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'system_meta'
      ) AS exists`,
    );
    if (metaTable.rows[0]?.exists) {
      const metaRes = await executor.query<SystemMetaRow>(
        `SELECT installation_id, schema_version, db_engine FROM system_meta WHERE id = 1`,
      );
      if (metaRes.rows.length > 0) {
        dbMeta = metaRes.rows[0];
      }
    }
    checks.push({
      step: 3,
      name: 'Połączenie z PostgreSQL i kontrola stanu bazy',
      ok: true,
      detail: dbMeta
        ? `Połączono (${executor.engine}), wykryto istniejącą instalację ${dbMeta.installation_id}.`
        : `Połączono (${executor.engine}), czysta baza danych (brak system_meta).`,
    });
  } catch (err: any) {
    return fail(
      'MISSING_OR_UNREACHABLE_DB_FOR_EXISTING_DATA',
      `Brak połączenia z PostgreSQL: ${err instanceof Error ? err.message : String(err)}`,
      3,
      'Połączenie z PostgreSQL i kontrola stanu bazy',
    );
  }

  // Step 4: Inspect ENCO_FLOW_DATA_ROOT and manifest.json WITHOUT creating missing files prematurely
  const dataRootExists = fs.existsSync(paths.dataRoot);
  let diskManifest: InstallationManifest | null = null;
  try {
    diskManifest = dataRootExists ? readManifestIfPresent(paths.manifestFile) : null;
  } catch (err: any) {
    return fail(
      'MISSING_DATA_ROOT_FOR_EXISTING_DB',
      err instanceof Error ? err.message : 'Błąd odczytu manifestu instalacji.',
      4,
      'Weryfikacja katalogu danych i manifestu',
    );
  }
  checks.push({
    step: 4,
    name: 'Weryfikacja katalogu danych i manifestu',
    ok: true,
    detail: diskManifest
      ? `Wykryto manifest instalacji ${diskManifest.installationId}.`
      : dataRootExists
        ? 'Katalog istnieje, brak pliku system/manifest.json.'
        : 'Katalog danych jeszcze nie istnieje.',
  });

  // Step 5: Decide exact startup scenario (FIRST_RUN vs EXISTING_OK vs FAILURE_FAIL_SAFE)
  let scenario: StartupScenario;
  if (dbMeta && (!dataRootExists || !diskManifest)) {
    return fail(
      'MISSING_DATA_ROOT_FOR_EXISTING_DB',
      `Baza PostgreSQL posiada już instalację (${dbMeta.installation_id}), ale katalog danych lub manifest (${paths.manifestFile}) nie istnieje / dysk nie jest zamontowany. Zablokowano automatyczne tworzenie pustego katalogu.`,
      5,
      'Rozróżnienie scenariusza uruchomienia',
    );
  }
  if (!dbMeta && diskManifest) {
    return fail(
      'MISSING_OR_UNREACHABLE_DB_FOR_EXISTING_DATA',
      `Na dysku istnieje manifest instalacji (${diskManifest.installationId}), ale baza PostgreSQL nie zawiera rekordu tej instalacji. Zablokowano nadpisanie istniejącego katalogu.`,
      5,
      'Rozróżnienie scenariusza uruchomienia',
    );
  }
  if (dbMeta && diskManifest) {
    if (dbMeta.installation_id !== diskManifest.installationId) {
      return fail(
        'INSTALLATION_ID_MISMATCH',
        `Niezgodność identyfikatora instalacji między PostgreSQL (${dbMeta.installation_id}) a dyskiem (${diskManifest.installationId}).`,
        5,
        'Rozróżnienie scenariusza uruchomienia',
      );
    }
    scenario = 'EXISTING_OK';
  } else {
    if (!allowInit) {
      return fail(
        'INIT_NOT_EXPLICITLY_ALLOWED',
        'Wykryto pustą bazę i pusty katalog danych, lecz ENCO_FLOW_ALLOW_INIT nie jest ustawione na true przy włączonym ENCO_FLOW_REQUIRE_EXPLICIT_INIT.',
        5,
        'Rozróżnienie scenariusza uruchomienia',
      );
    }
    scenario = 'FIRST_RUN';
  }
  checks.push({
    step: 5,
    name: 'Rozróżnienie scenariusza uruchomienia',
    ok: true,
    detail: scenario === 'FIRST_RUN' ? 'Scenariusz: PIERWSZE URUCHOMIENIE' : 'Scenariusz: KOLEJNE URUCHOMIENIE ISTNIEJĄCEJ INSTALACJI',
  });

  // Step 6: Prepare directory tree (only allowed now!) and verify write permissions on DATA_ROOT and BACKUP_ROOT
  try {
    ensureDataRootDirectoryTree(paths);
    verifyDirectoryWritable(paths.tempDir);
  } catch (err: any) {
    return fail(
      'DATA_ROOT_NOT_WRITABLE',
      `Brak możliwości zapisu w ENCO_FLOW_DATA_ROOT (${paths.dataRoot}): ${err instanceof Error ? err.message : String(err)}`,
      6,
      'Test zapisu i uprawnień katalogów zewnętrznych',
    );
  }
  try {
    verifyDirectoryWritable(paths.backupRoot);
  } catch (err: any) {
    return fail(
      'BACKUP_ROOT_NOT_WRITABLE',
      `Brak możliwości zapisu w ENCO_FLOW_BACKUP_ROOT (${paths.backupRoot}): ${err instanceof Error ? err.message : String(err)}`,
      6,
      'Test zapisu i uprawnień katalogów zewnętrznych',
    );
  }
  checks.push({
    step: 6,
    name: 'Test zapisu i uprawnień katalogów zewnętrznych',
    ok: true,
    detail: 'Zapis i odczyt testowy powiódł się w DATA_ROOT oraz BACKUP_ROOT.',
  });

  // Step 7: Acquire filesystem storage.lock with stale lock recovery
  try {
    activeLock = acquireFileStorageLock(paths.lockFile, instanceId, lockTtlMs);
    checks.push({
      step: 7,
      name: 'Blokada wyłączna katalogu (storage.lock)',
      ok: true,
      detail: activeLock.staleRecovered
        ? `Przejęto wygasłą/martwą blokadę (nowy lockId=${activeLock.lockId}).`
        : `Utworzono blokadę instancji ${instanceId}.`,
    });
  } catch (err: any) {
    const message = err instanceof LockConflictError ? err.message : String(err);
    return fail('LOCK_CONFLICT', message, 7, 'Blokada wyłączna katalogu (storage.lock)');
  }

  // Step 8: Run PostgreSQL migrations
  let appliedMigrations: string[] = [];
  let latestSchemaVersion = '0001_init_foundation';
  try {
    const migrationResult = await runMigrations(executor, migrationsDir);
    const records = await getAppliedMigrations(executor);
    appliedMigrations = records.map((r) => r.version);
    latestSchemaVersion = appliedMigrations[appliedMigrations.length - 1] || latestSchemaVersion;
    checks.push({
      step: 8,
      name: 'Migracje schematu PostgreSQL',
      ok: true,
      detail:
        migrationResult.appliedNow.length > 0
          ? `Zastosowano nowe migracje: ${migrationResult.appliedNow.join(', ')}`
          : `Schemat aktualny (${appliedMigrations.length} migracji).`,
    });
  } catch (err: any) {
    return fail(
      'MIGRATION_FAILED',
      `Błąd migracji PostgreSQL: ${err instanceof Error ? err.message : String(err)}`,
      8,
      'Migracje schematu PostgreSQL',
    );
  }

  // Step 9: Acquire DB-level distributed lock in instance_locks
  const dbLockResult = await acquireDbInstanceLock(executor, instanceId, lockTtlMs);
  if (!dbLockResult.ok) {
    return fail('LOCK_CONFLICT', dbLockResult.detail, 9, 'Rozproszona blokada bazy danych (instance_locks)');
  }
  checks.push({
    step: 9,
    name: 'Rozproszona blokada bazy danych (instance_locks)',
    ok: true,
    detail: `Zarejestrowano blokadę w PostgreSQL dla instancji ${instanceId}.`,
  });

  // Step 10: Synchronize system_meta and system/manifest.json
  const installationId = dbMeta?.installation_id || randomUUID();
  const nowIso = new Date().toISOString();
  const nextManifest: InstallationManifest = {
    installationId,
    schemaVersion: latestSchemaVersion,
    dbEngine: executor.engine,
    createdAt: diskManifest?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await executor.query(
    `INSERT INTO system_meta (id, installation_id, schema_version, db_engine, created_at, updated_at)
     VALUES (1, $1, $2, $3, NOW(), NOW())
     ON CONFLICT (id) DO UPDATE SET
       schema_version = EXCLUDED.schema_version,
       db_engine = EXCLUDED.db_engine,
       updated_at = NOW()`,
    [installationId, latestSchemaVersion, executor.engine],
  );
  writeManifestAtomically(paths.manifestFile, nextManifest);
  checks.push({
    step: 10,
    name: 'Synchronizacja metadanych instalacji (DB <-> manifest)',
    ok: true,
    detail: `Zatwierdzono installationId=${installationId}, schema=${latestSchemaVersion}.`,
  });

  // Step 11: Clean expired temp files and expired DB sessions
  const cleanedTemp = cleanupExpiredTempFiles([paths.tempUploadsDir, paths.tempExportsDir]);
  await executor.query(`DELETE FROM user_sessions WHERE expires_at <= NOW() OR revoked_at IS NOT NULL`);
  checks.push({
    step: 11,
    name: 'Higiena plików tymczasowych i wygasłych sesji',
    ok: true,
    detail: `Usunięto przeterminowanych obiektów temp: ${cleanedTemp}.`,
  });

  // Step 12: Record startup audit event & start lock heartbeat
  await executor.query(
    `INSERT INTO audit_logs (
       actor_user_id, actor_username, actor_display_name,
       action_type, entity_type, entity_id,
       after_state, metadata
     ) VALUES (NULL, 'system', 'ENCO Flow System', $1, 'system', $2, $3::jsonb, $4::jsonb)`,
    [
      scenario === 'FIRST_RUN' ? 'SYSTEM_FIRST_RUN_INITIALIZED' : 'SYSTEM_STARTUP_VERIFIED',
      installationId,
      JSON.stringify({ scenario, dbEngine: executor.engine, schemaVersion: latestSchemaVersion }),
      JSON.stringify({ staleLockRecovered: Boolean(activeLock.staleRecovered), hostname: os.hostname(), pid: process.pid }),
    ],
  );
  checks.push({
    step: 12,
    name: 'Rejestracja zdarzenia startowego w dzienniku audytu',
    ok: true,
    detail: `Zapisano zdarzenie ${scenario} w audit_logs.`,
  });

  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      try {
        if (activeLock && paths) {
          activeLock = refreshFileStorageLock(paths.lockFile, activeLock, lockTtlMs);
        }
        const nextExpires = new Date(Date.now() + lockTtlMs).toISOString();
        void executor
          ?.query(
            `UPDATE instance_locks SET heartbeat_at = NOW(), expires_at = $1::timestamptz
             WHERE lock_name = 'primary_runtime' AND instance_id = $2`,
            [nextExpires, instanceId],
          )
          .catch(() => undefined);
      } catch (err) {
        console.error('[ENCO FLOW] Błąd odświeżania blokady storage.lock:', err);
      }
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  }

  const shutdown = async () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (paths) {
      releaseFileStorageLock(paths.lockFile, instanceId);
    }
    if (executor && dbReachable) {
      await executor
        .query(`DELETE FROM instance_locks WHERE lock_name = 'primary_runtime' AND instance_id = $1`, [instanceId])
        .catch(() => undefined);
      if (!options.existingExecutor) {
        await executor.close().catch(() => undefined);
      }
    }
  };

  return {
    health: {
      status: 'ok',
      scenario,
      dbEngine: executor.engine,
      installationId,
      schemaVersion: latestSchemaVersion,
      dataRootPath: paths.dataRoot,
      backupRootPath: paths.backupRoot,
      backupOnSameRoot: false,
      startedAt,
      checks,
      lock: activeLock,
      appliedMigrations,
    },
    executor,
    paths,
    instanceId,
    lockHeartbeatTimer: heartbeatTimer,
    shutdown,
  };
}
