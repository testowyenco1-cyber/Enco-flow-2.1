import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createConfiguredApp } from '../server/app.ts';
import type { OrderRecord } from '../shared/types/station.ts';
import { SN_MODELS_BY_PRODUCER, validateItemForReady } from '../shared/domain/itemRegistry.ts';
import {
  applySectionsANToStation,
  buildSectionsANFromStation,
  synchronizeOrderStationsAndItems,
} from '../shared/domain/stationProjection.ts';
import { buildMaterialScheduleRows } from '../shared/domain/materialSchedule.ts';
import {
  createBackup,
  restoreBackup,
  testRestoreBackup,
  verifyBackupIntegrity,
} from '../server/modules/storage/backupService.ts';

function makeTempDirs(prefix = 'enco-etap2-') {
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

async function bootstrapAdmin(baseUrl: string) {
  const res = await fetch(`${baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'admin.etap2',
      displayName: 'Admin Etap 2',
      password: 'Etap2Password#2026',
    }),
  });
  assert.equal(res.status, 201);
  return extractSessionCookie(res);
}

test('Domain: validateItemForReady, sectionsAN round-trip, multi-station sync, and 16-column schedule', () => {
  // 1. validateItemForReady enforces completeness for MOST, ROZDZIELNICA_SN, OBUDOWA, ZLECENIE_MONTAZU
  assert.equal(
    validateItemForReady({ name: 'MOST', type: 'MOST', details: { rodzajKabla: '', typPrzekroj: 'XRUHAKXS' } }).valid,
    false,
  );
  assert.equal(
    validateItemForReady({
      name: 'MOST',
      type: 'MOST',
      details: {
        rodzajKabla: 'XRUHAKXS',
        typPrzekroj: '1x120',
        dlugosc: '15 m',
        glowicaStrona1: 'GPH',
        glowicaStrona2: 'Konektor',
      },
    }).valid,
    true,
  );
  assert.equal(
    validateItemForReady(
      { name: 'ROZDZIELNICA SN', type: 'ROZDZIELNICA_SN', details: { producent: 'Schneider Electric', model: 'RM6', liczbaPol: '3', konfiguracjaPol: 'L-L-T' } },
      SN_MODELS_BY_PRODUCER,
    ).valid,
    false,
  );
  assert.equal(
    validateItemForReady(
      { name: 'ROZDZIELNICA SN', type: 'ROZDZIELNICA_SN', details: { producent: 'Schneider Electric', model: 'AirSeT', liczbaPol: '3', konfiguracjaPol: 'L-L-T' } },
      SN_MODELS_BY_PRODUCER,
    ).valid,
    true,
  );
  assert.equal(
    validateItemForReady({ name: 'OBUDOWA', type: 'OBUDOWA', details: { typObudowy: 'BEK', rozmiar: '' } }).valid,
    false,
  );
  assert.equal(
    validateItemForReady({ name: 'ZLECENIE MONTAŻU', type: 'ZLECENIE_MONTAŻU', details: { zakresMontazu: '', dataZlecenia: '' } }).valid,
    false,
  );
  assert.equal(
    validateItemForReady({
      name: 'ZLECENIE MONTAŻU',
      type: 'ZLECENIE_MONTAŻU',
      details: { zakresMontazu: 'Montaż kompletny', dataZlecenia: '2026-08-01' },
    }).valid,
    true,
  );

  // 2. synchronizeOrderStationsAndItems + sectionsAN round-trip
  const baseOrder: OrderRecord = {
    id: 'ord_domain_1',
    orderNumber: 'ZL 101/2026',
    client: 'ENERGA',
    projectName: 'GPZ Słupsk',
    stationSize: 'BEK 250/350',
    departureDate: '2026-11-15',
    generalNotes: 'Uwagi testowe',
    status: 'NOT_STARTED',
    items: [],
    attachments: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
  };
  const synced = synchronizeOrderStationsAndItems(baseOrder);
  assert.equal(synced.stations?.length, 1);
  assert.equal(synced.stations?.[0]?.stationCode, 'ST-1');
  assert.equal(synced.items.length, 20);

  const sections = buildSectionsANFromStation(synced, synced.stations![0]);
  sections.F.producent = 'Schneider Electric';
  sections.F.model = 'AirSeT';
  sections.F.liczbaPol = '4';
  sections.F.konfiguracjaPol = 'L-L-L-T';
  sections.F.wkladki = '25 A';
  sections.F.kombajnInne = 'Zabezpieczenie MiCOM';
  sections.H.nrNN = 'NN-9988';
  sections.H.cpzSzkKpl = '2 kpl';
  sections.J.typ = 'ST-TEL-01';
  sections.N.dataTransportu = '2026-12-01';

  const updatedStation = applySectionsANToStation(synced.stations![0], sections);
  const resynced = synchronizeOrderStationsAndItems({
    ...synced,
    departureDate: updatedStation.sectionsAN.N.dataTransportu,
    stations: [updatedStation],
    items: updatedStation.items,
  });

  assert.equal(resynced.departureDate, '2026-12-01');
  assert.equal(resynced.items.find((i) => i.type === 'ROZDZIELNICA_SN')?.details.wkladki, '25 A');
  assert.equal(resynced.items.find((i) => i.type === 'ROZDZIELNICA_NN')?.details.nrNN, 'NN-9988');

  // 3. buildMaterialScheduleRows outputs exact 16-column row projection
  const rows = buildMaterialScheduleRows([resynced], []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].col4NrZL, 'ZL 101/2026');
  assert.equal(rows[0].col1DataWyjazduRaw, '2026-12-01');
  assert.match(rows[0].col5SN, /AirSeT/);
  assert.equal(rows[0].col7WkladkiBezpiecznikowe, '25 A');
  assert.equal(rows[0].col9NrNN, 'NN-9988');
  assert.equal(rows[0].col12CpzSzkKpl, '2 kpl');
  assert.equal(rows[0].col15KombajnInne, 'Zabezpieczenie MiCOM');

  // Multi-station schedule statuses must reflect every station, not only the first.
  const firstStationForMulti = {
    ...resynced.stations![0],
    items: resynced.stations![0].items.map((item) =>
      item.type === 'ROZDZIELNICA_SN' ? { ...item, status: 'READY' as const } : item,
    ),
  };
  const secondStationId = 'ord_domain_1_st_2';
  const secondStationForMulti = {
    ...firstStationForMulti,
    id: secondStationId,
    positionIndex: 1,
    stationCode: 'ST-2',
    stationName: 'Druga stacja',
    stationType: 'NZ' as const,
    stationSize: 'NZ 210/290',
    items: firstStationForMulti.items.map((item) => ({
      ...item,
      id: `st2_${item.id}`,
      stationId: secondStationId,
      details: { ...item.details },
      status: item.type === 'ROZDZIELNICA_SN' ? 'NOT_ORDERED' as const : item.status,
    })),
  };
  const multiStationOrder = synchronizeOrderStationsAndItems({
    ...resynced,
    stations: [firstStationForMulti, secondStationForMulti],
    items: firstStationForMulti.items,
  });
  const multiStationRow = buildMaterialScheduleRows([multiStationOrder], [])[0];
  assert.equal(multiStationRow.stationCount, 2);
  assert.equal(multiStationRow.col5SNStatus, 'NOT_ORDERED');
});

test('Customers, legacy one-time import without dual writes, and contact deletion snapshot safety', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const legacyCustomersPath = path.join(dirs.base, 'customers.json');
  const legacyOrdersPath = path.join(dirs.base, 'orders.json');
  const legacyCustomers = [
    {
      id: 'cust_legacy_1',
      name: 'TAURON Dystrybucja',
      nip: '6110202860',
      address: 'ul. Jasnogórska 11, Kraków',
      notes: 'Klient kluczowy',
      contacts: [
        {
          id: 'cont_legacy_1',
          name: 'Piotr Kowalski',
          email: 'piotr.kowalski@tauron.pl',
          phone: '+48 600 100 200',
          position: 'Kierownik projektu',
        },
      ],
      createdAt: '2026-01-10T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    },
  ];
  const legacyOrders = [
    {
      id: 'ord_legacy_1',
      orderNumber: 'ZL 010/2026',
      client: 'TAURON Dystrybucja',
      customerId: 'cust_legacy_1',
      contactId: 'cont_legacy_1',
      contactName: 'Piotr Kowalski',
      contactEmail: 'piotr.kowalski@tauron.pl',
      contactPhone: '+48 600 100 200',
      projectName: 'Stacja Gliwice',
      stationSize: 'BEK 250/350',
      departureDate: '2026-10-30',
      status: 'NOT_STARTED',
      generalNotes: '',
      items: [],
      createdAt: '2026-01-11T00:00:00.000Z',
      updatedAt: '2026-01-11T00:00:00.000Z',
    },
  ];

  fs.writeFileSync(legacyCustomersPath, JSON.stringify(legacyCustomers, null, 2), 'utf-8');
  fs.writeFileSync(legacyOrdersPath, JSON.stringify(legacyOrders, null, 2), 'utf-8');
  const custBefore = fs.statSync(legacyCustomersPath).mtimeMs;
  const ordBefore = fs.statSync(legacyOrdersPath).mtimeMs;

  const srv = await startTestServer({
    env: makeEnv(dirs),
    legacyCustomersImportPath: legacyCustomersPath,
    legacyOrdersImportPath: legacyOrdersPath,
  });
  t.after(() => srv.close());

  const adminCookie = await bootstrapAdmin(srv.baseUrl);

  // Verify imported customer & order
  const listCustRes = await fetch(`${srv.baseUrl}/api/customers`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(listCustRes.status, 200);
  const custBody = (await listCustRes.json()) as { customers: Array<{ id: string; contacts: any[] }> };
  assert.equal(custBody.customers.length, 1);
  assert.equal(custBody.customers[0].contacts.length, 1);

  // Update customer to remove the contact -> order snapshot must remain intact
  const putRes = await fetch(`${srv.baseUrl}/api/customers/cust_legacy_1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      customer: {
        id: 'cust_legacy_1',
        name: 'TAURON Dystrybucja',
        nip: '6110202860',
        address: 'ul. Jasnogórska 11, Kraków',
        notes: 'Zaktualizowano w PG',
        contacts: [],
      },
    }),
  });
  assert.equal(putRes.status, 200);

  // Create a brand new customer
  const createCustRes = await fetch(`${srv.baseUrl}/api/customers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      customer: {
        id: 'cust_new_2',
        name: 'PGE Dystrybucja',
        nip: '9462593855',
        contacts: [
          {
            id: 'cont_new_2',
            name: 'Anna Nowak',
            email: 'anna.nowak@pge.pl',
            phone: '500600700',
            position: 'Inżynier',
          },
        ],
      },
    }),
  });
  assert.equal(createCustRes.status, 200);

  // Legacy order snapshot still preserves contactName/email/phone even after contact deleted from customer_contacts
  const getOrdRes = await fetch(`${srv.baseUrl}/api/orders/ord_legacy_1`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(getOrdRes.status, 200);
  const ordBody = (await getOrdRes.json()) as { order: any };
  assert.equal(ordBody.order.contactName, 'Piotr Kowalski');
  assert.equal(ordBody.order.contactEmail, 'piotr.kowalski@tauron.pl');

  // Verify zero dual-write to legacy JSON files
  assert.equal(fs.statSync(legacyCustomersPath).mtimeMs, custBefore);
  assert.equal(fs.statSync(legacyOrdersPath).mtimeMs, ordBefore);
});

test('Multi-station ZL CRUD, READY HTTP 400 validation, tasks PG lookup, files orderId persistence, RBAC, and Etap 2 backup/restore', async (t) => {
  const dirs = makeTempDirs();
  t.after(() => fs.rmSync(dirs.base, { recursive: true, force: true }));

  const srv = await startTestServer({ env: makeEnv(dirs) });
  t.after(() => srv.close());
  const db = srv.runtime.startup.executor!;
  const paths = srv.runtime.startup.paths!;

  const adminCookie = await bootstrapAdmin(srv.baseUrl);

  // Door orders are persisted in PostgreSQL and retain field-level concurrent edit protection.
  const doorReadRes = await fetch(`${srv.baseUrl}/api/door-orders`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(doorReadRes.status, 200);
  const doorReadBody = (await doorReadRes.json()) as { doorOrders: any[] };
  assert.equal(doorReadBody.doorOrders.length, 4);
  const originalDoorOrder = doorReadBody.doorOrders.find((order) => order.id === 'door_ord_1');
  assert.ok(originalDoorOrder);

  const changedDoorOrder = {
    ...originalDoorOrder,
    uwagi: 'Testowo zaktualizowano uwagi w PostgreSQL',
    updatedAt: new Date().toISOString(),
  };
  const doorSaveRes = await fetch(`${srv.baseUrl}/api/door-orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      doorOrders: [changedDoorOrder],
      baseDoorOrders: [originalDoorOrder],
      deletedIds: [],
      merge: true,
    }),
  });
  assert.equal(doorSaveRes.status, 200);

  const staleDoorEdit = {
    ...originalDoorOrder,
    uwagi: 'Inna zmiana wprowadzona na nieaktualnej wersji',
    updatedAt: new Date(Date.now() + 1000).toISOString(),
  };
  const conflictDoorRes = await fetch(`${srv.baseUrl}/api/door-orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      doorOrders: [staleDoorEdit],
      baseDoorOrders: [originalDoorOrder],
      deletedIds: [],
      merge: true,
    }),
  });
  assert.equal(conflictDoorRes.status, 409);
  const conflictDoorBody = (await conflictDoorRes.json()) as { conflict: boolean; fields: string[] };
  assert.equal(conflictDoorBody.conflict, true);
  assert.ok(conflictDoorBody.fields.some((field) => field.includes('uwagi')));

  const deleteDoorRes = await fetch(`${srv.baseUrl}/api/door-orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ doorOrders: [], baseDoorOrders: [], deletedIds: ['door_ord_4'], merge: true }),
  });
  assert.equal(deleteDoorRes.status, 200);
  assert.equal((await deleteDoorRes.json() as { count: number }).count, 3);

  const resetDoorRes = await fetch(`${srv.baseUrl}/api/reset-data`, {
    method: 'POST',
    headers: { Cookie: adminCookie },
  });
  assert.equal(resetDoorRes.status, 200);
  const resetDoorBody = (await resetDoorRes.json()) as { doorOrders: any[] };
  assert.equal(resetDoorBody.doorOrders.length, 4);

  // Create a 'plochocinska' department user for folder RBAC test
  const createPlochRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'ewa.ploch',
      displayName: 'Ewa Płochocińska',
      password: 'PlochPassword#2026',
      departments: ['plochocinska'],
      isAdmin: false,
    }),
  });
  assert.equal(createPlochRes.status, 201);

  const plochLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ewa.ploch', password: 'PlochPassword#2026' }),
  });
  assert.equal(plochLoginRes.status, 200);
  const plochCookie = extractSessionCookie(plochLoginRes);

  // Create a technical department user to verify department-scoped notifications.
  const createTechRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'jan.tech',
      displayName: 'Jan Techniczny',
      password: 'TechPassword#2026',
      departments: ['techniczny'],
      isAdmin: false,
    }),
  });
  assert.equal(createTechRes.status, 201);
  const techLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'jan.tech', password: 'TechPassword#2026' }),
  });
  assert.equal(techLoginRes.status, 200);
  const techCookie = extractSessionCookie(techLoginRes);

  // 1. Create single order in PostgreSQL
  const createOrdRes = await fetch(`${srv.baseUrl}/api/orders/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      order: {
        id: 'ord_multi_1',
        orderNumber: 'ZL 202/2026',
        client: 'ENEA Operator',
        projectName: 'Farma Wiatrowa Poznań',
        stationSize: 'BEK 250/350',
        departureDate: '2026-12-15',
      },
    }),
  });
  assert.equal(createOrdRes.status, 201);
  const createdBody = (await createOrdRes.json()) as { order: any };
  assert.equal(createdBody.order.stations.length, 1);

  // 1a. SN warehouse reads and writes the shared PostgreSQL inventory.
  const initialSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(initialSnRes.status, 200);
  const initialSnBody = (await initialSnRes.json()) as { records: any[] };
  assert.equal(initialSnBody.records.length, 7, 'Fresh installation should load the established SN seed records');

  const newSnRecord = {
    id: 'sn_api_001',
    type: 'SIEMENS',
    category: 'TO_DELIVER',
    rodzaj: '8DJH blue GIS RRR',
    ilosc: 2,
    terminDostawy: '2026-12-24',
    dostarczono: false,
    nrZamowienia: 'ZD/900/2026',
    projekt: 'ZL 202/2026 — Farma Wiatrowa Poznań',
    linkedOrderId: 'ord_multi_1',
    lokalizacja: 'PYSKOWICE',
  };
  const saveSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ records: [newSnRecord], deletedIds: ['sn_rm_001'] }),
  });
  assert.equal(saveSnRes.status, 200);
  const saveSnBody = (await saveSnRes.json()) as { records: any[] };
  assert.equal(saveSnBody.records.length, 7);
  assert.ok(saveSnBody.records.some((record) => record.id === 'sn_api_001'));
  assert.ok(!saveSnBody.records.some((record) => record.id === 'sn_rm_001'));

  const updatedSnRecord = {
    ...newSnRecord,
    category: 'DELIVERED',
    terminDostawy: '2026-12-11',
    dostarczono: true,
  };
  const updateSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ records: [updatedSnRecord], deletedIds: [] }),
  });
  assert.equal(updateSnRes.status, 200);
  const finalSnRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(finalSnRes.status, 200);
  const finalSnBody = (await finalSnRes.json()) as { records: any[] };
  const savedSnRecord = finalSnBody.records.find((record) => record.id === 'sn_api_001');
  assert.equal(savedSnRecord?.category, 'DELIVERED');
  assert.equal(savedSnRecord?.dostarczono, true);
  assert.equal(savedSnRecord?.linkedOrderId, 'ord_multi_1');

  // 2. Add a second station (ST-2) to the same ZL
  const addStRes = await fetch(`${srv.baseUrl}/api/orders/ord_multi_1/stations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      stationCode: 'ST-2',
      stationName: 'Stacja abonencka Wschód',
      stationType: 'NZ',
      stationSize: 'NZ 300/400',
    }),
  });
  assert.equal(addStRes.status, 201);
  const addStBody = (await addStRes.json()) as { order: any; station: any };
  assert.equal(addStBody.order.stations.length, 2);
  const station2Id = addStBody.station.id;

  // Update ST-2 via PUT /stations/:stationId
  const putStRes = await fetch(`${srv.baseUrl}/api/orders/ord_multi_1/stations/${encodeURIComponent(station2Id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      stationName: 'Stacja abonencka Wschód — Zmieniona',
    }),
  });
  assert.equal(putStRes.status, 200);
  const putStBody = (await putStRes.json()) as { order: any };
  assert.equal(
    putStBody.order.stations.find((s: any) => s.id === station2Id)?.stationName,
    'Stacja abonencka Wschód — Zmieniona',
  );

  // 2a. Logistics reserves a warehouse unit for the exact station.
  const logisticsUserRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'logistics.alloc',
      displayName: 'Logistyka Alokacje',
      password: 'LogisticsAlloc#2026',
      departments: ['logistyka'],
      isAdmin: false,
    }),
  });
  assert.equal(logisticsUserRes.status, 201);
  const pyskowiceUserRes = await fetch(`${srv.baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: 'pyskowice.alloc',
      displayName: 'Pyskowice Alokacje',
      password: 'PyskowiceAlloc#2026',
      departments: ['pyskowice'],
      isAdmin: false,
    }),
  });
  assert.equal(pyskowiceUserRes.status, 201);

  const logisticsLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'logistics.alloc', password: 'LogisticsAlloc#2026' }),
  });
  assert.equal(logisticsLogin.status, 200);
  const logisticsCookie = extractSessionCookie(logisticsLogin);
  const pyskowiceLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'pyskowice.alloc', password: 'PyskowiceAlloc#2026' }),
  });
  assert.equal(pyskowiceLogin.status, 200);
  const pyskowiceCookie = extractSessionCookie(pyskowiceLogin);

  const warehouseRecord = {
    id: 'sn_api_warehouse_1',
    type: 'SIEMENS',
    category: 'WAREHOUSE',
    rodzaj: '8DJH blue GIS RRR — wolna sztuka',
    ilosc: 2,
    terminDostawy: '',
    dostarczono: true,
    nrZamowienia: 'ZD/901/2026',
    projekt: 'Magazyn Pyskowice',
    lokalizacja: 'PYSKOWICE',
  };
  const saveWarehouseRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({ records: [warehouseRecord], deletedIds: [] }),
  });
  assert.equal(saveWarehouseRes.status, 200);

  const reserveRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({
      inventoryId: warehouseRecord.id,
      orderId: 'ord_multi_1',
      stationId: station2Id,
      quantity: 1,
      notes: 'Rezerwacja dla ST-2',
    }),
  });
  assert.equal(reserveRes.status, 201);
  const reserveBody = (await reserveRes.json()) as { allocation: any };
  assert.equal(reserveBody.allocation.status, 'RESERVED');
  assert.equal(reserveBody.allocation.stationCode, 'ST-2');
  const allocationId = reserveBody.allocation.id;

  const availabilityAfterReserve = await fetch(`${srv.baseUrl}/api/sn-switchgear/availability`, {
    headers: { Cookie: logisticsCookie },
  });
  assert.equal(availabilityAfterReserve.status, 200);
  const availabilityPayload = (await availabilityAfterReserve.json()) as { availability: any[] };
  const reservedAvailability = availabilityPayload.availability.find((entry) => entry.inventoryId === warehouseRecord.id);
  assert.equal(reservedAvailability?.totalQuantity, 2);
  assert.equal(reservedAvailability?.allocatedQuantity, 1);
  assert.equal(reservedAvailability?.availableQuantity, 1);

  const oversubscribeRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({
      inventoryId: warehouseRecord.id,
      orderId: 'ord_multi_1',
      stationId: station2Id,
      quantity: 2,
    }),
  });
  assert.equal(oversubscribeRes.status, 409);

  const wrongSendRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: pyskowiceCookie },
    body: JSON.stringify({ status: 'SENT_TO_PYSKOWICE' }),
  });
  assert.equal(wrongSendRes.status, 403);

  const sentRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({ status: 'SENT_TO_PYSKOWICE' }),
  });
  assert.equal(sentRes.status, 200);

  const wrongReceiveRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({ status: 'RECEIVED_PYSKOWICE' }),
  });
  assert.equal(wrongReceiveRes.status, 403);

  const receivedRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: pyskowiceCookie },
    body: JSON.stringify({ status: 'RECEIVED_PYSKOWICE', notes: 'Przyjęto na magazyn Pyskowice' }),
  });
  assert.equal(receivedRes.status, 200);
  const installedRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: pyskowiceCookie },
    body: JSON.stringify({ status: 'INSTALLED' }),
  });
  assert.equal(installedRes.status, 200);
  const demountedRes = await fetch(`${srv.baseUrl}/api/sn-switchgear/allocations/${encodeURIComponent(allocationId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: pyskowiceCookie },
    body: JSON.stringify({ status: 'DEMOUNTED', notes: 'Demontaż — wróciła do magazynu' }),
  });
  assert.equal(demountedRes.status, 200);

  const availabilityAfterDemount = await fetch(`${srv.baseUrl}/api/sn-switchgear/availability`, {
    headers: { Cookie: logisticsCookie },
  });
  const returnedAvailability = (await availabilityAfterDemount.json() as { availability: any[] }).availability
    .find((entry) => entry.inventoryId === warehouseRecord.id);
  assert.equal(returnedAvailability?.allocatedQuantity, 0);
  assert.equal(returnedAvailability?.availableQuantity, 2);

  const deleteAllocatedHistoryRes = await fetch(`${srv.baseUrl}/api/sn-switchgear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: logisticsCookie },
    body: JSON.stringify({ records: [], deletedIds: [warehouseRecord.id] }),
  });
  assert.equal(deleteAllocatedHistoryRes.status, 409);

  // 3. Server-side READY validation rejects incomplete MOST item with HTTP 400
  const mostItem = addStBody.station.items.find((it: any) => it.type === 'MOST');
  assert.ok(mostItem, 'Station should have a MOST item');

  const badReadyRes = await fetch(
    `${srv.baseUrl}/api/orders/ord_multi_1/items/${encodeURIComponent(mostItem.id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        status: 'READY',
        details: { rodzajKabla: '', typPrzekroj: '' },
      }),
    },
  );
  assert.equal(badReadyRes.status, 400);

  // Valid READY payload succeeds
  const goodReadyRes = await fetch(
    `${srv.baseUrl}/api/orders/ord_multi_1/items/${encodeURIComponent(mostItem.id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        status: 'READY',
        details: {
          rodzajKabla: 'XRUHAKXS',
          typPrzekroj: '1x150',
          dlugosc: '12 m',
          glowicaStrona1: 'GPH',
          glowicaStrona2: 'Konektor',
        },
      }),
    },
  );
  assert.equal(goodReadyRes.status, 200);

  // 4. POST /api/tasks looks up order in PostgreSQL
  const taskRes = await fetch(`${srv.baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      orderId: 'ord_multi_1',
      description: 'Sprawdzić wkładki SN',
      dueDate: '2026-12-10',
      assigneeType: 'department',
      assigneeDepartment: 'techniczny',
    }),
  });
  assert.equal(taskRes.status, 201);
  const taskBody = (await taskRes.json()) as { task: any };
  assert.equal(taskBody.task.orderNumber, 'ZL 202/2026');
  assert.equal(taskBody.task.status, 'todo');

  const technicalNotificationsRes = await fetch(`${srv.baseUrl}/api/notifications`, {
    headers: { Cookie: techCookie },
  });
  assert.equal(technicalNotificationsRes.status, 200);
  const technicalNotifications = (await technicalNotificationsRes.json()) as { notifications: any[]; unreadCount: number };
  assert.equal(technicalNotifications.unreadCount, 1);
  assert.equal(technicalNotifications.notifications[0]?.notificationType, 'TASK_ASSIGNED');
  assert.equal(technicalNotifications.notifications[0]?.taskId, taskBody.task.id);

  const unrelatedNotificationsRes = await fetch(`${srv.baseUrl}/api/notifications`, {
    headers: { Cookie: plochCookie },
  });
  assert.equal(unrelatedNotificationsRes.status, 200);
  const unrelatedNotifications = (await unrelatedNotificationsRes.json()) as { notifications: any[]; unreadCount: number };
  assert.equal(unrelatedNotifications.unreadCount, 0, 'Notifications for the technical department must not leak to Płochocińska');

  const assignedNotificationId = technicalNotifications.notifications[0].id;
  const markAssignedReadRes = await fetch(`${srv.baseUrl}/api/notifications/${encodeURIComponent(assignedNotificationId)}/read`, {
    method: 'PATCH',
    headers: { Cookie: techCookie },
  });
  assert.equal(markAssignedReadRes.status, 200);

  const taskListRes = await fetch(`${srv.baseUrl}/api/tasks`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(taskListRes.status, 200);
  const taskListBody = (await taskListRes.json()) as { tasks: any[] };
  assert.ok(taskListBody.tasks.some((task) => task.id === taskBody.task.id));

  const notificationStreamRes = await fetch(`${srv.baseUrl}/api/notifications/stream`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(notificationStreamRes.status, 200);
  assert.ok(notificationStreamRes.body, 'The authenticated notification stream should stay open');
  const notificationReader = notificationStreamRes.body!.getReader();
  const streamDecoder = new TextDecoder();
  const readyEvent = await notificationReader.read();
  assert.match(streamDecoder.decode(readyEvent.value), /event: ready/);
  const nextLiveNotification = notificationReader.read();

  const taskStatusRes = await fetch(`${srv.baseUrl}/api/tasks/${encodeURIComponent(taskBody.task.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ status: 'in_progress' }),
  });
  assert.equal(taskStatusRes.status, 200);
  const updatedTaskBody = (await taskStatusRes.json()) as { task: any };
  assert.equal(updatedTaskBody.task.status, 'in_progress');

  const liveNotificationChunk = await nextLiveNotification;
  assert.ok(!liveNotificationChunk.done, 'SSE should emit a notification without reconnecting');
  const liveNotificationText = streamDecoder.decode(liveNotificationChunk.value);
  assert.match(liveNotificationText, /event: notification/);
  assert.match(liveNotificationText, /TASK_STATUS_CHANGED/);
  assert.match(liveNotificationText, new RegExp(taskBody.task.id));
  await notificationReader.cancel();

  const technicalStatusNotificationsRes = await fetch(`${srv.baseUrl}/api/notifications`, {
    headers: { Cookie: techCookie },
  });
  assert.equal(technicalStatusNotificationsRes.status, 200);
  const technicalStatusNotifications = (await technicalStatusNotificationsRes.json()) as { notifications: any[]; unreadCount: number };
  assert.equal(technicalStatusNotifications.unreadCount, 1);
  assert.equal(technicalStatusNotifications.notifications[0]?.notificationType, 'TASK_STATUS_CHANGED');

  const readAllNotificationsRes = await fetch(`${srv.baseUrl}/api/notifications/read-all`, {
    method: 'POST',
    headers: { Cookie: techCookie },
  });
  assert.equal(readAllNotificationsRes.status, 200);
  assert.equal((await readAllNotificationsRes.json() as { changedCount: number }).changedCount, 1);

  const noUnreadNotificationsRes = await fetch(`${srv.baseUrl}/api/notifications`, {
    headers: { Cookie: techCookie },
  });
  assert.equal((await noUnreadNotificationsRes.json() as { unreadCount: number }).unreadCount, 0);

  const taskListAfterUpdate = await fetch(`${srv.baseUrl}/api/tasks`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(taskListAfterUpdate.status, 200);
  const taskListAfterUpdateBody = (await taskListAfterUpdate.json()) as { tasks: any[] };
  assert.equal(taskListAfterUpdateBody.tasks.find((task) => task.id === taskBody.task.id)?.status, 'in_progress');

  // 5. File upload bound to orderId + stationId + itemId, RBAC 403 on unauthorized folder, rename survival
  const sampleBytes = Buffer.from('PDF_BINARY_DATA_ENCO_ETAP2', 'utf-8');
  const forbiddenForm = new FormData();
  forbiddenForm.append('orderId', 'ord_multi_1');
  forbiddenForm.append('folderKey', '03_Rozdzielnica_SN');
  forbiddenForm.append('file', new Blob([new Uint8Array(sampleBytes)], { type: 'application/pdf' }), 'forbidden.pdf');
  const uploadForbiddenRes = await fetch(
    `${srv.baseUrl}/api/files/upload?folderKey=03_Rozdzielnica_SN`,
    {
      method: 'POST',
      headers: { Cookie: plochCookie },
      body: forbiddenForm,
    },
  );
  assert.equal(uploadForbiddenRes.status, 403);

  const uploadForm = new FormData();
  uploadForm.append('orderId', 'ord_multi_1');
  uploadForm.append('stationId', station2Id);
  uploadForm.append('itemId', mostItem.id);
  uploadForm.append('folderKey', '05_Mosty_i_Szynoprzewody');
  uploadForm.append('file', new Blob([new Uint8Array(sampleBytes)], { type: 'application/pdf' }), 'most_st2.pdf');

  const uploadRes = await fetch(
    `${srv.baseUrl}/api/files/upload?folderKey=05_Mosty_i_Szynoprzewody`,
    {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: uploadForm,
    },
  );
  assert.equal(uploadRes.status, 201);
  const uploadBody = (await uploadRes.json()) as { attachment: any };
  assert.ok(uploadBody.attachment.diskPath.startsWith('files/orders/ord_multi_1/'));
  assert.equal(uploadBody.attachment.sizeBytes, sampleBytes.length);
  assert.match(uploadBody.attachment.sha256, /^[a-f0-9]{64}$/);

  // A duplicate name must be rejected without deleting or replacing the existing file.
  const duplicateForm = new FormData();
  duplicateForm.append('orderId', 'ord_multi_1');
  duplicateForm.append('stationId', station2Id);
  duplicateForm.append('itemId', mostItem.id);
  duplicateForm.append('folderKey', '05_Mosty_i_Szynoprzewody');
  duplicateForm.append('file', new Blob([new Uint8Array(Buffer.from('SHOULD_NOT_REPLACE'))], { type: 'application/pdf' }), 'most_st2.pdf');
  const duplicateUploadRes = await fetch(
    `${srv.baseUrl}/api/files/upload?folderKey=05_Mosty_i_Szynoprzewody`,
    { method: 'POST', headers: { Cookie: adminCookie }, body: duplicateForm },
  );
  assert.equal(duplicateUploadRes.status, 409);

  const preservedDownload = await fetch(
    `${srv.baseUrl}/api/files/download?id=${encodeURIComponent(uploadBody.attachment.id)}`,
    { headers: { Cookie: adminCookie } },
  );
  assert.equal(preservedDownload.status, 200);
  assert.equal(await preservedDownload.text(), 'PDF_BINARY_DATA_ENCO_ETAP2');

  // Rename orderNumber -> file stored by orderId remains accessible and downloadable!
  const renameRes = await fetch(`${srv.baseUrl}/api/orders/ord_multi_1`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ orderNumber: 'ZL 202-RENAMED/2026' }),
  });
  assert.equal(renameRes.status, 200);

  const dlRes = await fetch(`${srv.baseUrl}/api/files/download?id=${encodeURIComponent(uploadBody.attachment.id)}`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(dlRes.status, 200);
  assert.equal(await dlRes.text(), 'PDF_BINARY_DATA_ENCO_ETAP2');

  const foldersRes = await fetch(`${srv.baseUrl}/api/files/folders?orderId=ord_multi_1`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(foldersRes.status, 200);
  const foldersBody = (await foldersRes.json()) as { rootDiskPath: string; totalFilesCount: number };
  assert.equal(foldersBody.rootDiskPath, 'files/orders/ord_multi_1/');
  assert.equal(foldersBody.totalFilesCount, 1);

  // 6. Backup & Restore covers all 6 Etap 2 PG tables and external order attachment files
  const bkp = await createBackup(db, paths, { backupType: 'manual', notes: 'Etap 2 full' });
  const verified = await verifyBackupIntegrity(db, paths, bkp.id);
  assert.equal(verified.valid, true);
  assert.equal(verified.checksumMatch, true);

  const sandboxCheck = await testRestoreBackup(db, paths, bkp.id);
  assert.equal(sandboxCheck.passed, true);

  // Delete the attachment file & ST-2 from live DB, verify FILE_DELETED audit log, then restore backup
  const delStRes = await fetch(
    `${srv.baseUrl}/api/orders/ord_multi_1/stations/${encodeURIComponent(station2Id)}`,
    { method: 'DELETE', headers: { Cookie: adminCookie } },
  );
  assert.equal(delStRes.status, 200);

  const delFileRes = await fetch(
    `${srv.baseUrl}/api/files?attachmentId=${encodeURIComponent(uploadBody.attachment.id)}&folderKey=05_Mosty_i_Szynoprzewody`,
    { method: 'DELETE', headers: { Cookie: adminCookie } },
  );
  assert.equal(delFileRes.status, 200);

  const preRestoreAuditRows = await db.query<{ action_type: string }>(
    `SELECT action_type FROM audit_logs WHERE action_type IN ('ORDER_CREATED', 'FILE_UPLOADED', 'FILE_DELETED')`,
  );
  const preActionTypes = new Set(preRestoreAuditRows.rows.map((r) => r.action_type));
  assert.ok(preActionTypes.has('ORDER_CREATED'));
  assert.ok(preActionTypes.has('FILE_UPLOADED'));
  assert.ok(preActionTypes.has('FILE_DELETED'));

  await restoreBackup(db, paths, bkp.id);

  // After restore, ST-2 and most_st2.pdf are back!
  const restoredOrdRes = await fetch(`${srv.baseUrl}/api/orders/ord_multi_1`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(restoredOrdRes.status, 200);
  const restoredOrdBody = (await restoredOrdRes.json()) as { order: any };
  assert.equal(restoredOrdBody.order.stations.length, 2);

  const dlAfterRestore = await fetch(
    `${srv.baseUrl}/api/files/download?id=${encodeURIComponent(uploadBody.attachment.id)}`,
    { headers: { Cookie: adminCookie } },
  );
  assert.equal(dlAfterRestore.status, 200);
  assert.equal(await dlAfterRestore.text(), 'PDF_BINARY_DATA_ENCO_ETAP2');
});
