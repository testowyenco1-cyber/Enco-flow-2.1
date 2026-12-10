import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createConfiguredApp } from '../server/app.ts';

function makeTempDirs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'enco-notifications-'));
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

function cookieFrom(response: Response): string {
  const raw = response.headers.get('set-cookie') || '';
  const match = raw.match(/enco_flow_session=([^;]+)/);
  assert.ok(match, `Expected session cookie; received: ${raw}`);
  return `enco_flow_session=${match[1]}`;
}

async function createUser(
  baseUrl: string,
  adminCookie: string,
  user: { username: string; displayName: string; password: string; department: string },
): Promise<void> {
  const response = await fetch(`${baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      username: user.username,
      displayName: user.displayName,
      password: user.password,
      departments: [user.department],
      isAdmin: false,
    }),
  });
  assert.equal(response.status, 201);
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200);
  return cookieFrom(response);
}

function createSseFrameReader(response: Response) {
  assert.ok(response.body, 'Expected a streaming response body');
  const reader = response.body.getReader();
  let buffer = '';

  return {
    async readFrame(timeoutMs = 5000): Promise<string> {
      while (!buffer.includes('\n\n')) {
        const next = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            const timeout = setTimeout(() => reject(new Error('Timed out waiting for an SSE frame.')), timeoutMs);
            // The timeout is only a guard; a received chunk wins the race and the timer is cleared below.
            (timeout as any).unref?.();
          }),
        ]);
        if (next.done) throw new Error('SSE stream closed before the expected event arrived.');
        buffer += new TextDecoder().decode(next.value, { stream: true });
      }
      const boundary = buffer.indexOf('\n\n');
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      return frame;
    },
    async close(): Promise<void> {
      await reader.cancel().catch(() => undefined);
    },
  };
}

test('Task notifications persist, respect department recipients and arrive over SSE', async (t) => {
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
      username: 'notification.admin',
      displayName: 'Administrator powiadomień',
      password: 'NotificationAdmin#2026',
    }),
  });
  assert.equal(bootstrap.status, 201);
  const adminCookie = cookieFrom(bootstrap);

  await createUser(server.baseUrl, adminCookie, {
    username: 'notification.tech',
    displayName: 'Techniczny powiadomienia',
    password: 'NotificationTech#2026',
    department: 'techniczny',
  });
  await createUser(server.baseUrl, adminCookie, {
    username: 'notification.logistics',
    displayName: 'Logistyka powiadomienia',
    password: 'NotificationLogistics#2026',
    department: 'logistyka',
  });

  const technicalCookie = await login(server.baseUrl, 'notification.tech', 'NotificationTech#2026');
  const logisticsCookie = await login(server.baseUrl, 'notification.logistics', 'NotificationLogistics#2026');

  const orderResponse = await fetch(`${server.baseUrl}/api/orders/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      order: {
        id: 'ord_notification_1',
        orderNumber: 'ZL 901/2026',
        client: 'ENCO',
        projectName: 'Powiadomienia — stacja testowa',
        stationSize: 'BEK 250/400',
        departureDate: '2026-12-20',
      },
    }),
  });
  assert.equal(orderResponse.status, 201);
  const orderPayload = await orderResponse.json() as { order: any };
  const orderId = orderPayload.order.id;

  const streamResponse = await fetch(`${server.baseUrl}/api/notifications/stream`, {
    headers: { Cookie: technicalCookie },
  });
  assert.equal(streamResponse.status, 200);
  assert.match(streamResponse.headers.get('content-type') || '', /text\/event-stream/);
  const stream = createSseFrameReader(streamResponse);
  t.after(async () => stream.close());

  const readyFrame = await stream.readFrame();
  assert.match(readyFrame, /event: ready/);

  const taskResponse = await fetch(`${server.baseUrl}/api/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      orderId,
      description: 'Sprawdzić kompletność rozdzielnicy SN',
      dueDate: '2026-12-22',
      assigneeType: 'department',
      assigneeDepartment: 'techniczny',
    }),
  });
  assert.equal(taskResponse.status, 201);
  const taskPayload = await taskResponse.json() as { task: any };
  const taskId = taskPayload.task.id;

  const assignmentFrame = await stream.readFrame();
  assert.match(assignmentFrame, /event: notification/);
  assert.match(assignmentFrame, /TASK_ASSIGNED/);
  assert.match(assignmentFrame, /ZL 901\/2026/);
  assert.match(assignmentFrame, new RegExp(taskId));

  const technicalInbox = await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { Cookie: technicalCookie },
  });
  assert.equal(technicalInbox.status, 200);
  const technicalInboxPayload = await technicalInbox.json() as { notifications: any[]; unreadCount: number };
  assert.equal(technicalInboxPayload.unreadCount, 1);
  assert.equal(technicalInboxPayload.notifications[0].taskId, taskId);

  const logisticsInbox = await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { Cookie: logisticsCookie },
  });
  assert.equal(logisticsInbox.status, 200);
  const logisticsInboxPayload = await logisticsInbox.json() as { unreadCount: number };
  assert.equal(logisticsInboxPayload.unreadCount, 0);

  const notificationId = technicalInboxPayload.notifications[0].id;
  const forbiddenRead = await fetch(`${server.baseUrl}/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
    headers: { Cookie: logisticsCookie },
  });
  assert.equal(forbiddenRead.status, 404);

  const markRead = await fetch(`${server.baseUrl}/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
    headers: { Cookie: technicalCookie },
  });
  assert.equal(markRead.status, 200);
  const emptyTechnicalInbox = await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { Cookie: technicalCookie },
  });
  assert.equal((await emptyTechnicalInbox.json() as { unreadCount: number }).unreadCount, 0);

  const statusResponse = await fetch(`${server.baseUrl}/api/tasks/${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ status: 'in_progress' }),
  });
  assert.equal(statusResponse.status, 200);

  const statusFrame = await stream.readFrame();
  assert.match(statusFrame, /TASK_STATUS_CHANGED/);
  assert.match(statusFrame, /W toku/);

  const statusInbox = await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { Cookie: technicalCookie },
  });
  const statusInboxPayload = await statusInbox.json() as { notifications: any[]; unreadCount: number };
  assert.equal(statusInboxPayload.unreadCount, 1);
  assert.equal(statusInboxPayload.notifications[0].taskId, taskId);
  assert.equal(statusInboxPayload.notifications[0].metadata.previousStatus, 'todo');
  assert.equal(statusInboxPayload.notifications[0].metadata.status, 'in_progress');

  const adminInbox = await fetch(`${server.baseUrl}/api/notifications`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(adminInbox.status, 200);
  const adminInboxPayload = await adminInbox.json() as { unreadCount: number };
  assert.ok(adminInboxPayload.unreadCount >= 1, 'Administrator can oversee department notifications');

  const markAll = await fetch(`${server.baseUrl}/api/notifications/read-all`, {
    method: 'POST',
    headers: { Cookie: technicalCookie },
  });
  assert.equal(markAll.status, 200);
  assert.equal((await markAll.json() as { changedCount: number }).changedCount, 1);


});
