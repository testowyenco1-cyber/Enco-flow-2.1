import type { AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export type SnSwitchgearType = 'SIEMENS' | 'XIRIA' | 'RM_AIRSET' | 'RM_AIRSET_STOEN';
export type SnSwitchgearCategory = 'DELIVERED' | 'TO_DELIVER' | 'WAREHOUSE';

export interface SnSwitchgearRecord {
  id: string;
  type: SnSwitchgearType;
  category: SnSwitchgearCategory;
  rodzaj: string;
  ilosc: number;
  terminDostawy: string;
  dostarczono?: boolean;
  nrZamowienia: string;
  projekt: string;
  linkedOrderId?: string;
  lokalizacja: string;
}

export const INITIAL_SN_SWITCHGEAR: SnSwitchgearRecord[] = [
  { id: 'sn_rm_001', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'Rozdzielnica na targi, przyjechała bez napędu w polu Q (Bakałarzewska)', lokalizacja: 'BAKAŁARZEWSKA' },
  { id: 'sn_rm_002', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'GRABÓWKA - będzie demontaż', lokalizacja: 'GRABÓWKA' },
  { id: 'sn_rm_003', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'UTRATA SUWAŁKI', lokalizacja: 'SUWAŁKI' },
  { id: 'sn_rm_004', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'UTRATA SUWAŁKI', lokalizacja: 'SUWAŁKI' },
  { id: 'sn_rm_005', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'HOŻA AUGUSTÓW', lokalizacja: 'AUGUSTÓW' },
  { id: 'sn_rm_006', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'RAJGRODZKA AUGUSTÓW', lokalizacja: 'AUGUSTÓW' },
  { id: 'sn_rm_007', type: 'RM_AIRSET', category: 'DELIVERED', rodzaj: 'RM AirSet 24kV20kA NE-IIIQ + napędy; wys. 1,625', ilosc: 1, terminDostawy: 'dostarczono', nrZamowienia: 'ZD/88/2025', projekt: 'RAJSK HAĆKI', lokalizacja: 'RAJSK' },
];

export class SnSwitchgearServiceError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SnSwitchgearServiceError';
    this.statusCode = statusCode;
  }
}

interface SnSwitchgearRow {
  id: string;
  position_index: number;
  type: SnSwitchgearType;
  category: SnSwitchgearCategory;
  rodzaj: string;
  ilosc: number;
  termin_dostawy: string;
  dostarczono: boolean;
  nr_zamowienia: string;
  projekt: string;
  linked_order_id: string | null;
  lokalizacja: string;
}

const ALLOWED_TYPES = new Set<SnSwitchgearType>(['SIEMENS', 'XIRIA', 'RM_AIRSET', 'RM_AIRSET_STOEN']);
const ALLOWED_CATEGORIES = new Set<SnSwitchgearCategory>(['DELIVERED', 'TO_DELIVER', 'WAREHOUSE']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function textField(value: unknown, label: string, maxLength: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new SnSwitchgearServiceError(400, `Pole „${label}” musi być tekstem.`);
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new SnSwitchgearServiceError(400, `Pole „${label}” jest zbyt długie.`);
  return normalized;
}

function normalizeRecord(value: unknown): SnSwitchgearRecord {
  if (!isRecord(value)) throw new SnSwitchgearServiceError(400, 'Każda pozycja SN musi być obiektem.');
  const id = textField(value.id, 'id', 128);
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new SnSwitchgearServiceError(400, 'Każda pozycja SN musi mieć prawidłowy identyfikator.');
  }

  const requestedType = value.type as SnSwitchgearType;
  const requestedCategory = value.category as SnSwitchgearCategory;
  const type = ALLOWED_TYPES.has(requestedType) ? requestedType : 'RM_AIRSET';
  const category = ALLOWED_CATEGORIES.has(requestedCategory) ? requestedCategory : 'TO_DELIVER';
  const rawQuantity = Number(value.ilosc);
  const ilosc = Number.isFinite(rawQuantity) ? Math.max(0, Math.floor(rawQuantity)) : 0;
  if (ilosc > 1000000) throw new SnSwitchgearServiceError(400, 'Ilość rozdzielnic SN przekracza dozwolony zakres.');

  const linkedOrderId = textField(value.linkedOrderId, 'linkedOrderId', 128);
  const terminDostawy = textField(value.terminDostawy, 'terminDostawy', 100);
  return {
    id,
    type,
    category,
    rodzaj: textField(value.rodzaj, 'rodzaj', 500),
    ilosc,
    terminDostawy,
    dostarczono: value.dostarczono === true,
    nrZamowienia: textField(value.nrZamowienia, 'nrZamowienia', 200),
    projekt: textField(value.projekt, 'projekt', 500),
    linkedOrderId: linkedOrderId || undefined,
    lokalizacja: textField(value.lokalizacja, 'lokalizacja', 200),
  };
}

function mapRecord(row: SnSwitchgearRow): SnSwitchgearRecord {
  return {
    id: row.id,
    type: row.type,
    category: row.category,
    rodzaj: row.rodzaj,
    ilosc: Number(row.ilosc),
    terminDostawy: row.termin_dostawy,
    dostarczono: row.dostarczono,
    nrZamowienia: row.nr_zamowienia,
    projekt: row.projekt,
    linkedOrderId: row.linked_order_id ?? undefined,
    lokalizacja: row.lokalizacja,
  };
}

const SELECT_COLUMNS = `SELECT
  id, position_index, type, category, rodzaj, ilosc, termin_dostawy,
  dostarczono, nr_zamowienia, projekt, linked_order_id, lokalizacja
 FROM sn_switchgear_inventory`;

export async function listSnSwitchgear(db: SqlClient): Promise<SnSwitchgearRecord[]> {
  const result = await db.query<SnSwitchgearRow>(
    `${SELECT_COLUMNS} ORDER BY position_index ASC, created_at ASC, id ASC`,
  );
  return result.rows.map(mapRecord);
}

export async function saveSnSwitchgear(
  db: SqlExecutor,
  incomingRecords: unknown[],
  deletedIds: string[],
  actor: AuthUser,
  ipAddress: string | null,
): Promise<SnSwitchgearRecord[]> {
  const normalizedRecords = incomingRecords.map(normalizeRecord);
  const seenIds = new Set<string>();
  for (const record of normalizedRecords) {
    if (seenIds.has(record.id)) {
      throw new SnSwitchgearServiceError(400, `Pozycja SN „${record.id}” występuje w żądaniu więcej niż raz.`);
    }
    seenIds.add(record.id);
  }

  return db.transaction(async (tx) => {
    for (const record of normalizedRecords) {
      if (record.linkedOrderId) {
        const linkedOrder = await tx.query<{ id: string }>(
          'SELECT id FROM orders WHERE id = $1 LIMIT 1',
          [record.linkedOrderId],
        );
        if (!linkedOrder.rows[0]) {
          throw new SnSwitchgearServiceError(400, `Nie znaleziono zlecenia powiązanego z pozycją „${record.id}”.`);
        }
      }
    }

    const uniqueDeletedIds = Array.from(new Set(deletedIds.filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))));
    for (const id of uniqueDeletedIds) {
      const allocationHistory = await tx.query<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM sn_switchgear_allocations WHERE inventory_id = $1',
        [id],
      );
      if (Number(allocationHistory.rows[0]?.count || 0) > 0) {
        throw new SnSwitchgearServiceError(409, 'Nie można usunąć rozdzielnicy SN, która posiada historię rezerwacji lub alokacji.');
      }
      await tx.query('DELETE FROM sn_switchgear_inventory WHERE id = $1', [id]);
    }

    const positionResult = await tx.query<{ next_position: number | string }>(
      'SELECT COALESCE(MAX(position_index), -1) + 1 AS next_position FROM sn_switchgear_inventory',
    );
    let nextPosition = Number(positionResult.rows[0]?.next_position ?? 0);

    for (const record of normalizedRecords) {
      const current = await tx.query<{ position_index: number | string }>(
        'SELECT position_index FROM sn_switchgear_inventory WHERE id = $1 LIMIT 1',
        [record.id],
      );
      if (current.rows[0]) {
        const allocationTotals = await tx.query<{ allocated_quantity: number | string }>(
          `SELECT COALESCE(SUM(quantity), 0) AS allocated_quantity
           FROM sn_switchgear_allocations
           WHERE inventory_id = $1
             AND status IN ('RESERVED', 'SENT_TO_PYSKOWICE', 'RECEIVED_PYSKOWICE', 'INSTALLED')`,
          [record.id],
        );
        const allocatedQuantity = Number(allocationTotals.rows[0]?.allocated_quantity || 0);
        if (record.ilosc < allocatedQuantity) {
          throw new SnSwitchgearServiceError(
            409,
            `Nie można zmniejszyć ilości poniżej aktywnych rezerwacji (${allocatedQuantity} szt.).`,
          );
        }
        if (allocatedQuantity > 0 && record.category !== 'WAREHOUSE') {
          throw new SnSwitchgearServiceError(
            409,
            'Nie można zmienić kategorii magazynowej pozycji posiadającej aktywne rezerwacje.',
          );
        }
        await tx.query(
          `UPDATE sn_switchgear_inventory
           SET type = $1, category = $2, rodzaj = $3, ilosc = $4, termin_dostawy = $5,
               dostarczono = $6, nr_zamowienia = $7, projekt = $8, linked_order_id = $9,
               lokalizacja = $10, updated_at = NOW(), updated_by_user_id = $11
           WHERE id = $12`,
          [
            record.type, record.category, record.rodzaj, record.ilosc, record.terminDostawy,
            record.dostarczono === true, record.nrZamowienia, record.projekt,
            record.linkedOrderId ?? null, record.lokalizacja, actor.id, record.id,
          ],
        );
      } else {
        await tx.query(
          `INSERT INTO sn_switchgear_inventory (
             id, position_index, type, category, rodzaj, ilosc, termin_dostawy, dostarczono,
             nr_zamowienia, projekt, linked_order_id, lokalizacja, updated_by_user_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            record.id, nextPosition++, record.type, record.category, record.rodzaj, record.ilosc,
            record.terminDostawy, record.dostarczono === true, record.nrZamowienia,
            record.projekt, record.linkedOrderId ?? null, record.lokalizacja, actor.id,
          ],
        );
      }
    }

    const result = await tx.query<SnSwitchgearRow>(
      `${SELECT_COLUMNS} ORDER BY position_index ASC, created_at ASC, id ASC`,
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'SN_SWITCHGEAR_SAVED',
      entityType: 'sn_switchgear',
      entityId: null,
      beforeState: { upsertedCount: normalizedRecords.length, deletedCount: uniqueDeletedIds.length },
      afterState: { totalCount: result.rows.length },
      metadata: { upsertedCount: normalizedRecords.length, deletedCount: uniqueDeletedIds.length },
      ipAddress,
    });
    return result.rows.map(mapRecord);
  });
}

export async function importLegacySnSwitchgearIfEmpty(
  db: SqlExecutor,
  legacyFilePath: string,
  fallbackRecords: SnSwitchgearRecord[] = INITIAL_SN_SWITCHGEAR,
): Promise<{ importedCount: number; skippedCount: number; alreadyImported: boolean }> {
  const fs = await import('node:fs/promises');
  let fileContent: string | null = null;
  try {
    fileContent = await fs.readFile(legacyFilePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  let parsed: unknown = fallbackRecords;
  if (fileContent !== null) {
    try {
      parsed = JSON.parse(fileContent);
    } catch {
      throw new Error('Nie można zaimportować magazynu SN: legacy_2x/sn_switchgear.json zawiera nieprawidłowy JSON.');
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Nie można zaimportować magazynu SN: plik źródłowy musi zawierać tablicę.');
  }

  return db.transaction(async (tx) => {
    const markerKey = 'legacy_import.sn_switchgear.v1';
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

    const existing = await tx.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM sn_switchgear_inventory',
    );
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
    for (const candidate of parsed) {
      let record: SnSwitchgearRecord;
      try {
        record = normalizeRecord(candidate);
      } catch {
        skippedCount += 1;
        continue;
      }

      let linkedOrderId: string | null = record.linkedOrderId ?? null;
      if (linkedOrderId) {
        const linkedOrder = await tx.query<{ id: string }>(
          'SELECT id FROM orders WHERE id = $1 LIMIT 1',
          [linkedOrderId],
        );
        if (!linkedOrder.rows[0]) linkedOrderId = null;
      }

      await tx.query(
        `INSERT INTO sn_switchgear_inventory (
          id, position_index, type, category, rodzaj, ilosc, termin_dostawy, dostarczono,
          nr_zamowienia, projekt, linked_order_id, lokalizacja
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          record.id, positionIndex++, record.type, record.category, record.rodzaj, record.ilosc,
          record.terminDostawy, record.dostarczono === true, record.nrZamowienia, record.projekt,
          linkedOrderId, record.lokalizacja,
        ],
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
      actionType: 'LEGACY_SN_SWITCHGEAR_IMPORTED',
      entityType: 'sn_switchgear_import',
      metadata: { importedCount, skippedCount },
    });
    return { importedCount, skippedCount, alreadyImported: false };
  });
}
