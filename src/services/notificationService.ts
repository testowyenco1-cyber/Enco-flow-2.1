export interface EncoNotification {
  id: string;
  recipientUserId?: string;
  recipientDepartment?: string;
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

export type NotificationStreamState = 'connecting' | 'connected' | 'reconnecting';

interface NotificationListResponse {
  success: boolean;
  notifications: EncoNotification[];
  unreadCount: number;
  error?: string;
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.error || `Błąd połączenia z powiadomieniami (HTTP ${response.status}).`);
  }
  return payload as T;
}

export async function fetchUnreadNotifications(limit = 100): Promise<EncoNotification[]> {
  const response = await fetch(`/api/notifications?limit=${Math.max(1, Math.min(200, Math.floor(limit))) }`, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  const result = await parseApiResponse<NotificationListResponse>(response);
  return Array.isArray(result.notifications) ? result.notifications : [];
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  const response = await fetch(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  await parseApiResponse<{ success: boolean }>(response);
}

export async function markAllNotificationsRead(): Promise<number> {
  const response = await fetch('/api/notifications/read-all', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  const result = await parseApiResponse<{ success: boolean; changedCount: number }>(response);
  return Number(result.changedCount || 0);
}

/**
 * Opens a same-origin authenticated SSE stream. The EventSource automatically
 * reconnects after transient network failures; callers can still refresh the
 * persisted unread list when the browser regains focus.
 */
export function subscribeToNotifications(
  onNotification: (notification: EncoNotification) => void,
  onStateChange?: (state: NotificationStreamState) => void,
): () => void {
  if (typeof EventSource === 'undefined') {
    onStateChange?.('reconnecting');
    return () => undefined;
  }

  const source = new EventSource('/api/notifications/stream', { withCredentials: true });
  onStateChange?.('connecting');

  source.addEventListener('open', () => onStateChange?.('connected'));
  source.addEventListener('error', () => onStateChange?.('reconnecting'));
  source.addEventListener('notification', (event: MessageEvent<string>) => {
    try {
      const notification = JSON.parse(event.data) as EncoNotification;
      if (notification && typeof notification.id === 'string') onNotification(notification);
    } catch (error) {
      console.warn('Otrzymano nieprawidłowe powiadomienie SSE:', error);
    }
  });

  return () => source.close();
}
