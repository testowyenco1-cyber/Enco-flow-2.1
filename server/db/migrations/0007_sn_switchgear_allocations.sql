-- ENCO Flow 3.0 — alokacje, odbiory i zwroty rozdzielnic SN.
-- Rezerwacje są przypisane do konkretnej stacji w ramach zlecenia.

CREATE TABLE IF NOT EXISTS sn_switchgear_allocations (
  id TEXT PRIMARY KEY,
  inventory_id TEXT NOT NULL REFERENCES sn_switchgear_inventory(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  station_id TEXT NOT NULL REFERENCES order_stations(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (
    status IN (
      'RESERVED',
      'SENT_TO_PYSKOWICE',
      'RECEIVED_PYSKOWICE',
      'INSTALLED',
      'DEMOUNTED',
      'CANCELLED'
    )
  ),
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sn_allocations_inventory_status
  ON sn_switchgear_allocations (inventory_id, status);
CREATE INDEX IF NOT EXISTS idx_sn_allocations_order_station
  ON sn_switchgear_allocations (order_id, station_id, status);
CREATE INDEX IF NOT EXISTS idx_sn_allocations_status_updated
  ON sn_switchgear_allocations (status, updated_at DESC);
