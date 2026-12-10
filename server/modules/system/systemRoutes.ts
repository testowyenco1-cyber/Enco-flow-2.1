import type { Express } from 'express';
import type { RuntimeHealthState } from '../../../shared/types/system.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR } from '../../db/migrator.ts';
import { listAuditLogs } from '../audit/auditService.ts';
import type { DataRootPaths } from '../../storage/dataRoot.ts';
import {
  createBackup,
  listBackups,
  restoreBackup,
  testRestoreBackup,
  verifyBackupIntegrity,
} from '../storage/backupService.ts';
import { getClientIp, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export function registerSystemRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    getPaths: () => DataRootPaths | null;
    getHealth: () => RuntimeHealthState;
    migrationsDir?: string;
    requireApiAuth: any;
    requireAdmin: any;
    requireCapability: (capability: 'canEditDepartureDate') => any;
  },
): void {
  // Publiczny, minimalny endpoint health — bez ujawniania wrażliwych ścieżek ani szczegółów konfiguracji.
  app.get('/api/health', (_req, res) => {
    const health = deps.getHealth();
    const statusCode = health.status === 'ok' ? 200 : 503;
    return res.status(statusCode).json({
      status: health.status,
      scenario: health.scenario,
      ready: health.status === 'ok',
      failureCode: health.status === 'fail_safe' ? health.failureCode : undefined,
      failureMessage: health.status === 'fail_safe' ? health.failureMessage : undefined,
      timestamp: Date.now(),
    });
  });

  const DEFAULT_CALENDAR_DAILY_LIMIT = 3;
  const CALENDAR_DAILY_LIMIT_SETTING_KEY = 'calendar.daily_station_limit';

  app.get('/api/calendar/settings', deps.requireApiAuth, async (_req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'Baza danych jest niedostępna.' });
    }

    try {
      const result = await db.query<{ value: number | string }>(
        'SELECT value FROM system_settings WHERE key = $1 LIMIT 1',
        [CALENDAR_DAILY_LIMIT_SETTING_KEY],
      );
      const storedValue = result.rows[0]?.value;
      const parsedValue = storedValue === undefined ? DEFAULT_CALENDAR_DAILY_LIMIT : Number(storedValue);
      const dailyStationLimit = Number.isInteger(parsedValue) && parsedValue >= 1 && parsedValue <= 99
        ? parsedValue
        : DEFAULT_CALENDAR_DAILY_LIMIT;

      return res.json({ success: true, dailyStationLimit });
    } catch (err) {
      console.error('Reading calendar settings failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się odczytać ustawień kalendarza.' });
    }
  });

  app.put(
    '/api/calendar/settings/daily-limit',
    deps.requireApiAuth,
    deps.requireCapability('canEditDepartureDate'),
    async (req: AuthenticatedRequest, res) => {
      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({ success: false, error: 'Baza danych jest niedostępna.' });
      }

      const requestedLimit = req.body?.dailyStationLimit;
      if (typeof requestedLimit !== 'number' || !Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 99) {
        return res.status(400).json({
          success: false,
          error: 'Limit stacji na dzień musi być liczbą całkowitą od 1 do 99.',
        });
      }

      try {
        let changed = false;
        await db.transaction(async (tx) => {
          const previousResult = await tx.query<{ value: number | string }>(
            'SELECT value FROM system_settings WHERE key = $1 LIMIT 1',
            [CALENDAR_DAILY_LIMIT_SETTING_KEY],
          );
          const previousValue = previousResult.rows[0]?.value;
          const previousLimit = previousValue === undefined ? DEFAULT_CALENDAR_DAILY_LIMIT : Number(previousValue);

          if (previousLimit === requestedLimit) return;

          await tx.query(
            `INSERT INTO system_settings (key, value, updated_by_user_id)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (key) DO UPDATE
             SET value = EXCLUDED.value,
                 updated_by_user_id = EXCLUDED.updated_by_user_id,
                 updated_at = NOW()`,
            [CALENDAR_DAILY_LIMIT_SETTING_KEY, JSON.stringify(requestedLimit), req.authUser?.id ?? null],
          );

          await recordAuditEvent(tx, {
            actorUserId: req.authUser?.id ?? null,
            actorUsername: req.authUser?.username || 'unknown',
            actorDisplayName: req.authUser?.displayName || 'Użytkownik',
            actionType: 'CALENDAR_DAILY_LIMIT_UPDATED',
            entityType: 'system_setting',
            entityId: CALENDAR_DAILY_LIMIT_SETTING_KEY,
            beforeState: { dailyStationLimit: previousLimit },
            afterState: { dailyStationLimit: requestedLimit },
            metadata: { settingKey: CALENDAR_DAILY_LIMIT_SETTING_KEY },
            ipAddress: getClientIp(req),
          });
          changed = true;
        });

        return res.json({ success: true, dailyStationLimit: requestedLimit, changed });
      } catch (err) {
        console.error('Updating calendar daily limit failed:', err);
        return res.status(500).json({ success: false, error: 'Nie udało się zapisać limitu dziennego kalendarza.' });
      }
    },
  );

  app.get('/api/admin/system/status', deps.requireApiAuth, deps.requireAdmin, async (_req, res) => {
    const health = deps.getHealth();
    const db = deps.getDb();
    let counts: Record<string, number> = {};
    if (db) {
      try {
        const resCounts = await db.query<{
          users_count: string;
          sessions_count: string;
          audit_count: string;
          backups_count: string;
        }>(`
          SELECT
            (SELECT COUNT(*)::text FROM users) AS users_count,
            (SELECT COUNT(*)::text FROM user_sessions WHERE revoked_at IS NULL AND expires_at > NOW()) AS sessions_count,
            (SELECT COUNT(*)::text FROM audit_logs) AS audit_count,
            (SELECT COUNT(*)::text FROM system_backups) AS backups_count
        `);
        const row = resCounts.rows[0];
        if (row) {
          counts = {
            users: Number(row.users_count || 0),
            activeSessions: Number(row.sessions_count || 0),
            auditLogs: Number(row.audit_count || 0),
            backups: Number(row.backups_count || 0),
          };
        }
      } catch {
        counts = {};
      }
    }
    return res.json({ success: true, health, counts });
  });

  app.get('/api/admin/system/audit-logs', deps.requireApiAuth, deps.requireAdmin, async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'Baza danych jest niedostępna.' });
    }
    try {
      const result = await listAuditLogs(db, {
        actionType: typeof req.query.actionType === 'string' ? req.query.actionType : undefined,
        entityType: typeof req.query.entityType === 'string' ? req.query.entityType : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 100,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      return res.json({ success: true, ...result });
    } catch (err) {
      console.error('Reading audit logs failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się odczytać dziennika audytu.' });
    }
  });

  app.get('/api/admin/system/backups', deps.requireApiAuth, deps.requireAdmin, async (_req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({ success: false, error: 'Baza danych jest niedostępna.' });
    }
    try {
      const backups = await listBackups(db);
      return res.json({ success: true, backups });
    } catch (err) {
      console.error('Listing backups failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się pobrać listy kopii zapasowych.' });
    }
  });

  app.post('/api/admin/system/backups', deps.requireApiAuth, deps.requireAdmin, async (req: AuthenticatedRequest, res) => {
    const db = deps.getDb();
    const paths = deps.getPaths();
    if (!db || !paths) {
      return res.status(503).json({ success: false, error: 'Środowisko kopii zapasowych jest niedostępne.' });
    }
    try {
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : undefined;
      const backup = await createBackup(db, paths, {
        backupType: 'manual',
        actor: req.authUser,
        notes,
      });
      return res.status(201).json({ success: true, backup });
    } catch (err) {
      console.error('Creating backup failed:', err);
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Nie udało się utworzyć kopii zapasowej.',
      });
    }
  });

  app.post(
    '/api/admin/system/backups/:backupId/verify',
    deps.requireApiAuth,
    deps.requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = deps.getDb();
      const paths = deps.getPaths();
      if (!db || !paths) {
        return res.status(503).json({ success: false, error: 'Środowisko kopii zapasowych jest niedostępne.' });
      }
      try {
        const result = await verifyBackupIntegrity(db, paths, String(req.params.backupId), req.authUser);
        return res.json({ success: true, verification: result });
      } catch (err) {
        console.error('Verifying backup failed:', err);
        return res.status(400).json({
          success: false,
          error: err instanceof Error ? err.message : 'Nie udało się zweryfikować kopii zapasowej.',
        });
      }
    },
  );

  app.post(
    '/api/admin/system/backups/:backupId/test-restore',
    deps.requireApiAuth,
    deps.requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = deps.getDb();
      const paths = deps.getPaths();
      if (!db || !paths) {
        return res.status(503).json({ success: false, error: 'Środowisko kopii zapasowych jest niedostępne.' });
      }
      try {
        const result = await testRestoreBackup(
          db,
          paths,
          String(req.params.backupId),
          req.authUser,
          deps.migrationsDir ?? DEFAULT_MIGRATIONS_DIR,
        );
        return res.json({ success: true, testRestore: result });
      } catch (err) {
        console.error('Test restore failed:', err);
        return res.status(400).json({
          success: false,
          error: err instanceof Error ? err.message : 'Test odtwarzania nie powiódł się.',
        });
      }
    },
  );

  app.post(
    '/api/admin/system/backups/:backupId/restore',
    deps.requireApiAuth,
    deps.requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = deps.getDb();
      const paths = deps.getPaths();
      if (!db || !paths) {
        return res.status(503).json({ success: false, error: 'Środowisko kopii zapasowych jest niedostępne.' });
      }
      try {
        const result = await restoreBackup(db, paths, String(req.params.backupId), req.authUser);
        return res.json({ success: true, restore: result });
      } catch (err) {
        console.error('Restore failed:', err);
        return res.status(400).json({
          success: false,
          error: err instanceof Error ? err.message : 'Odtwarzanie z kopii zapasowej nie powiodło się.',
        });
      }
    },
  );
}
