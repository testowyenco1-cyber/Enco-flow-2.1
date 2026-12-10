-- ENCO Flow 3.0 — trwały magazyn rozdzielnic SN.
-- Pozycje są współdzielone przez wszystkich użytkowników i audytowane.

CREATE TABLE IF NOT EXISTS sn_switchgear_inventory (
  id TEXT PRIMARY KEY,
  position_index INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL CHECK (type IN ('SIEMENS', 'XIRIA', 'RM_AIRSET', 'RM_AIRSET_STOEN')),
  category TEXT NOT NULL CHECK (category IN ('DELIVERED', 'TO_DELIVER', 'WAREHOUSE')),
  rodzaj TEXT NOT NULL DEFAULT '',
  ilosc INTEGER NOT NULL DEFAULT 0 CHECK (ilosc >= 0),
  termin_dostawy TEXT NOT NULL DEFAULT '',
  dostarczono BOOLEAN NOT NULL DEFAULT FALSE,
  nr_zamowienia TEXT NOT NULL DEFAULT '',
  projekt TEXT NOT NULL DEFAULT '',
  linked_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  lokalizacja TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sn_switchgear_type_category
  ON sn_switchgear_inventory (type, category, position_index);
CREATE INDEX IF NOT EXISTS idx_sn_switchgear_linked_order
  ON sn_switchgear_inventory (linked_order_id);
CREATE INDEX IF NOT EXISTS idx_sn_switchgear_delivery
  ON sn_switchgear_inventory (termin_dostawy, dostarczono);
