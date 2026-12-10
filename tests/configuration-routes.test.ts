import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createConfiguredApp } from '../server/app.ts';
import { readSnCatalogModels } from '../server/modules/orders/orderService.ts';

function makeTempDirs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-config-routes-'));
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

function extractCookie(response: Response): string {
  const raw = response.headers.get('set-cookie') || '';
  const match = raw.match(/enco_flow_session=([^;]+)/);
  assert.ok(match, `Expected session cookie; got: ${raw}`);
  return `enco_flow_session=${match[1]}`;
}

test('Shared catalogues, dictionaries, document templates and enclosure sizes use PostgreSQL configuration', async (t) => {
  const dirs = makeTempDirs();
  const server = await startTestServer(makeEnv(dirs));
  t.after(async () => {
    await server.close();
    fs.rmSync(dirs.base, { recursive: true, force: true });
  });

  const bootstrap = await fetch(`${server.baseUrl}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'config.admin',
      displayName: 'Administrator konfiguracji',
      password: 'ConfigAdmin#2026',
    }),
  });
  assert.equal(bootstrap.status, 201);
  const cookie = extractCookie(bootstrap);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };

  // Door catalogue.
  const doorRead = await fetch(`${server.baseUrl}/api/door-catalog`, { headers: { Cookie: cookie } });
  assert.equal(doorRead.status, 200);
  const doorPayload = await doorRead.json() as { variants: any[] };
  assert.ok(doorPayload.variants.length >= 10);
  const customDoor = {
    id: 'api_door_config_1',
    grupa: 'NZ',
    numer: '90',
    wymiarZewnetrzny: '1800x1200',
    swiatloOtworu: '1700x1100',
    kolor: 'RAL 7035',
    kraty: 'pełne',
    opis: 'Wariant testowy',
  };
  const doorSave = await fetch(`${server.baseUrl}/api/door-catalog`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ variants: [...doorPayload.variants, customDoor] }),
  });
  assert.equal(doorSave.status, 200);
  const doorReload = await fetch(`${server.baseUrl}/api/door-catalog`, { headers: { Cookie: cookie } });
  const doorReloadPayload = await doorReload.json() as { variants: any[] };
  assert.ok(doorReloadPayload.variants.some((item) => item.id === customDoor.id));

  // SN producer/model catalogue and the order-domain consumer must see the same saved models.
  const snSave = await fetch(`${server.baseUrl}/api/sn-catalog`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'replaceCatalog',
      catalog: {
        producers: ['Test Electric'],
        modelsByProducer: { 'Test Electric': ['TE-SN-24', 'TE-SN-36'] },
      },
    }),
  });
  assert.equal(snSave.status, 200);
  const snReload = await fetch(`${server.baseUrl}/api/sn-catalog`, { headers: { Cookie: cookie } });
  const snPayload = await snReload.json() as { producers: string[]; modelsByProducer: Record<string, string[]> };
  assert.deepEqual(snPayload.producers, ['Test Electric']);
  assert.deepEqual(snPayload.modelsByProducer['Test Electric'], ['TE-SN-24', 'TE-SN-36']);
  const orderModels = await readSnCatalogModels(server.runtime.startup.executor!, server.runtime.startup.paths);
  assert.deepEqual(orderModels, { 'Test Electric': ['TE-SN-24', 'TE-SN-36'] });

  // Order form dictionaries.
  const orderDictionarySave = await fetch(`${server.baseUrl}/api/order-form-dictionaries`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ categoryKey: 'kolory', values: ['RAL 5000', 'RAL 6000'] }),
  });
  assert.equal(orderDictionarySave.status, 200);
  const orderDictionaryRead = await fetch(`${server.baseUrl}/api/order-form-dictionaries`, { headers: { Cookie: cookie } });
  const orderDictionaryPayload = await orderDictionaryRead.json() as { dictionaries: Record<string, string[]> };
  assert.deepEqual(orderDictionaryPayload.dictionaries.kolory, ['RAL 5000', 'RAL 6000']);

  // Document form dictionaries retain built-in entries and store additions/removals.
  const documentDictionaryAdd = await fetch(`${server.baseUrl}/api/document-form-dictionaries/doors`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ value: 'Drzwi testowe — wariant API' }),
  });
  assert.equal(documentDictionaryAdd.status, 200);
  const documentDictionaryRead = await fetch(`${server.baseUrl}/api/document-form-dictionaries`, { headers: { Cookie: cookie } });
  const documentDictionaryPayload = await documentDictionaryRead.json() as { dictionaries: Record<string, string[]> };
  assert.ok(documentDictionaryPayload.dictionaries.doors.includes('Drzwi SN'));
  assert.ok(documentDictionaryPayload.dictionaries.doors.includes('Drzwi testowe — wariant API'));

  const documentDictionaryDelete = await fetch(`${server.baseUrl}/api/document-form-dictionaries/doors`, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({ value: 'Drzwi testowe — wariant API' }),
  });
  assert.equal(documentDictionaryDelete.status, 200);
  const documentDictionaryAfterDelete = await fetch(`${server.baseUrl}/api/document-form-dictionaries`, { headers: { Cookie: cookie } });
  const documentDictionaryAfterDeletePayload = await documentDictionaryAfterDelete.json() as { dictionaries: Record<string, string[]> };
  assert.ok(!documentDictionaryAfterDeletePayload.dictionaries.doors.includes('Drzwi testowe — wariant API'));

  // Versioned document templates.
  const templatePayload = {
    key: 'zlecenie-obudowy',
    title: 'Testowy wzorzec zlecenia obudowy',
    contentHtml: '<p>Treść testowa</p>',
    sections: [],
    fields: [],
    rules: [],
  };
  const templateSave = await fetch(`${server.baseUrl}/api/document-form-templates/zlecenie-obudowy`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ template: templatePayload }),
  });
  assert.equal(templateSave.status, 200);
  const templateSavePayload = await templateSave.json() as { template: any; versions: any[] };
  assert.equal(templateSavePayload.template.version, 1);
  assert.equal(templateSavePayload.versions.length, 1);
  const templateRead = await fetch(`${server.baseUrl}/api/document-form-templates/zlecenie-obudowy`, { headers: { Cookie: cookie } });
  const templateReadPayload = await templateRead.json() as { template: any; versions: any[] };
  assert.equal(templateReadPayload.template.title, templatePayload.title);
  assert.equal(templateReadPayload.versions[0].version, 1);

  // Shared enclosure-size variants.
  const variant = {
    id: 'api_custom_enclosure_1',
    type: 'NZ',
    name: 'NZ API TEST 210/290',
    width: 2.1,
    depth: 2.9,
    height: 2.5,
    isCustom: true,
  };
  const variantsSave = await fetch(`${server.baseUrl}/api/obudowa-variants`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ variants: [variant] }),
  });
  assert.equal(variantsSave.status, 200);
  const variantsRead = await fetch(`${server.baseUrl}/api/obudowa-variants`, { headers: { Cookie: cookie } });
  const variantsPayload = await variantsRead.json() as { variants: any[] };
  assert.deepEqual(variantsPayload.variants, [variant]);

  const configRows = await server.runtime.startup.executor!.query<{ config_key: string }>(
    'SELECT config_key FROM app_configurations ORDER BY config_key ASC',
  );
  assert.equal(configRows.rows.length, 6);
  const auditRows = await server.runtime.startup.executor!.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM audit_logs
     WHERE entity_type = 'application_configuration'`,
  );
  assert.ok(Number(auditRows.rows[0]?.count) >= 10);
});
