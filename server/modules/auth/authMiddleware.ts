import type { NextFunction, Request, Response } from 'express';
import {
  canEditItemType,
  canModifyFolder,
  profileForAuthUser,
  type UserRoleProfile,
} from '../../../shared/rbac/permissions.ts';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type { RuntimeHealthState } from '../../../shared/types/system.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { getSessionUser, SESSION_TTL_MS } from './authService.ts';

export const AUTH_COOKIE_NAME = 'enco_flow_session';

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export function getClientIp(req: Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

export function parseCookie(req: Request, name: string): string | null {
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return part.slice(separator + 1).trim();
      }
    }
  }
  return null;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers?.['x-forwarded-proto'] || '');
  return Boolean(req.secure || forwardedProto.split(',')[0].trim() === 'https');
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  if (isHttpsRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${AUTH_COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`,
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${AUTH_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`,
    );
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  if (isHttpsRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`,
    );
  } else {
    res.setHeader('Set-Cookie', `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }
}

export function sanitizeFolderSegment(segment: string): string {
  if (!segment) return 'OGOLNE';
  return segment
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 100);
}

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const origin = req.headers.origin;
  if (!origin) {
    return next();
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    if (expectedHost && originHost !== expectedHost) {
      return res.status(403).json({
        success: false,
        error: 'Odrzucono żądanie z niedozwolonego źródła (ochrona CSRF).',
      });
    }
  } catch {
    return res.status(403).json({
      success: false,
      error: 'Nieprawidłowy nagłówek Origin.',
    });
  }
  return next();
}

export function createAuthMiddleware(options: {
  getDb: () => SqlExecutor | null;
  getHealth: () => RuntimeHealthState;
}) {
  const requireHealthyStorage = (req: Request, res: Response, next: NextFunction) => {
    const health = options.getHealth();
    if (health.status === 'fail_safe') {
      return res.status(503).json({
        success: false,
        failSafe: true,
        code: health.failureCode,
        error:
          health.failureMessage ||
          'System zatrzymany w trybie Fail-Safe z powodu błędu spójności danych lub katalogu zewnętrznego.',
      });
    }
    return next();
  };

  const requireApiAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.path === '/health') return next();
    const health = options.getHealth();
    const db = options.getDb();
    if (health.status === 'fail_safe' || !db) {
      return res.status(503).json({
        success: false,
        failSafe: true,
        code: health.failureCode || 'STORAGE_UNAVAILABLE',
        error: health.failureMessage || 'System jest w trybie awaryjnym Fail-Safe.',
      });
    }
    try {
      const token = parseCookie(req, AUTH_COOKIE_NAME);
      const user = await getSessionUser(db, token, true);
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Sesja wygasła lub brak logowania. Zaloguj się ponownie.',
        });
      }
      req.authUser = user;
      return next();
    } catch (err) {
      console.error('[ENCO FLOW AUTH] Session verification error:', err);
      return res.status(500).json({
        success: false,
        error: 'Błąd weryfikacji sesji po stronie serwera.',
      });
    }
  };

  const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser?.isAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Ta operacja wymaga uprawnień administratora.',
      });
    }
    return next();
  };

  const requestProfile = (req: AuthenticatedRequest): UserRoleProfile | null => {
    return req.authUser ? profileForAuthUser(req.authUser) : null;
  };

  const requireCapability = (capability: keyof UserRoleProfile) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const profile = requestProfile(req);
      if (!profile || !Boolean(profile[capability])) {
        return res.status(403).json({
          success: false,
          error: 'Twoje konto nie ma uprawnień do wykonania tej operacji.',
        });
      }
      return next();
    };
  };

  const requireItemPermission = (itemType: string) => {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const profile = requestProfile(req);
      if (!profile || !canEditItemType(profile, itemType)) {
        return res.status(403).json({
          success: false,
          error: `Twoje konto nie ma uprawnień do edycji elementu: ${itemType}.`,
        });
      }
      return next();
    };
  };

  const requireFileFolderPermission = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const profile = requestProfile(req);
    if (!profile?.canDownload) {
      return res.status(403).json({
        success: false,
        error: 'Twoje konto nie ma uprawnień do obsługi plików.',
      });
    }
    const folder = sanitizeFolderSegment(String(req.body?.folderKey || req.query?.folderKey || ''));
    if (!canModifyFolder(profile, folder)) {
      return res.status(403).json({
        success: false,
        error:
          folder === '01_Dokumentacja_Glowna'
            ? 'Nie masz uprawnień do zmiany dokumentacji głównej zlecenia.'
            : 'Nie masz uprawnień do zmiany plików w tym folderze.',
      });
    }
    return next();
  };

  return {
    requireHealthyStorage,
    requireApiAuth,
    requireAdmin,
    requestProfile,
    requireCapability,
    requireItemPermission,
    requireFileFolderPermission,
  };
}
