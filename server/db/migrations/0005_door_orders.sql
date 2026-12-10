-- ENCO Flow 3.0 — trwały rejestr zamówień drzwi.
-- Pełny dokument zamówienia jest przechowywany jako JSONB, aby zachować historię
-- i rozszerzalne pola bez utraty danych legacy. Pola wyszukiwane mają indeksy.

CREATE TABLE IF NOT EXISTS door_orders (
  id TEXT PRIMARY KEY,
  position_index INTEGER NOT NULL DEFAULT 0,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_door_orders_document_number
  ON door_orders ((payload ->> 'numerDokumentu'));
CREATE INDEX IF NOT EXISTS idx_door_orders_due_date
  ON door_orders ((payload ->> 'terminZamowienia'));
CREATE INDEX IF NOT EXISTS idx_door_orders_delivery_date
  ON door_orders ((payload ->> 'terminDostawy'));
