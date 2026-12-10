import type { Express, Request, Response } from 'express';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type { UserRoleProfile } from '../../../shared/rbac/permissions.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { getClientIp, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import { getOrderById } from '../orders/orderService.ts';
import {
  BomServiceError,
  calculateAndSaveBom,
  createBomManualException,
  createBomRuleSetDraft,
  deactivateBomManualException,
  getActiveBomRuleSet,
  getBomCalculation,
  listBomCalculationHistory,
  listBomManualExceptions,
  listBomRuleSets,
  previewBom,
  publishBomRuleSet,
} from './bomService.ts';

function sendBomError(res: Response, error: unknown, fallback: string) {
  if (error instanceof BomServiceError) {
    return res.status(error.statusCode).json({
      success: false,
      error: error.message,
      ...error.payload,
    });
  }
  console.error(fallback, error);
  return res.status(500).json({ success: false, error: fallback });
}

export function registerBomRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    requireApiAuth: any;
    requireCapability: (capability: keyof UserRoleProfile) => any;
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

  const requireOrder = async (db: SqlExecutor, orderId: string) => {
    const order = await getOrderById(db, orderId);
    if (!order) throw new BomServiceError(404, 'Nie znaleziono zlecenia.');
    return order;
  };

  app.get('/api/bom/rule-sets', deps.requireApiAuth, async (_req, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const [ruleSets, active] = await Promise.all([
        listBomRuleSets(db),
        getActiveBomRuleSet(db),
      ]);
      return res.json({
        success: true,
        activeRuleSetId: active?.id ?? null,
        activeVersion: active?.version ?? null,
        ruleSets,
      });
    } catch (error) {
      return sendBomError(res, error, 'Nie udało się pobrać wersji reguł BOM.');
    }
  });

  app.post(
    '/api/bom/rule-sets',
    deps.requireApiAuth,
    deps.requireCapability('canManageCatalogsAndRules'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const input = req.body?.ruleSet ?? req.body;
        const draft = await createBomRuleSetDraft(
          db,
          input,
          req.authUser as AuthUser,
          getClientIp(req),
        );
        return res.status(201).json({ success: true, ruleSet: draft });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się utworzyć wersji roboczej reguł BOM.');
      }
    },
  );

  app.post(
    '/api/bom/rule-sets/:ruleSetId/publish',
    deps.requireApiAuth,
    deps.requireCapability('canManageCatalogsAndRules'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const published = await publishBomRuleSet(
          db,
          String(req.params.ruleSetId),
          req.authUser as AuthUser,
          getClientIp(req),
        );
        return res.json({ success: true, ruleSet: published });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się opublikować reguł BOM.');
      }
    },
  );

  app.get(
    '/api/orders/:orderId/stations/:stationId/bom/manual-exceptions',
    deps.requireApiAuth,
    async (req, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const exceptions = await listBomManualExceptions(
          db,
          String(req.params.orderId),
          String(req.params.stationId),
        );
        return res.json({ success: true, exceptions });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się pobrać wyjątków BOM.');
      }
    },
  );

  app.post(
    '/api/orders/:orderId/stations/:stationId/bom/manual-exceptions',
    deps.requireApiAuth,
    deps.requireCapability('canManageTechnicalConfig'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const exception = await createBomManualException(
          db,
          String(req.params.orderId),
          String(req.params.stationId),
          req.body?.exception ?? req.body,
          req.authUser as AuthUser,
          getClientIp(req),
        );
        return res.status(201).json({ success: true, exception });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się dodać wyjątku BOM.');
      }
    },
  );

  app.delete(
    '/api/orders/:orderId/stations/:stationId/bom/manual-exceptions/:exceptionId',
    deps.requireApiAuth,
    deps.requireCapability('canManageTechnicalConfig'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const removed = await deactivateBomManualException(
          db,
          String(req.params.orderId),
          String(req.params.stationId),
          String(req.params.exceptionId),
          req.authUser as AuthUser,
          getClientIp(req),
        );
        if (!removed) return res.status(404).json({ success: false, error: 'Nie znaleziono aktywnego wyjątku BOM.' });
        return res.json({ success: true });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się wyłączyć wyjątku BOM.');
      }
    },
  );

  app.post(
    '/api/orders/:orderId/stations/:stationId/bom/preview',
    deps.requireApiAuth,
    deps.requireCapability('canManageTechnicalConfig'),
    async (req, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const order = await requireOrder(db, String(req.params.orderId));
        const { result, ruleSet } = await previewBom(db, order, String(req.params.stationId));
        return res.json({ success: true, ruleSet: { id: ruleSet.id, version: ruleSet.version, title: ruleSet.title }, result });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się obliczyć podglądu BOM.');
      }
    },
  );

  app.post(
    '/api/orders/:orderId/stations/:stationId/bom/calculate',
    deps.requireApiAuth,
    deps.requireCapability('canManageTechnicalConfig'),
    async (req: AuthenticatedRequest, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const order = await requireOrder(db, String(req.params.orderId));
        const calculation = await calculateAndSaveBom(
          db,
          order,
          String(req.params.stationId),
          req.authUser as AuthUser,
          getClientIp(req),
        );
        return res.status(201).json({ success: true, calculation });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się zapisać kalkulacji BOM.');
      }
    },
  );

  app.get(
    '/api/orders/:orderId/stations/:stationId/bom/history',
    deps.requireApiAuth,
    async (req, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const history = await listBomCalculationHistory(
          db,
          String(req.params.orderId),
          String(req.params.stationId),
          Number(req.query.limit) || 50,
        );
        return res.json({ success: true, history });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się pobrać historii BOM.');
      }
    },
  );

  app.get(
    '/api/orders/:orderId/stations/:stationId/bom/calculations/:calculationId',
    deps.requireApiAuth,
    async (req, res) => {
      const db = requireDb(res);
      if (!db) return;
      try {
        const calculation = await getBomCalculation(
          db,
          String(req.params.orderId),
          String(req.params.stationId),
          String(req.params.calculationId),
        );
        if (!calculation) return res.status(404).json({ success: false, error: 'Nie znaleziono kalkulacji BOM.' });
        return res.json({ success: true, calculation });
      } catch (error) {
        return sendBomError(res, error, 'Nie udało się pobrać kalkulacji BOM.');
      }
    },
  );
}
