-- ENCO Flow 3.0 — Etap 2: Rdzeń Zleceń, Stacje (Multi-Station per ZL), Struktura A–N, Klienci i Załączniki

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  nip TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (name);

CREATE TABLE IF NOT EXISTS customer_contacts (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_contacts_customer_id ON customer_contacts (customer_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL DEFAULT '',
  contact_id TEXT NOT NULL DEFAULT '',
  contact_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  client TEXT NOT NULL DEFAULT '',
  project_name TEXT NOT NULL DEFAULT '',
  station_size TEXT NOT NULL DEFAULT '',
  departure_date TEXT NOT NULL DEFAULT '',
  original_departure_date TEXT NOT NULL DEFAULT '',
  general_notes TEXT NOT NULL DEFAULT '',
  additional_info TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (status IN ('NOT_STARTED', 'IN_PROGRESS', 'READY', 'PROBLEM')),
  version INTEGER NOT NULL DEFAULT 1,
  archived_at TIMESTAMPTZ,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_order_number ON orders (order_number);
CREATE INDEX IF NOT EXISTS idx_orders_departure_date ON orders (departure_date);
CREATE INDEX IF NOT EXISTS idx_orders_archived_at ON orders (archived_at);

CREATE TABLE IF NOT EXISTS order_stations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position_index INTEGER NOT NULL DEFAULT 0,
  station_code TEXT NOT NULL DEFAULT 'ST-1',
  station_name TEXT NOT NULL DEFAULT '',
  station_type TEXT NOT NULL DEFAULT '',
  station_size TEXT NOT NULL DEFAULT '',
  sections_an JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_stations_order_id ON order_stations (order_id, position_index);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  station_id TEXT NOT NULL REFERENCES order_stations(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'NOT_ORDERED' CHECK (status IN ('NOT_ORDERED', 'ORDERED', 'IN_PROGRESS', 'READY', 'PROBLEM', 'NOT_APPLICABLE')),
  order_date TEXT NOT NULL DEFAULT '',
  planned_date TEXT NOT NULL DEFAULT '',
  completed_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  position_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id, position_index);
CREATE INDEX IF NOT EXISTS idx_order_items_station_id ON order_items (station_id, position_index);
CREATE INDEX IF NOT EXISTS idx_order_items_type ON order_items (item_type);

CREATE TABLE IF NOT EXISTS order_attachments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  station_id TEXT REFERENCES order_stations(id) ON DELETE SET NULL,
  item_id TEXT REFERENCES order_items(id) ON DELETE SET NULL,
  folder_key TEXT NOT NULL DEFAULT '01_Dokumentacja_Glowna',
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL DEFAULT '',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  size_formatted TEXT NOT NULL DEFAULT '0 B',
  disk_relative_path TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_attachments_order_id ON order_attachments (order_id, folder_key);
CREATE INDEX IF NOT EXISTS idx_order_attachments_item_id ON order_attachments (item_id);
