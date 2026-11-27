-- Fase 5: DropSync B2B v2.1 (Categorie Master, Metadati Prodotti, Stripe Connect Direct Charge & Rimborsi)
-- Nota: Le colonne aggiuntive su menu_items e orders sono gestite in modo idempotente
-- da ensureMultisedeSchema / ensureTableColumns così SQLite locale e D1 restano sicuri.

CREATE TABLE IF NOT EXISTS ds_categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  full_path TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  products_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ds_categories_slug ON ds_categories(slug, sort_order);
