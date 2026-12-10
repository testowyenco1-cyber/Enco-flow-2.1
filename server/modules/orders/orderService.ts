import fs from 'fs';
import path from 'path';
import {
  SN_MODELS_BY_PRODUCER,
  normalizeItemDetails,
  normalizeItemType,
  validateItemForReady,
} from '../../../shared/domain/itemRegistry.ts';
import {
  createNewStationForOrder,
  synchronizeOrderStationsAndItems,
} from '../../../shared/domain/stationProjection.ts';
import {
  canEditItemType,
  type UserRoleProfile,
} from '../../../shared/rbac/permissions.ts';
import type { AuthUser } from '../../../shared/types/auth.ts';
import type {
  AttachmentRecord,
  OrderItemRecord,
  OrderRecord,
  OrderStationRecord,
  StationSectionsAN,
} from '../../../shared/types/station.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import type { DataRootPaths } from '../../storage/dataRoot.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { ensureOrderFoldersByOrderId, safeOrderFolderSegment } from '../files/fileStorage.ts';

export class OrderServiceError extends Error {
  readonly statusCode: number;
  readonly payload: Record<string, unknown>;

  constructor(statusCode: number, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.name = 'OrderServiceError';
    this.statusCode = statusCode;
    this.payload = payload;
  }
}

interface OrderRow {
  id: string;
  order_number: string;
  customer_id: string;
  contact_id: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  client: string;
  project_name: string;
  station_size: string;
  departure_date: string;
  original_departure_date: string;
  general_notes: string;
  additional_info: string;
  status: OrderRecord['status'];
  version: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

interface OrderStationRow {
  id: string;
  order_id: string;
  position_index: number;
  station_code: string;
  station_name: string;
  station_type: string;
  station_size: string;
  sections_an: unknown;
  created_at: string;
  updated_at: string;
}

interface OrderItemRow {
  id: string;
  order_id: string;
  station_id: string;
  item_type: string;
  name: string;
  short_name: string;
  status: OrderItemRecord['status'];
  order_date: string;
  planned_date: string;
  completed_date: string;
  notes: string;
  details: unknown;
  position_index: number;
  created_at: string;
  updated_at: string;
}

interface OrderAttachmentRow {
  id: string;
  order_id: string;
  station_id: string | null;
  item_id: string | null;
  folder_key: string;
  file_name: string;
  file_type: string;
  size_bytes: string | number;
  size_formatted: string;
  disk_relative_path: string;
  sha256: string;
  uploaded_by: string;
  created_at: string;
}

function parseJsonObject<T = Record<string, unknown>>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' ? parsed : fallback) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === 'object') return raw as T;
  return fallback;
}

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  const parsed = new Date(String(val));
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function mapAttachmentRow(row: OrderAttachmentRow): AttachmentRecord {
  const createdIso = toIsoString(row.created_at);
  return {
    id: row.id,
    orderId: row.order_id,
    stationId: row.station_id,
    itemId: row.item_id,
    name: row.file_name,
    size: row.size_formatted || '0 B',
    sizeBytes: Number(row.size_bytes || 0),
    uploadedAt: createdIso.split('T')[0],
    fileType: row.file_type || '',
    url: `/api/files/download?id=${encodeURIComponent(row.id)}`,
    folderCategory: row.folder_key || '01_Dokumentacja_Glowna',
    folderPath: `${safeOrderFolderSegment(row.order_id)}/${row.folder_key || '01_Dokumentacja_Glowna'}`,
    diskPath: row.disk_relative_path,
    sha256: row.sha256 || '',
    uploadedBy: row.uploaded_by || '',
  };
}

export async function readSnCatalogModels(
  db: SqlClient,
  paths: DataRootPaths | null,
): Promise<Record<string, string[]>> {
  const stored = await db.query<{ value: { modelsByProducer?: Record<string, string[]> } | string }>(
    'SELECT value FROM app_configurations WHERE config_key = $1 LIMIT 1',
    ['catalog.sn'],
  );
  const configValue = stored.rows[0]?.value;
  const parsed = typeof configValue === 'string'
    ? JSON.parse(configValue) as { modelsByProducer?: Record<string, string[]> }
    : configValue;

  if (parsed?.modelsByProducer && typeof parsed.modelsByProducer === 'object') {
    return parsed.modelsByProducer;
  }

  // Pre-import fallback: keep existing 2.x catalogue effective until the
  // first catalogue API read initializes the PostgreSQL configuration row.
  if (paths) {
    const catalogPath = path.join(paths.dataRoot, 'legacy_2x', 'sn_catalog.json');
    if (fs.existsSync(catalogPath)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as {
          modelsByProducer?: Record<string, string[]>;
        };
        if (legacy?.modelsByProducer && typeof legacy.modelsByProducer === 'object') {
          return legacy.modelsByProducer;
        }
      } catch {
        // Ignore an invalid legacy snapshot and use the built-in catalogue.
      }
    }
  }
  return SN_MODELS_BY_PRODUCER;
}

async function hydrateOrders(
  db: SqlClient,
  orderRows: OrderRow[],
): Promise<OrderRecord[]> {
  if (orderRows.length === 0) return [];

  const orderIds = orderRows.map((o) => o.id);
  const placeholders = orderIds.map((_, idx) => `$${idx + 1}`).join(', ');

  const [stationRes, itemRes, attRes] = await Promise.all([
    db.query<OrderStationRow>(
      `SELECT id, order_id, position_index, station_code, station_name, station_type, station_size,
              sections_an, created_at::text AS created_at, updated_at::text AS updated_at
       FROM order_stations
       WHERE order_id IN (${placeholders})
       ORDER BY position_index ASC, created_at ASC, id ASC`,
      orderIds,
    ),
    db.query<OrderItemRow>(
      `SELECT id, order_id, station_id, item_type, name, short_name, status,
              order_date, planned_date, completed_date, notes, details, position_index,
              created_at::text AS created_at, updated_at::text AS updated_at
       FROM order_items
       WHERE order_id IN (${placeholders})
       ORDER BY position_index ASC, created_at ASC, id ASC`,
      orderIds,
    ),
    db.query<OrderAttachmentRow>(
      `SELECT id, order_id, station_id, item_id, folder_key, file_name, file_type,
              size_bytes, size_formatted, disk_relative_path, sha256, uploaded_by,
              created_at::text AS created_at
       FROM order_attachments
       WHERE order_id IN (${placeholders})
       ORDER BY created_at ASC, id ASC`,
      orderIds,
    ),
  ]);

  const itemAttachmentsMap = new Map<string, AttachmentRecord[]>();
  const orderAttachmentsMap = new Map<string, AttachmentRecord[]>();

  for (const row of attRes.rows) {
    const mapped = mapAttachmentRow(row);
    if (row.item_id) {
      const list = itemAttachmentsMap.get(row.item_id) ?? [];
      list.push(mapped);
      itemAttachmentsMap.set(row.item_id, list);
    } else {
      const list = orderAttachmentsMap.get(row.order_id) ?? [];
      list.push(mapped);
      orderAttachmentsMap.set(row.order_id, list);
    }
  }

  const itemsByStationMap = new Map<string, OrderItemRecord[]>();
  for (const row of itemRes.rows) {
    const list = itemsByStationMap.get(row.station_id) ?? [];
    list.push({
      id: row.id,
      orderId: row.order_id,
      stationId: row.station_id,
      type: normalizeItemType(row.item_type),
      name: row.name,
      shortName: row.short_name,
      status: row.status,
      orderDate: row.order_date || '',
      plannedDate: row.planned_date || '',
      completedDate: row.completed_date || '',
      notes: row.notes || '',
      details: normalizeItemDetails(row.item_type, parseJsonObject(row.details, {})),
      attachments: itemAttachmentsMap.get(row.id) ?? [],
      positionIndex: Number(row.position_index || 0),
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    });
    itemsByStationMap.set(row.station_id, list);
  }

  const stationsByOrderMap = new Map<string, OrderStationRecord[]>();
  for (const row of stationRes.rows) {
    const list = stationsByOrderMap.get(row.order_id) ?? [];
    const stationType = row.station_type === 'BEK' || row.station_type === 'NZ' ? row.station_type : '';
    list.push({
      id: row.id,
      orderId: row.order_id,
      positionIndex: Number(row.position_index || 0),
      stationCode: row.station_code || `ST-${list.length + 1}`,
      stationName: row.station_name || '',
      stationType,
      stationSize: row.station_size || '',
      sectionsAN: parseJsonObject(row.sections_an, {} as StationSectionsAN),
      items: itemsByStationMap.get(row.id) ?? [],
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    });
    stationsByOrderMap.set(row.order_id, list);
  }

  return orderRows.map((row) => {
    const stations = stationsByOrderMap.get(row.id) ?? [];
    const draft: OrderRecord = {
      id: row.id,
      orderNumber: row.order_number,
      customerId: row.customer_id || '',
      contactId: row.contact_id || '',
      contactName: row.contact_name || '',
      contactEmail: row.contact_email || '',
      contactPhone: row.contact_phone || '',
      client: row.client || '',
      projectName: row.project_name || '',
      stationSize: row.station_size || '',
      departureDate: row.departure_date || '',
      originalDepartureDate: row.original_departure_date || '',
      generalNotes: row.general_notes || '',
      additionalInfo: row.additional_info || '',
      status: row.status,
      version: Number(row.version || 1),
      archivedAt: row.archived_at ? toIsoString(row.archived_at) : null,
      items: stations[0]?.items ?? [],
      stations,
      attachments: orderAttachmentsMap.get(row.id) ?? [],
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
    return synchronizeOrderStationsAndItems(draft);
  });
}

const ORDER_SELECT_COLUMNS = `
  id, order_number, customer_id, contact_id, contact_name, contact_email, contact_phone,
  client, project_name, station_size, departure_date, original_departure_date,
  general_notes, additional_info, status, version,
  archived_at::text AS archived_at, created_at::text AS created_at, updated_at::text AS updated_at
`;

export async function listOrders(db: SqlClient): Promise<OrderRecord[]> {
  const res = await db.query<OrderRow>(
    `SELECT ${ORDER_SELECT_COLUMNS}
     FROM orders
     ORDER BY CASE WHEN departure_date = '' THEN 1 ELSE 0 END ASC,
              departure_date ASC,
              created_at DESC`,
  );
  return hydrateOrders(db, res.rows);
}

export async function getOrderById(db: SqlClient, orderId: string): Promise<OrderRecord | null> {
  const res = await db.query<OrderRow>(
    `SELECT ${ORDER_SELECT_COLUMNS}
     FROM orders
     WHERE id = $1`,
    [orderId],
  );
  if (res.rows.length === 0) return null;
  const [hydrated] = await hydrateOrders(db, res.rows);
  return hydrated ?? null;
}

export async function findOrderSummaryByIdOrNumber(
  db: SqlClient,
  idOrNumber: { orderId?: string; orderNumber?: string },
): Promise<{ id: string; orderNumber: string; projectName: string; client: string } | null> {
  const orderId = String(idOrNumber.orderId || '').trim();
  if (orderId) {
    const res = await db.query<{ id: string; order_number: string; project_name: string; client: string }>(
      'SELECT id, order_number, project_name, client FROM orders WHERE id = $1 LIMIT 1',
      [orderId],
    );
    if (res.rows[0]) {
      return {
        id: res.rows[0].id,
        orderNumber: res.rows[0].order_number,
        projectName: res.rows[0].project_name,
        client: res.rows[0].client,
      };
    }
  }
  const orderNumber = String(idOrNumber.orderNumber || '').trim();
  if (orderNumber) {
    const res = await db.query<{ id: string; order_number: string; project_name: string; client: string }>(
      `SELECT id, order_number, project_name, client
       FROM orders
       WHERE UPPER(order_number) = UPPER($1)
       LIMIT 1`,
      [orderNumber],
    );
    if (res.rows[0]) {
      return {
        id: res.rows[0].id,
        orderNumber: res.rows[0].order_number,
        projectName: res.rows[0].project_name,
        client: res.rows[0].client,
      };
    }
  }
  return null;
}

function normalizeForComparison(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeForComparison);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce((acc: Record<string, unknown>, key) => {
        acc[key] = normalizeForComparison((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value ?? null;
}

function valuesChanged(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeForComparison(left)) !== JSON.stringify(normalizeForComparison(right));
}

export function mergeConcurrentValue(
  base: any,
  incoming: any,
  current: any,
  fieldPath: string,
  conflicts: string[],
): any {
  const equal = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
  if (equal(incoming, current)) return current;
  if (equal(incoming, base)) return current;
  if (equal(current, base)) return incoming;

  const isObject = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (isObject(base) && isObject(incoming) && isObject(current)) {
    const merged: Record<string, any> = { ...current };
    const keys = new Set([...Object.keys(base), ...Object.keys(incoming), ...Object.keys(current)]);
    for (const key of keys) {
      if (key === 'updatedAt' || key === 'version' || key === 'sectionsAN') continue;
      const hasBase = Object.prototype.hasOwnProperty.call(base, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incoming, key);
      const hasCurrent = Object.prototype.hasOwnProperty.call(current, key);
      const nextPath = fieldPath ? `${fieldPath}.${key}` : key;
      if (hasBase && !hasIncoming && !hasCurrent) continue;
      if (hasBase && !hasIncoming) {
        if (equal(current[key], base[key])) delete merged[key];
        else conflicts.push(nextPath);
      } else if (!hasBase && hasIncoming) {
        if (!hasCurrent || equal(current[key], incoming[key])) merged[key] = incoming[key];
        else conflicts.push(nextPath);
      } else if (hasBase && hasIncoming && hasCurrent) {
        merged[key] = mergeConcurrentValue(base[key], incoming[key], current[key], nextPath, conflicts);
      } else if (hasBase && hasIncoming && !hasCurrent && !equal(base[key], incoming[key])) {
        conflicts.push(nextPath);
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
      const b = baseMap.get(id);
      const n = incomingMap.get(id);
      const cur = currentMap.get(id);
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

function checkItemListPermissions(
  previousItems: OrderItemRecord[],
  incomingItems: OrderItemRecord[],
  profile: UserRoleProfile,
): string | null {
  const previousById = new Map(previousItems.map((item) => [String(item.id), item]));
  const incomingById = new Map(incomingItems.map((item) => [String(item.id), item]));

  for (const item of previousItems) {
    if (!incomingById.has(String(item.id)) && !canEditItemType(profile, String(item.type || ''))) {
      return `Nie masz uprawnień do usuwania elementu: ${item.name || item.type}.`;
    }
  }
  for (const item of incomingItems) {
    const previous = previousById.get(String(item.id));
    if (previous && normalizeItemType(item.type) === 'DATA_WYJAZDU' && profile.canEditDepartureDate) {
      const keys = new Set([...Object.keys(previous), ...Object.keys(item)]);
      const changedOutsideDates = [...keys].some(
        (key) => !['plannedDate', 'completedDate', 'updatedAt'].includes(key) && valuesChanged((previous as any)[key], (item as any)[key]),
      );
      if (!changedOutsideDates) continue;
    }
    if (!previous || valuesChanged(previous, item)) {
      if (
        !canEditItemType(profile, String(item.type || '')) ||
        (previous && !canEditItemType(profile, String(previous.type || '')))
      ) {
        return `Nie masz uprawnień do dodawania lub edycji elementu: ${item.name || item.type}.`;
      }
    }
  }
  return null;
}

export function orderUpdatePermissionError(
  existing: OrderRecord,
  incoming: OrderRecord,
  profile: UserRoleProfile,
): string | null {
  const metadataFields: Array<keyof OrderRecord> = [
    'customerId',
    'contactId',
    'contactName',
    'contactEmail',
    'contactPhone',
    'orderNumber',
    'client',
    'projectName',
    'stationSize',
    'originalDepartureDate',
  ];
  for (const key of metadataFields) {
    if (valuesChanged(existing[key], incoming[key]) && !profile.canEditOrderMetadata) {
      return 'Nie masz uprawnień do zmiany podstawowych danych zlecenia.';
    }
  }
  if (valuesChanged(existing.departureDate, incoming.departureDate) && !profile.canEditDepartureDate) {
    return 'Nie masz uprawnień do zmiany terminu wyjazdu.';
  }
  if (valuesChanged(existing.generalNotes, incoming.generalNotes) && !profile.canEditGeneralNotes) {
    return 'Nie masz uprawnień do zmiany uwag ogólnych.';
  }
  if (valuesChanged(existing.additionalInfo, incoming.additionalInfo) && !profile.canEditAdditionalInfo) {
    return 'Nie masz uprawnień do zmiany informacji dodatkowych.';
  }
  if (valuesChanged(existing.archivedAt, incoming.archivedAt) && !profile.canDeleteOrders) {
    return 'Nie masz uprawnień do archiwizowania lub przywracania zleceń.';
  }
  if (valuesChanged(existing.attachments, incoming.attachments) && !profile.canEditOrderMetadata) {
    return 'Nie masz uprawnień do zmiany załączników głównych zlecenia.';
  }

  const prevStations = existing.stations ?? [];
  const nextStations = incoming.stations ?? [];
  const prevStationById = new Map(prevStations.map((st) => [st.id, st]));
  const nextStationById = new Map(nextStations.map((st) => [st.id, st]));

  for (const prevSt of prevStations) {
    if (!nextStationById.has(prevSt.id) && !profile.canEditOrderMetadata) {
      return 'Nie masz uprawnień do usuwania stacji ze zlecenia.';
    }
  }
  for (const nextSt of nextStations) {
    const prevSt = prevStationById.get(nextSt.id);
    if (!prevSt) {
      if (!profile.canEditOrderMetadata) {
        return 'Nie masz uprawnień do dodawania kolejnych stacji do zlecenia.';
      }
      const newStationPermErr = checkItemListPermissions([], nextSt.items || [], profile);
      if (newStationPermErr) return newStationPermErr;
      continue;
    }

    const stationMetaKeys: Array<keyof OrderStationRecord> = [
      'stationCode',
      'stationName',
      'stationType',
      'stationSize',
      'positionIndex',
    ];
    for (const key of stationMetaKeys) {
      if (valuesChanged(prevSt[key], nextSt[key]) && !profile.canEditOrderMetadata) {
        return `Nie masz uprawnień do zmiany parametrów stacji (${nextSt.stationCode}).`;
      }
    }

    const itemsPermErr = checkItemListPermissions(prevSt.items || [], nextSt.items || [], profile);
    if (itemsPermErr) return itemsPermErr;
  }

  const handledFields = new Set([
    'id',
    'createdAt',
    'updatedAt',
    'version',
    'status',
    'items',
    'stations',
    'attachments',
    'customerId',
    'contactId',
    'contactName',
    'contactEmail',
    'contactPhone',
    'orderNumber',
    'client',
    'projectName',
    'stationSize',
    'originalDepartureDate',
    'departureDate',
    'generalNotes',
    'additionalInfo',
    'archivedAt',
  ]);
  const allKeys = new Set([...Object.keys(existing || {}), ...Object.keys(incoming || {})]);
  for (const key of allKeys) {
    if (
      !handledFields.has(key) &&
      valuesChanged((existing as any)[key], (incoming as any)[key]) &&
      !profile.canEditOrderMetadata
    ) {
      return 'Nie masz uprawnień do zmiany pozostałych danych zlecenia.';
    }
  }

  if (
    valuesChanged(existing.status, incoming.status) &&
    !valuesChanged(existing.stations, incoming.stations) &&
    !profile.canEditOrderMetadata
  ) {
    return 'Status zlecenia musi wynikać ze zmiany dozwolonych elementów.';
  }

  return null;
}

export function validateOrderReadyTransition(
  existing: OrderRecord | null,
  candidate: OrderRecord,
  modelsByProducer: Record<string, string[]>,
): void {
  const existingItemMap = new Map<string, OrderItemRecord>();
  if (existing) {
    for (const st of existing.stations ?? []) {
      for (const item of st.items ?? []) {
        existingItemMap.set(item.id, item);
      }
    }
  }

  const allItems = (candidate.stations ?? []).flatMap((st) => st.items ?? []);
  for (const item of allItems) {
    if (item.status !== 'READY') continue;
    const prev = existingItemMap.get(item.id);
    const shouldValidate =
      !prev ||
      prev.status !== 'READY' ||
      valuesChanged(prev.details, item.details);
    if (!shouldValidate) continue;

    const validation = validateItemForReady(item, modelsByProducer);
    if (!validation.valid) {
      throw new OrderServiceError(
        400,
        validation.error || `Element „${item.name}” nie spełnia wymagań statusu READY.`,
        {
          itemId: item.id,
          itemType: item.type,
          missingFields: validation.missingFields,
          invalidNumberFields: validation.invalidNumberFields,
        },
      );
    }
  }
}

/**
 * Ensures callers modifying legacy `order.items` without updating `order.stations`
 * automatically propagate those item updates onto `stations[0]` before full sync.
 */
export function alignIncomingStationsAndItems(
  rawIncoming: any,
  existing?: OrderRecord | null,
): OrderRecord {
  const draft = { ...rawIncoming } as OrderRecord;
  if (
    existing &&
    Array.isArray(rawIncoming?.items) &&
    Array.isArray(rawIncoming?.stations) &&
    rawIncoming.stations.length > 0 &&
    existing.stations &&
    existing.stations.length > 0 &&
    !valuesChanged(rawIncoming.stations[0]?.items, existing.stations[0]?.items) &&
    valuesChanged(rawIncoming.items, existing.items)
  ) {
    draft.stations = rawIncoming.stations.map((st: any, idx: number) =>
      idx === 0 ? { ...st, items: rawIncoming.items } : st,
    );
  }
  return synchronizeOrderStationsAndItems(draft);
}

async function upsertOrderInTx(
  tx: SqlClient,
  order: OrderRecord,
  actorUserId: string | null,
): Promise<number> {
  const duplicateCheck = await tx.query<{ id: string }>(
    'SELECT id FROM orders WHERE UPPER(order_number) = UPPER($1) AND id <> $2 LIMIT 1',
    [order.orderNumber, order.id],
  );
  if (duplicateCheck.rows.length > 0) {
    throw new OrderServiceError(409, `Numer zlecenia „${order.orderNumber}” jest już przypisany do innego zlecenia.`);
  }

  const orderRes = await tx.query<{ version: number }>(
    `INSERT INTO orders (
       id, order_number, customer_id, contact_id, contact_name, contact_email, contact_phone,
       client, project_name, station_size, departure_date, original_departure_date,
       general_notes, additional_info, status, version, archived_at,
       created_by_user_id, updated_by_user_id, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12,
       $13, $14, $15, $16, $17,
       $18, $18, $19::timestamptz, $20::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       order_number = EXCLUDED.order_number,
       customer_id = EXCLUDED.customer_id,
       contact_id = EXCLUDED.contact_id,
       contact_name = EXCLUDED.contact_name,
       contact_email = EXCLUDED.contact_email,
       contact_phone = EXCLUDED.contact_phone,
       client = EXCLUDED.client,
       project_name = EXCLUDED.project_name,
       station_size = EXCLUDED.station_size,
       departure_date = EXCLUDED.departure_date,
       original_departure_date = EXCLUDED.original_departure_date,
       general_notes = EXCLUDED.general_notes,
       additional_info = EXCLUDED.additional_info,
       status = EXCLUDED.status,
       version = orders.version + 1,
       archived_at = EXCLUDED.archived_at,
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = EXCLUDED.updated_at
     RETURNING version`,
    [
      order.id,
      order.orderNumber,
      order.customerId || '',
      order.contactId || '',
      order.contactName || '',
      order.contactEmail || '',
      order.contactPhone || '',
      order.client || '',
      order.projectName || '',
      order.stationSize || '',
      order.departureDate || '',
      order.originalDepartureDate || '',
      order.generalNotes || '',
      order.additionalInfo || '',
      order.status,
      Math.max(1, Number(order.version || 1)),
      order.archivedAt || null,
      actorUserId,
      toIsoString(order.createdAt),
      toIsoString(order.updatedAt),
    ],
  );

  const nextVersion = Number(orderRes.rows[0]?.version || 1);
  const stations = order.stations ?? [];
  const keepStationIds = new Set(stations.map((st) => st.id));
  const keepItemIds = new Set(stations.flatMap((st) => (st.items ?? []).map((it) => it.id)));

  // Delete removed items first, then removed stations (preserves FK links on kept records!)
  const existingItemIdsRes = await tx.query<{ id: string }>(
    'SELECT id FROM order_items WHERE order_id = $1',
    [order.id],
  );
  for (const row of existingItemIdsRes.rows) {
    if (!keepItemIds.has(row.id)) {
      await tx.query('DELETE FROM order_items WHERE id = $1 AND order_id = $2', [row.id, order.id]);
    }
  }

  const existingStationIdsRes = await tx.query<{ id: string }>(
    'SELECT id FROM order_stations WHERE order_id = $1',
    [order.id],
  );
  for (const row of existingStationIdsRes.rows) {
    if (!keepStationIds.has(row.id)) {
      await tx.query('DELETE FROM order_stations WHERE id = $1 AND order_id = $2', [row.id, order.id]);
    }
  }

  for (let stIdx = 0; stIdx < stations.length; stIdx++) {
    const station = stations[stIdx];
    await tx.query(
      `INSERT INTO order_stations (
         id, order_id, position_index, station_code, station_name, station_type, station_size,
         sections_an, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::timestamptz, $10::timestamptz)
       ON CONFLICT (id) DO UPDATE SET
         position_index = EXCLUDED.position_index,
         station_code = EXCLUDED.station_code,
         station_name = EXCLUDED.station_name,
         station_type = EXCLUDED.station_type,
         station_size = EXCLUDED.station_size,
         sections_an = EXCLUDED.sections_an,
         updated_at = EXCLUDED.updated_at`,
      [
        station.id,
        order.id,
        typeof station.positionIndex === 'number' ? station.positionIndex : stIdx,
        station.stationCode || `ST-${stIdx + 1}`,
        station.stationName || '',
        station.stationType || '',
        station.stationSize || '',
        JSON.stringify(station.sectionsAN || {}),
        toIsoString(station.createdAt),
        toIsoString(station.updatedAt),
      ],
    );

    const stItems = station.items ?? [];
    for (let itIdx = 0; itIdx < stItems.length; itIdx++) {
      const item = stItems[itIdx];
      await tx.query(
        `INSERT INTO order_items (
           id, order_id, station_id, item_type, name, short_name, status,
           order_date, planned_date, completed_date, notes, details, position_index,
           created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11, $12::jsonb, $13,
           $14::timestamptz, $15::timestamptz
         )
         ON CONFLICT (id) DO UPDATE SET
           station_id = EXCLUDED.station_id,
           item_type = EXCLUDED.item_type,
           name = EXCLUDED.name,
           short_name = EXCLUDED.short_name,
           status = EXCLUDED.status,
           order_date = EXCLUDED.order_date,
           planned_date = EXCLUDED.planned_date,
           completed_date = EXCLUDED.completed_date,
           notes = EXCLUDED.notes,
           details = EXCLUDED.details,
           position_index = EXCLUDED.position_index,
           updated_at = EXCLUDED.updated_at`,
        [
          item.id,
          order.id,
          station.id,
          normalizeItemType(item.type),
          item.name,
          item.shortName,
          item.status,
          item.orderDate || '',
          item.plannedDate || '',
          item.completedDate || '',
          item.notes || '',
          JSON.stringify(item.details || {}),
          typeof item.positionIndex === 'number' ? item.positionIndex : itIdx,
          toIsoString(item.createdAt),
          toIsoString(item.updatedAt),
        ],
      );
    }
  }

  return nextVersion;
}

export async function importLegacyOrdersIfEmpty(
  db: SqlExecutor,
  legacyOrdersPath: string,
  paths: DataRootPaths | null,
): Promise<number> {
  const countRes = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM orders');
  if (Number(countRes.rows[0]?.count || 0) > 0) {
    return 0;
  }
  if (!fs.existsSync(legacyOrdersPath)) {
    return 0;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(legacyOrdersPath, 'utf-8'));
  } catch {
    return 0;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return 0;
  }

  const demoOrderIds = new Set(['ord_zl1', 'ord_zl2', 'ord_zl3', 'ord_zl4', 'ord_zl5', 'ord_zl6']);
  const candidates = parsed.filter(
    (entry: any) =>
      entry &&
      typeof entry.id === 'string' &&
      !demoOrderIds.has(entry.id) &&
      !/^ZL[1-6]$/.test(String(entry.orderNumber || '').trim()),
  );
  if (candidates.length === 0) return 0;

  return db.transaction(async (tx) => {
    const again = await tx.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM orders');
    if (Number(again.rows[0]?.count || 0) > 0) return 0;

    let imported = 0;
    for (const raw of candidates) {
      const normalized = synchronizeOrderStationsAndItems(raw as OrderRecord);
      await upsertOrderInTx(tx, normalized, null);
      if (paths) {
        ensureOrderFoldersByOrderId(paths, normalized.id, normalized.orderNumber, normalized.projectName);
      }
      imported += 1;
    }
    return imported;
  });
}

export async function saveOrdersBatch(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  orders: any[];
  merge: boolean;
  deletedIds: string[];
  baseOrders: any[];
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord[]> {
  const { db, paths, orders, merge, deletedIds, baseOrders, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  const modelsByProducer = await readSnCatalogModels(db, paths);

  if (deletedIds.length > 0 && !profile.canDeleteOrders) {
    throw new OrderServiceError(403, 'Twoje konto nie ma uprawnień do usuwania zleceń.');
  }

  const bases = new Map<string, any>(
    (Array.isArray(baseOrders) ? baseOrders : [])
      .filter((entry: any) => entry && typeof entry.id === 'string')
      .map((entry: any) => [String(entry.id), entry]),
  );

  const upsertedIds: string[] = [];

  await db.transaction(async (tx) => {
    const existingList = await listOrders(tx);
    const existingById = new Map(existingList.map((ord) => [ord.id, ord]));

    for (const rawIncoming of orders) {
      if (!rawIncoming || typeof rawIncoming.id !== 'string' || !rawIncoming.id.trim()) {
        throw new OrderServiceError(400, 'Każde zlecenie musi mieć identyfikator.');
      }
      const id = String(rawIncoming.id).trim();
      const existing = existingById.get(id) ?? null;

      if (!existing) {
        if (!profile.canCreateOrders) {
          throw new OrderServiceError(403, 'Twoje konto nie ma uprawnień do tworzenia zleceń.');
        }
        const candidate = synchronizeOrderStationsAndItems(rawIncoming as OrderRecord);
        if (!String(candidate.orderNumber || '').trim()) {
          throw new OrderServiceError(400, 'Numer zlecenia ZL jest wymagany.');
        }
        validateOrderReadyTransition(null, candidate, modelsByProducer);
        await upsertOrderInTx(tx, candidate, actor.id);
        if (paths) {
          ensureOrderFoldersByOrderId(paths, candidate.id, candidate.orderNumber, candidate.projectName);
        }
        upsertedIds.push(candidate.id);
        continue;
      }

      const rawBase = bases.get(id);
      let candidateRaw = rawIncoming;
      if (rawBase) {
        const normalizedBase = synchronizeOrderStationsAndItems(rawBase as OrderRecord);
        const alignedIncoming = alignIncomingStationsAndItems(rawIncoming, normalizedBase);
        const conflicts: string[] = [];
        candidateRaw = mergeConcurrentValue(normalizedBase, alignedIncoming, existing, '', conflicts);
        if (conflicts.length > 0) {
          throw new OrderServiceError(
            409,
            'Inny użytkownik zmienił te same pola. Odśwież zlecenie i przenieś swoje zmiany ponownie.',
            {
              conflict: true,
              orderId: id,
              fields: conflicts,
            },
          );
        }
      }

      const candidate = alignIncomingStationsAndItems(
        {
          ...candidateRaw,
          updatedAt: new Date().toISOString(),
        },
        existing,
      );

      const permError = orderUpdatePermissionError(existing, candidate, profile);
      if (permError) {
        throw new OrderServiceError(403, permError);
      }

      validateOrderReadyTransition(existing, candidate, modelsByProducer);
      await upsertOrderInTx(tx, candidate, actor.id);
      if (paths) {
        ensureOrderFoldersByOrderId(paths, candidate.id, candidate.orderNumber, candidate.projectName);
      }
      upsertedIds.push(candidate.id);
    }

    if (merge && deletedIds.length > 0) {
      for (const delId of deletedIds) {
        await tx.query('DELETE FROM orders WHERE id = $1', [String(delId)]);
      }
    }

    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDERS_SAVED',
      entityType: 'order',
      entityId: upsertedIds[0] ?? deletedIds[0] ?? null,
      metadata: {
        upsertedCount: upsertedIds.length,
        deletedCount: merge ? deletedIds.length : 0,
      },
      ipAddress,
    });
  });

  return listOrders(db);
}

export async function createSingleOrder(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  order: any;
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord> {
  const { db, paths, order, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  if (!profile.canCreateOrders) {
    throw new OrderServiceError(403, 'Twoje konto nie ma uprawnień do tworzenia zleceń.');
  }
  const modelsByProducer = await readSnCatalogModels(db, paths);

  const now = new Date().toISOString();
  const rawOrder = {
    ...(order || {}),
    id: String(order?.id || `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).trim(),
    createdAt: order?.createdAt || now,
    updatedAt: now,
  };
  const candidate = synchronizeOrderStationsAndItems(rawOrder as OrderRecord);
  if (!String(candidate.orderNumber || '').trim()) {
    throw new OrderServiceError(400, 'Numer zlecenia ZL jest wymagany.');
  }
  validateOrderReadyTransition(null, candidate, modelsByProducer);

  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, candidate.id);
    if (existing) {
      throw new OrderServiceError(409, `Zlecenie o identyfikatorze ${candidate.id} już istnieje.`);
    }
    await upsertOrderInTx(tx, candidate, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_CREATED',
      entityType: 'order',
      entityId: candidate.id,
      metadata: {
        orderNumber: candidate.orderNumber,
        projectName: candidate.projectName,
        stationsCount: candidate.stations?.length || 1,
      },
      ipAddress,
    });
  });

  if (paths) {
    ensureOrderFoldersByOrderId(paths, candidate.id, candidate.orderNumber, candidate.projectName);
  }
  return (await getOrderById(db, candidate.id))!;
}

export async function patchSingleOrder(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  orderId: string;
  patch: any;
  expectedVersion?: number;
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord> {
  const { db, paths, orderId, patch, expectedVersion, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  const modelsByProducer = await readSnCatalogModels(db, paths);

  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, orderId);
    if (!existing) {
      throw new OrderServiceError(404, 'Nie znaleziono zlecenia.');
    }
    if (expectedVersion !== undefined && Number(existing.version || 1) !== Number(expectedVersion)) {
      throw new OrderServiceError(
        409,
        'Zlecenie zostało zmodyfikowane przez innego użytkownika. Odśwież dane i spróbuj ponownie.',
        { conflict: true, orderId, currentVersion: existing.version },
      );
    }

    const mergedRaw = {
      ...existing,
      ...(patch || {}),
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    const candidate = alignIncomingStationsAndItems(mergedRaw, existing);
    const permError = orderUpdatePermissionError(existing, candidate, profile);
    if (permError) {
      throw new OrderServiceError(403, permError);
    }
    validateOrderReadyTransition(existing, candidate, modelsByProducer);
    await upsertOrderInTx(tx, candidate, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_UPDATED',
      entityType: 'order',
      entityId: orderId,
      metadata: { orderNumber: candidate.orderNumber, stationsCount: candidate.stations?.length || 1 },
      ipAddress,
    });
  });

  if (paths) {
    const saved = await getOrderById(db, orderId);
    if (saved) ensureOrderFoldersByOrderId(paths, saved.id, saved.orderNumber, saved.projectName);
    return saved!;
  }
  return (await getOrderById(db, orderId))!;
}

export async function addStationToOrder(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  orderId: string;
  stationInput: {
    stationCode?: string;
    stationName?: string;
    stationType?: 'BEK' | 'NZ' | '';
    stationSize?: string;
  };
  actor: AuthUser;
  ipAddress: string;
}): Promise<{ order: OrderRecord; station: OrderStationRecord }> {
  const { db, orderId, stationInput, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  if (!profile.canEditOrderMetadata) {
    throw new OrderServiceError(403, 'Twoje konto nie ma uprawnień do dodawania stacji do zlecenia.');
  }

  let createdStationId = '';
  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, orderId);
    if (!existing) {
      throw new OrderServiceError(404, 'Nie znaleziono zlecenia.');
    }
    const existingStations = existing.stations ?? [];
    const newStation = createNewStationForOrder(existing, {
      positionIndex: existingStations.length,
      stationCode: stationInput.stationCode,
      stationName: stationInput.stationName,
      stationType: stationInput.stationType,
      stationSize: stationInput.stationSize,
    });
    createdStationId = newStation.id;
    const nextOrder = synchronizeOrderStationsAndItems({
      ...existing,
      stations: [...existingStations, newStation],
      updatedAt: new Date().toISOString(),
    });
    await upsertOrderInTx(tx, nextOrder, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_STATION_ADDED',
      entityType: 'order_station',
      entityId: newStation.id,
      metadata: { orderId, stationCode: newStation.stationCode, stationSize: newStation.stationSize },
      ipAddress,
    });
  });

  const updated = (await getOrderById(db, orderId))!;
  const station = updated.stations?.find((st) => st.id === createdStationId) ?? updated.stations![0];
  return { order: updated, station };
}

export async function updateOrderStation(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  orderId: string;
  stationId: string;
  stationPatch: Partial<OrderStationRecord>;
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord> {
  const { db, paths, orderId, stationId, stationPatch, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  const modelsByProducer = await readSnCatalogModels(db, paths);

  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, orderId);
    if (!existing) {
      throw new OrderServiceError(404, 'Nie znaleziono zlecenia.');
    }
    const stations = existing.stations ?? [];
    const targetIdx = stations.findIndex((st) => st.id === stationId);
    if (targetIdx < 0) {
      throw new OrderServiceError(404, 'Nie znaleziono stacji w tym zleceniu.');
    }
    const nextStations = stations.map((st) =>
      st.id === stationId
        ? {
            ...st,
            ...stationPatch,
            id: st.id,
            orderId: existing.id,
            updatedAt: new Date().toISOString(),
          }
        : st,
    );
    const candidate = synchronizeOrderStationsAndItems({
      ...existing,
      stations: nextStations,
      updatedAt: new Date().toISOString(),
    });
    const permError = orderUpdatePermissionError(existing, candidate, profile);
    if (permError) {
      throw new OrderServiceError(403, permError);
    }
    validateOrderReadyTransition(existing, candidate, modelsByProducer);
    await upsertOrderInTx(tx, candidate, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_STATION_UPDATED',
      entityType: 'order_station',
      entityId: stationId,
      metadata: { orderId },
      ipAddress,
    });
  });

  return (await getOrderById(db, orderId))!;
}

export async function deleteOrderStation(params: {
  db: SqlExecutor;
  orderId: string;
  stationId: string;
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord> {
  const { db, orderId, stationId, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  if (!profile.canEditOrderMetadata) {
    throw new OrderServiceError(403, 'Twoje konto nie ma uprawnień do usuwania stacji ze zlecenia.');
  }

  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, orderId);
    if (!existing) {
      throw new OrderServiceError(404, 'Nie znaleziono zlecenia.');
    }
    const stations = existing.stations ?? [];
    if (!stations.some((st) => st.id === stationId)) {
      throw new OrderServiceError(404, 'Nie znaleziono stacji w tym zleceniu.');
    }
    if (stations.length <= 1) {
      throw new OrderServiceError(400, 'Nie można usunąć jedynej stacji w zleceniu.');
    }
    const remainingStations = stations
      .filter((st) => st.id !== stationId)
      .map((st, idx) => ({ ...st, positionIndex: idx }));
    const candidate = synchronizeOrderStationsAndItems({
      ...existing,
      stations: remainingStations,
      updatedAt: new Date().toISOString(),
    });
    await upsertOrderInTx(tx, candidate, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_STATION_DELETED',
      entityType: 'order_station',
      entityId: stationId,
      metadata: { orderId },
      ipAddress,
    });
  });

  return (await getOrderById(db, orderId))!;
}

export async function patchSingleOrderItem(params: {
  db: SqlExecutor;
  paths: DataRootPaths | null;
  orderId: string;
  itemId: string;
  itemPatch: Partial<OrderItemRecord>;
  actor: AuthUser;
  ipAddress: string;
}): Promise<OrderRecord> {
  const { db, paths, orderId, itemId, itemPatch, actor, ipAddress } = params;
  const profile = (await import('../../../shared/rbac/permissions.ts')).profileForAuthUser(actor);
  const modelsByProducer = await readSnCatalogModels(db, paths);

  await db.transaction(async (tx) => {
    const existing = await getOrderById(tx, orderId);
    if (!existing) {
      throw new OrderServiceError(404, 'Nie znaleziono zlecenia.');
    }
    let found = false;
    const nextStations = (existing.stations ?? []).map((st) => ({
      ...st,
      items: (st.items ?? []).map((item) => {
        if (item.id !== itemId) return item;
        found = true;
        return {
          ...item,
          ...itemPatch,
          id: item.id,
          orderId: existing.id,
          stationId: st.id,
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
    if (!found) {
      throw new OrderServiceError(404, 'Nie znaleziono elementu w zleceniu.');
    }

    const candidate = synchronizeOrderStationsAndItems({
      ...existing,
      stations: nextStations,
      updatedAt: new Date().toISOString(),
    });

    const permError = orderUpdatePermissionError(existing, candidate, profile);
    if (permError) {
      throw new OrderServiceError(403, permError);
    }
    validateOrderReadyTransition(existing, candidate, modelsByProducer);
    await upsertOrderInTx(tx, candidate, actor.id);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'ORDER_ITEM_UPDATED',
      entityType: 'order_item',
      entityId: itemId,
      metadata: { orderId, status: itemPatch.status },
      ipAddress,
    });
  });

  return (await getOrderById(db, orderId))!;
}
