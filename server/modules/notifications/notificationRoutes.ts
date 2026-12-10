import type { Express, Request, Response } from 'express';
import type { AuthenticatedRequest } from '../auth/authMiddleware.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotifications,
} from './notificationService.ts';

function isVisibleToUser(
  notification: { recipientUserId?: string; recipientDepartment?: string },
  userId: string,
  departments: string[],
  isAdmin: boolean,
): boolean {
  return isAdmin || notification.recipientUserId === userId
    || Boolean(notification.recipientDepartment && departments.includes(notification.recipientDepartment));
}

export function registerNotificationRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    requireApiAuth: any;
  },
): void {
  app.get('/api/notifications', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = deps.getDb();
    if (!db || !req.authUser) {
      return res.status(503).json({ success: false, error: 'Baza danych powiadomień jest niedostępna.' });
    }
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const notifications = await listNotifications(
        db,
        req.authUser.id,
        req.authUser.departments,
        limit,
        req.authUser.isAdmin,
      );
      return res.json({
        success: true,
        notifications,
        unreadCount: notifications.length,
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error('Listing notifications failed:', error);
      return res.status(500).json({ success: false, error: 'Nie udało się pobrać powiadomień.' });
    }
  });

  app.patch('/api/notifications/:notificationId/read', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = deps.getDb();
    if (!db || !req.authUser) {
      return res.status(503).json({ success: false, error: 'Baza danych powiadomień jest niedostępna.' });
    }
    const notificationId = String(req.params.notificationId || '');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(notificationId)) {
      return res.status(400).json({ success: false, error: 'Nieprawidłowy identyfikator powiadomienia.' });
    }
    try {
      const changed = await markNotificationRead(
        db,
        notificationId,
        req.authUser.id,
        req.authUser.departments,
        req.authUser.isAdmin,
      );
      if (!changed) {
        return res.status(404).json({ success: false, error: 'Nie znaleziono nieprzeczytanego powiadomienia.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('Marking notification as read failed:', error);
      return res.status(500).json({ success: false, error: 'Nie udało się oznaczyć powiadomienia jako przeczytanego.' });
    }
  });

  app.post('/api/notifications/read-all', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    const db = deps.getDb();
    if (!db || !req.authUser) {
      return res.status(503).json({ success: false, error: 'Baza danych powiadomień jest niedostępna.' });
    }
    try {
      const changedCount = await markAllNotificationsRead(
        db,
        req.authUser.id,
        req.authUser.departments,
        req.authUser.isAdmin,
      );
      return res.json({ success: true, changedCount });
    } catch (error) {
      console.error('Marking all notifications as read failed:', error);
      return res.status(500).json({ success: false, error: 'Nie udało się oznaczyć powiadomień jako przeczytanych.' });
    }
  });

  // Server-Sent Events carries only records addressed to the authenticated user or their departments.
  app.get('/api/notifications/stream', deps.requireApiAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ success: false, error: 'Wymagane jest zalogowanie.' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('event: ready\ndata: {"connected":true}\n\n');

    const unsubscribe = subscribeNotifications((notification) => {
      if (!isVisibleToUser(notification, user.id, user.departments, user.isAdmin)) return;
      res.write(
        `id: ${notification.id}\nevent: notification\ndata: ${JSON.stringify(notification)}\n\n`,
      );
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 25000);

    let closed = false;
    const cleanup = (_request?: Request) => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });
}
