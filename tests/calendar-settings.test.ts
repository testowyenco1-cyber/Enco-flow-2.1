import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createConfiguredApp } from '../server/app.ts';

function makeTempDirs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-calendar-settings-'));
  return {
    base,
    dataRoot: path.join(base, 'data-root'),
    backupRoot: path.join(base, 'backup-root'),
    pgDataDir: path.join(base, 'pgdata'),
  };
}

function makeEnv(dirs: { dataRoot: string; backupRoot: string; pgDataDir: string }): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    ENCO_FLOW_DATA_ROOT: dirs.dataRoot,
    ENCO_FLOW_BACKUP_ROOT: dirs.backupRoot,
    ENCO_FLOW_PGDATA_DIR: dirs.pgDataDir,
  };
}

async function startTestServer(env: NodeJS.ProcessEnv) {
  const runtime = await createConfiguredApp({ heartbeatIntervalMs: 0, env });
  const server = http.createServer(runtime.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };

  return {
    runtime,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.shutdown();
    },
  };
}

function extractSessionCookie(response: Response): string {
  const raw = response.headers.get('set-cookie') || '';
  const match = raw.match(/enco_flow_session=([^;]+)/);
  assert.ok(match, `Expected session cookie, received: ${raw}`);
  return `enco_flow_session=${match[1]}`;
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200);
  return extractSessionCookie(response);
}

async function createDepartmentUser(
  baseUrl: string,
  adminCookie: string,
  user: { username: string; displayName: string; password: string; department: string },
): Promise<void> {
  const response = await fetch(`${baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: user.username,
      displayName: user.displayName,
      password: user.password,
      departments: [user.department],
      isAdmin: false,
    }),
  });
  assert.equal(response.status, 201);
}

test('Calendar daily limit is shared in PostgreSQL, permission-checked, validated and audited', async (t) => {
  const dirs = makeTempDirs();
  const server = await startTestServer(makeEnv(dirs));
  t.after(async () => {
    await server.close();
    fs.rmSync(dirs.base, { recursive: true, force: true });
  });

  const anonymousRead = await fetch(`${server.baseUrl}/api/calendar/settings`);
  assert.equal(anonymousRead.status, 401);

  const bootstrap = await fetch(`${server.baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'calendar.admin',
      displayName: 'Administrator kalendarza',
      password: 'CalendarAdmin#2026',
    }),
  });
  assert.equal(bootstrap.status, 201);
  const adminCookie = extractSessionCookie(bootstrap);

  const initialSettings = await fetch(`${server.baseUrl}/api/calendar/settings`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(initialSettings.status, 200);
  assert.equal((await initialSettings.json() as any).dailyStationLimit, 3);

  const invalidLimit = await fetch(`${server.baseUrl}/api/calendar/settings/daily-limit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ dailyStationLimit: 100 }),
  });
  assert.equal(invalidLimit.status, 400);

  const adminUpdate = await fetch(`${server.baseUrl}/api/calendar/settings/daily-limit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ dailyStationLimit: 8 }),
  });
  assert.equal(adminUpdate.status, 200);
  assert.deepEqual(await adminUpdate.json(), { success: true, dailyStationLimit: 8, changed: true });

  await createDepartmentUser(server.baseUrl, adminCookie, {
    username: 'calendar.tech',
    displayName: 'Techniczny',
    password: 'CalendarTech#2026',
    department: 'techniczny',
  });
  await createDepartmentUser(server.baseUrl, adminCookie, {
    username: 'calendar.logistics',
    displayName: 'Logistyka',
    password: 'CalendarLogistics#2026',
    department: 'logistyka',
  });

  const techCookie = await login(server.baseUrl, 'calendar.tech', 'CalendarTech#2026');
  const logisticsCookie = await login(server.baseUrl, 'calendar.logistics', 'CalendarLogistics#2026');

  const sharedRead = await fetch(`${server.baseUrl}/api/calendar/settings`, {
    headers: { Cookie: techCookie },
  });
  assert.equal(sharedRead.status, 200);
  assert.equal((await sharedRead.json() as any).dailyStationLimit, 8);

  const forbiddenUpdate = await fetch(`${server.baseUrl}/api/calendar/settings/daily-limit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: techCookie },
    body: JSON.stringify({ dailyStationLimit: 5 }),
  });
  assert.equal(forbiddenUpdate.status, 403);

  const logisticsUpdate = await fetch(`${server.baseUrl}/api/calendar/settings/daily-limit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({ dailyStationLimit: 6 }),
  });
  assert.equal(logisticsUpdate.status, 200);
  assert.deepEqual(await logisticsUpdate.json(), { success: true, dailyStationLimit: 6, changed: true });

  const finalRead = await fetch(`${server.baseUrl}/api/calendar/settings`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(finalRead.status, 200);
  assert.equal((await finalRead.json() as any).dailyStationLimit, 6);

  const db = server.runtime.startup.executor;
  assert.ok(db);
  const audit = await db.query<{ action_type: string; before_state: any; after_state: any }>(
    `SELECT action_type, before_state, after_state
     FROM audit_logs
     WHERE action_type = 'CALENDAR_DAILY_LIMIT_UPDATED'
     ORDER BY id ASC`,
  );
  assert.equal(audit.rows.length, 2);
  assert.equal(audit.rows[0].before_state.dailyStationLimit, 3);
  assert.equal(audit.rows[0].after_state.dailyStationLimit, 8);
  assert.equal(audit.rows[1].before_state.dailyStationLimit, 8);
  assert.equal(audit.rows[1].after_state.dailyStationLimit, 6);
});
