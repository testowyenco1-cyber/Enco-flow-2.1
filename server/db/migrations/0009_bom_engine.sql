-- ENCO Flow 3.0 — wersjonowane reguły BOM, kalkulacje i wyjątki ręczne.

CREATE TABLE IF NOT EXISTS bom_rule_version_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_version INTEGER NOT NULL DEFAULT 0 CHECK (last_version >= 0)
);

INSERT INTO bom_rule_version_counter (id, last_version)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS bom_rule_sets (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE CHECK (version > 0),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  source_description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED')),
  rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  published_by_name TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bom_rule_sets_single_active
  ON bom_rule_sets ((status))
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_bom_rule_sets_version
  ON bom_rule_sets (version DESC);

CREATE TABLE IF NOT EXISTS bom_manual_exceptions (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  station_id TEXT NOT NULL REFERENCES order_stations(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('ADD', 'EXCLUDE')),
  target_line_id TEXT NOT NULL DEFAULT '',
  line JSONB,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (action = 'ADD' AND line IS NOT NULL AND target_line_id = '') OR
    (action = 'EXCLUDE' AND line IS NULL AND target_line_id <> '')
  )
);

CREATE INDEX IF NOT EXISTS idx_bom_manual_exceptions_station
  ON bom_manual_exceptions (order_id, station_id, active, created_at);

CREATE TABLE IF NOT EXISTS bom_calculations (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  station_id TEXT NOT NULL REFERENCES order_stations(id) ON DELETE CASCADE,
  rule_set_id TEXT NOT NULL REFERENCES bom_rule_sets(id) ON DELETE RESTRICT,
  rule_set_version INTEGER NOT NULL,
  input_snapshot JSONB NOT NULL,
  lines JSONB NOT NULL,
  manual_exceptions JSONB NOT NULL DEFAULT '[]'::jsonb,
  diff JSONB NOT NULL DEFAULT '{}'::jsonb,
  calculated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  calculated_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bom_calculations_station_history
  ON bom_calculations (order_id, station_id, created_at DESC);
