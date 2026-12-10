import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import { importLegacyTasksIfEmpty, listTasks } from '../server/modules/tasks/taskService.ts';

test('Legacy Plan Działań tasks import once into PostgreSQL without modifying the source JSON', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-task-import-'));
  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  await runMigrations(db, DEFAULT_MIGRATIONS_DIR);
  await db.query(
    `INSERT INTO orders (id, order_number, client, project_name)
     VALUES ($1, $2, $3, $4)`,
    ['ord_task_import_1', 'ZL 701/2026', 'ENCO', 'Stacja testowa'],
  );

  const legacyFile = path.join(tempRoot, 'tasks.json');
  const legacyTasks = [
    {
      id: 'legacy_task_001',
      orderId: 'ord_task_import_1',
      orderNumber: 'ZL 701/2026',
      projectName: 'Stacja testowa',
      client: 'ENCO',
      description: 'Zweryfikować kompletność dokumentacji',
      assigneeType: 'department',
      assigneeDepartment: 'techniczny',
      assigneeName: 'Dział Techniczny',
      dueDate: '2026-12-20',
      status: 'in_progress',
      createdByUserId: 'legacy-deleted-user',
      createdByName: 'Użytkownik historyczny',
      createdAt: '2026-12-01T08:30:00.000Z',
      updatedAt: '2026-12-02T10:15:00.000Z',
    },
    {
      id: 'legacy_task_orphan',
      orderId: 'missing_order',
      description: 'Nieprawidłowe powiązanie ze zleceniem',
      assigneeType: 'department',
      assigneeDepartment: 'logistyka',
      dueDate: '2026-12-20',
      status: 'todo',
    },
  ];
  const original = JSON.stringify(legacyTasks, null, 2);
  fs.writeFileSync(legacyFile, original, 'utf8');

  const firstImport = await importLegacyTasksIfEmpty(db, legacyFile);
  assert.deepEqual(firstImport, { importedCount: 1, skippedCount: 1, alreadyImported: false });

  const tasks = await listTasks(db);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, 'legacy_task_001');
  assert.equal(tasks[0].orderNumber, 'ZL 701/2026');
  assert.equal(tasks[0].status, 'in_progress');
  assert.equal(tasks[0].createdByUserId, '');
  assert.equal(tasks[0].createdByName, 'Użytkownik historyczny');
  assert.equal(tasks[0].assigneeDepartment, 'techniczny');

  const secondImport = await importLegacyTasksIfEmpty(db, legacyFile);
  assert.deepEqual(secondImport, { importedCount: 1, skippedCount: 1, alreadyImported: true });
  assert.equal((await listTasks(db)).length, 1);
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), original);

  const audit = await db.query<{ action_type: string; metadata: Record<string, unknown> }>(
    `SELECT action_type, metadata FROM audit_logs WHERE action_type = 'LEGACY_TASKS_IMPORTED'`,
  );
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].metadata.importedCount, 1);
  assert.equal(audit.rows[0].metadata.skippedCount, 1);
});
