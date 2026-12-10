import type { AuthDepartmentId, AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';

export type SnAllocationStatus =
  | 'RESERVED'
  | 'SENT_TO_PYSKOWICE'
  | 'RECEIVED_PYSKOWICE'
  | 'INSTALLED'
  | 'DEMOUNTED'
  | 'CANCELLED';

export interface SnSwitchgearAllocation {
  id: string;
  inventoryId: string;
  orderId: string;
  stationId: string;
  quantity: number;
  status: SnAllocationStatus;
  notes: string;
  inventoryType: string;
  inventoryDescription: string;
  orderNumber: string;
  projectName: string;
  stationCode: string;
  stationName: string;
  stationSize: string;
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface SnInventoryAvailability {
  inventoryId: string;
  totalQuantity: number;
  allocatedQuantity: number;
  availableQuantity: number;
}

export class SnAllocationServiceError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SnAllocationServiceError';
    this.statusCode = statusCode;
  }
}

interface AllocationRow {
  id: string;
  inventory_id: string;
  order_id: string;
  station_id: string;
  quantity: number | string;
  status: SnAllocationStatus;
  notes: string;
  inventory_type: string;
  inventory_description: string;
  order_number: string;
  project_name: string;
  station_code: string;
  station_name: string;
  station_size: string;
  created_by_name: string;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
}

const ALLOCATION_SELECT = `SELECT
  a.id,
  a.inventory_id,
  a.order_id,
  a.station_id,
  a.quantity,
  a.status,
  a.notes,
  i.type AS inventory_type,
  i.rodzaj AS inventory_description,
  o.order_number,
  o.project_name,
  s.station_code,
  s.station_name,
  s.station_size,
  COALESCE(creator.display_name, '') AS created_by_name,
  COALESCE(updater.display_name, '') AS updated_by_name,
  a.created_at::text AS created_at,
  a.updated_at::text AS updated_at
 FROM sn_switchgear_allocations a
 JOIN sn_switchgear_inventory i ON i.id = a.inventory_id
 JOIN orders o ON o.id = a.order_id
 JOIN order_stations s ON s.id = a.station_id
 LEFT JOIN users creator ON creator.id = a.created_by_user_id
 LEFT JOIN users updater ON updater.id = a.updated_by_user_id`;

const ACTIVE_STATUSES: SnAllocationStatus[] = [
  'RESERVED',
  'SENT_TO_PYSKOWICE',
  'RECEIVED_PYSKOWICE',
  'INSTALLED',
];

function mapAllocation(row: AllocationRow): SnSwitchgearAllocation {
  return {
    id: row.id,
    inventoryId: row.inventory_id,
    orderId: row.order_id,
    stationId: row.station_id,
    quantity: Number(row.quantity),
    status: row.status,
    notes: row.notes,
    inventoryType: row.inventory_type,
    inventoryDescription: row.inventory_description,
    orderNumber: row.order_number,
    projectName: row.project_name,
    stationCode: row.station_code,
    stationName: row.station_name,
    stationSize: row.station_size,
    createdByName: row.created_by_name,
    updatedByName: row.updated_by_name,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function hasDepartment(actor: AuthUser, department: AuthDepartmentId): boolean {
  return actor.isAdmin || actor.departments.includes(department);
}

function assertLogistics(actor: AuthUser, message: string): void {
  if (!hasDepartment(actor, 'logistyka')) throw new SnAllocationServiceError(403, message);
}

function assertPyskowice(actor: AuthUser, message: string): void {
  if (!hasDepartment(actor, 'pyskowice')) throw new SnAllocationServiceError(403, message);
}

export async function listSnSwitchgearAllocations(
  db: SqlClient,
  filters: { orderId?: string; inventoryId?: string; stationId?: string } = {},
): Promise<SnSwitchgearAllocation[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  for (const [field, value] of [
    ['a.order_id', filters.orderId],
    ['a.inventory_id', filters.inventoryId],
    ['a.station_id', filters.stationId],
  ] as const) {
    if (value) {
      params.push(value);
      conditions.push(`${field} = $${params.length}`);
    }
  }
  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
  const result = await db.query<AllocationRow>(
    `${ALLOCATION_SELECT}${where}
     ORDER BY a.created_at DESC, a.id ASC
     LIMIT 500`,
    params,
  );
  return result.rows.map(mapAllocation);
}

export async function getSnInventoryAvailability(
  db: SqlClient,
  inventoryId: string,
): Promise<SnInventoryAvailability> {
  const result = await db.query<{
    total_quantity: number | string;
    allocated_quantity: number | string;
  }>(
    `SELECT
       i.ilosc AS total_quantity,
       COALESCE(SUM(a.quantity) FILTER (WHERE a.status = ANY($2::text[])), 0) AS allocated_quantity
     FROM sn_switchgear_inventory i
     LEFT JOIN sn_switchgear_allocations a ON a.inventory_id = i.id
     WHERE i.id = $1
     GROUP BY i.id, i.ilosc`,
    [inventoryId, ACTIVE_STATUSES],
  );
  const row = result.rows[0];
  if (!row) throw new SnAllocationServiceError(404, 'Nie znaleziono pozycji magazynu SN.');
  const totalQuantity = Number(row.total_quantity);
  const allocatedQuantity = Number(row.allocated_quantity);
  return {
    inventoryId,
    totalQuantity,
    allocatedQuantity,
    availableQuantity: Math.max(0, totalQuantity - allocatedQuantity),
  };
}

export async function createSnSwitchgearAllocation(
  db: SqlExecutor,
  input: {
    id: string;
    inventoryId: string;
    orderId: string;
    stationId: string;
    quantity: number;
    notes?: string;
  },
  actor: AuthUser,
  ipAddress: string | null,
): Promise<SnSwitchgearAllocation> {
  assertLogistics(actor, 'Rezerwacje rozdzielnic SN może tworzyć wyłącznie Logistyka lub administrator.');
  if (!isSafeId(input.id) || !isSafeId(input.inventoryId) || !isSafeId(input.orderId) || !isSafeId(input.stationId)) {
    throw new SnAllocationServiceError(400, 'Nieprawidłowy identyfikator pozycji, zlecenia lub stacji.');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 10000) {
    throw new SnAllocationServiceError(400, 'Ilość rezerwacji musi być liczbą całkowitą od 1 do 10000.');
  }
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (notes.length > 1000) throw new SnAllocationServiceError(400, 'Uwagi do rezerwacji mogą mieć maksymalnie 1000 znaków.');

  return db.transaction(async (tx) => {
    const inventoryResult = await tx.query<{
      id: string;
      category: string;
      ilosc: number | string;
      type: string;
      rodzaj: string;
    }>(
      'SELECT id, category, ilosc, type, rodzaj FROM sn_switchgear_inventory WHERE id = $1 FOR UPDATE',
      [input.inventoryId],
    );
    const inventory = inventoryResult.rows[0];
    if (!inventory) throw new SnAllocationServiceError(404, 'Nie znaleziono pozycji magazynu SN.');
    if (inventory.category !== 'WAREHOUSE') {
      throw new SnAllocationServiceError(409, 'Rezerwować można wyłącznie rozdzielnice oznaczone jako „Wolne na magazynie”.');
    }

    const stationResult = await tx.query<{
      id: string;
      order_id: string;
      order_number: string;
      project_name: string;
      station_code: string;
      station_name: string;
      station_size: string;
    }>(
      `SELECT s.id, s.order_id, o.order_number, o.project_name,
              s.station_code, s.station_name, s.station_size
       FROM order_stations s
       JOIN orders o ON o.id = s.order_id
       WHERE s.id = $1 AND s.order_id = $2
       LIMIT 1`,
      [input.stationId, input.orderId],
    );
    if (!stationResult.rows[0]) {
      throw new SnAllocationServiceError(404, 'Wybrana stacja nie należy do wskazanego zlecenia.');
    }

    const allocatedResult = await tx.query<{ allocated_quantity: number | string }>(
      `SELECT COALESCE(SUM(quantity), 0) AS allocated_quantity
       FROM sn_switchgear_allocations
       WHERE inventory_id = $1
         AND status = ANY($2::text[])`,
      [input.inventoryId, ACTIVE_STATUSES],
    );
    const totalQuantity = Number(inventory.ilosc);
    const allocatedQuantity = Number(allocatedResult.rows[0]?.allocated_quantity || 0);
    const availableQuantity = Math.max(0, totalQuantity - allocatedQuantity);
    if (input.quantity > availableQuantity) {
      throw new SnAllocationServiceError(
        409,
        `Brak wystarczającej ilości w magazynie. Dostępne: ${availableQuantity}, żądane: ${input.quantity}.`,
      );
    }

    await tx.query(
      `INSERT INTO sn_switchgear_allocations (
         id, inventory_id, order_id, station_id, quantity, status, notes,
         created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, 'RESERVED', $6, $7, $7)`,
      [input.id, input.inventoryId, input.orderId, input.stationId, input.quantity, notes, actor.id],
    );

    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'SN_SWITCHGEAR_RESERVED',
      entityType: 'sn_switchgear_allocation',
      entityId: input.id,
      afterState: {
        inventoryId: input.inventoryId,
        orderId: input.orderId,
        stationId: input.stationId,
        quantity: input.quantity,
        status: 'RESERVED',
      },
      metadata: { inventoryType: inventory.type, inventoryDescription: inventory.rodzaj },
      ipAddress,
    });

    const saved = await tx.query<AllocationRow>(
      `${ALLOCATION_SELECT} WHERE a.id = $1 LIMIT 1`,
      [input.id],
    );
    return mapAllocation(saved.rows[0]);
  });
}

export async function updateSnSwitchgearAllocationStatus(
  db: SqlExecutor,
  allocationId: string,
  nextStatus: SnAllocationStatus,
  notes: string | undefined,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<SnSwitchgearAllocation> {
  if (!isSafeId(allocationId)) throw new SnAllocationServiceError(400, 'Nieprawidłowy identyfikator rezerwacji.');
  const allowedStatuses = new Set<SnAllocationStatus>([
    'RESERVED',
    'SENT_TO_PYSKOWICE',
    'RECEIVED_PYSKOWICE',
    'INSTALLED',
    'DEMOUNTED',
    'CANCELLED',
  ]);
  if (!allowedStatuses.has(nextStatus)) throw new SnAllocationServiceError(400, 'Nieprawidłowy status alokacji.');
  if (notes !== undefined && (typeof notes !== 'string' || notes.trim().length > 1000)) {
    throw new SnAllocationServiceError(400, 'Uwagi do alokacji mogą mieć maksymalnie 1000 znaków.');
  }

  return db.transaction(async (tx) => {
    const currentResult = await tx.query<AllocationRow>(
      `${ALLOCATION_SELECT} WHERE a.id = $1 FOR UPDATE OF a`,
      [allocationId],
    );
    const current = currentResult.rows[0];
    if (!current) throw new SnAllocationServiceError(404, 'Nie znaleziono rezerwacji rozdzielnicy SN.');
    if (current.status === nextStatus) return mapAllocation(current);

    const transitions: Record<SnAllocationStatus, SnAllocationStatus[]> = {
      RESERVED: ['SENT_TO_PYSKOWICE', 'CANCELLED'],
      SENT_TO_PYSKOWICE: ['RECEIVED_PYSKOWICE'],
      RECEIVED_PYSKOWICE: ['INSTALLED', 'DEMOUNTED'],
      INSTALLED: ['DEMOUNTED'],
      DEMOUNTED: [],
      CANCELLED: [],
    };
    if (!transitions[current.status].includes(nextStatus)) {
      throw new SnAllocationServiceError(
        409,
        `Niedozwolona zmiana statusu: ${current.status} → ${nextStatus}.`,
      );
    }

    if (nextStatus === 'SENT_TO_PYSKOWICE' || nextStatus === 'CANCELLED') {
      assertLogistics(actor, 'Wysyłkę i anulowanie rezerwacji może potwierdzić wyłącznie Logistyka lub administrator.');
    }
    if (nextStatus === 'RECEIVED_PYSKOWICE' || nextStatus === 'INSTALLED' || nextStatus === 'DEMOUNTED') {
      assertPyskowice(actor, 'Odbiór, montaż i demontaż musi potwierdzić dział Pyskowice lub administrator.');
    }

    const updatedNotes = notes === undefined ? current.notes : notes.trim();
    await tx.query(
      `UPDATE sn_switchgear_allocations
       SET status = $1, notes = $2, updated_at = NOW(), updated_by_user_id = $3
       WHERE id = $4`,
      [nextStatus, updatedNotes, actor.id, allocationId],
    );
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'SN_SWITCHGEAR_ALLOCATION_STATUS_CHANGED',
      entityType: 'sn_switchgear_allocation',
      entityId: allocationId,
      beforeState: { status: current.status, notes: current.notes },
      afterState: { status: nextStatus, notes: updatedNotes },
      metadata: {
        inventoryId: current.inventory_id,
        orderId: current.order_id,
        stationId: current.station_id,
        quantity: Number(current.quantity),
      },
      ipAddress,
    });

    const saved = await tx.query<AllocationRow>(
      `${ALLOCATION_SELECT} WHERE a.id = $1 LIMIT 1`,
      [allocationId],
    );
    return mapAllocation(saved.rows[0]);
  });
}

export async function listSnInventoryAvailability(
  db: SqlClient,
): Promise<SnInventoryAvailability[]> {
  const result = await db.query<{
    inventory_id: string;
    total_quantity: number | string;
    allocated_quantity: number | string;
  }>(
    `SELECT
       i.id AS inventory_id,
       i.ilosc AS total_quantity,
       COALESCE(SUM(a.quantity) FILTER (WHERE a.status = ANY($1::text[])), 0) AS allocated_quantity
     FROM sn_switchgear_inventory i
     LEFT JOIN sn_switchgear_allocations a ON a.inventory_id = i.id
     GROUP BY i.id, i.ilosc
     ORDER BY i.position_index ASC, i.id ASC`,
    [ACTIVE_STATUSES],
  );
  return result.rows.map((row) => {
    const totalQuantity = Number(row.total_quantity);
    const allocatedQuantity = Number(row.allocated_quantity);
    return {
      inventoryId: row.inventory_id,
      totalQuantity,
      allocatedQuantity,
      availableQuantity: Math.max(0, totalQuantity - allocatedQuantity),
    };
  });
}
