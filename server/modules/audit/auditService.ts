import type { AuditLogEntry } from '../../../shared/types/system.ts';
import type { SqlClient } from '../../db/sqlExecutor.ts';

export interface RecordAuditInput {
  actorUserId?: string | null;
  actorUsername?: string;
  actorDisplayName?: string;
  actionType: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

export interface AuditLogFilter {
  actionType?: string;
  entityType?: string;
  actorUserId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

interface AuditLogRow {
  id: string | number;
  actor_user_id: string | null;
  actor_username: string;
  actor_display_name: string;
  action_type: string;
  entity_type: string;
  entity_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
}

function mapAuditRow(row: AuditLogRow): AuditLogEntry {
  return {
    id: Number(row.id),
    actorUserId: row.actor_user_id,
    actorUsername: row.actor_username,
    actorDisplayName: row.actor_display_name,
    actionType: row.action_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    beforeState: row.before_state ?? null,
    afterState: row.after_state ?? null,
    metadata: row.metadata ?? {},
    ipAddress: row.ip_address ?? null,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export async function recordAuditEvent(db: SqlClient, input: RecordAuditInput): Promise<AuditLogEntry> {
  const result = await db.query<AuditLogRow>(
    `INSERT INTO audit_logs (
       actor_user_id,
       actor_username,
       actor_display_name,
       action_type,
       entity_type,
       entity_id,
       before_state,
       after_state,
       metadata,
       ip_address
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)
     RETURNING
       id,
       actor_user_id,
       actor_username,
       actor_display_name,
       action_type,
       entity_type,
       entity_id,
       before_state,
       after_state,
       metadata,
       ip_address,
       created_at::text AS created_at`,
    [
      input.actorUserId ?? null,
      input.actorUsername || 'system',
      input.actorDisplayName || 'ENCO Flow System',
      input.actionType,
      input.entityType,
      input.entityId ?? null,
      input.beforeState ? JSON.stringify(input.beforeState) : null,
      input.afterState ? JSON.stringify(input.afterState) : null,
      JSON.stringify(input.metadata || {}),
      input.ipAddress ?? null,
    ],
  );
  return mapAuditRow(result.rows[0]);
}

export async function listAuditLogs(
  db: SqlClient,
  filters: AuditLogFilter = {},
): Promise<{ entries: AuditLogEntry[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.actionType && filters.actionType.trim()) {
    params.push(filters.actionType.trim());
    conditions.push(`action_type = $${params.length}`);
  }
  if (filters.entityType && filters.entityType.trim()) {
    params.push(filters.entityType.trim());
    conditions.push(`entity_type = $${params.length}`);
  }
  if (filters.actorUserId && filters.actorUserId.trim()) {
    params.push(filters.actorUserId.trim());
    conditions.push(`actor_user_id = $${params.length}`);
  }
  if (filters.search && filters.search.trim()) {
    const pattern = `%${filters.search.trim().toLowerCase()}%`;
    params.push(pattern);
    const idx = params.length;
    conditions.push(
      `(LOWER(actor_username) LIKE $${idx} OR LOWER(actor_display_name) LIKE $${idx} OR LOWER(action_type) LIKE $${idx} OR LOWER(COALESCE(entity_id, '')) LIKE $${idx})`,
    );
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(1, Number(filters.limit) || 100));
  const offset = Math.max(0, Number(filters.offset) || 0);

  const countRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM audit_logs ${whereSql}`,
    params,
  );
  const total = Number(countRes.rows[0]?.count || 0);

  const listParams = [...params, limit, offset];
  const rowsRes = await db.query<AuditLogRow>(
    `SELECT
       id,
       actor_user_id,
       actor_username,
       actor_display_name,
       action_type,
       entity_type,
       entity_id,
       before_state,
       after_state,
       metadata,
       ip_address,
       created_at::text AS created_at
     FROM audit_logs
     ${whereSql}
     ORDER BY id DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );

  return {
    entries: rowsRes.rows.map(mapAuditRow),
    total,
  };
}
