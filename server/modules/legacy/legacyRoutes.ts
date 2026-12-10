import type { Express } from 'express';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'node:crypto';
import { INITIAL_DOOR_ORDERS } from '../../../src/data/mockDoorOrders.ts';
import {
  ALLOWED_AUTH_DEPARTMENTS,
  DEPARTMENT_LABELS,
  type AuthDepartmentId,
  type AuthUser,
} from '../../../shared/types/auth.ts';
import type { UserRoleProfile } from '../../../shared/rbac/permissions.ts';
import type { SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { listActiveTaskAssignees } from '../auth/authService.ts';
import { getClientIp, type AuthenticatedRequest } from '../auth/authMiddleware.ts';
import type { DataRootPaths } from '../../storage/dataRoot.ts';

const INITIAL_SN_SWITCHGEAR = [
  { id: 'sn_rm_001', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'Rozdzielnica na targi, przyjechała bez napędu w polu Q (Bakałarzewska)', lokalizacja: 'BAKAŁARZEWSKA' },
  { id: 'sn_rm_002', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'GRABÓWKA - będzie demontaż', lokalizacja: 'GRABÓWKA' },
  { id: 'sn_rm_003', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'UTRATA SUWAŁKI', lokalizacja: 'SUWAŁKI' },
  { id: 'sn_rm_004', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'UTRATA SUWAŁKI', lokalizacja: 'SUWAŁKI' },
  { id: 'sn_rm_005', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'HOŻA AUGUSTÓW', lokalizacja: 'AUGUSTÓW' },
  { id: 'sn_rm_006', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'RAJGRODZKA AUGUSTÓW', lokalizacja: 'AUGUSTÓW' },
  { id: 'sn_rm_007', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'RAJSK HAĆKI', lokalizacja: 'RAJSK' },
];

const INITIAL_SN_CATALOG = {
  producers: ['Schneider Electric', 'EATON', 'Siemens'],
  modelsByProducer: {
    'Schneider Electric': ['AirSeT'],
    EATON: ['Xiria'],
    Siemens: ['8DJH 24 Blue GIS'],
  } as Record<string, string[]>,
};

const INITIAL_DOOR_CATALOG = [
  { id: 'door_nz_1', grupa: 'NZ', numer: '1', wymiarZewnetrzny: '1775x1640', swiatloOtworu: '1660x1530', kolor: 'Białe', kraty: '2xkrata', opis: 'Zewnętrzne zawiasy' },
  { id: 'door_nz_2', grupa: 'NZ', numer: '2', wymiarZewnetrzny: '1830x1315', swiatloOtworu: '1770x1185', kolor: '8014?', kraty: 'pełne', opis: 'Zewnętrzne plastikowe zawiasy, dziwny zamek' },
  { id: 'door_nz_3', grupa: 'NZ', numer: '3', wymiarZewnetrzny: '1280x1230', swiatloOtworu: '1130x1080', kolor: '8017?', kraty: 'pełne', opis: 'Brak blokady otwarcia skrzydła drzwiowego' },
  { id: 'door_nz_4', grupa: 'NZ', numer: '4', wymiarZewnetrzny: '2795x1335', swiatloOtworu: '2647x1180', kolor: 'Niebieskie', kraty: '2xkrata', opis: '' },
  { id: 'door_nz_5', grupa: 'NZ', numer: '5', wymiarZewnetrzny: '2285x1680', swiatloOtworu: '2134x1528', kolor: 'Niebieskie', kraty: 'pełne', opis: '' },
  { id: 'door_nz_6', grupa: 'NZ', numer: '6', wymiarZewnetrzny: '2130x1335', swiatloOtworu: '2063x1185', kolor: '8014?', kraty: 'pełne', opis: '' },
  { id: 'door_nz_7', grupa: 'NZ', numer: '7', wymiarZewnetrzny: '2285x1335', swiatloOtworu: '2225x1185', kolor: '8014?', kraty: 'pełne', opis: '' },
  { id: 'door_nz_8', grupa: 'NZ', numer: '8', wymiarZewnetrzny: '1825x1335', swiatloOtworu: '1765x1185', kolor: '8014?', kraty: '1xpełne - lew.; 1x krata - praw.', opis: '' },
  { id: 'door_nz_bek_1', grupa: 'NZ — rama BEK', numer: '1', wymiarZewnetrzny: '2090x1395', swiatloOtworu: '1975x1283', kolor: '8014?', kraty: 'pełne', opis: 'Zewnętrzne zawiasy' },
  { id: 'door_nz_bek_2', grupa: 'NZ — rama BEK', numer: '2', wymiarZewnetrzny: '1785x1395', swiatloOtworu: '1675x1283', kolor: '8014?', kraty: '1xpełne - lew.; 1x krata - praw.', opis: 'Zewnętrzne zawiasy' },
  { id: 'door_bek_1', grupa: 'BEK', numer: '1', wymiarZewnetrzny: '2197x1066', swiatloOtworu: '2100x950', kolor: '8014?', kraty: '2xkrata', opis: 'Prawe' },
  { id: 'door_bek_2', grupa: 'BEK', numer: '2', wymiarZewnetrzny: '2197x1285', swiatloOtworu: '2100x1170', kolor: '8014?', kraty: '2xkrata', opis: 'Lewe, brak zamku' },
  { id: 'door_bek_3', grupa: 'BEK', numer: '3', wymiarZewnetrzny: '2197x1285', swiatloOtworu: '2100x1170', kolor: '8014?', kraty: '2xkrata', opis: 'Lewe' },
  { id: 'door_bek_4', grupa: 'BEK', numer: '4', wymiarZewnetrzny: '2197x1066', swiatloOtworu: '2100x950', kolor: '8014?', kraty: '2xkrata', opis: 'Prawe' },
  { id: 'door_bek_8', grupa: 'BEK', numer: '8', wymiarZewnetrzny: '', swiatloOtworu: '950x2100', kolor: '8014', kraty: '2xkrata', opis: 'Lewe' },
];

const ORDER_FORM_DICTIONARY_DEFAULTS: Record<string, string[]> = {
  typObudowy: ['NZ', 'BEK'],
  rozmiary: ['NZ 130/240', 'NZ 210/290', 'BEK 250/350', 'BEK 250/400', 'BEK 300/450'],
  konstrukcja: ['Żelbetowa z betonu C35/45', 'Żelbetowa z betonu C30/37', 'Lekka aluminiowa'],
  scianyIlosc: ['0', '1', '2', '3', '4'],
  scianyKlasa: ['REI 60', 'REI 90', 'REI 120', 'REI 180'],
  dachTyp: ['Kopertowy', 'Dwuspadowy', 'Wannowy', 'Płaski', 'Brak'],
  dachKlasa: ['REI 60', 'REI 90', 'REI 120', 'REI 180', 'Brak'],
  kolory: ['RAL 1013 (kremowy)', 'RAL 8014 (brązowy)', 'RAL 7035 (szary)', 'RAL 7016 (antracyt)', 'RAL 9006 (srebrny)', 'RAL 6005 (zielony)'],
  tynk: ['Brak', 'Tynk akrylowy', 'Tynk mineralny', 'Do uzgodnienia'],
  przepusty: ['BWS 100', 'BWS 150', 'HSI 90', 'HSI 150', 'HEA', 'Ø100'],
  otwory: ['Otwór Ø100', 'Otwór kablowy', 'Otwór wentylacyjny', 'Otwór drzwiowy', 'Inny'],
  slusarka: ['Drzwi jednoskrzydłowe pełne', 'Drzwi dwuskrzydłowe z kratą wentylacyjną', 'Drzwi EI 120', 'Drzwi EI 60', 'Krata wentylacyjna', 'Otwór fi 100 z zaślepieniem', 'Inna ślusarka'],
  wyposazenie: ['Wewnętrzna instalacja uziemiająca', 'Instalacja oświetleniowa', 'Powłoka antygraffiti', 'Dodatkowy przedział kablowy', 'Fundament podwyższony', 'Instalacja ogrzewania i klimatyzacji'],
};

const DOCUMENT_FORM_DICTIONARY_DEFAULTS: Record<string, string[]> = {
  doors: [
    'Drzwi SN i NN', 'Drzwi SN', 'Drzwi NN', 'Drzwi Trafo',
    'Drzwi do komory transformatora', 'Drzwi techniczne', 'Drzwi wentylacyjne',
    'Krata wentylacyjna', 'Drzwi jednoskrzydłowe pełne',
    'Drzwi dwuskrzydłowe z kratą wentylacyjną', 'Drzwi EI 120', 'Drzwi EI 60',
    'Otwór fi 100 z zaślepieniem',
  ],
  smallElements: [
    'Profil stalowy HEA', 'Kieszeń na schemat', 'Otwór do anteny',
    'Chłodnica gazów', 'Krata wentylacyjna',
    'Siatka wygradzająca przy drzwiach', 'Siatka wygradzająca na dachu',
    'Uchwyt / wspornik', 'Element mocujący', 'Inny element',
  ],
  passages: ['BWS 150', 'BWS 100', 'HEA', 'HSI 90', 'HSI 150', 'Przepust kablowy innego typu'],
  openings: ['Otwór Ø100', 'Otwór kablowy', 'Otwór wentylacyjny', 'Otwór drzwiowy', 'Inny'],
  deliveriesWarszawa: [
    'Rozdzielnica SN', 'Rozdzielnica NN', 'Most SN z głowicami', 'Most NN RTS-z',
    'Wkłady HSD / HRD', 'Czujniki', 'Przyrząd do kolejności faz',
  ],
  deliveriesPyskowice: [
    'Zaciski krzyżowe', 'Rozdzielnica SN Siemens', 'Mosty NN', 'Podkładki antywibracyjne',
  ],
};

const ALLOWED_DOCUMENT_TEMPLATE_KEYS = new Set([
  'zlecenie-obudowy',
  'zlecenie-produkcyjne-nn',
  'zapytanie-serwispol',
  'zlecenie-telemechanika',
  'zlecenie-montazu',
]);

function writeJsonAtomically(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tempPath, filePath);
}

function mergeConcurrentValue(base: any, incoming: any, current: any, fieldPath: string, conflicts: string[]): any {
  const equal = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
  if (equal(incoming, base)) return current;
  if (equal(current, base)) return incoming;
  if (equal(incoming, current)) return current;

  const isObject = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (isObject(base) && isObject(incoming) && isObject(current)) {
    const merged: Record<string, any> = { ...current };
    const keys = new Set([...Object.keys(base), ...Object.keys(incoming), ...Object.keys(current)]);
    for (const key of keys) {
      const p = fieldPath ? `${fieldPath}.${key}` : key;
      const hasBase = Object.prototype.hasOwnProperty.call(base, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incoming, key);
      const hasCurrent = Object.prototype.hasOwnProperty.call(current, key);
      if ((key === 'updatedAt' || (key === 'status' && fieldPath === '')) && hasIncoming) {
        merged[key] = incoming[key];
        continue;
      }
      if (hasBase && !hasIncoming) {
        if (!hasCurrent || equal(current[key], base[key])) delete merged[key];
        else conflicts.push(p);
      } else if (!hasBase && hasIncoming) {
        if (!hasCurrent) merged[key] = incoming[key];
        else if (!equal(current[key], incoming[key])) conflicts.push(p);
      } else if (hasBase && hasIncoming) {
        if (!hasCurrent) {
          if (!equal(incoming[key], base[key])) conflicts.push(p);
        } else {
          merged[key] = mergeConcurrentValue(base[key], incoming[key], current[key], p, conflicts);
        }
      }
    }
    return merged;
  }

  const keyedArray = (value: any) =>
    Array.isArray(value) && value.every((entry) => entry && typeof entry === 'object' && typeof entry.id === 'string');
  if (keyedArray(base) && keyedArray(incoming) && keyedArray(current)) {
    const baseMap = new Map<string, any>(base.map((entry: any) => [entry.id, entry]));
    const incomingMap = new Map<string, any>(incoming.map((entry: any) => [entry.id, entry]));
    const currentMap = new Map<string, any>(current.map((entry: any) => [entry.id, entry]));
    const mergedMap = new Map(currentMap);
    for (const id of new Set([...baseMap.keys(), ...incomingMap.keys(), ...currentMap.keys()])) {
      const b: any = baseMap.get(id);
      const n: any = incomingMap.get(id);
      const cur: any = currentMap.get(id);
      const p = `${fieldPath}[${id}]`;
      if (b && !n) {
        if (!cur || equal(cur, b)) mergedMap.delete(id);
        else conflicts.push(p);
      } else if (!b && n) {
        if (!cur) mergedMap.set(id, n);
        else if (!equal(cur, n)) conflicts.push(p);
      } else if (b && n && cur) {
        mergedMap.set(id, mergeConcurrentValue(b, n, cur, p, conflicts));
      } else if (b && n && !cur && !equal(b, n)) {
        conflicts.push(p);
      }
    }
    return Array.from(mergedMap.values());
  }

  conflicts.push(fieldPath || '(rekord)');
  return current;
}

/**
 * Rejestruje dotychczasowe moduły biznesowe 2.0/2.1 w trybie współistnienia przejściowego
 * (do czasu migracji poszczególnych modułów w Etapach 2–5).
 * Dane przechowuje wyłącznie wewnątrz zewnętrznego ENCO_FLOW_DATA_ROOT/legacy_2x oraz files/orders,
 * nigdy nie modyfikując katalogów roboczych w repozytorium.
 */
export function registerLegacyBusinessRoutes(
  app: Express,
  deps: {
    getDb: () => SqlExecutor | null;
    getPaths: () => DataRootPaths | null;
    requireApiAuth: any;
    requireCapability: (cap: keyof UserRoleProfile) => any;
    requireItemPermission: (itemType: string) => any;
    requireFileFolderPermission: any;
  },
): void {
  const resolveLegacyPaths = () => {
    const paths = deps.getPaths();
    if (!paths) {
      throw new Error('Katalog zewnętrzny ENCO_FLOW_DATA_ROOT jest niedostępny (tryb Fail-Safe).');
    }
    const legacyDir = path.join(paths.dataRoot, 'legacy_2x');
    fs.mkdirSync(legacyDir, { recursive: true });
    return {
      legacyDir,
      doorsFile: path.join(legacyDir, 'door_orders.json'),
      obudowaVariantsFile: path.join(legacyDir, 'obudowa_variants.json'),
      snSwitchgearFile: path.join(legacyDir, 'sn_switchgear.json'),
      snCatalogFile: path.join(legacyDir, 'sn_catalog.json'),
      doorCatalogFile: path.join(legacyDir, 'door_catalog.json'),
      tasksFile: path.join(legacyDir, 'tasks.json'),
      orderFormDictionariesFile: path.join(legacyDir, 'order_form_dictionaries.json'),
      documentFormDictionariesFile: path.join(legacyDir, 'document_form_dictionaries.json'),
      documentFormTemplatesFile: path.join(legacyDir, 'document_form_templates.json'),
    };
  };

  const readOrSeedJson = <T>(filePath: string, fallback: T): T => {
    if (!fs.existsSync(filePath)) {
      writeJsonAtomically(filePath, fallback);
      return fallback;
    }
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    } catch {
      return fallback;
    }
  };

  const auditLegacyMutation = async (
    req: AuthenticatedRequest,
    actionType: string,
    entityType: string,
    entityId: string | null,
    metadata: Record<string, unknown> = {},
  ) => {
    const db = deps.getDb();
    if (!db || !req.authUser) return;
    await recordAuditEvent(db, {
      actorUserId: req.authUser.id,
      actorUsername: req.authUser.username,
      actorDisplayName: req.authUser.displayName,
      actionType,
      entityType,
      entityId,
      metadata,
      ipAddress: getClientIp(req),
    }).catch(() => undefined);
  };

  // Tasks — assignees and orders sourced from PostgreSQL!
  app.get('/api/tasks/meta', deps.requireApiAuth, async (_req, res) => {
    try {
      const db = deps.getDb();
      if (!db) return res.status(503).json({ success: false, error: 'Baza danych niedostępna.' });
      const users = await listActiveTaskAssignees(db);
      return res.json({ success: true, users });
    } catch (err) {
      console.error('Reading task assignees failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się pobrać listy osób.' });
    }
  });

  app.get('/api/tasks', deps.requireApiAuth, (_req, res) => {
    try {
      const { tasksFile } = resolveLegacyPaths();
      const tasks = readOrSeedJson<any[]>(tasksFile, []);
      return res.json({ success: true, tasks: Array.isArray(tasks) ? tasks : [], timestamp: Date.now() });
    } catch (err) {
      console.error('Reading tasks failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się pobrać zadań.' });
    }
  });

  app.post('/api/tasks', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser as AuthUser;
      if (actor.departments.length === 0 && !actor.isAdmin) {
        return res.status(403).json({ success: false, error: 'Konto tylko do podglądu nie może tworzyć zadań.' });
      }
      const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const dueDate = typeof req.body?.dueDate === 'string' ? req.body.dueDate : '';
      const assigneeType = req.body?.assigneeType;
      const { tasksFile } = resolveLegacyPaths();
      const db = deps.getDb();
      if (!db) return res.status(503).json({ success: false, error: 'Baza danych niedostępna.' });
      const orderRes = await db.query<{
        id: string;
        order_number: string;
        project_name: string;
        client: string;
      }>('SELECT id, order_number, project_name, client FROM orders WHERE id = $1 LIMIT 1', [orderId]);
      const orderRow = orderRes.rows[0];
      if (!orderRow) return res.status(404).json({ success: false, error: 'Nie znaleziono zlecenia powiązanego z zadaniem.' });
      if (!description || description.length > 500) {
        return res.status(400).json({ success: false, error: 'Opis zadania jest wymagany (maksymalnie 500 znaków).' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(new Date(`${dueDate}T00:00:00`).getTime())) {
        return res.status(400).json({ success: false, error: 'Wybierz prawidłowy termin wykonania.' });
      }
      const users = await listActiveTaskAssignees(db);

      let assigneeDepartment: string | undefined;
      let assigneeUserId: string | undefined;
      let assigneeName = '';
      if (assigneeType === 'department') {
        assigneeDepartment = req.body?.assigneeDepartment;
        if (!ALLOWED_AUTH_DEPARTMENTS.includes(assigneeDepartment as AuthDepartmentId)) {
          return res.status(400).json({ success: false, error: 'Wybierz prawidłowy dział odpowiedzialny.' });
        }
        assigneeName = DEPARTMENT_LABELS[assigneeDepartment as AuthDepartmentId] || assigneeDepartment!;
      } else if (assigneeType === 'person') {
        assigneeUserId = typeof req.body?.assigneeUserId === 'string' ? req.body.assigneeUserId : '';
        const assignee = users.find((user) => user.id === assigneeUserId);
        if (!assignee) return res.status(400).json({ success: false, error: 'Wybierz aktywną osobę odpowiedzialną.' });
        assigneeName = assignee.displayName;
        assigneeDepartment = assignee.departments[0];
      } else {
        return res.status(400).json({ success: false, error: 'Wybierz osobę albo dział odpowiedzialny.' });
      }

      const now = new Date().toISOString();
      const task = {
        id: `task_${randomBytes(12).toString('hex')}`,
        orderId,
        orderNumber: String(orderRow.order_number || ''),
        projectName: String(orderRow.project_name || ''),
        client: String(orderRow.client || ''),
        description,
        assigneeType,
        assigneeDepartment,
        assigneeUserId,
        assigneeName,
        dueDate,
        status: 'todo',
        createdByUserId: actor.id,
        createdByName: actor.displayName,
        createdAt: now,
        updatedAt: now,
      };
      const tasks = readOrSeedJson<any[]>(tasksFile, []);
      tasks.push(task);
      writeJsonAtomically(tasksFile, tasks);
      await auditLegacyMutation(req, 'TASK_CREATED', 'task', task.id, { orderId, assigneeName });
      return res.status(201).json({ success: true, task });
    } catch (err) {
      console.error('Creating task failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się utworzyć zadania.' });
    }
  });

  app.patch('/api/tasks/:taskId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser as AuthUser;
      if (!actor.isAdmin && actor.departments.length === 0) {
        return res.status(403).json({ success: false, error: 'Konto tylko do podglądu nie może zmieniać zadań.' });
      }
      const status = req.body?.status;
      if (!['todo', 'in_progress', 'done'].includes(status)) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowy status zadania.' });
      }
      const { tasksFile } = resolveLegacyPaths();
      const tasks = readOrSeedJson<any[]>(tasksFile, []);
      const index = tasks.findIndex((task) => task.id === req.params.taskId);
      if (index < 0) return res.status(404).json({ success: false, error: 'Nie znaleziono zadania.' });
      tasks[index] = { ...tasks[index], status, updatedAt: new Date().toISOString() };
      writeJsonAtomically(tasksFile, tasks);
      await auditLegacyMutation(req, 'TASK_STATUS_UPDATED', 'task', String(req.params.taskId), { status });
      return res.json({ success: true, task: tasks[index] });
    } catch (err) {
      console.error('Updating task failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się zmienić statusu zadania.' });
    }
  });

  app.delete('/api/tasks/:taskId', deps.requireApiAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser as AuthUser;
      if (!actor.isAdmin && actor.departments.length === 0) {
        return res.status(403).json({ success: false, error: 'Konto tylko do podglądu nie może usuwać zadań.' });
      }
      const { tasksFile } = resolveLegacyPaths();
      const tasks = readOrSeedJson<any[]>(tasksFile, []);
      const task = tasks.find((item) => item.id === req.params.taskId);
      if (!task) return res.status(404).json({ success: false, error: 'Nie znaleziono zadania.' });
      const remaining = tasks.filter((item) => item.id !== task.id);
      writeJsonAtomically(tasksFile, remaining);
      await auditLegacyMutation(req, 'TASK_DELETED', 'task', task.id);
      return res.json({ success: true });
    } catch (err) {
      console.error('Deleting task failed:', err);
      return res.status(500).json({ success: false, error: 'Nie udało się usunąć zadania.' });
    }
  });

  // SN switchgear inventory
  app.get('/api/sn-switchgear', deps.requireApiAuth, (_req, res) => {
    try {
      const { snSwitchgearFile } = resolveLegacyPaths();
      const records = readOrSeedJson<any[]>(snSwitchgearFile, INITIAL_SN_SWITCHGEAR);
      if (!Array.isArray(records)) {
        return res.status(500).json({ success: false, error: 'Nieprawidłowy format zestawienia rozdzielnic SN' });
      }
      return res.json({ success: true, records, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading SN switchgear inventory:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu zestawienia rozdzielnic SN' });
    }
  });

  app.post('/api/sn-switchgear', deps.requireApiAuth, deps.requireItemPermission('ROZDZIELNICA_SN'), async (req: AuthenticatedRequest, res) => {
    try {
      const incoming = req.body?.records;
      const deletedIds = Array.isArray(req.body?.deletedIds) ? req.body.deletedIds.map((id: any) => String(id)) : [];
      if (!Array.isArray(incoming)) return res.status(400).json({ success: false, error: 'Nieprawidłowy format rekordów SN' });
      const { snSwitchgearFile } = resolveLegacyPaths();
      const current = readOrSeedJson<any[]>(snSwitchgearFile, INITIAL_SN_SWITCHGEAR);
      const deleted = new Set(deletedIds);
      const merged = current.filter((record: any) => !deleted.has(String(record.id)));
      incoming.forEach((record: any) => {
        if (!record || !record.id) return;
        const normalized = {
          ...record,
          id: String(record.id),
          type: ['SIEMENS', 'XIRIA', 'RM_AIRSET', 'RM_AIRSET_STOEN'].includes(record.type) ? record.type : 'RM_AIRSET',
          category: ['DELIVERED', 'TO_DELIVER', 'WAREHOUSE'].includes(record.category) ? record.category : 'TO_DELIVER',
          ilosc: Math.max(0, Number(record.ilosc) || 0),
        };
        const index = merged.findIndex((existing: any) => String(existing.id) === normalized.id);
        if (index >= 0) merged[index] = normalized;
        else merged.push(normalized);
      });
      writeJsonAtomically(snSwitchgearFile, merged);
      await auditLegacyMutation(req, 'SN_SWITCHGEAR_SAVED', 'sn_switchgear', null, {
        upsertedCount: incoming.length,
        deletedCount: deletedIds.length,
      });
      return res.json({ success: true, records: merged, timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving SN switchgear inventory:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu zestawienia rozdzielnic SN' });
    }
  });

  // Door orders
  app.get('/api/door-orders', deps.requireApiAuth, (_req, res) => {
    try {
      const { doorsFile } = resolveLegacyPaths();
      const doorOrders = readOrSeedJson<any[]>(doorsFile, INITIAL_DOOR_ORDERS);
      return res.json({ success: true, doorOrders, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading door orders file:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu zamówień drzwi z serwera' });
    }
  });

  app.post('/api/door-orders', deps.requireApiAuth, deps.requireCapability('canManageDoors'), async (req: AuthenticatedRequest, res) => {
    try {
      const { doorOrders, merge, deletedIds, baseDoorOrders } = req.body || {};
      if (!Array.isArray(doorOrders)) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowy format zamówień drzwi' });
      }
      const { doorsFile } = resolveLegacyPaths();
      const serverDoorOrders = readOrSeedJson<any[]>(doorsFile, INITIAL_DOOR_ORDERS);
      const bases = new Map<string, any>(
        (Array.isArray(baseDoorOrders) ? baseDoorOrders : [])
          .filter((entry: any) => entry && typeof entry.id === 'string')
          .map((entry: any) => [String(entry.id), entry]),
      );
      const mergedIncoming: any[] = [];
      for (const incoming of doorOrders) {
        if (!incoming || typeof incoming.id !== 'string') {
          return res.status(400).json({ success: false, error: 'Każde zamówienie drzwi musi mieć identyfikator.' });
        }
        const existing = serverDoorOrders.find((entry: any) => String(entry.id) === String(incoming.id));
        if (!existing) {
          mergedIncoming.push(incoming);
          continue;
        }
        const base = bases.get(String(incoming.id));
        if (base) {
          const conflicts: string[] = [];
          const candidate = mergeConcurrentValue(base, incoming, existing, 'doorOrder', conflicts);
          if (conflicts.length) {
            return res.status(409).json({
              success: false,
              conflict: true,
              error: 'Inny użytkownik zmienił te same pola w zamówieniu drzwi. Odśwież rekord i przenieś swoje zmiany ponownie.',
              orderId: incoming.id,
              fields: conflicts,
            });
          }
          candidate.updatedAt = new Date().toISOString();
          mergedIncoming.push(candidate);
        } else {
          mergedIncoming.push(incoming);
        }
      }
      const deleted = new Set(merge === true && Array.isArray(deletedIds) ? deletedIds.map((id: any) => String(id)) : []);
      const doorOrdersToSave = serverDoorOrders.filter((ord: any) => !deleted.has(String(ord.id)));
      mergedIncoming.forEach((incoming: any) => {
        const index = doorOrdersToSave.findIndex((existing: any) => String(existing.id) === String(incoming.id));
        if (index >= 0) doorOrdersToSave[index] = incoming;
        else doorOrdersToSave.push(incoming);
      });

      writeJsonAtomically(doorsFile, doorOrdersToSave);
      await auditLegacyMutation(req, 'DOOR_ORDERS_SAVED', 'door_order', mergedIncoming[0]?.id ?? null, {
        upsertedCount: mergedIncoming.length,
        deletedCount: deleted.size,
      });
      return res.json({ success: true, count: doorOrdersToSave.length, doorOrders: doorOrdersToSave, timestamp: Date.now() });
    } catch (err) {
      console.error('Error writing door orders file:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu zamówień drzwi na serwerze' });
    }
  });

  // Door catalog
  app.get('/api/door-catalog', deps.requireApiAuth, (_req, res) => {
    try {
      const { doorCatalogFile } = resolveLegacyPaths();
      const variants = readOrSeedJson<any[]>(doorCatalogFile, INITIAL_DOOR_CATALOG);
      return res.json({ success: true, variants, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading door hardware catalogue:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu katalogu ślusarki' });
    }
  });

  app.post('/api/door-catalog', deps.requireApiAuth, deps.requireCapability('canManageDoors'), async (req: AuthenticatedRequest, res) => {
    try {
      const { variants } = req.body || {};
      if (
        !Array.isArray(variants) ||
        variants.some(
          (item: any) =>
            !item ||
            typeof item.id !== 'string' ||
            typeof item.grupa !== 'string' ||
            !['NZ', 'NZ — rama BEK', 'BEK'].includes(item.grupa),
        )
      ) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowe dane katalogu ślusarki' });
      }
      const ids = new Set<string>();
      for (const item of variants) {
        if (ids.has(item.id)) return res.status(400).json({ success: false, error: 'Każda kombinacja musi mieć unikalny identyfikator' });
        ids.add(item.id);
      }
      const { doorCatalogFile } = resolveLegacyPaths();
      writeJsonAtomically(doorCatalogFile, variants);
      await auditLegacyMutation(req, 'DOOR_CATALOG_SAVED', 'door_catalog', null, { count: variants.length });
      return res.json({ success: true, variants, timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving door hardware catalogue:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu katalogu ślusarki' });
    }
  });

  // SN catalog
  app.get('/api/sn-catalog', deps.requireApiAuth, (_req, res) => {
    try {
      const { snCatalogFile } = resolveLegacyPaths();
      const parsed = readOrSeedJson<any>(snCatalogFile, INITIAL_SN_CATALOG);
      const producers = Array.isArray(parsed?.producers)
        ? parsed.producers.filter((v: unknown) => typeof v === 'string')
        : INITIAL_SN_CATALOG.producers;
      const modelsByProducer =
        parsed?.modelsByProducer && typeof parsed.modelsByProducer === 'object'
          ? parsed.modelsByProducer
          : INITIAL_SN_CATALOG.modelsByProducer;
      return res.json({ success: true, producers, modelsByProducer, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading SN catalogue:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu katalogu producentów i modeli SN' });
    }
  });

  app.post('/api/sn-catalog', deps.requireApiAuth, deps.requireItemPermission('ROZDZIELNICA_SN'), async (req: AuthenticatedRequest, res) => {
    try {
      const action = typeof req.body?.action === 'string' ? req.body.action : 'add';
      const producer = typeof req.body?.producer === 'string' ? req.body.producer.trim() : '';
      const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
      const { snCatalogFile } = resolveLegacyPaths();

      if (action === 'replaceCatalog') {
        const incoming = req.body?.catalog;
        if (
          !incoming ||
          !Array.isArray(incoming.producers) ||
          !incoming.modelsByProducer ||
          typeof incoming.modelsByProducer !== 'object' ||
          Array.isArray(incoming.modelsByProducer)
        ) {
          return res.status(400).json({ success: false, error: 'Słownik SN musi zawierać listę producers oraz obiekt modelsByProducer.' });
        }
        const producers = incoming.producers
          .map((v: unknown) => (typeof v === 'string' ? v.trim() : ''))
          .filter((v: string) => v.length > 0);
        if (
          producers.some((v: string) => v.length > 500) ||
          new Set(producers.map((v: string) => v.toLocaleLowerCase('pl'))).size !== producers.length
        ) {
          return res.status(400).json({ success: false, error: 'Nazwy producentów muszą być niepuste i unikalne.' });
        }
        const modelsByProducer: Record<string, string[]> = {};
        for (const name of producers) {
          const models = incoming.modelsByProducer[name];
          if (models !== undefined && !Array.isArray(models)) {
            return res.status(400).json({ success: false, error: `Modele producenta ${name} muszą być listą.` });
          }
          const cleaned = (Array.isArray(models) ? models : []).map((v: unknown) => (typeof v === 'string' ? v.trim() : ''));
          if (
            cleaned.some((v: string) => !v || v.length > 500) ||
            new Set(cleaned.map((v: string) => v.toLocaleLowerCase('pl'))).size !== cleaned.length
          ) {
            return res.status(400).json({ success: false, error: `Modele producenta ${name} muszą być niepuste i unikalne.` });
          }
          modelsByProducer[name] = cleaned;
        }
        const catalog = {
          producers: [...producers].sort((a: string, b: string) => a.localeCompare(b, 'pl', { sensitivity: 'base' })),
          modelsByProducer,
        };
        writeJsonAtomically(snCatalogFile, catalog);
        await auditLegacyMutation(req, 'SN_CATALOG_REPLACED', 'sn_catalog', null);
        return res.json({ success: true, ...catalog, timestamp: Date.now() });
      }

      if (!producer || producer.length > 120 || (model && model.length > 120)) {
        return res.status(400).json({ success: false, error: 'Podaj poprawną nazwę producenta i opcjonalnie modelu (maks. 120 znaków).' });
      }
      const parsed = readOrSeedJson<any>(snCatalogFile, INITIAL_SN_CATALOG);
      const catalog = {
        producers: Array.isArray(parsed?.producers)
          ? (parsed.producers.filter((v: unknown) => typeof v === 'string') as string[])
          : [...INITIAL_SN_CATALOG.producers],
        modelsByProducer:
          parsed?.modelsByProducer && typeof parsed.modelsByProducer === 'object'
            ? (parsed.modelsByProducer as Record<string, string[]>)
            : { ...INITIAL_SN_CATALOG.modelsByProducer },
      };

      if (action === 'removeProducer') {
        const existingProducer = catalog.producers.find((v) => v.toLocaleLowerCase('pl') === producer.toLocaleLowerCase('pl'));
        if (!existingProducer) return res.status(404).json({ success: false, error: 'Nie znaleziono producenta w słowniku.' });
        catalog.producers = catalog.producers.filter((v) => v !== existingProducer);
        delete catalog.modelsByProducer[existingProducer];
      } else if (action === 'removeModel') {
        const existingProducer = catalog.producers.find((v) => v.toLocaleLowerCase('pl') === producer.toLocaleLowerCase('pl'));
        if (!existingProducer) return res.status(404).json({ success: false, error: 'Nie znaleziono producenta w słowniku.' });
        const models = Array.isArray(catalog.modelsByProducer[existingProducer]) ? catalog.modelsByProducer[existingProducer] : [];
        const existingModel = models.find((v) => v.toLocaleLowerCase('pl') === model.toLocaleLowerCase('pl'));
        if (!model || !existingModel) return res.status(404).json({ success: false, error: 'Nie znaleziono modelu w słowniku.' });
        catalog.modelsByProducer[existingProducer] = models.filter((v) => v !== existingModel);
      } else if (action === 'addProducer' || action === 'addModel' || action === 'add') {
        const existingProducer = catalog.producers.find((v) => v.toLocaleLowerCase('pl') === producer.toLocaleLowerCase('pl'));
        const finalProducer = existingProducer || producer;
        if (!existingProducer) catalog.producers.push(producer);
        if (!Array.isArray(catalog.modelsByProducer[finalProducer])) catalog.modelsByProducer[finalProducer] = [];
        if (model && !catalog.modelsByProducer[finalProducer].some((v) => v.toLocaleLowerCase('pl') === model.toLocaleLowerCase('pl'))) {
          catalog.modelsByProducer[finalProducer].push(model);
        }
      } else {
        return res.status(400).json({ success: false, error: 'Nieznana operacja słownika SN.' });
      }

      catalog.producers.sort((a, b) => a.localeCompare(b, 'pl', { sensitivity: 'base' }));
      for (const key of Object.keys(catalog.modelsByProducer)) {
        catalog.modelsByProducer[key] = Array.isArray(catalog.modelsByProducer[key])
          ? Array.from(new Set(catalog.modelsByProducer[key].filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim())))
          : [];
      }
      writeJsonAtomically(snCatalogFile, catalog);
      await auditLegacyMutation(req, 'SN_CATALOG_UPDATED', 'sn_catalog', null, { action, producer, model });
      return res.json({ success: true, ...catalog, timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving SN catalogue:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu katalogu producentów i modeli SN' });
    }
  });

  // Order form dictionaries
  app.get('/api/order-form-dictionaries', deps.requireApiAuth, (_req, res) => {
    try {
      const { orderFormDictionariesFile } = resolveLegacyPaths();
      const parsed = readOrSeedJson<Record<string, string[]>>(orderFormDictionariesFile, {});
      const dictionaries =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? { ...ORDER_FORM_DICTIONARY_DEFAULTS, ...parsed }
          : ORDER_FORM_DICTIONARY_DEFAULTS;
      return res.json({ success: true, dictionaries, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading order form dictionaries:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu słowników formularzy' });
    }
  });

  app.post('/api/order-form-dictionaries', deps.requireApiAuth, deps.requireItemPermission('OBUDOWA'), (req, res) => {
    try {
      const categoryKey = typeof req.body?.categoryKey === 'string' ? req.body.categoryKey : '';
      const values = req.body?.values;
      if (
        !Object.prototype.hasOwnProperty.call(ORDER_FORM_DICTIONARY_DEFAULTS, categoryKey) ||
        !Array.isArray(values) ||
        values.some((v: any) => typeof v !== 'string')
      ) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowe dane słownika formularza' });
      }
      const { orderFormDictionariesFile } = resolveLegacyPaths();
      const parsed = readOrSeedJson<Record<string, string[]>>(orderFormDictionariesFile, {});
      const current = { ...ORDER_FORM_DICTIONARY_DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
      const cleaned = values.map((v: string) => v.trim()).filter(Boolean);
      if (new Set(cleaned).size !== cleaned.length) {
        return res.status(400).json({ success: false, error: 'Wartości w słowniku nie mogą się powtarzać.' });
      }
      current[categoryKey] = cleaned;
      writeJsonAtomically(orderFormDictionariesFile, current);
      return res.json({ success: true, values: current[categoryKey], timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving order form dictionaries:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu słownika formularza' });
    }
  });

  // Document form dictionaries
  const normalizeDictionaryEntry = (value: string) => value.trim().toLocaleLowerCase('pl-PL');
  const readStoredDictState = (stored: Record<string, unknown>, key: string) => {
    const raw = stored[key];
    if (Array.isArray(raw)) {
      return { additions: raw.filter((e): e is string => typeof e === 'string'), removed: [] as string[] };
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const state = raw as Record<string, unknown>;
      return {
        additions: Array.isArray(state.additions) ? state.additions.filter((e): e is string => typeof e === 'string') : [],
        removed: Array.isArray(state.removed) ? state.removed.filter((e): e is string => typeof e === 'string') : [],
      };
    }
    return { additions: [] as string[], removed: [] as string[] };
  };
  const readDocDicts = (filePath: string) => {
    const stored = readOrSeedJson<Record<string, unknown>>(filePath, {});
    const result: Record<string, string[]> = {};
    for (const [key, defaults] of Object.entries(DOCUMENT_FORM_DICTIONARY_DEFAULTS)) {
      const state = readStoredDictState(stored, key);
      const removed = new Set(state.removed.map(normalizeDictionaryEntry));
      const seen = new Set<string>();
      result[key] = [];
      for (const entry of [...defaults, ...state.additions]) {
        const value = entry.trim();
        const norm = normalizeDictionaryEntry(value);
        if (!value || removed.has(norm) || seen.has(norm)) continue;
        seen.add(norm);
        result[key].push(value);
      }
    }
    return { stored, result };
  };

  app.get('/api/document-form-dictionaries', deps.requireApiAuth, (_req, res) => {
    try {
      const { documentFormDictionariesFile } = resolveLegacyPaths();
      return res.json({ success: true, dictionaries: readDocDicts(documentFormDictionariesFile).result, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading document-form dictionaries:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu słowników kreatora dokumentów.' });
    }
  });

  app.post('/api/document-form-dictionaries/:dictionaryKey', deps.requireApiAuth, deps.requireItemPermission('OBUDOWA'), (req, res) => {
    try {
      const dictionaryKey = String(req.params?.dictionaryKey || '');
      const defaults = DOCUMENT_FORM_DICTIONARY_DEFAULTS[dictionaryKey];
      const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
      if (!defaults) return res.status(404).json({ success: false, error: 'Nieznana lista słownika dokumentów.' });
      if (!value || value.length > 500 || /[\u000A\u000D\u0009]/.test(value)) {
        return res.status(400).json({ success: false, error: 'Nazwa pozycji musi mieć od 1 do 500 znaków.' });
      }
      const { documentFormDictionariesFile } = resolveLegacyPaths();
      const { stored, result } = readDocDicts(documentFormDictionariesFile);
      const state = readStoredDictState(stored, dictionaryKey);
      const normalized = normalizeDictionaryEntry(value);
      const current = result[dictionaryKey] || defaults;
      if (current.some((e) => normalizeDictionaryEntry(e) === normalized)) {
        return res.status(409).json({ success: false, error: 'Taka pozycja znajduje się już w wybranym słowniku.' });
      }
      state.removed = state.removed.filter((e) => normalizeDictionaryEntry(e) !== normalized);
      const builtIn = defaults.find((e) => normalizeDictionaryEntry(e) === normalized);
      state.additions = state.additions.filter((e) => normalizeDictionaryEntry(e) !== normalized);
      if (!builtIn) state.additions.push(value);
      stored[dictionaryKey] = state;
      writeJsonAtomically(documentFormDictionariesFile, stored);
      return res.json({ success: true, dictionaries: readDocDicts(documentFormDictionariesFile).result, timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving document-form dictionary:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu słownika kreatora dokumentów.' });
    }
  });

  app.delete('/api/document-form-dictionaries/:dictionaryKey', deps.requireApiAuth, deps.requireItemPermission('OBUDOWA'), (req, res) => {
    try {
      const dictionaryKey = String(req.params?.dictionaryKey || '');
      const defaults = DOCUMENT_FORM_DICTIONARY_DEFAULTS[dictionaryKey];
      const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
      if (!defaults) return res.status(404).json({ success: false, error: 'Nieznana lista słownika dokumentów.' });
      if (!value || value.length > 500 || /[\u000A\u000D\u0009]/.test(value)) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowa nazwa pozycji do usunięcia (maksymalnie 500 znaków).' });
      }
      const { documentFormDictionariesFile } = resolveLegacyPaths();
      const { stored, result } = readDocDicts(documentFormDictionariesFile);
      const current = result[dictionaryKey] || defaults;
      const existing = current.find((e) => normalizeDictionaryEntry(e) === normalizeDictionaryEntry(value));
      if (!existing) return res.status(404).json({ success: false, error: 'Nie znaleziono tej pozycji w wybranym słowniku.' });
      const state = readStoredDictState(stored, dictionaryKey);
      const normalized = normalizeDictionaryEntry(existing);
      const builtIn = defaults.some((e) => normalizeDictionaryEntry(e) === normalized);
      state.additions = state.additions.filter((e) => normalizeDictionaryEntry(e) !== normalized);
      state.removed = state.removed.filter((e) => normalizeDictionaryEntry(e) !== normalized);
      if (builtIn) state.removed.push(existing);
      stored[dictionaryKey] = state;
      writeJsonAtomically(documentFormDictionariesFile, stored);
      return res.json({ success: true, dictionaries: readDocDicts(documentFormDictionariesFile).result, timestamp: Date.now() });
    } catch (err) {
      console.error('Error removing document-form dictionary entry:', err);
      return res.status(500).json({ success: false, error: 'Błąd usuwania pozycji ze słownika kreatora dokumentów.' });
    }
  });

  // Document form templates
  app.get('/api/document-form-templates/:templateKey', deps.requireApiAuth, (req, res) => {
    try {
      const templateKey = String(req.params?.templateKey || '');
      if (!ALLOWED_DOCUMENT_TEMPLATE_KEYS.has(templateKey)) {
        return res.status(404).json({ success: false, error: 'Nieznany typ wzorca dokumentu.' });
      }
      const { documentFormTemplatesFile } = resolveLegacyPaths();
      const store = readOrSeedJson<Record<string, any>>(documentFormTemplatesFile, {});
      const record = store[templateKey] && typeof store[templateKey] === 'object' ? store[templateKey] : null;
      const template = record?.active && typeof record.active === 'object' ? record.active : null;
      const versionEntries = [
        ...(record?.active && typeof record.active === 'object' ? [record.active] : []),
        ...(Array.isArray(record?.history) ? record.history : []),
      ];
      const seenVersions = new Set<number>();
      const versions = versionEntries
        .filter((entry: any) => entry && typeof entry === 'object')
        .sort((left: any, right: any) => Number(right.version || 0) - Number(left.version || 0))
        .filter((entry: any) => {
          const version = Number(entry.version || 0);
          if (!Number.isFinite(version) || version < 1 || seenVersions.has(version)) return false;
          seenVersions.add(version);
          return true;
        })
        .slice(0, 30)
        .map((entry: any) => ({
          version: Number(entry.version || 0),
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
          updatedBy: typeof entry.updatedBy === 'string' ? entry.updatedBy : '',
        }));
      return res.json({ success: true, template, versions, timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading document-form template:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu wzorca dokumentu.' });
    }
  });

  app.post('/api/document-form-templates/:templateKey', deps.requireApiAuth, deps.requireCapability('canManageDocuments'), async (req: AuthenticatedRequest, res) => {
    try {
      const templateKey = String(req.params?.templateKey || '');
      const incoming = req.body?.template;
      if (!ALLOWED_DOCUMENT_TEMPLATE_KEYS.has(templateKey)) {
        return res.status(404).json({ success: false, error: 'Nieznany typ wzorca dokumentu.' });
      }
      if (
        !incoming ||
        typeof incoming !== 'object' ||
        Array.isArray(incoming) ||
        incoming.key !== templateKey ||
        typeof incoming.title !== 'string' ||
        !incoming.title.trim() ||
        incoming.title.length > 160 ||
        typeof incoming.contentHtml !== 'string' ||
        incoming.contentHtml.length > 500000 ||
        !Array.isArray(incoming.sections) ||
        incoming.sections.length > 100 ||
        !Array.isArray(incoming.fields) ||
        incoming.fields.length > 500 ||
        !Array.isArray(incoming.rules) ||
        incoming.rules.length > 500
      ) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowa struktura wzorca dokumentu.' });
      }
      if (/<\s*(script|iframe|object|embed|svg|form)\b|\son[a-z]+\s*=|javascript\s*:/i.test(incoming.contentHtml)) {
        return res.status(400).json({ success: false, error: 'Treść wzorca zawiera niedozwolony kod. Usuń skrypty i atrybuty zdarzeń.' });
      }
      const { documentFormTemplatesFile } = resolveLegacyPaths();
      const store = readOrSeedJson<Record<string, any>>(documentFormTemplatesFile, {});
      const current = store[templateKey] && typeof store[templateKey] === 'object' ? store[templateKey] : { active: null, history: [] };
      const actor = req.authUser as AuthUser;
      const now = new Date().toISOString();
      const nextVersion = Number(current.active?.version || 0) + 1;
      const published = {
        ...incoming,
        version: nextVersion,
        updatedAt: now,
        updatedBy: actor.displayName || actor.username,
      };
      const historyCandidates = Array.isArray(current.history) ? [...current.history] : [];
      if (current.active) {
        historyCandidates.unshift({
          version: current.active.version,
          updatedAt: current.active.updatedAt || '',
          updatedBy: current.active.updatedBy || '',
          template: current.active,
        });
      }
      const history = historyCandidates.slice(0, 29);
      store[templateKey] = { active: published, history };
      writeJsonAtomically(documentFormTemplatesFile, store);
      await auditLegacyMutation(req, 'DOCUMENT_TEMPLATE_PUBLISHED', 'document_template', templateKey, { version: nextVersion });
      return res.json({
        success: true,
        template: published,
        versions: [published, ...history].map((e: any) => ({
          version: Number(e.version || 0),
          updatedAt: typeof e.updatedAt === 'string' ? e.updatedAt : '',
          updatedBy: typeof e.updatedBy === 'string' ? e.updatedBy : '',
        })),
        timestamp: Date.now(),
      });
    } catch (err) {
      console.error('Error saving document-form template:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu wzorca dokumentu.' });
    }
  });

  // Enclosure sizes
  app.get('/api/obudowa-variants', deps.requireApiAuth, (_req, res) => {
    try {
      const { obudowaVariantsFile } = resolveLegacyPaths();
      const variants = readOrSeedJson<any[]>(obudowaVariantsFile, []);
      return res.json({ success: true, variants: Array.isArray(variants) ? variants : [], timestamp: Date.now() });
    } catch (err) {
      console.error('Error reading shared enclosure sizes:', err);
      return res.status(500).json({ success: false, error: 'Błąd odczytu katalogu rozmiarów obudów' });
    }
  });

  app.post('/api/obudowa-variants', deps.requireApiAuth, deps.requireItemPermission('OBUDOWA'), (req, res) => {
    try {
      const { obudowaVariantsFile } = resolveLegacyPaths();
      if (Array.isArray(req.body?.variants)) {
        const variants = req.body.variants;
        const ids = new Set<string>();
        for (const variant of variants) {
          if (
            !variant ||
            typeof variant.id !== 'string' ||
            !variant.id.trim() ||
            !['BEK', 'NZ'].includes(variant.type) ||
            typeof variant.name !== 'string' ||
            !variant.name.trim() ||
            !Number.isFinite(Number(variant.width)) ||
            Number(variant.width) <= 0 ||
            !Number.isFinite(Number(variant.depth)) ||
            Number(variant.depth) <= 0 ||
            !Number.isFinite(Number(variant.height)) ||
            Number(variant.height) <= 0
          ) {
            return res.status(400).json({ success: false, error: 'Nieprawidłowe dane wariantów obudów.' });
          }
          if (ids.has(variant.id)) return res.status(400).json({ success: false, error: 'Identyfikatory wariantów obudów muszą być unikalne.' });
          ids.add(variant.id);
        }
        writeJsonAtomically(obudowaVariantsFile, variants);
        return res.json({ success: true, variants, timestamp: Date.now() });
      }
      const incoming = req.body?.variant;
      const type = incoming?.type;
      const name = typeof incoming?.name === 'string' ? incoming.name.trim() : '';
      const width = Number(incoming?.width);
      const depth = Number(incoming?.depth);
      const height = Number(incoming?.height);
      if (
        !incoming ||
        (type !== 'BEK' && type !== 'NZ') ||
        !name ||
        !Number.isFinite(width) ||
        width <= 0 ||
        !Number.isFinite(depth) ||
        depth <= 0 ||
        !Number.isFinite(height) ||
        height <= 0
      ) {
        return res.status(400).json({ success: false, error: 'Nieprawidłowe dane niestandardowego rozmiaru obudowy' });
      }
      const variants = readOrSeedJson<any[]>(obudowaVariantsFile, []);
      const normalized = {
        ...incoming,
        id: String(incoming.id || `custom_${type.toLowerCase()}_${Date.now()}`),
        type,
        name,
        width,
        depth,
        height,
        isCustom: true,
      };
      const index = variants.findIndex((v: any) => v.type === type && String(v.name).toLocaleLowerCase() === name.toLocaleLowerCase());
      if (index >= 0) variants[index] = normalized;
      else variants.push(normalized);
      writeJsonAtomically(obudowaVariantsFile, variants);
      return res.json({ success: true, variants, timestamp: Date.now() });
    } catch (err) {
      console.error('Error saving shared enclosure size:', err);
      return res.status(500).json({ success: false, error: 'Błąd zapisu katalogu rozmiarów obudów' });
    }
  });

  app.post('/api/reset-data', deps.requireApiAuth, deps.requireCapability('canResetDemo'), async (req: AuthenticatedRequest, res) => {
    try {
      const { doorsFile } = resolveLegacyPaths();
      writeJsonAtomically(doorsFile, INITIAL_DOOR_ORDERS);
      await auditLegacyMutation(req, 'DEMO_DATA_RESET', 'system', 'legacy_2x');
      return res.json({ success: true, orders: [], doorOrders: INITIAL_DOOR_ORDERS });
    } catch (err) {
      console.error('Error resetting demo data:', err);
      return res.status(500).json({ success: false, error: 'Błąd resetowania danych' });
    }
  });
}
