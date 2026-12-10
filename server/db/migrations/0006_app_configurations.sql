-- ENCO Flow 3.0 — trwały magazyn ustawień i konfiguracji aplikacji.
-- Klucze są stabilne, wartości JSONB pozwalają zachować istniejące formaty modułów.

CREATE TABLE IF NOT EXISTS app_configurations (
  config_key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_configurations_updated_at
  ON app_configurations (updated_at DESC);
