import express, { type Express } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type { RuntimeHealthState } from '../shared/types/system.ts';
import type { SqlExecutor } from './db/sqlExecutor.ts';
import { initializeAndValidateEnvironment, type StartupContext, type StartupOptions } from './storage/startupValidator.ts';
import { importLegacyUsersIfEmptyOnFirstRun } from './modules/auth/authService.ts';
import { createAuthMiddleware, csrfOriginGuard } from './modules/auth/authMiddleware.ts';
import { registerAuthRoutes } from './modules/auth/authRoutes.ts';
import { registerSystemRoutes } from './modules/system/systemRoutes.ts';
import { registerCustomerRoutes } from './modules/customers/customerRoutes.ts';
import { importLegacyCustomersIfEmpty } from './modules/customers/customerService.ts';
import { registerOrderRoutes } from './modules/orders/orderRoutes.ts';
import { importLegacyOrdersIfEmpty } from './modules/orders/orderService.ts';
import { importLegacyTasksIfEmpty } from './modules/tasks/taskService.ts';
import { importLegacySnSwitchgearIfEmpty } from './modules/snSwitchgear/snSwitchgearService.ts';
import { importLegacyDoorOrdersIfEmpty } from './modules/doorOrders/doorOrderService.ts';
import { registerFileRoutes } from './modules/files/fileRoutes.ts';
import { registerLegacyBusinessRoutes } from './modules/legacy/legacyRoutes.ts';
import { registerNotificationRoutes } from './modules/notifications/notificationRoutes.ts';
import { registerBomRoutes } from './modules/bom/bomRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export interface ConfiguredAppRuntime {
  app: Express;
  startup: StartupContext;
  shutdown: () => Promise<void>;
}

export async function createConfiguredApp(
  options: StartupOptions & {
    serveStaticOrVite?: boolean;
    legacyUsersImportPath?: string;
    legacyCustomersImportPath?: string;
    legacyOrdersImportPath?: string;
    legacyTasksImportPath?: string;
    legacySnSwitchgearImportPath?: string;
    legacyDoorOrdersImportPath?: string;
  } = {},
): Promise<ConfiguredAppRuntime> {
  const startup = await initializeAndValidateEnvironment({
    repoRoot: options.repoRoot ?? REPO_ROOT,
    ...options,
  });

  if (
    startup.health.status === 'ok' &&
    startup.health.scenario === 'FIRST_RUN' &&
    startup.executor &&
    options.legacyUsersImportPath
  ) {
    const importedCount = await importLegacyUsersIfEmptyOnFirstRun(
      startup.executor,
      options.legacyUsersImportPath,
    );
    if (importedCount > 0) {
      startup.health.legacyUsersImportedCount = importedCount;
    }
  }

  if (startup.health.status === 'ok' && startup.executor && startup.paths) {
    const legacyDir = path.join(startup.paths.dataRoot, 'legacy_2x');
    await importLegacyCustomersIfEmpty(
      startup.executor,
      options.legacyCustomersImportPath ?? path.join(legacyDir, 'customers.json'),
    );
    await importLegacyOrdersIfEmpty(
      startup.executor,
      options.legacyOrdersImportPath ?? path.join(legacyDir, 'orders.json'),
      startup.paths,
    );
    await importLegacyTasksIfEmpty(
      startup.executor,
      options.legacyTasksImportPath ?? path.join(legacyDir, 'tasks.json'),
    );
    await importLegacySnSwitchgearIfEmpty(
      startup.executor,
      options.legacySnSwitchgearImportPath ?? path.join(legacyDir, 'sn_switchgear.json'),
    );
    await importLegacyDoorOrdersIfEmpty(
      startup.executor,
      options.legacyDoorOrdersImportPath ?? path.join(legacyDir, 'door_orders.json'),
    );
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(csrfOriginGuard);

  const getDb = (): SqlExecutor | null => startup.executor;
  const getPaths = () => startup.paths;
  const getHealth = (): RuntimeHealthState => startup.health;

  const authMiddleware = createAuthMiddleware({ getDb, getHealth });

  const PUBLIC_API_PATHS = new Set([
    '/health',
    '/auth/bootstrap-status',
    '/auth/bootstrap',
    '/auth/login',
    '/auth/me',
    '/auth/logout',
  ]);

  app.use('/api', (req, res, next) => {
    if (PUBLIC_API_PATHS.has(req.path)) return next();
    return authMiddleware.requireApiAuth(req, res, next);
  });

  registerSystemRoutes(app, {
    getDb,
    getPaths,
    getHealth,
    migrationsDir: options.migrationsDir,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireAdmin: authMiddleware.requireAdmin,
    requireCapability: authMiddleware.requireCapability,
  });

  registerNotificationRoutes(app, {
    getDb,
    requireApiAuth: authMiddleware.requireApiAuth,
  });

  registerBomRoutes(app, {
    getDb,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireCapability: authMiddleware.requireCapability,
  });

  registerAuthRoutes(app, {
    getDb,
    getHealth,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireAdmin: authMiddleware.requireAdmin,
  });

  registerCustomerRoutes(app, {
    getDb,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireCapability: authMiddleware.requireCapability,
  });

  registerOrderRoutes(app, {
    getDb,
    getPaths,
    requireApiAuth: authMiddleware.requireApiAuth,
  });

  registerFileRoutes(app, {
    getDb,
    getPaths,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireCapability: authMiddleware.requireCapability,
    requireFileFolderPermission: authMiddleware.requireFileFolderPermission,
  });

  registerLegacyBusinessRoutes(app, {
    getDb,
    getPaths,
    requireApiAuth: authMiddleware.requireApiAuth,
    requireCapability: authMiddleware.requireCapability,
    requireItemPermission: authMiddleware.requireItemPermission,
    requireFileFolderPermission: authMiddleware.requireFileFolderPermission,
  });

  if (options.serveStaticOrVite) {
    const isProd = process.env.NODE_ENV === 'production';
    if (!isProd) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(REPO_ROOT, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return {
    app,
    startup,
    shutdown: startup.shutdown,
  };
}
