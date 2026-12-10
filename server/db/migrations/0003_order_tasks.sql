-- ENCO Flow 3.0 — trwały Plan działań
-- Wspólny rejestr działań powiązanych ze zleceniami; bez zależności od plików JSON.

CREATE TABLE IF NOT EXISTS order_tasks (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_number_snapshot TEXT NOT NULL DEFAULT '',
  project_name_snapshot TEXT NOT NULL DEFAULT '',
  client_snapshot TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  assignee_type TEXT NOT NULL CHECK (assignee_type IN ('department', 'person')),
  assignee_department TEXT CHECK (
    assignee_department IS NULL OR assignee_department IN (
      'dzial_handlowy', 'techniczny', 'logistyka', 'pyskowice', 'plochocinska'
    )
  ),
  assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  assignee_name TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL CHECK (due_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_tasks_due_date ON order_tasks (due_date, status);
CREATE INDEX IF NOT EXISTS idx_order_tasks_order_id ON order_tasks (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_tasks_assignee_department ON order_tasks (assignee_department, status);
CREATE INDEX IF NOT EXISTS idx_order_tasks_assignee_user ON order_tasks (assignee_user_id, status);
),
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_tasks_due_date ON order_tasks (due_date, status);
CREATE INDEX IF NOT EXISTS idx_order_tasks_order_id ON order_tasks (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_tasks_assignee_department ON order_tasks (assignee_department, status);
CREATE INDEX IF NOT EXISTS idx_order_tasks_assignee_user ON order_tasks (assignee_user_id, status);
