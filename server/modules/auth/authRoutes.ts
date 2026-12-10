import type { Express } from 'express';
import path from 'path';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import type { RuntimeHealthState } from '../../../shared/types/system.ts';
import type { AuthenticatedRequest } from './authMiddleware.ts';
import {
  AUTH_COOKIE_NAME,
  clearSessionCookie,
  getClientIp,
  parseCookie,
  setSessionCookie,
} from './authMiddleware.ts';
import {
  AuthDomainError,
  bootstrapAdmin,
  createUser,
  getBootstrapStatus,
  getSessionUser,
  listUsers,
  login,
  logout,
  resetPassword,
  updateUser,
} from './authService.ts';

export function registerAuthRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    getHealth: () => RuntimeHealthState;
    requireApiAuth: any;
    requireAdmin: any;
  },
): void {
  const ensureDbReady = (res: any): SqlExecutor | null => {
    const health = deps.getHealth();
    const db = deps.getDb();
    if (health.status === 'fail_safe' || !db) {
      res.status(503).json({
        success: false,
        failSafe: true,
        code: health.failureCode || 'STORAGE_UNAVAILABLE',
        error: health.failureMessage || 'System zatrzymany w trybie Fail-Safe.',
      });
      return null;
    }
    return db;
  };

  app.get('/api/auth/bootstrap-status', async (_req, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const status = await getBootstrapStatus(db);
      return res.json(status);
    } catch (err) {
      console.error('Auth bootstrap-status failed:', err);
      return res.status(500).json({ error: 'Nie można odczytać bazy kont użytkowników.' });
    }
  });

  app.post('/api/auth/bootstrap', async (req, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const result = await bootstrapAdmin(
        db,
        {
          username: req.body?.username,
          displayName: req.body?.displayName,
          password: req.body?.password,
        },
        {
          ipAddress: getClientIp(req),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
        },
      );
      setSessionCookie(req, res, result.sessionToken);
      return res.status(201).json({ success: true, user: result.user });
    } catch (err) {
      if (err instanceof AuthDomainError) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('Auth bootstrap failed:', err);
      return res.status(500).json({ error: 'Nie udało się skonfigurować konta administratora.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const result = await login(
        db,
        {
          username: req.body?.username,
          password: req.body?.password,
        },
        {
          ipAddress: getClientIp(req),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
        },
      );
      setSessionCookie(req, res, result.sessionToken);
      return res.json({ success: true, user: result.user });
    } catch (err) {
      if (err instanceof AuthDomainError) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('Login failed:', err);
      return res.status(500).json({ error: 'Nie udało się zalogować.' });
    }
  });

  app.get('/api/auth/me', async (req, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const token = parseCookie(req, AUTH_COOKIE_NAME);
      const user = await getSessionUser(db, token, true);
      if (!user) {
        return res.status(401).json({ error: 'Brak aktywnej sesji.' });
      }
      return res.json({ user });
    } catch (err) {
      console.error('Reading current user failed:', err);
      return res.status(500).json({ error: 'Nie można odczytać aktywnej sesji.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const db = deps.getDb();
    try {
      if (db && deps.getHealth().status === 'ok') {
        const token = parseCookie(req, AUTH_COOKIE_NAME);
        await logout(db, token, getClientIp(req));
      }
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      clearSessionCookie(req, res);
    }
    return res.json({ success: true });
  });

  app.get('/api/admin/users', deps.requireApiAuth, deps.requireAdmin, async (_req, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const users = await listUsers(db);
      return res.json({ users });
    } catch (err) {
      console.error('Reading user accounts failed:', err);
      return res.status(500).json({ error: 'Nie udało się pobrać kont użytkowników.' });
    }
  });

  app.post('/api/admin/users', deps.requireApiAuth, deps.requireAdmin, async (req: AuthenticatedRequest, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const user = await createUser(
        db,
        req.authUser!,
        {
          username: req.body?.username,
          displayName: req.body?.displayName,
          password: req.body?.password,
          departments: req.body?.departments,
          isAdmin: req.body?.isAdmin,
        },
        getClientIp(req),
      );
      return res.status(201).json({ success: true, user });
    } catch (err) {
      if (err instanceof AuthDomainError) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('Creating user account failed:', err);
      return res.status(500).json({ error: 'Nie udało się utworzyć konta użytkownika.' });
    }
  });

  app.patch('/api/admin/users/:userId', deps.requireApiAuth, deps.requireAdmin, async (req: AuthenticatedRequest, res) => {
    const db = ensureDbReady(res);
    if (!db) return;
    try {
      const user = await updateUser(
        db,
        req.authUser!,
        String(req.params.userId),
        {
          displayName: req.body?.displayName,
          departments: req.body?.departments,
          isAdmin: req.body?.isAdmin,
          active: req.body?.active,
        },
        getClientIp(req),
      );
      return res.json({ success: true, user });
    } catch (err) {
      if (err instanceof AuthDomainError) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('Updating user account failed:', err);
      return res.status(500).json({ error: 'Nie udało się zapisać zmian konta.' });
    }
  });

  app.post(
    '/api/admin/users/:userId/reset-password',
    deps.requireApiAuth,
    deps.requireAdmin,
    async (req: AuthenticatedRequest, res) => {
      const db = ensureDbReady(res);
      if (!db) return;
      try {
        await resetPassword(
          db,
          req.authUser!,
          String(req.params.userId),
          req.body?.password,
          getClientIp(req),
        );
        return res.json({ success: true });
      } catch (err) {
        if (err instanceof AuthDomainError) {
          return res.status(err.status).json({ error: err.message });
        }
        console.error('Resetting user password failed:', err);
        return res.status(500).json({ error: 'Nie udało się zresetować hasła.' });
      }
    },
  );
}
