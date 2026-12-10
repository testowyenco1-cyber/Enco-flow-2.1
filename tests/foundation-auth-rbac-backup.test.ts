import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, scryptSync } from 'node:crypto';
import { createConfiguredApp } from '../server/app.ts';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import {
  canEditItemType,
  canModifyFolder,
  normalizePermissionItemType,
  profileForAuthUser,
  USER_PROFILES,
} from '../shared/rbac/permissions.ts';
import {
  createBackup,
  restoreBackup,
  testRestoreBackup,
  verifyBackupIntegrity,
} from '../server/modules/storage/backupService.ts';

function makeTempDirs(prefix = 'enco-foundation-') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

async function startTestServer(options: Parameters<typeof createConfiguredApp>[0]) {
  const runtime = await createConfiguredApp({ heartbeatIntervalMs: 0, ...options });
  const server = http.createServer(runtime.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    runtime,
    baseUrl,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await runtime.shutdown();
    },
  };
}

function extractSessionCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  const match = raw.match(/enco_flow_session=([^;]+)/);
  assert.ok(match, `Expected enco_flow_session Set-Cookie header, got: ${raw}`);
  return `enco_flow_session=${match[1]}`;
}

test('SQL migrations apply deterministically and detect checksum tampering', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-mig-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const sqlSrc = path.join(DEFAULT_MIGRATIONS_DIR, '0001_init_foundation.sql');
  const sqlDst = path.join(tmpDir, '0001_init_foundation.sql');
  fs.copyFileSync(sqlSrc, sqlDst);

  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(() => db.close());

  const first = await runMigrations(db, tmpDir);
  assert.deepEqual(first.appliedNow, ['0001_init_foundation']);

  const second = await runMigrations(db, tmpDir);
  assert.deepEqual(second.appliedNow, []);
  assert.deepEqual(second.alreadyApplied, ['0001_init_foundation']);

  fs.appendFileSync(sqlDst, '\n-- tampered comment\n', 'utf-8');
  await assert.rejects(() => runMigrations(db, tmpDir), /Suma kontrolna/);
});

test('Legacy scrypt users import once into PostgreSQL without dual writes and authenticate over HTTP', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const salt = randomBytes(16).toString('hex');
  const legacyPassword = 'LegacyPass!2026';
  const hash = scryptSync(legacyPassword, salt, 64).toString('hex');

  const legacyUsersPath = path.join(dirs.base, 'legacy_users.json');
  const legacyPayload = [
    {
      id: 'usr_legacy_admin',
      username: 'legacyadmin',
      displayName: 'Legacy Admin',
      departments: [],
      isAdmin: true,
      active: true,
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'usr_legacy_tech',
      username: 'jan.tech',
      displayName: 'Jan Techniczny',
      departments: ['techniczny'],
      isAdmin: false,
      active: true,
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  fs.writeFileSync(legacyUsersPath, JSON.stringify(legacyPayload, null, 2), 'utf-8');
  const beforeStat = fs.statSync(legacyUsersPath);
  const beforeRaw = fs.readFileSync(legacyUsersPath, 'utf-8');

  const srv = await startTestServer({
    env: makeEnv(dirs),
    legacyUsersImportPath: legacyUsersPath,
  });
  t.after(() => srv.close());

  assert.equal(srv.runtime.startup.health.legacyUsersImportedCount, 2);

  // Login using legacy 2.0/2.1 scrypt password
  const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'legacyadmin', password: legacyPassword }),
  });
  assert.equal(loginRes.status, 200);
  const adminCookie = extractSessionCookie(loginRes);

  // Creating a new user in PostgreSQL must NOT touch legacy users.json (zero dual-write)
  const createRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
    },
    body: JSON.stringify({
      username: 'nowy.handlowiec',
      displayName: 'Nowy Handlowiec',
      password: 'StrongPassword#2026',
      departments: ['dzial_handlowy'],
      isAdmin: false,
    }),
  });
  assert.equal(createRes.status, 201);

  const afterStat = fs.statSync(legacyUsersPath);
  const afterRaw = fs.readFileSync(legacyUsersPath, 'utf-8');
  assert.equal(afterRaw, beforeRaw);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
});

test('PostgreSQL sessions and login rate-limiting survive server restarts', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  // Boot #1: bootstrap admin & login
  let srv1Closed = false;
  const srv1 = await startTestServer({ env: makeEnv(dirs) });
  t.after(async () => {
    if (!srv1Closed) await srv1.close().catch(() => undefined);
  });
  const bootRes = await fetch(`${srv1.baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'admin.enco',
      displayName: 'Administrator ENCO',
      password: 'AdminPassword#2026',
    }),
  });
  assert.equal(bootRes.status, 201);
  const cookie = extractSessionCookie(bootRes);

  // Perform 8 failed attempts against target user before restart
  for (let i = 0; i < 8; i += 1) {
    const badRes = await fetch(`${srv1.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin.enco', password: `wrong-password-${i}` }),
    });
    assert.equal(badRes.status, 401);
  }
  await srv1.close();
  srv1Closed = true;

  // Boot #2 on same PGDATA & DATA_ROOT
  const srv2 = await startTestServer({ env: makeEnv(dirs) });
  t.after(() => srv2.close());

  // Session cookie issued before restart remains valid!
  const meRes = await fetch(`${srv2.baseUrl}/api/auth/me`, {
    headers: { Cookie: cookie },
  });
  assert.equal(meRes.status, 200);
  const meBody = (await meRes.json()) as any;
  assert.equal(meBody.user.username, 'admin.enco');

  // 9th login attempt after restart must still be blocked with 429 from PostgreSQL login_attempts
  const blockedRes = await fetch(`${srv2.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin.enco', password: 'AdminPassword#2026' }),
  });
  assert.equal(blockedRes.status, 429);
});

test('Unified RBAC: techniczny department, normalized ZLECENIE_MONTAZU, additive multi-dept, and HTTP 403 enforcement', async (t) => {
  // Unit assertions on shared RBAC model
  assert.equal(normalizePermissionItemType('ZLECENIE_MONTAŻU'), 'ZLECENIE_MONTAZU');
  assert.equal(canEditItemType(USER_PROFILES.pyskowice, 'ZLECENIE_MONTAŻU'), true);
  assert.equal(canEditItemType(USER_PROFILES.techniczny, 'ZLECENIE_MONTAŻU'), true);
  assert.equal(canEditItemType(USER_PROFILES.techniczny, 'ROZDZIELNICA_SN'), true);
  assert.equal(canEditItemType(USER_PROFILES.techniczny, 'DRZWI'), false);
  assert.equal(canModifyFolder(USER_PROFILES.techniczny, '10_Podwykonawcy_i_Montaz'), true);
  assert.equal(canModifyFolder(USER_PROFILES.plochocinska, '10_Podwykonawcy_i_Montaz'), false);

  const combined = profileForAuthUser({
    id: 'usr_combo',
    username: 'combo',
    displayName: 'Combo User',
    departments: ['techniczny', 'logistyka'],
    isAdmin: false,
    active: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  assert.equal(combined.canManageDocuments, true);
  assert.equal(combined.canManageDoors, true);
  assert.equal(canEditItemType(combined, 'DRZWI'), true);
  assert.equal(canEditItemType(combined, 'POWYKONAWCZA'), true);

  // HTTP-level 403 enforcement
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const srv = await startTestServer({ env: makeEnv(dirs) });
  t.after(() => srv.close());

  const bootRes = await fetch(`${srv.baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'rootadmin',
      displayName: 'Root Admin',
      password: 'RootPassword#2026',
    }),
  });
  const adminCookie = extractSessionCookie(bootRes);

  // Create techniczny and plochocinska users
  const createTech = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'marek.tech',
      displayName: 'Marek Techniczny',
      password: 'TechPassword#2026',
      departments: ['techniczny'],
      isAdmin: false,
    }),
  });
  assert.equal(createTech.status, 201);

  const createPloch = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'adam.ploch',
      displayName: 'Adam Płochocińska',
      password: 'PlochPassword#2026',
      departments: ['plochocinska'],
      isAdmin: false,
    }),
  });
  assert.equal(createPloch.status, 201);

  const techLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'marek.tech', password: 'TechPassword#2026' }),
  });
  const techCookie = extractSessionCookie(techLogin);

  const plochLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'adam.ploch', password: 'PlochPassword#2026' }),
  });
  const plochCookie = extractSessionCookie(plochLogin);

  // techniczny CAN update SN switchgear
  const techSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: techCookie },
    body: JSON.stringify({ records: [], deletedIds: [] }),
  });
  assert.equal(techSnRes.status, 200);

  // plochocinska CANNOT update SN switchgear -> 403
  const plochSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: plochCookie },
    body: JSON.stringify({ records: [], deletedIds: [] }),
  });
  assert.equal(plochSnRes.status, 403);

  // techniczny CANNOT manage door orders -> 403
  const techDoorRes = await fetch(`${srv.baseUrl}/api/door-orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: techCookie },
    body: JSON.stringify({ doorOrders: [] }),
  });
  assert.equal(techDoorRes.status, 403);

  // techniczny CANNOT access admin system diagnostics -> 403
  const techAdminRes = await fetch(`${srv.baseUrl}/api/admin/system/status`, {
    headers: { Cookie: techCookie },
  });
  assert.equal(techAdminRes.status, 403);

  // Verify audit_logs captured bootstrap, user creations, and logins
  const auditRes = await fetch(`${srv.baseUrl}/api/admin/system/audit-logs?limit=50`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(auditRes.status, 200);
  const auditBody = (await auditRes.json()) as { entries: Array<{ actionType: string }> };
  const actions = auditBody.entries.map((e) => e.actionType);
  assert.ok(actions.includes('AUTH_BOOTSTRAP_ADMIN'));
  assert.ok(actions.includes('USER_CREATED'));
  assert.ok(actions.includes('AUTH_LOGIN_SUCCESS'));
});

test('Backup creation, SHA-256 tamper detection, isolated sandbox test-restore, and full restore with pre_restore snapshot', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const srv = await startTestServer({ env: makeEnv(dirs) });
  t.after(() => srv.close());

  const db = srv.runtime.startup.executor!;
  const paths = srv.runtime.startup.paths!;

  // Bootstrap admin + create user + write external file in ENCO_FLOW_DATA_ROOT/files/orders
  const bootRes = await fetch(`${srv.baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'bkp.admin',
      displayName: 'Backup Admin',
      password: 'BackupAdmin#2026',
    }),
  });
  assert.equal(bootRes.status, 201);
  const adminCookie = extractSessionCookie(bootRes);

  const createRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'critical.user',
      displayName: 'Critical User',
      password: 'CriticalUser#2026',
      departments: ['techniczny'],
      isAdmin: false,
    }),
  });
  assert.equal(createRes.status, 201);

  // Seed representative data from every table added after the initial backup implementation.
  const backupActorRes = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE username = 'critical.user' LIMIT 1`,
  );
  const backupActorId = backupActorRes.rows[0]?.id;
  assert.ok(backupActorId);

  await db.query(
    `INSERT INTO orders (id, order_number, client, project_name, created_by_user_id, updated_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    ['backup_order_1', 'ZL/BKP/1', 'ENCO', 'Backup test station', backupActorId],
  );
  await db.query(
    `INSERT INTO order_stations (id, order_id, station_code, station_name, station_type, station_size)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    ['backup_station_1', 'backup_order_1', 'ST-1', 'Stacja backupowa', 'NZ', 'NZ 210/290'],
  );
  await db.query(
    `INSERT INTO order_tasks (
       id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
       description, assignee_type, assignee_department, assignee_name, due_date,
       status, created_by_user_id, created_by_name
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      'backup_task_1', 'backup_order_1', 'ZL/BKP/1', 'Backup test station', 'ENCO',
      'Test kopii zadania', 'department', 'techniczny', 'Dział Techniczny',
      '2026-12-31', 'in_progress', backupActorId, 'Critical User',
    ],
  );
  await db.query(
    `INSERT INTO sn_switchgear_inventory (
       id, position_index, type, category, rodzaj, ilosc, termin_dostawy, dostarczono,
       nr_zamowienia, projekt, linked_order_id, lokalizacja, updated_by_user_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      'backup_sn_1', 0, 'SIEMENS', 'WAREHOUSE', '8DJH Blue GIS', 1, '',
      false, 'ZD/BKP/1', 'ZL/BKP/1', 'backup_order_1', 'PYSKOWICE', backupActorId,
    ],
  );
  await db.query(
    `INSERT INTO sn_switchgear_allocations (
       id, inventory_id, order_id, station_id, quantity, status, created_by_user_id, updated_by_user_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
    ['backup_sn_allocation_1', 'backup_sn_1', 'backup_order_1', 'backup_station_1', 1, 'RESERVED', backupActorId],
  );
  await db.query(
    `INSERT INTO door_orders (id, position_index, payload, updated_by_user_id)
     VALUES ($1, $2, $3::jsonb, $4)`,
    ['backup_door_1', 0, JSON.stringify({
      id: 'backup_door_1',
      numerDokumentu: 'PZD/BKP/1',
      numeryZl: ['ZL/BKP/1'],
      history: [{ id: 'backup_history_1', field: 'uwagi', oldValue: '', newValue: 'Backup' }],
    }), backupActorId],
  );
  await db.query(
    `INSERT INTO app_configurations (config_key, value, updated_by_user_id)
     VALUES ($1, $2::jsonb, $3)`,
    ['backup.test.config', JSON.stringify({ preserved: true, nested: { revision: 7 } }), backupActorId],
  );
  await db.query(
    `INSERT INTO notifications (
       id, recipient_user_id, notification_type, title, message,
       entity_type, entity_id, order_id, task_id, actor_user_id, actor_display_name, metadata
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
    [
      'backup_notification_1', backupActorId, 'TASK_ASSIGNED', 'Zadanie przypisane',
      'Powiadomienie musi wrócić z kopii', 'task', 'backup_task_1',
      'backup_order_1', 'backup_task_1', backupActorId, 'Critical User',
      JSON.stringify({ retained: true, sequence: 3 }),
    ],
  );
  await db.query('UPDATE bom_rule_version_counter SET last_version = 1 WHERE id = 1');
  await db.query(
    `INSERT INTO bom_rule_sets (
       id, version, title, source_description, status, rules,
       created_by_user_id, created_by_name, published_by_user_id, published_by_name, published_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $7, $8, NOW())`,
    [
      'backup_bom_rules_1', 1, 'Backup reguł BOM', 'Zatwierdzony zestaw testowy',
      'ACTIVE', JSON.stringify([{ id: 'backup_rule_1', sourceReference: 'BACKUP_TEST' }]),
      backupActorId, 'Critical User',
    ],
  );
  await db.query(
    `INSERT INTO bom_manual_exceptions (
       id, order_id, station_id, action, line, reason, created_by_user_id, created_by_name
     ) VALUES ($1, $2, $3, 'ADD', $4::jsonb, $5, $6, $7)`,
    [
      'backup_bom_exception_1', 'backup_order_1', 'backup_station_1',
      JSON.stringify({ componentCode: 'BACKUP-MANUAL-1', name: 'Ręczna pozycja testowa', quantity: 1, unit: 'szt.' }),
      'Wyjątek do testu backupu BOM', backupActorId, 'Critical User',
    ],
  );
  await db.query(
    `INSERT INTO bom_calculations (
       id, order_id, station_id, rule_set_id, rule_set_version,
       input_snapshot, lines, manual_exceptions, diff,
       calculated_by_user_id, calculated_by_name
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10, $11)`,
    [
      'backup_bom_calc_1', 'backup_order_1', 'backup_station_1', 'backup_bom_rules_1', 1,
      JSON.stringify({ stationCode: 'ST-1', inputSnapshot: { stationType: 'NZ' } }),
      JSON.stringify([{ id: 'manual:backup', componentCode: 'BACKUP-MANUAL-1', quantity: 1, unit: 'szt.', isExcluded: false }]),
      JSON.stringify([{ id: 'backup_bom_exception_1', action: 'ADD', reason: 'Wyjątek do testu backupu BOM' }]),
      JSON.stringify({ added: [], removed: [], changed: [] }),
      backupActorId, 'Critical User',
    ],
  );

  const sampleDocPath = path.join(paths.ordersFilesDir, 'ZL_2026_001', '03_Rozdzielnica_SN', 'schema.txt');
  fs.mkdirSync(path.dirname(sampleDocPath), { recursive: true });
  fs.writeFileSync(sampleDocPath, 'ENCO_FLOW_SCHEMA_V1_ORIGINAL', 'utf-8');

  // 1. Create consistent backup via admin HTTP endpoint
  const createBkpRes = await fetch(`${srv.baseUrl}/api/admin/system/backups`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ notes: 'Etap 1 backup test' }),
  });
  assert.equal(createBkpRes.status, 201);
  const { backup } = (await createBkpRes.json()) as { backup: { id: string; targetRoot: string } };
  assert.ok(backup.id.startsWith('bkp_'));
  assert.equal(backup.targetRoot, dirs.backupRoot);

  // 2. Verify checksum integrity passes cleanly
  const verifiedOk = await verifyBackupIntegrity(db, paths, backup.id);
  assert.equal(verifiedOk.valid, true);
  assert.equal(verifiedOk.checksumMatch, true);

  // 3. Isolated sandbox test-restore passes cleanly
  const testRestoreOk = await testRestoreBackup(db, paths, backup.id);
  assert.equal(testRestoreOk.passed, true);
  assert.equal(testRestoreOk.verifiedChecksum, true);
  assert.ok(testRestoreOk.restoredFiles >= 2); // manifest.json + schema.txt

  // 4. Tampering detection: corrupt backed-up file temporarily -> verification must FAIL -> repair before restore
  const backedUpDocPath = path.join(dirs.backupRoot, 'files', backup.id, 'files', 'orders', 'ZL_2026_001', '03_Rozdzielnica_SN', 'schema.txt');
  const validContent = fs.readFileSync(backedUpDocPath, 'utf-8');
  fs.writeFileSync(backedUpDocPath, 'TAMPERED_DATA', 'utf-8');

  const verifiedTampered = await verifyBackupIntegrity(db, paths, backup.id);
  assert.equal(verifiedTampered.valid, false);
  assert.ok(verifiedTampered.corruptedFiles.some((f) => f.endsWith('schema.txt')));

  // Restore exact valid file content in backup archive
  fs.writeFileSync(backedUpDocPath, validContent, 'utf-8');

  // 5. Simulate disaster in live DB & DATA_ROOT: delete critical.user and schema.txt
  await db.query(`DELETE FROM user_departments WHERE user_id IN (SELECT id FROM users WHERE username = 'critical.user')`);
  await db.query(`DELETE FROM users WHERE username = 'critical.user'`);

  // Simulate loss of all recently migrated business records. These must be restored from the DB snapshot.
  await db.query('DELETE FROM sn_switchgear_allocations WHERE id = $1', ['backup_sn_allocation_1']);
  await db.query('DELETE FROM order_tasks WHERE id = $1', ['backup_task_1']);
  await db.query('DELETE FROM sn_switchgear_inventory WHERE id = $1', ['backup_sn_1']);
  await db.query('DELETE FROM door_orders WHERE id = $1', ['backup_door_1']);
  await db.query('DELETE FROM app_configurations WHERE config_key = $1', ['backup.test.config']);
  await db.query('DELETE FROM notifications WHERE id = $1', ['backup_notification_1']);
  await db.query('DELETE FROM bom_calculations WHERE id = $1', ['backup_bom_calc_1']);
  await db.query('DELETE FROM bom_manual_exceptions WHERE id = $1', ['backup_bom_exception_1']);
  await db.query('DELETE FROM bom_rule_sets WHERE id = $1', ['backup_bom_rules_1']);
  await db.query('UPDATE bom_rule_version_counter SET last_version = 0 WHERE id = 1');
  await db.query('DELETE FROM order_stations WHERE id = $1', ['backup_station_1']);
  await db.query('DELETE FROM orders WHERE id = $1', ['backup_order_1']);

  fs.rmSync(sampleDocPath, { force: true });
  assert.equal(fs.existsSync(sampleDocPath), false);

  // 6. Full restore must create an automatic pre_restore backup AND restore migrated tables + user + file
  const restored = await restoreBackup(db, paths, backup.id);
  assert.ok(restored.preRestoreBackupId.startsWith('bkp_'));

  const userAfter = await db.query<{ username: string }>(`SELECT username FROM users WHERE username = 'critical.user'`);
  assert.equal(userAfter.rows.length, 1);
  assert.equal(fs.existsSync(sampleDocPath), true);
  assert.equal(fs.readFileSync(sampleDocPath, 'utf-8'), 'ENCO_FLOW_SCHEMA_V1_ORIGINAL');

  const restoredTask = await db.query<{ description: string; status: string }>(
    'SELECT description, status FROM order_tasks WHERE id = $1',
    ['backup_task_1'],
  );
  assert.equal(restoredTask.rows[0]?.description, 'Test kopii zadania');
  assert.equal(restoredTask.rows[0]?.status, 'in_progress');

  const restoredInventory = await db.query<{ rodzaj: string; lokalizacja: string }>(
    'SELECT rodzaj, lokalizacja FROM sn_switchgear_inventory WHERE id = $1',
    ['backup_sn_1'],
  );
  assert.equal(restoredInventory.rows[0]?.rodzaj, '8DJH Blue GIS');
  assert.equal(restoredInventory.rows[0]?.lokalizacja, 'PYSKOWICE');

  const restoredAllocation = await db.query<{ inventory_id: string; status: string }>(
    'SELECT inventory_id, status FROM sn_switchgear_allocations WHERE id = $1',
    ['backup_sn_allocation_1'],
  );
  assert.equal(restoredAllocation.rows[0]?.inventory_id, 'backup_sn_1');
  assert.equal(restoredAllocation.rows[0]?.status, 'RESERVED');

  const restoredDoorOrder = await db.query<{ payload: any }>(
    'SELECT payload FROM door_orders WHERE id = $1',
    ['backup_door_1'],
  );
  assert.equal(restoredDoorOrder.rows[0]?.payload.numerDokumentu, 'PZD/BKP/1');
  assert.equal(restoredDoorOrder.rows[0]?.payload.history[0].id, 'backup_history_1');

  const restoredConfiguration = await db.query<{ value: any }>(
    'SELECT value FROM app_configurations WHERE config_key = $1',
    ['backup.test.config'],
  );
  assert.deepEqual(restoredConfiguration.rows[0]?.value, { preserved: true, nested: { revision: 7 } });

  const restoredNotification = await db.query<{ title: string; message: string; metadata: any }>(
    'SELECT title, message, metadata FROM notifications WHERE id = $1',
    ['backup_notification_1'],
  );
  assert.equal(restoredNotification.rows[0]?.title, 'Zadanie przypisane');
  assert.equal(restoredNotification.rows[0]?.message, 'Powiadomienie musi wrócić z kopii');
  assert.deepEqual(restoredNotification.rows[0]?.metadata, { retained: true, sequence: 3 });

  const restoredBomRule = await db.query<{ version: number; status: string; source_description: string }>(
    'SELECT version, status, source_description FROM bom_rule_sets WHERE id = $1',
    ['backup_bom_rules_1'],
  );
  assert.equal(Number(restoredBomRule.rows[0]?.version), 1);
  assert.equal(restoredBomRule.rows[0]?.status, 'ACTIVE');
  assert.equal(restoredBomRule.rows[0]?.source_description, 'Zatwierdzony zestaw testowy');

  const restoredBomException = await db.query<{ action: string; reason: string; line: any }>(
    'SELECT action, reason, line FROM bom_manual_exceptions WHERE id = $1',
    ['backup_bom_exception_1'],
  );
  assert.equal(restoredBomException.rows[0]?.action, 'ADD');
  assert.equal(restoredBomException.rows[0]?.reason, 'Wyjątek do testu backupu BOM');
  assert.equal(restoredBomException.rows[0]?.line.componentCode, 'BACKUP-MANUAL-1');

  const restoredBomCalculation = await db.query<{ rule_set_version: number; lines: any; input_snapshot: any }>(
    'SELECT rule_set_version, lines, input_snapshot FROM bom_calculations WHERE id = $1',
    ['backup_bom_calc_1'],
  );
  assert.equal(Number(restoredBomCalculation.rows[0]?.rule_set_version), 1);
  assert.equal(restoredBomCalculation.rows[0]?.lines[0].componentCode, 'BACKUP-MANUAL-1');
  assert.equal(restoredBomCalculation.rows[0]?.input_snapshot.stationCode, 'ST-1');

  const restoredBomCounter = await db.query<{ last_version: number }>(
    'SELECT last_version FROM bom_rule_version_counter WHERE id = 1',
  );
  assert.equal(Number(restoredBomCounter.rows[0]?.last_version), 1);

  const preRestoreRows = await db.query<{ backup_type: string }>(
    `SELECT backup_type FROM system_backups WHERE id = $1`,
    [restored.preRestoreBackupId],
  );
  assert.equal(preRestoreRows.rows[0]?.backup_type, 'pre_restore');
});
