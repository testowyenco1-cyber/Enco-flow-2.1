import type {
  AuditLogEntry,
  BackupRecord,
  BackupVerificationResult,
  RuntimeHealthState,
  StartupScenario,
  TestRestoreResult,
} from '../../shared/types/system';

export type {
  AuditLogEntry,
  BackupRecord,
  BackupVerificationResult,
  RuntimeHealthState,
  TestRestoreResult,
};

export interface PublicHealthStatus {
  status: 'ok' | 'fail_safe';
  scenario: StartupScenario;
  ready: boolean;
  failureCode?: string;
  failureMessage?: string;
  timestamp: number;
}

export interface AdminSystemStatusResponse {
  success: boolean;
  health: RuntimeHealthState;
  counts: Record<string, number>;
}

async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body?.error === 'string' ? body.error : `Błąd serwera (${response.status}).`);
  }
  return body as T;
}

export async function fetchPublicHealth(): Promise<PublicHealthStatus> {
  const response = await fetch('/api/health', { credentials: 'same-origin' });
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return {
      status: 'fail_safe',
      scenario: 'FAILURE_FAIL_SAFE',
      ready: false,
      failureCode: 'SERVER_UNREACHABLE',
      failureMessage: 'Brak odpowiedzi z serwera ENCO Flow.',
      timestamp: Date.now(),
    };
  }
  return body as PublicHealthStatus;
}

export async function fetchAdminSystemStatus(): Promise<AdminSystemStatusResponse> {
  return apiRequest<AdminSystemStatusResponse>('/api/admin/system/status');
}

export async function fetchAuditLogs(params: {
  search?: string;
  actionType?: string;
  limit?: number;
} = {}): Promise<{ entries: AuditLogEntry[]; total: number }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set('search', params.search);
  if (params.actionType) qs.set('actionType', params.actionType);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest<{ entries: AuditLogEntry[]; total: number }>(
    `/api/admin/system/audit-logs${query ? `?${query}` : ''}`,
  );
}

export async function fetchBackups(): Promise<BackupRecord[]> {
  const res = await apiRequest<{ backups: BackupRecord[] }>('/api/admin/system/backups');
  return res.backups;
}

export async function createSystemBackup(notes?: string): Promise<BackupRecord> {
  const res = await apiRequest<{ backup: BackupRecord }>('/api/admin/system/backups', {
    method: 'POST',
    body: JSON.stringify({ notes }),
  });
  return res.backup;
}

export async function verifySystemBackup(backupId: string): Promise<BackupVerificationResult> {
  const res = await apiRequest<{ verification: BackupVerificationResult }>(
    `/api/admin/system/backups/${encodeURIComponent(backupId)}/verify`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return res.verification;
}

export async function runTestRestoreBackup(backupId: string): Promise<TestRestoreResult> {
  const res = await apiRequest<{ testRestore: TestRestoreResult }>(
    `/api/admin/system/backups/${encodeURIComponent(backupId)}/test-restore`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return res.testRestore;
}

export async function restoreSystemBackup(backupId: string): Promise<{
  backupId: string;
  preRestoreBackupId: string;
  restoredTables: Record<string, number>;
  restoredFiles: number;
}> {
  const res = await apiRequest<{
    restore: {
      backupId: string;
      preRestoreBackupId: string;
      restoredTables: Record<string, number>;
      restoredFiles: number;
    };
  }>(`/api/admin/system/backups/${encodeURIComponent(backupId)}/restore`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  return res.restore;
}
