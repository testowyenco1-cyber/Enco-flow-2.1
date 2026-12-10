import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import { importLegacySnSwitchgearIfEmpty, listSnSwitchgear } from '../server/modules/snSwitchgear/snSwitchgearService.ts';

test('Legacy SN switchgear inventory imports once into PostgreSQL and preserves the source JSON', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-sn-import-'));
  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  await runMigrations(db, DEFAULT_MIGRATIONS_DIR);
  await db.query(
    `INSERT INTO orders (id, order_number, client, project_name)
     VALUES ($1, $2, $3, $4)`,
    ['ord_sn_import_1', 'ZL 801/2026', 'ENCO', 'Magazyn SN — test'],
  );

  const legacyFile = path.join(tempRoot, 'sn_switchgear.json');
  const records = [
    {
      id: 'legacy_sn_001',
      type: 'SIEMENS',
      category: 'WAREHOUSE',
      rodzaj: '8DJH blue GIS RRR',
      ilosc: 2,
      terminDostawy: '2026-12-20',
      dostarczono: false,
      nrZamowienia: 'ZD/123/2026',
      projekt: 'ZL 801/2026 — magazyn',
      linkedOrderId: 'ord_sn_import_1',
      lokalizacja: 'PYSKOWICE',
    },
    {
      id: 'legacy_sn_invalid',
      type: 'XIRIA',
      category: 'TO_DELIVER',
      rodzaj: 'Brak identyfikatora celowo',
      ilosc: 1,
    },
  ];
  const original = JSON.stringify(records, null, 2);
  fs.writeFileSync(legacyFile, original, 'utf8');

  const firstImport = await importLegacySnSwitchgearIfEmpty(db, legacyFile);
  assert.deepEqual(firstImport, { importedCount: 1, skippedCount: 1, alreadyImported: false });

  const imported = await listSnSwitchgear(db);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, 'legacy_sn_001');
  assert.equal(imported[0].type, 'SIEMENS');
  assert.equal(imported[0].category, 'WAREHOUSE');
  assert.equal(imported[0].ilosc, 2);
  assert.equal(imported[0].linkedOrderId, 'ord_sn_import_1');
  assert.equal(imported[0].lokalizacja, 'PYSKOWICE');

  const secondImport = await importLegacySnSwitchgearIfEmpty(db, legacyFile);
  assert.deepEqual(secondImport, { importedCount: 1, skippedCount: 1, alreadyImported: true });
  assert.equal((await listSnSwitchgear(db)).length, 1);
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), original);

  const audit = await db.query<{ action_type: string; metadata: Record<string, unknown> }>(
    `SELECT action_type, metadata
     FROM audit_logs
     WHERE action_type = 'LEGACY_SN_SWITCHGEAR_IMPORTED'`,
  );
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].metadata.importedCount, 1);
  assert.equal(audit.rows[0].metadata.skippedCount, 1);
});
