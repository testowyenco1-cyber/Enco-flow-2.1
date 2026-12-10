import type { AuthUser } from '../../../shared/types/auth.ts';
import type { DoorOrder } from '../../../src/types/enco.ts';
import { INITIAL_DOOR_ORDERS } from '../../../src/data/mockDoorOrders.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export { INITIAL_DOOR_ORDERS };

export class DoorOrderServiceError extends Error {
  readonly statusCode: number;
  readonly payload: Record<string, unknown>;

  constructor(statusCode: number, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.name = 'DoorOrderServiceError';
    this.statusCode = statusCode;
    this.payload = payload;
  }
}

interface DoorOrderRow {
  id: string;
  position_index: number;
  payload: DoorOrder | string | Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeDoorOrder(value: unknown): DoorOrder {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim() || value.id.length > 128) {
    throw new DoorOrderServiceError(400, 'Każde zamówienie drzwi musi mieć prawidłowy identyfikator.');
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(value.id)) {
    throw new DoorOrderServiceError(400, 'Identyfikator zamówienia drzwi zawiera niedozwolone znaki.');
  }
  if (!Array.isArray(value.numeryZl) || !Array.isArray(value.history)) {
    throw new DoorOrderServiceError(400, 'Zamówienie drzwi musi zawierać listę numerów ZL i historię zmian.');
  }
  const serialized = JSON.stringify(value);
  if (!serialized || serialized.length > 1_000_000) {
    throw new DoorOrderServiceError(400, 'Dane zamówienia drzwi są nieprawidłowe lub zbyt duże.');
  }
  return JSON.parse(serialized) as DoorOrder;
}

function mapRow(row: DoorOrderRow): DoorOrder {
  if (typeof row.payload === 'string') {
    return JSON.parse(row.payload) as DoorOrder;
  }
  return row.payload as DoorOrder;
}

export async function listDoorOrders(db: SqlClient): Promise<DoorOrder[]> {
  const result = await db.query<DoorOrderRow>(
    'SELECT id, position_index, payload FROM door_orders ORDER BY position_index ASC, id ASC',
  );
  return result.rows.map(mapRow);
}

function equalJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeConcurrentValue(
  base: any,
  incoming: any,
  current: any,
  fieldPath: string,
  conflicts: string[],
): any {
  if (equalJson(incoming, base)) return current;
  if (equalJson(current, base)) return incoming;
  if (equalJson(incoming, current)) return current;

  const isObjectValue = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (isObjectValue(base) && isObjectValue(incoming) && isObjectValue(current)) {
    const merged: Record<string, any> = { ...current };
    const keys = new Set([...Object.keys(base), ...Object.keys(incoming), ...Object.keys(current)]);
    for (const key of keys) {
      const field = fieldPath ? `${fieldPath}.${key}` : key;
      const hasBase = Object.prototype.hasOwnProperty.call(base, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incoming, key);
      const hasCurrent = Object.prototype.hasOwnProperty.call(current, key);

      if (key === 'updatedAt' && hasIncoming) {
        merged[key] = incoming[key];
        continue;
      }
      if (hasBase && !hasIncoming) {
        if (!hasCurrent || equalJson(current[key], base[key])) delete merged[key];
        else conflicts.push(field);
      } else if (!hasBase && hasIncoming) {
        if (!hasCurrent) merged[key] = incoming[key];
        else if (!equalJson(current[key], incoming[key])) conflicts.push(field);
      } else if (hasBase && hasIncoming) {
        if (!hasCurrent) {
          if (!equalJson(incoming[key], base[key])) conflicts.push(field);
        } else {
          merged[key] = mergeConcurrentValue(base[key], incoming[key], current[key], field, conflicts);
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
      const previous = baseMap.get(id);
      const next = incomingMap.get(id);
      const latest = currentMap.get(id);
      const field = `${fieldPath}[${id}]`;
      if (previous && !next) {
        if (!latest || equalJson(latest, previous)) mergedMap.delete(id);
        else conflicts.push(field);
      } else if (!previous && next) {
        if (!latest) mergedMap.set(id, next);
        else if (!equalJson(latest, next)) conflicts.push(field);
      } else if (previous && next && latest) {
        mergedMap.set(id, mergeConcurrentValue(previous, next, latest, field, conflicts));
      } else if (previous && next && !latest && !equalJson(previous, next)) {
        conflicts.push(field);
      }
    }
    return Array.from(mergedMap.values());
  }

  conflicts.push(fieldPath || 'wartość');
  return current;
}

export interface SaveDoorOrdersInput {
  doorOrders: unknown[];
  merge: boolean;
  deletedIds: string[];
  baseDoorOrders: unknown[];
}

export async function saveDoorOrders(
  db: SqlExecutor,
  input: SaveDoorOrdersInput,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<DoorOrder[]> {
  const incoming = input.doorOrders.map(normalizeDoorOrder);
  const bases = new Map<string, DoorOrder>();
  for (const item of input.baseDoorOrders) {
    if (isRecord(item) && typeof item.id === 'string') {
      const base = normalizeDoorOrder(item);
      bases.set(base.id, base);
    }
  }

  const seen = new Set<string>();
  for (const item of incoming) {
    if (seen.has(item.id)) {
      throw new DoorOrderServiceError(400, `Zamówienie drzwi „${item.id}” występuje w żądaniu więcej niż raz.`);
    }
    seen.add(item.id);
  }

  return db.transaction(async (tx) => {
    const currentResult = await tx.query<DoorOrderRow>(
      'SELECT id, position_index, payload FROM door_orders ORDER BY position_index ASC, id ASC FOR UPDATE',
    );
    const currentOrders = currentResult.rows.map(mapRow);
    const currentById = new Map(currentOrders.map((order) => [order.id, order]));
    const mergedIncoming: DoorOrder[] = [];

    for (const candidate of incoming) {
      const current = currentById.get(candidate.id);
      if (!current) {
        mergedIncoming.push(candidate);
        continue;
      }
      const base = bases.get(candidate.id);
      if (!input.merge || !base) {
        mergedIncoming.push(candidate);
        continue;
      }

      const conflicts: string[] = [];
      const merged = mergeConcurrentValue(base, candidate, current, 'doorOrder', conflicts) as DoorOrder;
      if (conflicts.length > 0) {
        throw new DoorOrderServiceError(
          409,
          'Inny użytkownik zmienił te same pola w zamówieniu drzwi. Odśwież rekord i przenieś swoje zmiany ponownie.',
          { conflict: true, orderId: candidate.id, fields: conflicts },
        );
      }
      merged.updatedAt = new Date().toISOString();
      mergedIncoming.push(normalizeDoorOrder(merged));
    }

    const deleted = new Set(
      input.merge
        ? input.deletedIds.filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
        : [],
    );
    const finalOrders = currentOrders.filter((order) => !deleted.has(order.id));
    for (const candidate of mergedIncoming) {
      const index = finalOrders.findIndex((order) => order.id === candidate.id);
      if (index >= 0) finalOrders[index] = candidate;
      else finalOrders.push(candidate);
    }

    const finalIds = new Set(finalOrders.map((order) => order.id));
    for (const order of currentOrders) {
      if (!finalIds.has(order.id)) {
        await tx.query('DELETE FROM door_orders WHERE id = $1', [order.id]);
      }
    }

    for (let index = 0; index < finalOrders.length; index += 1) {
      const order = finalOrders[index];
      await tx.query(
        `INSERT INTO door_orders (id, position_index, payload, updated_at, updated_by_user_id)
         VALUES ($1, $2, $3::jsonb, NOW(), $4)
         ON CONFLICT (id) DO UPDATE
         SET position_index = EXCLUDED.position_index,
             payload = EXCLUDED.payload,
             updated_at = NOW(),
             updated_by_user_id = EXCLUDED.updated_by_user_id`,
        [order.id, index, JSON.stringify(order), actor.id],
      );
    }

    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'DOOR_ORDERS_SAVED',
      entityType: 'door_order_registry',
      entityId: mergedIncoming[0]?.id ?? null,
      beforeState: { totalCount: currentOrders.length },
      afterState: { totalCount: finalOrders.length },
      metadata: { upsertedCount: mergedIncoming.length, deletedCount: deleted.size },
      ipAddress,
    });
    return finalOrders;
  });
}

export async function importLegacyDoorOrdersIfEmpty(
  db: SqlExecutor,
  legacyFilePath: string,
  fallbackOrders: DoorOrder[] = INITIAL_DOOR_ORDERS,
): Promise<{ importedCount: number; skippedCount: number; alreadyImported: boolean }> {
  const fs = await import('node:fs/promises');
  let fileContent: string | null = null;
  try {
    fileContent = await fs.readFile(legacyFilePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  let parsed: unknown = fallbackOrders;
  if (fileContent !== null) {
    try {
      parsed = JSON.parse(fileContent);
    } catch {
      throw new Error('Nie można zaimportować zamówień drzwi: legacy_2x/door_orders.json zawiera nieprawidłowy JSON.');
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Nie można zaimportować zamówień drzwi: plik źródłowy musi zawierać tablicę.');
  }

  return db.transaction(async (tx) => {
    const markerKey = 'legacy_import.door_orders.v1';
    const marker = await tx.query<{ value: Record<string, unknown> }>(
      'SELECT value FROM system_settings WHERE key = $1 LIMIT 1',
      [markerKey],
    );
    if (marker.rows[0]) {
      return {
        importedCount: Number(marker.rows[0].value?.importedCount || 0),
        skippedCount: Number(marker.rows[0].value?.skippedCount || 0),
        alreadyImported: true,
      };
    }

    const existing = await tx.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM door_orders');
    if (Number(existing.rows[0]?.count || 0) > 0) {
      await tx.query(
        'INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)',
        [markerKey, JSON.stringify({ importedCount: 0, skippedCount: parsed.length, skippedBecause: 'existing_database_rows' })],
      );
      return { importedCount: 0, skippedCount: parsed.length, alreadyImported: false };
    }

    let importedCount = 0;
    let skippedCount = 0;
    let positionIndex = 0;
    const seen = new Set<string>();
    for (const candidate of parsed) {
      let order: DoorOrder;
      try {
        order = normalizeDoorOrder(candidate);
      } catch {
        skippedCount += 1;
        continue;
      }
      if (seen.has(order.id)) {
        skippedCount += 1;
        continue;
      }
      seen.add(order.id);
      await tx.query(
        'INSERT INTO door_orders (id, position_index, payload) VALUES ($1, $2, $3::jsonb)',
        [order.id, positionIndex++, JSON.stringify(order)],
      );
      importedCount += 1;
    }

    await tx.query(
      'INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)',
      [markerKey, JSON.stringify({ importedCount, skippedCount, source: fileContent === null ? 'built_in_defaults' : 'legacy_file' })],
    );
    await recordAuditEvent(tx, {
      actorUsername: 'system',
      actorDisplayName: 'Migracja legacy ENCO Flow',
      actionType: 'LEGACY_DOOR_ORDERS_IMPORTED',
      entityType: 'door_order_import',
      metadata: { importedCount, skippedCount },
    });
    return { importedCount, skippedCount, alreadyImported: false };
  });
}

export async function resetDoorOrdersToDefaults(
  db: SqlExecutor,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<DoorOrder[]> {
  const defaults = INITIAL_DOOR_ORDERS.map((order) => JSON.parse(JSON.stringify(order)) as DoorOrder);
  return db.transaction(async (tx) => {
    const current = await tx.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM door_orders');
    await tx.query('DELETE FROM door_orders');
    for (let index = 0; index < defaults.length; index += 1) {
      const order = defaults[index];
      await tx.query(
        'INSERT INTO door_orders (id, position_index, payload, updated_at, updated_by_user_id) VALUES ($1, $2, $3::jsonb, NOW(), $4)',
        [order.id, index, JSON.stringify(order), actor.id],
      );
    }
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'DOOR_ORDERS_RESET',
      entityType: 'door_order_registry',
      beforeState: { totalCount: Number(current.rows[0]?.count || 0) },
      afterState: { totalCount: defaults.length },
      ipAddress,
    });
    return defaults;
  });
}
