import type { Express, NextFunction, RequestHandler, Response } from 'express';
import type { UserRoleProfile } from '../../../shared/rbac/permissions.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { getClientIp, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import { deleteCustomer, listCustomers, updateCustomer, upsertCustomer } from './customerService.ts';

export function registerCustomerRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    requireApiAuth: RequestHandler;
    requireCapability: (cap: keyof UserRoleProfile) => (req: AuthenticatedRequest, res: Response, next: NextFunction) => unknown;
  },
): void {
  const requireDb = (res: Response): SqlExecutor | null => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Baza danych PostgreSQL jest niedostępna.' });
      return null;
    }
    return db;
  };

  app.get('/api/customers', deps.requireApiAuth, async (_req, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const customers = await listCustomers(db);
      return res.json({ success: true, customers });
    } catch (err) {
      console.error('Error reading customer database from PostgreSQL:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu bazy klientów' });
    }
  });

  app.post(
    '/api/customers',
    deps.requireApiAuth,
    deps.requireCapability('canEditOrderMetadata'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const incoming = req.body?.customer;
        if (!incoming || !incoming.id || !String(incoming.name || '').trim()) {
          return res.status(400).json({ success: false, error: 'Wymagane jest ID i nazwa firmy' });
        }
        const customers = await upsertCustomer(db, incoming, req.authUser, getClientIp(req));
        return res.json({ success: true, customers, timestamp: Date.now() });
      } catch (err: any) {
        console.error('Error saving customer to PostgreSQL:', err);
        return res.status(400).json({ success: false, error: err?.message || 'Błąd zapisu bazy klientów' });
      }
    },
  );

  app.put(
    '/api/customers/:customerId',
    deps.requireApiAuth,
    deps.requireCapability('canEditOrderMetadata'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const incoming = req.body?.customer;
        if (!incoming || String(incoming.id) !== String(req.params.customerId) || !String(incoming.name || '').trim()) {
          return res.status(400).json({ success: false, error: 'Nieprawidłowe dane firmy' });
        }
        const customers = await updateCustomer(
          db,
          String(req.params.customerId),
          incoming,
          req.authUser,
          getClientIp(req),
        );
        if (!customers) {
          return res.status(404).json({ success: false, error: 'Nie znaleziono firmy' });
        }
        return res.json({ success: true, customers, timestamp: Date.now() });
      } catch (err: any) {
        console.error('Error updating customer in PostgreSQL:', err);
        return res.status(500).json({ success: false, error: err?.message || 'Błąd aktualizacji firmy' });
      }
    },
  );

  app.delete(
    '/api/customers/:customerId',
    deps.requireApiAuth,
    deps.requireCapability('canEditOrderMetadata'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const customers = await deleteCustomer(
          db,
          String(req.params.customerId),
          req.authUser,
          getClientIp(req),
        );
        if (!customers) {
          return res.status(404).json({ success: false, error: 'Nie znaleziono firmy' });
        }
        return res.json({ success: true, customers, timestamp: Date.now() });
      } catch (err) {
        console.error('Error deleting customer from PostgreSQL:', err);
        return res.status(500).json({ success: false, error: 'Błąd usuwania firmy' });
      }
    },
  );
}
