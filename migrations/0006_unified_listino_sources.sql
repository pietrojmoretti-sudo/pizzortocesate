-- Fase 4: Fonti Catalogo Unificate & Listino Unico Multi-Sede
-- Nota: Le colonne aggiuntive su tabelle esistenti (ds_suppliers.enabled_*,
-- menu_items.min_stock, ds_variants.min_stock) sono gestite in modo idempotente
-- da ensureMultisedeSchema / ensureTableColumns così SQLite locale e D1 restano sicuri.

CREATE TABLE IF NOT EXISTS catalog_sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL, -- 'pizzorto' | 'dropsync' | 'manual_import'
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  url_or_domain TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  markup_pct REAL NOT NULL DEFAULT 0,
  enabled_cesate INTEGER NOT NULL DEFAULT 1,
  enabled_garbagnate INTEGER NOT NULL DEFAULT 1,
  enabled_arese INTEGER NOT NULL DEFAULT 1,
  product_count INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO catalog_sources (
  id, kind, name, description, url_or_domain, is_active, markup_pct,
  enabled_cesate, enabled_garbagnate, enabled_arese, product_count, last_synced_at, updated_at
) VALUES
  (
    'pizzorto_cesate',
    'pizzorto',
    'pizzorto.it/cesate/menu',
    'Gastronomia, Tegamino, Panzerotti, Panuozzi, Fritti, Pane',
    'https://pizzorto.it/cesate/menu/',
    1,
    0,
    1,
    0,
    0,
    0,
    NULL,
    datetime('now')
  ),
  (
    'pizzorto_arese',
    'pizzorto',
    'pizzorto.it/arese/menu',
    'Pizze classiche, Pizze fritte, Special Guest (deduplicato su master)',
    'https://pizzorto.it/arese/menu/',
    1,
    0,
    0,
    0,
    1,
    0,
    NULL,
    datetime('now')
  ),
  (
    'pizzorto_garbagnate',
    'pizzorto',
    'pizzorto.it/garbagnate/menu',
    'Menu Point Garbagnate Milanese (predisposizione automatica)',
    'https://pizzorto.it/garbagnate/menu/',
    1,
    0,
    0,
    1,
    0,
    0,
    NULL,
    datetime('now')
  );

CREATE INDEX IF NOT EXISTS idx_catalog_sources_kind ON catalog_sources(kind, is_active);
