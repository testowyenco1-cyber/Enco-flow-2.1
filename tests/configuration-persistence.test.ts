import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import { loadConfiguration, saveConfiguration } from '../server/modules/configuration/configurationService.ts';

test('Configuration registry imports legacy JSON once, persists PostgreSQL values and audits updates', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-config-store-'));
  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  await runMigrations(db, DEFAULT_MIGRATIONS_DIR);
  const legacyFile = path.join(tempRoot, 'door_catalog.json');
  const legacyValue = [
    { id: 'legacy_door_1', grupa: 'NZ', numer: '1', wymiarZewnetrzny: '1800x1200' },
    { id: 'legacy_door_2', grupa: 'BEK', numer: '2', wymiarZewnetrzny: '2100x1200' },
  ];
  const original = JSON.stringify(legacyValue, null, 2);
  fs.writeFileSync(legacyFile, original, 'utf8');

  const first = await loadConfiguration(db, 'catalog.door', legacyFile, []);
  assert.deepEqual(first, { value: legacyValue, source: 'legacy_file', imported: true });

  // A modified file must not overwrite PostgreSQL after the one-time import.
  fs.writeFileSync(legacyFile, JSON.stringify([{ id: 'stale_file_value' }]), 'utf8');
  const second = await loadConfiguration(db, 'catalog.door', legacyFile, []);
  assert.deepEqual(second, { value: legacyValue, source: 'database', imported: false });

  const actor = {
    id: 'usr_config_test',
    username: 'config.admin',
    displayName: 'Administrator konfiguracji',
  } as any;
  const updatedValue = [...legacyValue, { id: 'custom_door_3', grupa: 'NZ', numer: '3' }];
  const saved = await saveConfiguration(db, 'catalog.door', updatedValue, actor, '127.0.0.1', 'DOOR_CATALOG_SAVED');
  assert.deepEqual(saved, updatedValue);

  const third = await loadConfiguration(db, 'catalog.door', legacyFile, []);
  assert.deepEqual(third.value, updatedValue);
  assert.equal(third.source, 'database');
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), JSON.stringify([{ id: 'stale_file_value' }]));

  // Missing legacy files initialize from an application default.
  const fallback = await loadConfiguration(db, 'catalog.sn', path.join(tempRoot, 'missing.json'), { producers: ['Siemens'] });
  assert.deepEqual(fallback, { value: { producers: ['Siemens'] }, source: 'default', imported: true });

  const rows = await db.query<{ config_key: string; value: any }>(
    'SELECT config_key, value FROM app_configurations ORDER BY config_key ASC',
  );
  assert.equal(rows.rows.length, 2);
  assert.equal(rows.rows[0].config_key, 'catalog.door');
  assert.equal(rows.rows[1].config_key, 'catalog.sn');

  const audit = await db.query<{ action_type: string; entity_id: string | null }>(
    `SELECT action_type, entity_id
     FROM audit_logs
     WHERE entity_type = 'application_configuration'
     ORDER BY id ASC`,
  );
  assert.equal(audit.rows.length, 3);
  assert.equal(audit.rows[0].action_type, 'APP_CONFIGURATION_INITIALIZED');
  assert.equal(audit.rows[1].action_type, 'DOOR_CATALOG_SAVED');
  assert.equal(audit.rows[2].action_type, 'APP_CONFIGURATION_INITIALIZED');
});
