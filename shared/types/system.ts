export type StartupScenario = 'FIRST_RUN' | 'EXISTING_OK' | 'FAILURE_FAIL_SAFE';

export type FailureReasonCode =
  | 'MISSING_DATA_ROOT_ENV'
  | 'MISSING_BACKUP_ROOT_ENV'
  | 'PATH_CONFLICT_REPO'
  | 'PATH_CONFLICT_DB'
  | 'BACKUP_INSIDE_DATA_ROOT'
  | 'DATA_ROOT_NOT_WRITABLE'
  | 'BACKUP_ROOT_NOT_WRITABLE'
  | 'MISSING_DATA_ROOT_FOR_EXISTING_DB'
  | 'MISSING_OR_UNREACHABLE_DB_FOR_EXISTING_DATA'
  | 'POSTGRES_REQUIRED_IN_PRODUCTION'
  | 'INSTALLATION_ID_MISMATCH'
  | 'INIT_NOT_EXPLICITLY_ALLOWED'
  | 'LOCK_CONFLICT'
  | 'MIGRATION_FAILED';

export interface StartupCheckItem {
  step: number;
  name: string;
  ok: boolean;
  detail: string;
}

export interface StorageLockInfo {
  lockId: string;
  instanceId: string;
  hostname: string;
  pid: number;
  acquiredAt: string;
  heartbeatAt: string;
  expiresAt: string;
  staleRecovered?: boolean;
}

export interface RuntimeHealthState {
  status: 'ok' | 'fail_safe';
  scenario: StartupScenario;
  failureCode?: FailureReasonCode;
  failureMessage?: string;
  dbEngine: 'postgres' | 'pglite';
  installationId?: string;
  schemaVersion?: string;
  dataRootPath?: string;
  backupRootPath?: string;
  backupOnSameRoot: boolean;
  startedAt: string;
  checks: StartupCheckItem[];
  lock?: StorageLockInfo;
  appliedMigrations: string[];
  legacyUsersImportedCount?: number;
}

export interface AuditLogEntry {
  id: number;
  actorUserId: string | null;
  actorUsername: string;
  actorDisplayName: string;
  actionType: string;
  entityType: string;
  entityId: string | null;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface BackupRecord {
  id: string;
  backupType: 'manual' | 'scheduled' | 'pre_restore';
  targetRoot: string;
  manifestPath: string;
  dbSnapshotPath: string;
  filesArchivePath: string;
  checksumSha256: string;
  dbRowCounts: Record<string, number>;
  fileCount: number;
  totalBytes: number;
  status: 'CREATED' | 'VERIFIED' | 'TEST_RESTORED' | 'FAILED';
  verifiedAt: string | null;
  createdByUserId: string | null;
  createdAt: string;
  notes: string | null;
}

export interface BackupVerificationResult {
  backupId: string;
  valid: boolean;
  checksumMatch: boolean;
  missingFiles: string[];
  corruptedFiles: string[];
  checkedFiles: number;
  verifiedAt: string;
  details: string;
}

export interface TestRestoreResult {
  backupId: string;
  passed: boolean;
  verifiedChecksum: boolean;
  restoredTables: Record<string, number>;
  restoredFiles: number;
  durationMs: number;
  details: string;
}
