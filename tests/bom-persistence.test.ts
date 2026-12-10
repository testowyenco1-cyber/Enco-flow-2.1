import test from 'node:test';
import assert from 'node:assert/strict';
import type { AuthUser } from '../shared/types/auth.ts';
import type { OrderRecord, OrderStationRecord, StationSectionsAN } from '../shared/types/station.ts';
import { createSqlExecutor } from '../server/db/sqlExecutor.ts';
import { DEFAULT_MIGRATIONS_DIR, runMigrations } from '../server/db/migrator.ts';
import {
  calculateAndSaveBom,
  createBomManualException,
  createBomRuleSetDraft,
  deactivateBomManualException,
  getActiveBomRuleSet,
  getBomCalculation,
  listBomCalculationHistory,
  listBomRuleSets,
  previewBom,
  publishBomRuleSet,
} from '../server/modules/bom/bomService.ts';

function fixture() {
  const orderId = 'bom_order_test_1';
  const stationId = 'bom_station_test_1';
  const actor: AuthUser = {
    id: 'bom_test_user',
    username: 'bom.technical',
    displayName: 'Techniczny BOM',
    departments: ['techniczny'],
    isAdmin: false,
    active: true,
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  };

  const sectionsAN = {
    A: { stationCode: 'ST-1', stationName: 'Stacja testowa', stationType: 'NZ', stationSize: 'NZ 210/290', projectName: 'BOM test', client: 'ENCO', uwagiHandlowe: '' },
    F: { producent: 'Siemens', model: '8DJH Blue GIS', liczbaPol: 3, konfiguracjaPol: 'L-L-T' },
    H: { typRozdzielnicy: 'RTS-w', iloscPol: 4, cpzSzkKpl: 'TAK' },
  } as unknown as StationSectionsAN;

  const station = {
    id: stationId,
    orderId,
    positionIndex: 0,
    stationCode: 'ST-1',
    stationName: 'Stacja testowa',
    stationType: 'NZ',
    stationSize: 'NZ 210/290',
    sectionsAN,
    items: [{
      id: 'bom_sn_item_test_1',
      orderId,
      stationId,
      type: 'ROZDZIELNICA_SN',
      name: 'Rozdzielnica SN',
      shortName: 'SN',
      status: 'ORDERED',
      details: { producent: 'Siemens', model: '8DJH Blue GIS', liczbaPol: 3, konfiguracjaPol: 'L-L-T' },
      attachments: [],
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
    }],
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  } as unknown as OrderStationRecord;

  const order = {
    id: orderId,
    orderNumber: 'ZL/BOM/TEST/1',
    client: 'ENCO',
    projectName: 'BOM test',
    stationSize: 'NZ 210/290',
    departureDate: '',
    generalNotes: '',
    status: 'IN_PROGRESS',
    items: station.items,
    stations: [station],
    attachments: [],
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
  } as unknown as OrderRecord;

  return { orderId, stationId, actor, order, station, sectionsAN };
}

const TEST_ONLY_RULE = {
  id: 'test_cpz_fixture',
  name: 'Fixture testowy dla CPZ',
  description: 'Reguła sztuczna używana wyłącznie do testowania silnika.',
  sourceReference: 'TEST FIXTURE — NIE JEST ZATWIERDZONĄ REGUŁĄ ELEKTRYCZNĄ ENCO',
  enabled: true,
  conditions: [
    { field: 'sectionsAN.F.producent', operator: 'equals', value: 'Siemens' },
    { field: 'sectionsAN.H.cpzSzkKpl', operator: 'equals', value: 'TAK' },
  ],
  outputs: [{
    componentCode: 'TEST-CPZ-001',
    name: 'Komponent testowy CPZ',
    category: 'apparatus',
    quantity: 1,
    unit: 'kpl.',
    note: 'Wyłącznie fixture testowy.',
  }],
};

test('Versioned BOM lifecycle stores provenance, exceptions, snapshots and diff', async (t) => {
  const db = createSqlExecutor({ mode: 'pglite' });
  t.after(async () => { await db.close(); });
  await runMigrations(db, DEFAULT_MIGRATIONS_DIR);

  const data = fixture();
  await db.query(
    `INSERT INTO users (id, username, display_name, password_salt, password_hash)
     VALUES ($1, $2, $3, $4, $5)`,
    [data.actor.id, data.actor.username, data.actor.displayName, 'salt', 'hash'],
  );
  await db.query(
    `INSERT INTO orders (id, order_number, client, project_name, created_by_user_id, updated_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [data.orderId, data.order.orderNumber, data.order.client, data.order.projectName, data.actor.id],
  );
  await db.query(
    `INSERT INTO order_stations (
       id, order_id, position_index, station_code, station_name, station_type, station_size, sections_an
     ) VALUES ($1, $2, 0, $3, $4, $5, $6, $7::jsonb)`,
    [
      data.stationId, data.orderId, data.station.stationCode, data.station.stationName,
      data.station.stationType, data.station.stationSize, JSON.stringify(data.sectionsAN),
    ],
  );

  const draft1 = await createBomRuleSetDraft(
    db,
    {
      title: 'Wersja testowa 1',
      sourceDescription: 'Sztuczna specyfikacja testowa, nie stanowi standardu technicznego.',
      rules: [TEST_ONLY_RULE],
    },
    data.actor,
    '127.0.0.1',
  );
  assert.equal(draft1.version, 1);
  assert.equal(draft1.status, 'DRAFT');
  assert.equal(draft1.rules[0].sourceReference, TEST_ONLY_RULE.sourceReference);

  const published1 = await publishBomRuleSet(db, draft1.id, data.actor, '127.0.0.1');
  assert.equal(published1.status, 'ACTIVE');
  assert.equal((await getActiveBomRuleSet(db))?.id, draft1.id);

  const initialPreview = await previewBom(db, data.order, data.stationId);
  assert.equal(initialPreview.result.lines.length, 1);
  assert.equal(initialPreview.result.lines[0].componentCode, 'TEST-CPZ-001');
  assert.equal(initialPreview.result.lines[0].generatedBy, 'RULE');
  assert.equal(initialPreview.result.lines[0].ruleId, 'test_cpz_fixture');
  assert.equal(initialPreview.result.lines[0].sourceReference, TEST_ONLY_RULE.sourceReference);
  assert.equal(initialPreview.result.lines[0].evidence.length, 2);

  const excluded = await createBomManualException(
    db,
    data.orderId,
    data.stationId,
    {
      action: 'EXCLUDE',
      targetLineId: initialPreview.result.lines[0].id,
      reason: 'Przypadek testowy: pozycja nie dotyczy tej stacji.',
    },
    data.actor,
    '127.0.0.1',
  );
  assert.equal(excluded.action, 'EXCLUDE');

  const added = await createBomManualException(
    db,
    data.orderId,
    data.stationId,
    {
      action: 'ADD',
      reason: 'Przypadek testowy: ręczne uzupełnienie.',
      line: {
        componentCode: 'MANUAL-TEST-001',
        name: 'Pozycja ręczna testowa',
        category: 'accessory',
        quantity: 2,
        unit: 'szt.',
      },
    },
    data.actor,
    '127.0.0.1',
  );
  assert.equal(added.action, 'ADD');

  const exceptionPreview = await previewBom(db, data.order, data.stationId);
  assert.equal(exceptionPreview.result.lines.length, 2);
  assert.equal(exceptionPreview.result.lines[0].isExcluded, true);
  assert.equal(exceptionPreview.result.lines[1].generatedBy, 'MANUAL');

  const firstCalculation = await calculateAndSaveBom(
    db,
    data.order,
    data.stationId,
    data.actor,
    '127.0.0.1',
  );
  assert.equal(firstCalculation.result.ruleSetVersion, 1);
  assert.equal(firstCalculation.result.lines.length, 2);

  const historyAfterFirst = await listBomCalculationHistory(db, data.orderId, data.stationId);
  assert.equal(historyAfterFirst.length, 1);
  assert.equal(historyAfterFirst[0].ruleSetVersion, 1);
  assert.equal(historyAfterFirst[0].activeLineCount, 1);

  const fetchedCalculation = await getBomCalculation(
    db,
    data.orderId,
    data.stationId,
    firstCalculation.calculationId,
  );
  assert.equal(fetchedCalculation?.ruleSetId, draft1.id);
  assert.equal(fetchedCalculation?.inputSnapshot.stationCode, 'ST-1');

  assert.equal(
    await deactivateBomManualException(db, data.orderId, data.stationId, excluded.id, data.actor, '127.0.0.1'),
    true,
  );
  assert.equal(
    await deactivateBomManualException(db, data.orderId, data.stationId, added.id, data.actor, '127.0.0.1'),
    true,
  );

  const draft2 = await createBomRuleSetDraft(
    db,
    {
      title: 'Wersja testowa 2',
      sourceDescription: 'Nowa sztuczna wersja testowa, bez reguł produkcyjnych.',
      rules: [],
    },
    data.actor,
    '127.0.0.1',
  );
  assert.equal(draft2.version, 2);
  const published2 = await publishBomRuleSet(db, draft2.id, data.actor, '127.0.0.1');
  assert.equal(published2.status, 'ACTIVE');

  const activeRuleSet = await getActiveBomRuleSet(db);
  assert.equal(activeRuleSet?.id, draft2.id);

  const superseded = await db.query<{ status: string }>(
    'SELECT status FROM bom_rule_sets WHERE id = $1',
    [draft1.id],
  );
  assert.equal(superseded.rows[0]?.status, 'SUPERSEDED');

  const secondCalculation = await calculateAndSaveBom(
    db,
    data.order,
    data.stationId,
    data.actor,
    '127.0.0.1',
  );
  assert.equal(secondCalculation.result.ruleSetVersion, 2);
  assert.equal(secondCalculation.result.lines.length, 0);
  assert.equal(secondCalculation.result.diff.removed.length, 1);

  const history = await listBomCalculationHistory(db, data.orderId, data.stationId);
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((entry) => entry.ruleSetVersion), [2, 1]);

  const counter = await db.query<{ last_version: number }>(
    'SELECT last_version FROM bom_rule_version_counter WHERE id = 1',
  );
  assert.equal(Number(counter.rows[0]?.last_version), 2);

  const audit = await db.query<{ action_type: string }>(
    `SELECT action_type FROM audit_logs
     WHERE action_type LIKE 'BOM_%'
     ORDER BY id ASC`,
  );
  assert.ok(audit.rows.some((row) => row.action_type === 'BOM_RULE_SET_DRAFT_CREATED'));
  assert.ok(audit.rows.some((row) => row.action_type === 'BOM_RULE_SET_PUBLISHED'));
  assert.ok(audit.rows.some((row) => row.action_type === 'BOM_MANUAL_EXCEPTION_CREATED'));
  assert.ok(audit.rows.some((row) => row.action_type === 'BOM_MANUAL_EXCEPTION_DEACTIVATED'));
  assert.ok(audit.rows.some((row) => row.action_type === 'BOM_CALCULATED'));
});
