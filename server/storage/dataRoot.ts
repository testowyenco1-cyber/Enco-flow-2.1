import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'node:crypto';
import type { StorageLockInfo } from '../../shared/types/system.ts';

export interface DataRootPaths {
  dataRoot: string;
  backupRoot: string;
  pgDataDir?: string;
  systemDir: string;
  manifestFile: string;
  lockFile: string;
  migrationReportsDir: string;
  filesDir: string;
  ordersFilesDir: string;
  doorOrdersFilesDir: string;
  catalogsFilesDir: string;
  documentsDir: string;
  ordersDocumentsDir: string;
  templatesDir: string;
  backupsDir: string;
  logsDir: string;
  tempDir: string;
  tempUploadsDir: string;
  tempExportsDir: string;
}

export interface InstallationManifest {
  installationId: string;
  schemaVersion: string;
  dbEngine: 'postgres' | 'pglite';
  createdAt: string;
  updatedAt: string;
}

export class LockConflictError extends Error {
  readonly existingLock: StorageLockInfo;
  constructor(message: string, existingLock: StorageLockInfo) {
    super(message);
    this.name = 'LockConflictError';
    this.existingLock = existingLock;
  }
}

export function normalizeComparablePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isSameOrSubPath(parentPath: string, candidatePath: string): boolean {
  const parent = normalizeComparablePath(parentPath);
  const candidate = normalizeComparablePath(candidatePath);
  if (parent === candidate) return true;
  const parentWithSep = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return candidate.startsWith(parentWithSep);
}

export function buildDataRootPaths(dataRoot: string, backupRoot: string, pgDataDir?: string): DataRootPaths {
  const resolvedRoot = path.resolve(dataRoot);
  const resolvedBackup = path.resolve(backupRoot);
  const systemDir = path.join(resolvedRoot, 'system');
  const filesDir = path.join(resolvedRoot, 'files');
  const documentsDir = path.join(resolvedRoot, 'documents');
  const tempDir = path.join(resolvedRoot, 'temp');

  return {
    dataRoot: resolvedRoot,
    backupRoot: resolvedBackup,
    pgDataDir: pgDataDir ? path.resolve(pgDataDir) : undefined,
    systemDir,
    manifestFile: path.join(systemDir, 'manifest.json'),
    lockFile: path.join(systemDir, 'storage.lock'),
    migrationReportsDir: path.join(systemDir, 'migration_reports'),
    filesDir,
    ordersFilesDir: path.join(filesDir, 'orders'),
    doorOrdersFilesDir: path.join(filesDir, 'door_orders'),
    catalogsFilesDir: path.join(filesDir, 'catalogs'),
    documentsDir,
    ordersDocumentsDir: path.join(documentsDir, 'orders'),
    templatesDir: path.join(resolvedRoot, 'templates'),
    backupsDir: path.join(resolvedRoot, 'backups'),
    logsDir: path.join(resolvedRoot, 'logs'),
    tempDir,
    tempUploadsDir: path.join(tempDir, 'uploads'),
    tempExportsDir: path.join(tempDir, 'exports'),
  };
}

export function getDefaultDevExternalRoots(): { dataRoot: string; backupRoot: string; pgDataDir: string } {
  const base = path.join(os.tmpdir(), 'enco-flow-3-dev');
  return {
    dataRoot: path.join(base, 'data-root'),
    backupRoot: path.join(base, 'backup-root'),
    pgDataDir: path.join(base, 'pgdata'),
  };
}

export function ensureDataRootDirectoryTree(paths: DataRootPaths): void {
  const dirs = [
    paths.dataRoot,
    paths.systemDir,
    paths.migrationReportsDir,
    paths.filesDir,
    paths.ordersFilesDir,
    paths.doorOrdersFilesDir,
    paths.catalogsFilesDir,
    paths.documentsDir,
    paths.ordersDocumentsDir,
    paths.templatesDir,
    paths.backupsDir,
    paths.logsDir,
    paths.tempDir,
    paths.tempUploadsDir,
    paths.tempExportsDir,
    paths.backupRoot,
    path.join(paths.backupRoot, 'db'),
    path.join(paths.backupRoot, 'files'),
    path.join(paths.backupRoot, 'manifests'),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function verifyDirectoryWritable(dirPath: string): void {
  const probePath = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}.tmp`);
  fs.writeFileSync(probePath, 'ok', 'utf-8');
  const readBack = fs.readFileSync(probePath, 'utf-8');
  fs.unlinkSync(probePath);
  if (readBack !== 'ok') {
    throw new Error(`Nieudana weryfikacja zapisu/odczytu w katalogu: ${dirPath}`);
  }
}

export function readManifestIfPresent(manifestPath: string): InstallationManifest | null {
  if (!fs.existsSync(manifestPath)) return null;
  const raw = fs.readFileSync(manifestPath, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<InstallationManifest>;
  if (!parsed || typeof parsed.installationId !== 'string' || !parsed.installationId) {
    throw new Error(`Uszkodzony plik manifestu instalacji: ${manifestPath}`);
  }
  return {
    installationId: parsed.installationId,
    schemaVersion: String(parsed.schemaVersion || '0001'),
    dbEngine: parsed.dbEngine === 'postgres' ? 'postgres' : 'pglite',
    createdAt: String(parsed.createdAt || new Date().toISOString()),
    updatedAt: String(parsed.updatedAt || new Date().toISOString()),
  };
}

export function writeManifestAtomically(manifestPath: string, manifest: InstallationManifest): void {
  const tempPath = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(manifest, null, 2), 'utf-8');
  fs.renameSync(tempPath, manifestPath);
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    if (err?.code === 'EPERM') return true;
    return false;
  }
}

export function readLockFile(lockPath: string): StorageLockInfo | null {
  if (!fs.existsSync(lockPath)) return null;
  try {
    const raw = fs.readFileSync(lockPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StorageLockInfo>;
    if (!parsed || typeof parsed.instanceId !== 'string') return null;
    return {
      lockId: String(parsed.lockId || ''),
      instanceId: parsed.instanceId,
      hostname: String(parsed.hostname || ''),
      pid: Number(parsed.pid || 0),
      acquiredAt: String(parsed.acquiredAt || ''),
      heartbeatAt: String(parsed.heartbeatAt || ''),
      expiresAt: String(parsed.expiresAt || ''),
      staleRecovered: Boolean(parsed.staleRecovered),
    };
  } catch {
    return null;
  }
}

export function isLockStale(lock: StorageLockInfo, nowMs: number = Date.now()): boolean {
  const expiresMs = Date.parse(lock.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return true;
  }
  if (lock.hostname === os.hostname() && lock.pid > 0 && !isProcessAlive(lock.pid)) {
    return true;
  }
  return false;
}

export function acquireFileStorageLock(
  lockPath: string,
  instanceId: string,
  ttlMs: number = 60_000,
): StorageLockInfo {
  const now = new Date();
  const buildLock = (staleRecovered: boolean): StorageLockInfo => ({
    lockId: randomUUID(),
    instanceId,
    hostname: os.hostname(),
    pid: process.pid,
    acquiredAt: now.toISOString(),
    heartbeatAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    staleRecovered,
  });

  const tryCreateExclusive = (lock: StorageLockInfo): boolean => {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify(lock, null, 2), 'utf-8');
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err: any) {
      if (err?.code === 'EEXIST') return false;
      throw err;
    }
  };

  const initialLock = buildLock(false);
  if (tryCreateExclusive(initialLock)) {
    return initialLock;
  }

  const existing = readLockFile(lockPath);
  if (existing && !isLockStale(existing, now.getTime()) && existing.instanceId !== instanceId) {
    throw new LockConflictError(
      `Katalog danych jest zablokowany przez aktywną instancję (${existing.hostname}, PID ${existing.pid}, wygasa ${existing.expiresAt}).`,
      existing,
    );
  }

  // Remove stale or corrupted lock and retry exclusive acquisition once
  try {
    fs.unlinkSync(lockPath);
  } catch (err: any) {
    if (err?.code !== 'ENOENT') throw err;
  }

  const recoveredLock = buildLock(Boolean(existing));
  if (!tryCreateExclusive(recoveredLock)) {
    const raced = readLockFile(lockPath);
    if (raced) {
      throw new LockConflictError(
        `Wyścig podczas przejmowania blokady katalogu przez instancję ${raced.hostname} (PID ${raced.pid}).`,
        raced,
      );
    }
    throw new Error(`Nie udało się utworzyć pliku blokady: ${lockPath}`);
  }
  return recoveredLock;
}

export function refreshFileStorageLock(lockPath: string, lock: StorageLockInfo, ttlMs: number = 60_000): StorageLockInfo {
  const current = readLockFile(lockPath);
  if (!current || current.instanceId !== lock.instanceId) {
    throw new LockConflictError(
      'Utracono wyłączną blokadę katalogu danych (blokada została przejęta lub usunięta).',
      current || lock,
    );
  }
  const now = new Date();
  const updated: StorageLockInfo = {
    ...lock,
    heartbeatAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
  };
  const tempPath = `${lockPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(updated, null, 2), 'utf-8');
  fs.renameSync(tempPath, lockPath);
  return updated;
}

export function releaseFileStorageLock(lockPath: string, instanceId: string): void {
  const current = readLockFile(lockPath);
  if (current && current.instanceId === instanceId) {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore if already removed
    }
  }
}

export function cleanupExpiredTempFiles(tempDirs: string[], maxAgeMs: number = 24 * 60 * 60 * 1000): number {
  let removed = 0;
  const cutoff = Date.now() - maxAgeMs;
  for (const dir of tempDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs < cutoff) {
          fs.rmSync(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // ignore transient file errors
      }
    }
  }
  return removed;
}

export function resolveOrderFilesDir(paths: DataRootPaths, orderId: string, subfolderKey?: string): string {
  const safeOrderId = String(orderId || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (!safeOrderId) throw new Error('Wymagany jest niezmienny identyfikator zlecenia (orderId).');
  const baseDir = path.resolve(paths.ordersFilesDir, safeOrderId);
  if (!baseDir.startsWith(paths.ordersFilesDir + path.sep)) {
    throw new Error('Nieprawidłowa ścieżka katalogu zlecenia.');
  }
  if (!subfolderKey) return baseDir;
  const safeSubfolder = String(subfolderKey).trim().replace(/[<>:"/\\|?*]+/g, '_').replace(/^\.+/, '');
  const fullPath = path.resolve(baseDir, safeSubfolder);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    throw new Error('Nieprawidłowa ścieżka podfolderu zlecenia.');
  }
  return fullPath;
}
