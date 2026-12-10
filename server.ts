import 'dotenv/config';
import { createConfiguredApp } from './server/app.ts';

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const runtime = await createConfiguredApp({
    serveStaticOrVite: true,
    legacyUsersImportPath: process.env.ENCO_FLOW_LEGACY_USERS_FILE?.trim() || undefined,
  });

  if (runtime.startup.health.status === 'fail_safe') {
    console.error(
      `[ENCO FLOW] FAIL-SAFE (${runtime.startup.health.failureCode}): ${runtime.startup.health.failureMessage}`,
    );
  } else {
    console.log(
      `[ENCO FLOW] Fundament gotowy (${runtime.startup.health.scenario}, DB=${runtime.startup.health.dbEngine}, DATA_ROOT=${runtime.startup.health.dataRootPath}, BACKUP_ROOT=${runtime.startup.health.backupRootPath})`,
    );
  }

  const server = runtime.app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ENCO FLOW] Server listening on http://0.0.0.0:${PORT}`);
  });

  const handleSignal = async (signal: string) => {
    console.log(`[ENCO FLOW] Otrzymano ${signal}, zamykanie serwera i zwalnianie blokady…`);
    server.close();
    await runtime.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void handleSignal('SIGINT');
  });
  process.on('SIGTERM', () => {
    void handleSignal('SIGTERM');
  });
}

startServer().catch((err) => {
  console.error('[ENCO FLOW] Critical startup error:', err);
  process.exit(1);
});
