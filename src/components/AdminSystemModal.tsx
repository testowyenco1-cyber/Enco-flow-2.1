import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  DatabaseBackup,
  FileCheck2,
  FlaskConical,
  HardDrive,
  History,
  LoaderCircle,
  Lock,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  createSystemBackup,
  fetchAdminSystemStatus,
  fetchAuditLogs,
  fetchBackups,
  restoreSystemBackup,
  runTestRestoreBackup,
  verifySystemBackup,
  type AdminSystemStatusResponse,
  type AuditLogEntry,
  type BackupRecord,
} from '../services/systemService';

interface AdminSystemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDataRestored?: () => void;
}

type SystemTab = 'status' | 'audit' | 'backups';

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, idx)).toFixed(1)} ${units[idx]}`;
}

export const AdminSystemModal: React.FC<AdminSystemModalProps> = ({
  isOpen,
  onClose,
  onDataRestored,
}) => {
  const [activeTab, setActiveTab] = useState<SystemTab>('status');
  const [statusData, setStatusData] = useState<AdminSystemStatusResponse | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditSearch, setAuditSearch] = useState('');
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [backupNotes, setBackupNotes] = useState('');
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [statusRes, auditRes, backupsRes] = await Promise.all([
        fetchAdminSystemStatus(),
        fetchAuditLogs({ search: auditSearch, limit: 100 }),
        fetchBackups(),
      ]);
      setStatusData(statusRes);
      setAuditEntries(auditRes.entries);
      setAuditTotal(auditRes.total);
      setBackups(backupsRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać stanu systemu.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice('');
    setConfirmRestoreId(null);
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSearchAudit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetchAuditLogs({ search: auditSearch, limit: 100 });
      setAuditEntries(res.entries);
      setAuditTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd filtrowania logów audytu.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusyAction('create');
    setError('');
    setNotice('');
    try {
      const created = await createSystemBackup(backupNotes.trim() || undefined);
      setBackupNotes('');
      setNotice(`Utworzono spójną kopię zapasową ${created.id} (SHA-256: ${created.checksumSha256.slice(0, 12)}…).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd tworzenia kopii zapasowej.');
    } finally {
      setBusyAction('');
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setBusyAction(`verify:${backupId}`);
    setError('');
    setNotice('');
    try {
      const res = await verifySystemBackup(backupId);
      if (res.valid) {
        setNotice(res.details);
      } else {
        setError(res.details);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd weryfikacji kopii zapasowej.');
    } finally {
      setBusyAction('');
    }
  };

  const handleTestRestore = async (backupId: string) => {
    setBusyAction(`test:${backupId}`);
    setError('');
    setNotice('');
    try {
      const res = await runTestRestoreBackup(backupId);
      if (res.passed) {
        setNotice(res.details);
      } else {
        setError(res.details);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd testowego odtwarzania.');
    } finally {
      setBusyAction('');
    }
  };

  const handleRestore = async (backupId: string) => {
    setBusyAction(`restore:${backupId}`);
    setError('');
    setNotice('');
    try {
      const res = await restoreSystemBackup(backupId);
      setConfirmRestoreId(null);
      setNotice(
        `Przywrócono kopię ${res.backupId} (${res.restoredFiles} plików). Utworzono automatyczną kopię bezpieczeństwa: ${res.preRestoreBackupId}.`,
      );
      await loadAll();
      onDataRestored?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się przywrócić kopii zapasowej.');
    } finally {
      setBusyAction('');
    }
  };

  const health = statusData?.health;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Diagnostyka systemu, audyt i kopie zapasowe"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-2xl">
        <header className="flex items-center justify-between gap-4 bg-slate-900 px-5 py-4 text-white sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600">
              <Server className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-black tracking-tight sm:text-lg">
                Diagnostyka, Audyt i Kopie Zapasowe
              </h2>
              <p className="text-xs text-slate-400">
                Fundament systemu ENCO Flow 3.0 · PostgreSQL i magazyn zewnętrzny
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Zamknij diagnostykę systemu"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-5 py-2.5 sm:px-7">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('status')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition ${
                activeTab === 'status'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" /> Stan środowiska
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition ${
                activeTab === 'audit'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <History className="h-3.5 w-3.5" /> Historia audytowa ({auditTotal})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backups')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition ${
                activeTab === 'backups'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <DatabaseBackup className="h-3.5 w-3.5" /> Kopie zapasowe ({backups.length})
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Odśwież
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-800"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {activeTab === 'status' && health && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Scenariusz startowy</p>
                  <p className="mt-1 text-sm font-black text-slate-900">{health.scenario}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Status: {health.status === 'ok' ? 'Spójny / Gotowy' : `FAIL-SAFE (${health.failureCode})`}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Silnik bazy danych</p>
                  <p className="mt-1 text-sm font-black text-slate-900">{health.dbEngine.toUpperCase()}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Schemat: {health.schemaVersion || '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Blokada instancji</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-black text-slate-900">
                    <Lock className="h-3.5 w-3.5 text-emerald-600" />
                    {health.lock ? `PID ${health.lock.pid}` : 'Brak blokady'}
                  </p>
                  <p className="mt-1 truncate text-[11px] text-slate-500">
                    {health.lock?.hostname || '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Rekordy fundamentu</p>
                  <p className="mt-1 text-sm font-black text-slate-900">
                    {statusData?.counts?.users ?? 0} kont · {statusData?.counts?.activeSessions ?? 0} sesji
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {statusData?.counts?.auditLogs ?? 0} zdarzeń audytu
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Ścieżki zewnętrzne i identyfikator instalacji
                </h3>
                <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="font-semibold text-slate-500">ENCO_FLOW_DATA_ROOT</dt>
                    <dd className="mt-1 break-all font-mono text-slate-800">{health.dataRootPath || '—'}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="font-semibold text-slate-500">ENCO_FLOW_BACKUP_ROOT</dt>
                    <dd className="mt-1 break-all font-mono text-slate-800">{health.backupRootPath || '—'}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="font-semibold text-slate-500">ID instalacji (DB ↔ Dysk)</dt>
                    <dd className="mt-1 break-all font-mono text-slate-800">{health.installationId || '—'}</dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="font-semibold text-slate-500">Zastosowane migracje SQL</dt>
                    <dd className="mt-1 font-mono text-slate-800">
                      {health.appliedMigrations.join(', ') || 'Brak'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Kontrole startowe (12 kroków weryfikacji spójności)
                </h3>
                <ul className="mt-3 divide-y divide-slate-100">
                  {health.checks.map((check) => (
                    <li key={check.step} className="flex items-start justify-between gap-3 py-2 text-xs">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            check.ok ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {check.step}
                        </span>
                        <div>
                          <p className="font-bold text-slate-800">{check.name}</p>
                          <p className="text-slate-500">{check.detail}</p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          check.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {check.ok ? 'OK' : 'BŁĄD'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-3">
              <form onSubmit={handleSearchAudit} className="flex flex-wrap gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Szukaj w dzienniku audytu (login, typ zdarzenia, ID obiektu)..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  Filtruj
                </button>
              </form>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Czas</th>
                      <th className="px-4 py-3">Użytkownik</th>
                      <th className="px-4 py-3">Zdarzenie</th>
                      <th className="px-4 py-3">Obiekt</th>
                      <th className="px-4 py-3">Szczegóły</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          Brak zdarzeń spełniających kryteria.
                        </td>
                      </tr>
                    ) : (
                      auditEntries.map((entry) => (
                        <tr key={entry.id} className="align-top hover:bg-slate-50">
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-500">
                            {new Date(entry.createdAt).toLocaleString('pl-PL')}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-slate-800">{entry.actorDisplayName}</div>
                            <div className="font-mono text-[10px] text-slate-400">@{entry.actorUsername}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                              {entry.actionType}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                            {entry.entityType}
                            {entry.entityId ? ` · ${entry.entityId}` : ''}
                          </td>
                          <td className="max-w-[300px] break-words px-4 py-2.5 font-mono text-[10px] text-slate-500">
                            {JSON.stringify(entry.afterState || entry.metadata || {})}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'backups' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Utwórz spójną kopię zapasową (PostgreSQL + pliki zewnętrzne)
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Kopia zapisywana jest w niezależnej lokalizacji ENCO_FLOW_BACKUP_ROOT z manifestem sum kontrolnych SHA-256.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    value={backupNotes}
                    onChange={(e) => setBackupNotes(e.target.value)}
                    placeholder="Opcjonalna notatka (np. przed aktualizacją schematu)..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateBackup()}
                    disabled={busyAction !== ''}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    {busyAction === 'create' ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <DatabaseBackup className="h-4 w-4" />
                    )}
                    Utwórz kopię zapasową
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {backups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                    Nie utworzono jeszcze żadnej kopii zapasowej.
                  </div>
                ) : (
                  backups.map((bkp) => (
                    <article key={bkp.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-900">{bkp.id}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                              {bkp.backupType}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                bkp.status === 'TEST_RESTORED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : bkp.status === 'VERIFIED'
                                    ? 'bg-blue-100 text-blue-800'
                                    : bkp.status === 'FAILED'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {bkp.status}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            Utworzono: {new Date(bkp.createdAt).toLocaleString('pl-PL')} · Plików: {bkp.fileCount} · Rozmiar:{' '}
                            {formatBytes(bkp.totalBytes)}
                          </p>
                          <p className="mt-1 break-all font-mono text-[10px] text-slate-400">
                            SHA-256: {bkp.checksumSha256}
                          </p>
                          {bkp.notes && <p className="mt-1 text-xs text-slate-600">{bkp.notes}</p>}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleVerifyBackup(bkp.id)}
                            disabled={busyAction !== ''}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            {busyAction === `verify:${bkp.id}` ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileCheck2 className="h-3.5 w-3.5 text-blue-600" />
                            )}
                            Weryfikuj SHA-256
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTestRestore(bkp.id)}
                            disabled={busyAction !== ''}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            {busyAction === `test:${bkp.id}` ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FlaskConical className="h-3.5 w-3.5" />
                            )}
                            Testuj odtwarzanie
                          </button>
                          {confirmRestoreId === bkp.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleRestore(bkp.id)}
                                disabled={busyAction !== ''}
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                              >
                                {busyAction === `restore:${bkp.id}` ? (
                                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ArchiveRestore className="h-3.5 w-3.5" />
                                )}
                                Potwierdź przywrócenie
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRestoreId(null)}
                                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                              >
                                Anuluj
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRestoreId(bkp.id)}
                              disabled={busyAction !== ''}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                            >
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              Przywróć
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3">
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Przywracanie automatycznie tworzy wcześniejszą kopię pre_restore.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Zamknij
          </button>
        </footer>
      </div>
    </div>
  );
};
