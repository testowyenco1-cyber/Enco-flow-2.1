import type { AuthDepartmentId, AuthUser } from '../../../shared/types/auth.ts';
import type { EncoTask, EncoTaskStatus } from '../../../src/types/tasks.ts';
import type { SqlClient, SqlExecutor } from '../../db/sqlExecutor.ts';
import { recordAuditEvent } from '../audit/auditService.ts';
import { insertNotification, publishNotification, type NotificationRecord } from '../notifications/notificationService.ts';

interface TaskRow {
  id: string;
  order_id: string;
  order_number_snapshot: string;
  project_name_snapshot: string;
  client_snapshot: string;
  description: string;
  assignee_type: 'department' | 'person';
  assignee_department: AuthDepartmentId | null;
  assignee_user_id: string | null;
  assignee_name: string;
  due_date: string;
  status: EncoTaskStatus;
  created_by_user_id: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface CreateTaskInput {
  id: string;
  orderId: string;
  orderNumber: string;
  projectName: string;
  client: string;
  description: string;
  assigneeType: 'department' | 'person';
  assigneeDepartment?: AuthDepartmentId;
  assigneeUserId?: string;
  assigneeName: string;
  dueDate: string;
}

function mapTask(row: TaskRow): EncoTask {
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: row.order_number_snapshot,
    projectName: row.project_name_snapshot,
    client: row.client_snapshot,
    description: row.description,
    assigneeType: row.assignee_type,
    assigneeDepartment: row.assignee_department ?? undefined,
    assigneeUserId: row.assignee_user_id ?? undefined,
    assigneeName: row.assignee_name,
    dueDate: row.due_date,
    status: row.status,
    createdByUserId: row.created_by_user_id ?? '',
    createdByName: row.created_by_name,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const TASK_SELECT = `SELECT
  id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
  description, assignee_type, assignee_department, assignee_user_id, assignee_name,
  due_date, status, created_by_user_id, created_by_name,
  created_at::text AS created_at, updated_at::text AS updated_at
 FROM order_tasks`;

export async function listTasks(db: SqlClient): Promise<EncoTask[]> {
  const result = await db.query<TaskRow>(`${TASK_SELECT} ORDER BY due_date ASC, created_at DESC`);
  return result.rows.map(mapTask);
}

export async function createTask(
  db: SqlExecutor,
  input: CreateTaskInput,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<EncoTask> {
  const createdNotifications: NotificationRecord[] = [];
  const task = await db.transaction(async (tx) => {
    const inserted = await tx.query<TaskRow>(
      `INSERT INTO order_tasks (
         id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
         description, assignee_type, assignee_department, assignee_user_id, assignee_name,
         due_date, status, created_by_user_id, created_by_name
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'todo', $12, $13)
       RETURNING id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
         description, assignee_type, assignee_department, assignee_user_id, assignee_name,
         due_date, status, created_by_user_id, created_by_name,
         created_at::text AS created_at, updated_at::text AS updated_at`,
      [
        input.id, input.orderId, input.orderNumber, input.projectName, input.client,
        input.description, input.assigneeType, input.assigneeDepartment ?? null,
        input.assigneeUserId ?? null, input.assigneeName, input.dueDate, actor.id, actor.displayName,
      ],
    );
    const task = mapTask(inserted.rows[0]);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'TASK_CREATED',
      entityType: 'task',
      entityId: task.id,
      afterState: {
        orderId: task.orderId,
        description: task.description,
        assigneeType: task.assigneeType,
        assigneeDepartment: task.assigneeDepartment ?? null,
        assigneeUserId: task.assigneeUserId ?? null,
        assigneeName: task.assigneeName,
        dueDate: task.dueDate,
        status: task.status,
      },
      ipAddress,
    });

    const notification = await insertNotification(tx, {
      ...(task.assigneeType === 'person' && task.assigneeUserId && task.assigneeUserId !== actor.id
        ? { recipientUserId: task.assigneeUserId }
        : task.assigneeType === 'department' && task.assigneeDepartment
          ? { recipientDepartment: task.assigneeDepartment }
          : {}),
      notificationType: 'TASK_ASSIGNED',
      title: 'Przypisano nowe zadanie',
      message: `${task.orderNumber} · ${task.description} · termin: ${task.dueDate}`,
      entityType: 'task',
      entityId: task.id,
      orderId: task.orderId,
      taskId: task.id,
      actor,
      metadata: {
        orderNumber: task.orderNumber,
        projectName: task.projectName,
        assigneeType: task.assigneeType,
        assigneeName: task.assigneeName,
        dueDate: task.dueDate,
      },
    }).catch((error) => {
      // A notification failure must not roll back a valid task; report it and keep the task.
      // The database transaction remains valid only if the insert itself did not abort it.
      throw error;
    });
    if (notification.recipientUserId || notification.recipientDepartment) {
      createdNotifications.push(notification);
    }
    return task;
  });

  createdNotifications.forEach(publishNotification);
  return task;
}

export async function updateTaskStatus(
  db: SqlExecutor,
  taskId: string,
  status: EncoTaskStatus,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<EncoTask | null> {
  const createdNotifications: NotificationRecord[] = [];
  const task = await db.transaction(async (tx) => {
    const currentResult = await tx.query<TaskRow>(
      `${TASK_SELECT} WHERE id = $1 FOR UPDATE`,
      [taskId],
    );
    const current = currentResult.rows[0];
    if (!current) return null;
    if (current.status === status) return mapTask(current);

    const updatedResult = await tx.query<TaskRow>(
      `UPDATE order_tasks
       SET status = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
         description, assignee_type, assignee_department, assignee_user_id, assignee_name,
         due_date, status, created_by_user_id, created_by_name,
         created_at::text AS created_at, updated_at::text AS updated_at`,
      [status, taskId],
    );
    const updatedTask = mapTask(updatedResult.rows[0]);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'TASK_STATUS_UPDATED',
      entityType: 'task',
      entityId: updatedTask.id,
      beforeState: { status: current.status },
      afterState: { status: updatedTask.status },
      ipAddress,
    });

    const recipients = new Map<string, { recipientUserId?: string; recipientDepartment?: AuthDepartmentId }>();
    if (updatedTask.createdByUserId && updatedTask.createdByUserId !== actor.id) {
      recipients.set(`user:${updatedTask.createdByUserId}`, { recipientUserId: updatedTask.createdByUserId });
    }
    if (updatedTask.assigneeType === 'person' && updatedTask.assigneeUserId && updatedTask.assigneeUserId !== actor.id) {
      recipients.set(`user:${updatedTask.assigneeUserId}`, { recipientUserId: updatedTask.assigneeUserId });
    } else if (updatedTask.assigneeType === 'department' && updatedTask.assigneeDepartment) {
      recipients.set(`department:${updatedTask.assigneeDepartment}`, { recipientDepartment: updatedTask.assigneeDepartment });
    }

    const statusLabels: Record<EncoTaskStatus, string> = {
      todo: 'Do wykonania',
      in_progress: 'W toku',
      done: 'Wykonane',
    };
    for (const recipient of recipients.values()) {
      const notification = await insertNotification(tx, {
        ...recipient,
        notificationType: 'TASK_STATUS_CHANGED',
        title: 'Zmieniono status zadania',
        message: `${updatedTask.orderNumber} · ${updatedTask.description} · status: ${statusLabels[updatedTask.status]}`,
        entityType: 'task',
        entityId: updatedTask.id,
        orderId: updatedTask.orderId,
        taskId: updatedTask.id,
        actor,
        metadata: {
          orderNumber: updatedTask.orderNumber,
          projectName: updatedTask.projectName,
          previousStatus: current.status,
          status: updatedTask.status,
          assigneeName: updatedTask.assigneeName,
        },
      });
      createdNotifications.push(notification);
    }

    return updatedTask;
  });

  createdNotifications.forEach(publishNotification);
  return task;
}

export async function deleteTask(
  db: SqlExecutor,
  taskId: string,
  actor: AuthUser,
  ipAddress: string | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const existing = await tx.query<TaskRow>(
      `${TASK_SELECT} WHERE id = $1 FOR UPDATE`,
      [taskId],
    );
    const task = existing.rows[0];
    if (!task) return false;

    await tx.query('DELETE FROM order_tasks WHERE id = $1', [taskId]);
    await recordAuditEvent(tx, {
      actorUserId: actor.id,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      actionType: 'TASK_DELETED',
      entityType: 'task',
      entityId: taskId,
      beforeState: { orderId: task.order_id, description: task.description, status: task.status },
      ipAddress,
    });
    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const ALLOWED_DEPARTMENTS = new Set<AuthDepartmentId>([
  'dzial_handlowy', 'techniczny', 'logistyka', 'pyskowice', 'plochocinska',
]);

export async function importLegacyTasksIfEmpty(
  db: SqlExecutor,
  legacyFilePath: string,
): Promise<{ importedCount: number; skippedCount: number; alreadyImported: boolean }> {
  const fs = await import('node:fs/promises');
  let fileContent: string;
  try {
    fileContent = await fs.readFile(legacyFilePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { importedCount: 0, skippedCount: 0, alreadyImported: false };
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fileContent);
  } catch {
    throw new Error('Nie można zaimportować zadań: legacy_2x/tasks.json zawiera nieprawidłowy JSON.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Nie można zaimportować zadań: legacy_2x/tasks.json musi zawierać tablicę.');
  }

  return db.transaction(async (tx) => {
    const markerKey = 'legacy_import.tasks.v1';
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

    const existing = await tx.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM order_tasks');
    if (Number(existing.rows[0]?.count || 0) > 0) {
      await tx.query(
        'INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)',
        [markerKey, JSON.stringify({ importedCount: 0, skippedCount: parsed.length, skippedBecause: 'existing_database_rows' })],
      );
      return { importedCount: 0, skippedCount: parsed.length, alreadyImported: false };
    }

    let importedCount = 0;
    let skippedCount = 0;
    for (const candidate of parsed) {
      if (!isRecord(candidate)) {
        skippedCount += 1;
        continue;
      }

      const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
      const orderId = typeof candidate.orderId === 'string' ? candidate.orderId.trim() : '';
      const description = typeof candidate.description === 'string' ? candidate.description.trim() : '';
      const dueDate = candidate.dueDate;
      const assigneeType = candidate.assigneeType;
      const status = candidate.status;
      if (
        !id || id.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(id) ||
        !orderId || !description || description.length > 500 || !isIsoDate(dueDate) ||
        !['department', 'person'].includes(String(assigneeType)) ||
        !['todo', 'in_progress', 'done'].includes(String(status))
      ) {
        skippedCount += 1;
        continue;
      }

      const orderResult = await tx.query<{
        order_number: string; project_name: string; client: string;
      }>(
        'SELECT order_number, project_name, client FROM orders WHERE id = $1 LIMIT 1',
        [orderId],
      );
      const order = orderResult.rows[0];
      if (!order) {
        skippedCount += 1;
        continue;
      }

      const departmentValue = typeof candidate.assigneeDepartment === 'string'
        && ALLOWED_DEPARTMENTS.has(candidate.assigneeDepartment as AuthDepartmentId)
        ? candidate.assigneeDepartment as AuthDepartmentId
        : null;
      const assigneeUserId = typeof candidate.assigneeUserId === 'string'
        ? candidate.assigneeUserId
        : null;
      const createdByUserId = typeof candidate.createdByUserId === 'string'
        ? candidate.createdByUserId
        : null;
      const assigneeName = typeof candidate.assigneeName === 'string'
        ? candidate.assigneeName.slice(0, 200)
        : '';
      const createdByName = typeof candidate.createdByName === 'string'
        ? candidate.createdByName.slice(0, 200)
        : '';
      const createdAt = typeof candidate.createdAt === 'string' && !Number.isNaN(Date.parse(candidate.createdAt))
        ? new Date(candidate.createdAt).toISOString()
        : new Date().toISOString();
      const updatedAt = typeof candidate.updatedAt === 'string' && !Number.isNaN(Date.parse(candidate.updatedAt))
        ? new Date(candidate.updatedAt).toISOString()
        : createdAt;

      const assigneeExists = assigneeUserId
        ? await tx.query<{ id: string }>('SELECT id FROM users WHERE id = $1 LIMIT 1', [assigneeUserId])
        : null;
      const creatorExists = createdByUserId
        ? await tx.query<{ id: string }>('SELECT id FROM users WHERE id = $1 LIMIT 1', [createdByUserId])
        : null;

      await tx.query(
        `INSERT INTO order_tasks (
          id, order_id, order_number_snapshot, project_name_snapshot, client_snapshot,
          description, assignee_type, assignee_department, assignee_user_id, assignee_name,
          due_date, status, created_by_user_id, created_by_name, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          id, orderId, String(candidate.orderNumber || order.order_number),
          String(candidate.projectName || order.project_name), String(candidate.client || order.client),
          description, assigneeType, departmentValue, assigneeExists?.rows[0]?.id ?? null,
          assigneeName, dueDate, status, creatorExists?.rows[0]?.id ?? null,
          createdByName, createdAt, updatedAt,
        ],
      );
      importedCount += 1;
    }

    await tx.query(
      'INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)',
      [markerKey, JSON.stringify({ importedCount, skippedCount })],
    );
    await recordAuditEvent(tx, {
      actorUsername: 'system',
      actorDisplayName: 'Migracja legacy ENCO Flow',
      actionType: 'LEGACY_TASKS_IMPORTED',
      entityType: 'task_import',
      metadata: { importedCount, skippedCount },
    });
    return { importedCount, skippedCount, alreadyImported: false };
  });
}
