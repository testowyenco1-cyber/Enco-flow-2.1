import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import { importLegacyDoorOrdersIfEmpty, listDoorOrders } from '../server/modules/doorOrders/doorOrderService.ts';

test('Legacy door orders import once into PostgreSQL and preserve full history and source JSON', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-door-import-'));
  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  await runMigrations(db, DEFAULT_MIGRATIONS_DIR);
  const legacyFile = path.join(tempRoot, 'door_orders.json');
  const orders = [
    {
      id: 'legacy_door_001',
      numerDokumentu: 'PZD/801/2026',
      dataZamowienia: '2026-12-01',
      terminZamowienia: '2026-12-20',
      kategoria: '50/2026/ENCO',
      numeryZl: ['ZL/801/2026'],
      kontrahentRealizacje: 'BEK 250/400 — test',
      terminDostawy: '',
      uwagi: 'Pozycja testowa',
      wartoscNetto: 1000,
      wartoscBrutto: 1230,
      history: [
        {
          id: 'legacy_history_1',
          timestamp: '2026-12-01T10:00:00.000Z',
          field: 'ogolne',
          fieldName: 'Utworzenie zamówienia',
          oldValue: '—',
          newValue: 'PZD/801/2026',
        },
      ],
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: '',
      numerDokumentu: 'PZD/INVALID',
      numeryZl: [],
      history: [],
    },
  ];
  const original = JSON.stringify(orders, null, 2);
  fs.writeFileSync(legacyFile, original, 'utf8');

  const firstImport = await importLegacyDoorOrdersIfEmpty(db, legacyFile);
  assert.deepEqual(firstImport, { importedCount: 1, skippedCount: 1, alreadyImported: false });

  const imported = await listDoorOrders(db);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, 'legacy_door_001');
  assert.equal(imported[0].numerDokumentu, 'PZD/801/2026');
  assert.equal(imported[0].wartoscBrutto, 1230);
  assert.equal(imported[0].history.length, 1);
  assert.equal(imported[0].history[0].id, 'legacy_history_1');

  const secondImport = await importLegacyDoorOrdersIfEmpty(db, legacyFile);
  assert.deepEqual(secondImport, { importedCount: 1, skippedCount: 1, alreadyImported: true });
  assert.equal((await listDoorOrders(db)).length, 1);
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), original);

  const audit = await db.query<{ action_type: string; metadata: Record<string, unknown> }>(
    `SELECT action_type, metadata
     FROM audit_logs
     WHERE action_type = 'LEGACY_DOOR_ORDERS_IMPORTED'`,
  );
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].metadata.importedCount, 1);
  assert.equal(audit.rows[0].metadata.skippedCount, 1);
});
