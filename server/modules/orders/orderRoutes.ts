import type { Express, RequestHandler, Response } from 'express';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import type { DataRootPaths } from '../../storage/dataRoot.ts';
import { getClientIp, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import {
  OrderServiceError,
  addStationToOrder,
  createSingleOrder,
  deleteOrderStation,
  getOrderById,
  listOrders,
  patchSingleOrder,
  patchSingleOrderItem,
  saveOrdersBatch,
  updateOrderStation,
} from './orderService.ts';

function handleOrderError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof OrderServiceError) {
    return res.status(err.statusCode).json({
      success: false,
      error: err.message,
      ...err.payload,
    });
  }
  console.error(fallbackMessage, err);
  return res.status(500).json({ success: false, error: fallbackMessage });
}

export function registerOrderRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    getPaths: () => DataRootPaths | null;
    requireApiAuth: RequestHandler;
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

  app.get('/api/orders', deps.requireApiAuth, async (_req, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const orders = await listOrders(db);
      return res.json({ success: true, orders, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd odczytu zleceń z bazy PostgreSQL');
    }
  });

  app.get('/api/orders/:orderId', deps.requireApiAuth, async (req, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const order = await getOrderById(db, String(req.params.orderId));
      if (!order) {
        return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia' });
      }
      return res.json({ success: true, order, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd odczytu zlecenia z bazy PostgreSQL');
    }
  });

  app.post('/api/orders', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const { orders, merge, deletedIds, baseOrders } = req.body || {};
      if (!Array.isArray(orders)) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowy format listy zleceń' });
      }
      const savedOrders = await saveOrdersBatch({
        db,
        paths: deps.getPaths(),
        orders,
        merge: merge === true,
        deletedIds: Array.isArray(deletedIds) ? deletedIds.map((id: unknown) => String(id)) : [],
        baseOrders: Array.isArray(baseOrders) ? baseOrders : [],
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.json({
        success: true,
        count: savedOrders.length,
        orders: savedOrders,
        timestamp: Date.now(),
      });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd zapisu zleceń w bazie PostgreSQL');
    }
  });

  app.post('/api/orders/create', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const created = await createSingleOrder({
        db,
        paths: deps.getPaths(),
        order: req.body?.order ?? req.body,
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.status(201).json({ success: true, order: created, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd tworzenia zlecenia');
    }
  });

  app.patch('/api/orders/:orderId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const patch = req.body?.order ?? req.body;
      const expectedVersion =
        req.body?.expectedVersion !== undefined ? Number(req.body.expectedVersion) : undefined;
      const updated = await patchSingleOrder({
        db,
        paths: deps.getPaths(),
        orderId: String(req.params.orderId),
        patch,
        expectedVersion,
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.json({ success: true, order: updated, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd aktualizacji zlecenia');
    }
  });

  app.post('/api/orders/:orderId/stations', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const result = await addStationToOrder({
        db,
        paths: deps.getPaths(),
        orderId: String(req.params.orderId),
        stationInput: req.body || {},
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.status(201).json({ success: true, ...result, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd dodawania stacji do zlecenia');
    }
  });

  app.put('/api/orders/:orderId/stations/:stationId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const updated = await updateOrderStation({
        db,
        paths: deps.getPaths(),
        orderId: String(req.params.orderId),
        stationId: String(req.params.stationId),
        stationPatch: req.body?.station ?? req.body ?? {},
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.json({ success: true, order: updated, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd aktualizacji stacji');
    }
  });

  app.delete('/api/orders/:orderId/stations/:stationId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const updated = await deleteOrderStation({
        db,
        orderId: String(req.params.orderId),
        stationId: String(req.params.stationId),
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.json({ success: true, order: updated, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd usuwania stacji ze zlecenia');
    }
  });

  app.patch('/api/orders/:orderId/items/:itemId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = requireDb(res);
    if (!db) return;
    try {
      const updated = await patchSingleOrderItem({
        db,
        paths: deps.getPaths(),
        orderId: String(req.params.orderId),
        itemId: String(req.params.itemId),
        itemPatch: req.body?.item ?? req.body ?? {},
        actor: req.authUser as AuthUser,
        ipAddress: getClientIp(req),
      });
      return res.json({ success: true, order: updated, timestamp: Date.now() });
    } catch (err) {
      return handleOrderError(res, err, 'Błąd aktualizacji elementu zlecenia');
    }
  });
}
