import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { initializeAndValidateEnvironment } from '../server/storage/startupValidator.ts';
import { createConfiguredApp } from '../server/app.ts';

function makeTempDirs(prefix = 'enco-startup-') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    base,
    dataRoot: path.join(base, 'data-root'),
    backupRoot: path.join(base, 'backup-root'),
    pgDataDir: path.join(base, 'pgdata'),
  };
}

function makeEnv(dirs: { dataRoot: string; backupRoot: string; pgDataDir: string }, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    ENCO_FLOW_DATA_ROOT: dirs.dataRoot,
    ENCO_FLOW_BACKUP_ROOT: dirs.backupRoot,
    ENCO_FLOW_PGDATA_DIR: dirs.pgDataDir,
    ...extra,
  };
}

test('FIRST_RUN initializes external storage and DB, then EXISTING_OK verifies same installationId', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const first = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });

  assert.equal(first.health.status, 'ok');
  assert.equal(first.health.scenario, 'FIRST_RUN');
  assert.ok(first.health.installationId);
  assert.ok(fs.existsSync(path.join(dirs.dataRoot, 'system', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(dirs.dataRoot, 'system', 'storage.lock')));
  assert.ok(fs.existsSync(path.join(dirs.dataRoot, 'files', 'orders')));
  assert.ok(fs.existsSync(path.join(dirs.dataRoot, 'documents', 'orders')));
  assert.ok(fs.existsSync(path.join(dirs.dataRoot, 'templates')));
  assert.ok(fs.existsSync(path.join(dirs.backupRoot, 'manifests')));

  const auditRes = await first.executor!.query<{ action_type: string }>(
    `SELECT action_type FROM audit_logs ORDER BY id ASC`,
  );
  assert.ok(auditRes.rows.some((r) => r.action_type === 'SYSTEM_FIRST_RUN_INITIALIZED'));

  await first.shutdown();
  assert.equal(fs.existsSync(path.join(dirs.dataRoot, 'system', 'storage.lock')), false);

  const second = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => second.shutdown());

  assert.equal(second.health.status, 'ok');
  assert.equal(second.health.scenario, 'EXISTING_OK');
  assert.equal(second.health.installationId, first.health.installationId);

  const auditRes2 = await second.executor!.query<{ action_type: string }>(
    `SELECT action_type FROM audit_logs ORDER BY id ASC`,
  );
  assert.ok(auditRes2.rows.some((r) => r.action_type === 'SYSTEM_STARTUP_VERIFIED'));
});

test('FAILURE_FAIL_SAFE: existing DB with missing ENCO_FLOW_DATA_ROOT halts and does NOT recreate empty dir', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const first = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(first.health.status, 'ok');
  await first.shutdown();

  fs.rmSync(dirs.dataRoot, { recursive: true, force: true });
  assert.equal(fs.existsSync(dirs.dataRoot), false);

  const failed = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => failed.shutdown());

  assert.equal(failed.health.status, 'fail_safe');
  assert.equal(failed.health.scenario, 'FAILURE_FAIL_SAFE');
  assert.equal(failed.health.failureCode, 'MISSING_DATA_ROOT_FOR_EXISTING_DB');
  assert.equal(fs.existsSync(dirs.dataRoot), false);
  assert.equal(fs.existsSync(path.join(dirs.dataRoot, 'system', 'manifest.json')), false);
});

test('FAILURE_FAIL_SAFE: existing disk manifest with missing or empty DB halts without overwriting manifest', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const first = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(first.health.status, 'ok');
  const manifestBefore = fs.readFileSync(path.join(dirs.dataRoot, 'system', 'manifest.json'), 'utf-8');
  await first.shutdown();

  fs.rmSync(dirs.pgDataDir, { recursive: true, force: true });

  const failedMissingDb = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => failedMissingDb.shutdown());

  assert.equal(failedMissingDb.health.status, 'fail_safe');
  assert.equal(failedMissingDb.health.failureCode, 'MISSING_OR_UNREACHABLE_DB_FOR_EXISTING_DATA');
  assert.equal(fs.readFileSync(path.join(dirs.dataRoot, 'system', 'manifest.json'), 'utf-8'), manifestBefore);
});

test('FAILURE_FAIL_SAFE: installationId mismatch between DB and disk manifest is blocked', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const first = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(first.health.status, 'ok');
  await first.shutdown();

  const manifestPath = path.join(dirs.dataRoot, 'system', 'manifest.json');
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  parsed.installationId = 'corrupted-or-foreign-installation-id';
  fs.writeFileSync(manifestPath, JSON.stringify(parsed, null, 2), 'utf-8');

  const failed = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => failed.shutdown());

  assert.equal(failed.health.status, 'fail_safe');
  assert.equal(failed.health.failureCode, 'INSTALLATION_ID_MISMATCH');
});

test('Storage lock rejects concurrent active instance and recovers expired or dead-PID stale locks', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const first = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(first.health.status, 'ok');

  // While first holds active storage.lock, second instance must hit LOCK_CONFLICT
  const conflict = await initializeAndValidateEnvironment({
    env: makeEnv({
      ...dirs,
      pgDataDir: path.join(dirs.base, 'pgdata-ignored-not-used'),
    }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
    existingExecutor: first.executor!,
  });
  assert.equal(conflict.health.status, 'fail_safe');
  assert.equal(conflict.health.failureCode, 'LOCK_CONFLICT');

  await first.shutdown();

  // Inject dead-PID + expired stale lock
  const lockPath = path.join(dirs.dataRoot, 'system', 'storage.lock');
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      lockId: 'dead-lock-1',
      instanceId: 'dead-instance-1',
      hostname: os.hostname(),
      pid: 999999,
      acquiredAt: new Date(Date.now() - 120_000).toISOString(),
      heartbeatAt: new Date(Date.now() - 120_000).toISOString(),
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
    }),
    'utf-8',
  );

  const recovered = await initializeAndValidateEnvironment({
    env: makeEnv(dirs),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => recovered.shutdown());

  assert.equal(recovered.health.status, 'ok');
  assert.equal(recovered.health.scenario, 'EXISTING_OK');
  assert.equal(recovered.health.lock?.staleRecovered, true);
});

test('Production startup refuses embedded PGlite and requires an external PostgreSQL connection', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const productionWithoutPostgres = await initializeAndValidateEnvironment({
    env: makeEnv(dirs, { NODE_ENV: 'production' }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => productionWithoutPostgres.shutdown());

  assert.equal(productionWithoutPostgres.health.status, 'fail_safe');
  assert.equal(productionWithoutPostgres.health.failureCode, 'POSTGRES_REQUIRED_IN_PRODUCTION');
  assert.equal(
    fs.existsSync(dirs.pgDataDir),
    false,
    'Production must not silently initialize an embedded PGlite database.',
  );
});

test('Path separation & strict env guards reject repo path, backup-inside-data-root, missing prod env, and unallowed init', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const repoInside = await initializeAndValidateEnvironment({
    env: makeEnv({
      dataRoot: path.join(process.cwd(), 'forbidden-data-root'),
      backupRoot: dirs.backupRoot,
      pgDataDir: dirs.pgDataDir,
    }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(repoInside.health.status, 'fail_safe');
  assert.equal(repoInside.health.failureCode, 'PATH_CONFLICT_REPO');

  const backupInside = await initializeAndValidateEnvironment({
    env: makeEnv({
      dataRoot: dirs.dataRoot,
      backupRoot: path.join(dirs.dataRoot, 'backups'),
      pgDataDir: dirs.pgDataDir,
    }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(backupInside.health.status, 'fail_safe');
  assert.equal(backupInside.health.failureCode, 'BACKUP_INSIDE_DATA_ROOT');

  const missingProdData = await initializeAndValidateEnvironment({
    env: { NODE_ENV: 'production', ENCO_FLOW_BACKUP_ROOT: dirs.backupRoot },
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(missingProdData.health.status, 'fail_safe');
  assert.equal(missingProdData.health.failureCode, 'MISSING_DATA_ROOT_ENV');

  const missingProdBackup = await initializeAndValidateEnvironment({
    env: { NODE_ENV: 'production', ENCO_FLOW_DATA_ROOT: dirs.dataRoot },
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  assert.equal(missingProdBackup.health.status, 'fail_safe');
  assert.equal(missingProdBackup.health.failureCode, 'MISSING_BACKUP_ROOT_ENV');

  const unallowedInit = await initializeAndValidateEnvironment({
    env: makeEnv(dirs, { ENCO_FLOW_REQUIRE_EXPLICIT_INIT: 'true' }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });
  t.after(() => unallowedInit.shutdown());
  assert.equal(unallowedInit.health.status, 'fail_safe');
  assert.equal(unallowedInit.health.failureCode, 'INIT_NOT_EXPLICITLY_ALLOWED');
});

test('HTTP server returns 503 Fail-Safe on health and protected/auth routes when environment fails validation', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const runtime = await createConfiguredApp({
    env: makeEnv({
      dataRoot: dirs.dataRoot,
      backupRoot: path.join(dirs.dataRoot, 'nested-backup'),
      pgDataDir: dirs.pgDataDir,
    }),
    repoRoot: process.cwd(),
    heartbeatIntervalMs: 0,
  });

  const server = http.createServer(runtime.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await runtime.shutdown();
  });

  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 503);
  const healthBody = (await healthRes.json()) as any;
  assert.equal(healthBody.status, 'fail_safe');
  assert.equal(healthBody.failureCode, 'BACKUP_INSIDE_DATA_ROOT');

  const ordersRes = await fetch(`${baseUrl}/api/orders`);
  assert.equal(ordersRes.status, 503);
});
