import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, CheckCheck, CircleCheck, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import {
  fetchUnreadNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  subscribeToNotifications,
  type EncoNotification,
  type NotificationStreamState,
} from '../services/notificationService';

interface NotificationCenterProps {
  onOpenOrder: (orderId: string) => void;
}

function formatNotificationDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Nieznana data';
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const STREAM_LABELS: Record<NotificationStreamState, string> = {
  connecting: 'Łączenie…',
  connected: 'Na żywo',
  reconnecting: 'Ponowne łączenie…',
};

export const NotificationCenter: React.FC<NotificationCenterProps> = ({ onOpenOrder }) => {
  const [notifications, setNotifications] = useState<EncoNotification[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingAll, setSavingAll] = useState(false);
  const [openingId, setOpeningId] = useState('');
  const [error, setError] = useState('');
  const [streamState, setStreamState] = useState<NotificationStreamState>('connecting');

  const refresh = useCallback(async () => {
    try {
      const current = await fetchUnreadNotifications();
      setNotifications(current);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać powiadomień.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsubscribe = subscribeToNotifications((notification) => {
      setNotifications((current) => {
        if (current.some((item) => item.id === notification.id)) return current;
        return [notification, ...current].slice(0, 100);
      });
    }, setStreamState);

    const periodicRefresh = window.setInterval(() => { void refresh(); }, 60000);
    window.addEventListener('focus', refresh);
    return () => {
      unsubscribe();
      window.clearInterval(periodicRefresh);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  const unreadCount = notifications.length;
  const countLabel = unreadCount > 99 ? '99+' : String(unreadCount);
  const orderedNotifications = useMemo(
    () => [...notifications].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [notifications],
  );

  const openNotification = async (notification: EncoNotification) => {
    setOpeningId(notification.id);
    try {
      await markNotificationRead(notification.id);
      setNotifications((current) => current.filter((item) => item.id !== notification.id));
      setIsOpen(false);
      if (notification.orderId) onOpenOrder(notification.orderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się otworzyć powiadomienia.');
      void refresh();
    } finally {
      setOpeningId('');
    }
  };

  const markAllRead = async () => {
    if (savingAll || notifications.length === 0) return;
    setSavingAll(true);
    setError('');
    try {
      await markAllNotificationsRead();
      setNotifications([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się oznaczyć powiadomień jako przeczytanych.');
    } finally {
      setSavingAll(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !isOpen;
          setIsOpen(next);
          if (next) void refresh();
        }}
        aria-label={unreadCount ? `Powiadomienia, nieprzeczytane: ${unreadCount}` : 'Powiadomienia'}
        aria-expanded={isOpen}
        aria-controls="enco-notification-panel"
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 transition-colors hover:bg-slate-700 hover:text-white focus:outline-none focus:ring-2 focus:ring-blue-400"
        title="Powiadomienia"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full border-2 border-slate-900 bg-rose-600 px-1 text-[10px] font-bold leading-none text-white">
            {countLabel}
          </span>
        )}
      </button>

      {isOpen && (
        <section
          id="enco-notification-panel"
          aria-label="Centrum powiadomień"
          className="absolute right-0 top-12 z-50 flex max-h-[min(70vh,620px)] w-[min(92vw,410px)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
        >
          <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold">Powiadomienia</h2>
              <p className="mt-0.5 text-[10px] text-slate-500">
                {unreadCount} nieprzeczytanych · {STREAM_LABELS[streamState]}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                aria-label="Odśwież powiadomienia"
                title="Odśwież"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-50"
              >
                {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => void markAllRead()}
                disabled={savingAll || unreadCount === 0}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {savingAll ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                Odczytaj wszystkie
              </button>
            </div>
          </header>

          {error && (
            <p role="alert" className="border-b border-rose-100 bg-rose-50 px-4 py-2 text-[11px] text-rose-700">
              {error}
            </p>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && orderedNotifications.length === 0 ? (
              <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
                <LoaderCircle className="h-4 w-4 animate-spin" /> Pobieranie powiadomień…
              </div>
            ) : orderedNotifications.length === 0 ? (
              <div className="p-8 text-center">
                <CircleCheck className="mx-auto mb-2 h-7 w-7 text-emerald-500" />
                <p className="text-xs font-semibold text-slate-700">Wszystko przeczytane</p>
                <p className="mt-1 text-[11px] text-slate-500">Nowe przypisania i zmiany statusów zadań pojawią się tutaj.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {orderedNotifications.map((notification) => (
                  <li key={notification.id}>
                    <button
                      type="button"
                      onClick={() => void openNotification(notification)}
                      disabled={openingId === notification.id}
                      className="group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-blue-50 disabled:opacity-60"
                    >
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-slate-800">{notification.title}</span>
                          <span className="shrink-0 text-[10px] text-slate-400">{formatNotificationDate(notification.createdAt)}</span>
                        </span>
                        <span className="mt-1 block whitespace-normal break-words text-[11px] leading-relaxed text-slate-600">
                          {notification.message}
                        </span>
                        <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700">
                          Otwórz powiązane zlecenie <ExternalLink className="h-3 w-3" />
                        </span>
                      </span>
                      {openingId === notification.id && <LoaderCircle className="mt-1 h-4 w-4 shrink-0 animate-spin text-blue-600" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <footer className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-[10px] text-slate-500">
            Powiadomienia są przypisane do konta użytkownika lub jego działu.
          </footer>
        </section>
      )}
    </div>
  );
};
