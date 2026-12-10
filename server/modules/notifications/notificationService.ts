import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import type { AuthDepartmentId, AuthUser } from '../../../shared/types/auth.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';

export interface NotificationRecord {
  id: string;
  recipientUserId?: string;
  recipientDepartment?: AuthDepartmentId;
  notificationType: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  orderId: string;
  taskId: string;
  actorUserId?: string;
  actorDisplayName: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  readAt?: string;
}

export interface CreateNotificationInput {
  recipientUserId?: string | null;
  recipientDepartment?: AuthDepartmentId | null;
  notificationType: string;
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
  orderId?: string;
  taskId?: string;
  actor?: Pick<AuthUser, 'id' | 'displayName'> | null;
  metadata?: Record<string, unknown>;
}

interface NotificationRow {
  id: string;
  recipient_user_id: string | null;
  recipient_department: AuthDepartmentId | null;
  notification_type: string;
  title: string;
  message: string;
  entity_type: string;
  entity_id: string;
  order_id: string;
  task_id: string;
  actor_user_id: string | null;
  actor_display_name: string;
  metadata: Record<string, unknown> | string | null;
  created_at: string;
  read_at: string | null;
}

const notificationEvents = new EventEmitter();
notificationEvents.setMaxListeners(0);

function parseMetadata(value: NotificationRow['metadata']): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function mapNotification(row: NotificationRow): NotificationRecord {
  return {
    id: row.id,
    recipientUserId: row.recipient_user_id ?? undefined,
    recipientDepartment: row.recipient_department ?? undefined,
    notificationType: row.notification_type,
    title: row.title,
    message: row.message,
    entityType: row.entity_type,
    entityId: row.entity_id,
    orderId: row.order_id,
    taskId: row.task_id,
    actorUserId: row.actor_user_id ?? undefined,
    actorDisplayName: row.actor_display_name,
    metadata: parseMetadata(row.metadata),
    createdAt: new Date(row.created_at).toISOString(),
    readAt: row.read_at ? new Date(row.read_at).toISOString() : undefined,
  };
}

const SELECT_COLUMNS = `SELECT
  id, recipient_user_id, recipient_department, notification_type, title, message,
  entity_type, entity_id, order_id, task_id, actor_user_id, actor_display_name,
  metadata, created_at::text AS created_at, read_at::text AS read_at
 FROM notifications`;

export async function insertNotification(
  tx: SqlClient,
  input: CreateNotificationInput,
): Promise<NotificationRecord> {
  const hasUser = Boolean(input.recipientUserId);
  const hasDepartment = Boolean(input.recipientDepartment);
  if (hasUser === hasDepartment) {
    throw new Error('Powiadomienie musi mieć dokładnie jednego odbiorcę: osobę albo dział.');
  }

  const title = input.title.trim();
  const message = input.message.trim();
  if (!input.notificationType.trim() || !title || title.length > 160 || !message || message.length > 1000) {
    throw new Error('Nieprawidłowe dane powiadomienia.');
  }

  const id = `ntf_${randomBytes(12).toString('hex')}`;
  const result = await tx.query<NotificationRow>(
    `INSERT INTO notifications (
       id, recipient_user_id, recipient_department, notification_type, title, message,
       entity_type, entity_id, order_id, task_id, actor_user_id, actor_display_name, metadata
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
     RETURNING
       id, recipient_user_id, recipient_department, notification_type, title, message,
       entity_type, entity_id, order_id, task_id, actor_user_id, actor_display_name,
       metadata, created_at::text AS created_at, read_at::text AS read_at`,
    [
      id,
      input.recipientUserId ?? null,
      input.recipientDepartment ?? null,
      input.notificationType.trim(),
      title,
      message,
      input.entityType || '',
      input.entityId || '',
      input.orderId || '',
      input.taskId || '',
      input.actor?.id ?? null,
      input.actor?.displayName || '',
      JSON.stringify(input.metadata || {}),
    ],
  );
  return mapNotification(result.rows[0]);
}

/** Call only after the transaction that inserted the row has committed. */
export function publishNotification(notification: NotificationRecord): void {
  notificationEvents.emit('notification', notification);
}

export function subscribeNotifications(
  listener: (notification: NotificationRecord) => void,
): () => void {
  notificationEvents.on('notification', listener);
  return () => notificationEvents.off('notification', listener);
}

export async function listNotifications(
  db: SqlClient,
  userId: string,
  departments: AuthDepartmentId[],
  limit = 100,
  isAdmin = false,
): Promise<NotificationRecord[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
  const result = await db.query<NotificationRow>(
    `${SELECT_COLUMNS}
     WHERE read_at IS NULL
       AND (
         $4::boolean = TRUE
         OR recipient_user_id = $1
         OR recipient_department = ANY($2::text[])
       )
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [userId, departments, safeLimit, isAdmin],
  );
  return result.rows.map(mapNotification);
}

export async function markNotificationRead(
  db: SqlExecutor,
  notificationId: string,
  userId: string,
  departments: AuthDepartmentId[],
  isAdmin = false,
): Promise<boolean> {
  const result = await db.query<{ id: string }>(
    `UPDATE notifications
     SET read_at = NOW()
     WHERE id = $1
       AND read_at IS NULL
       AND (
         $4::boolean = TRUE
         OR recipient_user_id = $2
         OR recipient_department = ANY($3::text[])
       )
     RETURNING id`,
    [notificationId, userId, departments, isAdmin],
  );
  return result.rows.length > 0;
}

export async function markAllNotificationsRead(
  db: SqlExecutor,
  userId: string,
  departments: AuthDepartmentId[],
  isAdmin = false,
): Promise<number> {
  const result = await db.query<{ id: string }>(
    `UPDATE notifications
     SET read_at = NOW()
     WHERE read_at IS NULL
       AND (
         $3::boolean = TRUE
         OR recipient_user_id = $1
         OR recipient_department = ANY($2::text[])
       )
     RETURNING id`,
    [userId, departments, isAdmin],
  );
  return result.rowCount;
}
