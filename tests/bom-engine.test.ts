import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecord, OrderStationRecord, StationSectionsAN } from '../shared/types/station.ts';
import {
  BomRuleValidationError,
  calculateBom,
  validateBomRuleSet,
  type BomRuleSet,
} from '../shared/domain/bomEngine.ts';

function makeOrderAndStation(): { order: OrderRecord; station: OrderStationRecord } {
  const orderId = 'bom_order_1';
  const stationId = 'bom_station_1';
  const station = {
    id: stationId,
    orderId,
    positionIndex: 0,
    stationCode: 'ST-1',
    stationName: 'Stacja testowa',
    stationType: 'NZ',
    stationSize: 'NZ 210/290',
    sectionsAN: {
      A: { stationCode: 'ST-1', stationName: 'Stacja testowa', stationType: 'NZ', stationSize: 'NZ 210/290', projectName: 'BOM test', client: 'ENCO', uwagiHandlowe: '' },
      F: { producent: 'Siemens', model: '8DJH Blue GIS', liczbaPol: 3, konfiguracjaPol: 'L-L-T' },
      H: { typRozdzielnicy: 'RTS-w', iloscPol: 4, cpzSzkKpl: 'TAK' },
      J: { typ: 'Szafka ze sterownikiem', typSterownika: 'Do ustalenia' },
    } as unknown as StationSectionsAN,
    items: [{
      id: 'bom_sn_item_1',
      orderId,
      stationId,
      type: 'ROZDZIELNICA_SN',
      name: 'Rozdzielnica SN',
      shortName: 'SN',
      status: 'ORDERED',
      details: { producent: 'Siemens', model: '8DJH Blue GIS', liczbaPol: 3, konfiguracjaPol: 'L-L-T' },
      attachments: [],
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
    }],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  } as unknown as OrderStationRecord;

  const order = {
    id: orderId,
    orderNumber: 'ZL/BOM/1',
    client: 'ENCO',
    projectName: 'BOM test',
    stationSize: 'NZ 210/290',
    departureDate: '',
    generalNotes: '',
    status: 'IN_PROGRESS',
    items: station.items,
    stations: [station],
    attachments: [],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  } as unknown as OrderRecord;

  return { order, station };
}

function activeRuleSet(): BomRuleSet {
  return {
    id: 'bom_rules_1',
    title: 'Reguły testowe — nie są regułami produkcyjnymi ENCO',
    version: 1,
    status: 'ACTIVE',
    sourceDescription: 'Sztuczne dane testowe do weryfikacji mechanizmu.',
    rules: [{
      id: 'sn_switchgear_test',
      name: 'Test pola SN',
      description: 'Sztuczna reguła sprawdzająca licznik pól.',
      sourceReference: 'TEST FIXTURE — NIE UŻYWAĆ JAKO REGUŁY TECHNICZNEJ',
      enabled: true,
      conditions: [
        { field: 'sectionsAN.F.producent', operator: 'equals', value: 'Siemens' },
        { field: 'items.ROZDZIELNICA_SN.details.liczbaPol', operator: 'gte', value: 3 },
      ],
      outputs: [{
        componentCode: 'TEST-SN-001',
        name: 'Komponent testowy rozdzielnicy SN',
        category: 'apparatus',
        quantity: 2,
        unit: 'szt.',
        note: 'Tylko fixture testowy.',
      }],
    }],
  };
}

test('BOM engine evaluates whitelisted station facts and keeps rule provenance', () => {
  const { order, station } = makeOrderAndStation();
  const result = calculateBom(activeRuleSet(), order, station);

  assert.equal(result.ruleSetId, 'bom_rules_1');
  assert.equal(result.ruleSetVersion, 1);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].componentCode, 'TEST-SN-001');
  assert.equal(result.lines[0].quantity, 2);
  assert.equal(result.lines[0].generatedBy, 'RULE');
  assert.equal(result.lines[0].ruleId, 'sn_switchgear_test');
  assert.deepEqual(result.lines[0].evidence.map((entry) => entry.field), [
    'sectionsAN.F.producent',
    'items.ROZDZIELNICA_SN.details.liczbaPol',
  ]);
  assert.equal(result.diff.added.length, 1);
});

test('BOM engine preserves manual exclusions/additions and returns a traceable diff', () => {
  const { order, station } = makeOrderAndStation();
  const first = calculateBom(activeRuleSet(), order, station);
  const second = calculateBom(
    activeRuleSet(),
    order,
    station,
    [
      {
        id: 'exclude_rule_line',
        action: 'EXCLUDE',
        targetLineId: 'rule:sn_switchgear_test:TEST-SN-001',
        reason: 'Wyjątek testowy — pozycja nie dotyczy tej stacji.',
      },
      {
        id: 'manual_line_1',
        action: 'ADD',
        reason: 'Ręczne uzupełnienie w teście.',
        line: {
          componentCode: 'MANUAL-TEST-1',
          name: 'Pozycja testowa ręczna',
          category: 'accessory',
          quantity: 1,
          unit: 'kpl.',
        },
      },
    ],
    first.lines,
  );

  assert.equal(second.lines.length, 2);
  assert.equal(second.lines[0].isExcluded, true);
  assert.equal(second.lines[0].exclusionReason, 'Wyjątek testowy — pozycja nie dotyczy tej stacji.');
  assert.equal(second.lines[1].generatedBy, 'MANUAL');
  assert.equal(second.diff.removed.length, 1);
  assert.equal(second.diff.added[0].componentCode, 'MANUAL-TEST-1');
});

test('BOM rule validation rejects unknown item fields, unsafe paths and nonpositive quantities', () => {
  const base = activeRuleSet();
  const unsafeRuleSet = {
    ...base,
    rules: [{
      ...base.rules[0],
      conditions: [{ field: 'items.__proto__.details.polluted', operator: 'truthy' }],
    }],
  };
  assert.throws(() => validateBomRuleSet(unsafeRuleSet), BomRuleValidationError);

  const unknownRuleSet = {
    ...base,
    rules: [{
      ...base.rules[0],
      conditions: [{ field: 'items.UNKNOWN_ITEM.status', operator: 'equals', value: 'READY' }],
    }],
  };
  assert.throws(() => validateBomRuleSet(unknownRuleSet), BomRuleValidationError);

  const invalidQuantityRuleSet = {
    ...base,
    rules: [{
      ...base.rules[0],
      outputs: [{ ...base.rules[0].outputs[0], quantity: 0 }],
    }],
  };
  assert.throws(() => validateBomRuleSet(invalidQuantityRuleSet), BomRuleValidationError);
});

test('BOM engine refuses drafts and stations that do not belong to the order', () => {
  const { order, station } = makeOrderAndStation();
  const draft = { ...activeRuleSet(), status: 'DRAFT' as const };
  assert.throws(() => calculateBom(draft, order, station), BomRuleValidationError);

  const foreignStation = { ...station, orderId: 'another_order' };
  assert.throws(() => calculateBom(activeRuleSet(), order, foreignStation), BomRuleValidationError);
});
