-- ENCO Flow 3.0 — trwałe powiadomienia i kanał live dla użytkowników/działów.

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  recipient_department TEXT CHECK (
    recipient_department IS NULL OR recipient_department IN (
      'dzial_handlowy', 'techniczny', 'logistyka', 'pyskowice', 'plochocinska'
    )
  ),
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  order_id TEXT NOT NULL DEFAULT '',
  task_id TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_display_name TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  CHECK (
    (recipient_user_id IS NOT NULL AND recipient_department IS NULL) OR
    (recipient_user_id IS NULL AND recipient_department IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications (recipient_user_id, created_at DESC)
  WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_department_unread
  ON notifications (recipient_department, created_at DESC)
  WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_task
  ON notifications (task_id, created_at DESC);
