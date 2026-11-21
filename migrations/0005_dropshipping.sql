-- Pizz'Orto Multi-Point Fase 3 — Bottega Tipica & DropSync Engine (D1 / SQLite Idempotent)

CREATE TABLE IF NOT EXISTS ds_suppliers (
  id TEXT PRIMARY KEY, -- es. src_5d3caafd1b18 da DropSync o manual_<slug>
  name TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT '',
  strategy TEXT NOT NULL DEFAULT 'dropsync_api',
  product_count INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  default_markup_pct REAL NOT NULL DEFAULT 50,
  delivery_hub TEXT NOT NULL DEFAULT 'garbagnate',
  cutoff_dow INTEGER NOT NULL DEFAULT 1, -- 1 = Lunedì
  cutoff_time TEXT NOT NULL DEFAULT '13:00',
  last_synced_at TEXT,
  last_cursor TEXT,
  last_etag TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ds_variants (
  id TEXT PRIMARY KEY, -- ${menu_item_id}::${external_variant_id}
  menu_item_id TEXT NOT NULL,
  external_variant_id TEXT NOT NULL,
  sku TEXT,
  title TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}',
  supplier_price REAL,
  manual_price REAL,
  pricing_mode TEXT NOT NULL DEFAULT 'markup_pct', -- 'markup_pct' | 'manual'
  price REAL NOT NULL DEFAULT 0,
  availability TEXT NOT NULL DEFAULT 'in_stock', -- 'in_stock' | 'out_of_stock' | 'preorder' | 'backorder' | 'unknown'
  supplier_stock_qty INTEGER,
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ds_warehouse_stock (
  warehouse_id TEXT NOT NULL, -- 'garbagnate' | 'cesate' | 'arese'
  menu_item_id TEXT NOT NULL,
  variant_id TEXT NOT NULL DEFAULT '', -- '' per articoli semplici
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved_quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (warehouse_id, menu_item_id, variant_id)
);

CREATE TABLE IF NOT EXISTS ds_stock_movements (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  variant_id TEXT NOT NULL DEFAULT '',
  movement_type TEXT NOT NULL, -- 'load_from_supplier' | 'transfer_out' | 'transfer_in' | 'reserve_local' | 'release_local' | 'order_fulfillment' | 'point_request_load' | 'manual_adjust'
  quantity_delta INTEGER NOT NULL,
  batch_week TEXT,
  reference_id TEXT,
  actor_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ds_point_requests (
  id TEXT PRIMARY KEY,
  batch_week TEXT NOT NULL,
  location_id TEXT NOT NULL, -- 'cesate' | 'garbagnate' | 'arese'
  menu_item_id TEXT NOT NULL,
  variant_id TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL,
  logistics_status TEXT NOT NULL DEFAULT 'requested', -- 'requested' | 'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled'
  requested_by TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ds_sync_logs (
  id TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL,
  trigger_type TEXT NOT NULL, -- 'cron' | 'manual' | 'manual_import'
  sources_count INTEGER NOT NULL DEFAULT 0,
  added_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  deactivated_count INTEGER NOT NULL DEFAULT 0,
  missing_price_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, -- 'success' | 'partial' | 'error'
  error_message TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_ds_variants_item ON ds_variants(menu_item_id, is_active);
CREATE INDEX IF NOT EXISTS idx_ds_warehouse_stock_item ON ds_warehouse_stock(menu_item_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_ds_stock_movements_created ON ds_stock_movements(created_at);
CREATE INDEX IF NOT EXISTS idx_ds_point_requests_week ON ds_point_requests(batch_week, location_id, logistics_status);
CREATE INDEX IF NOT EXISTS idx_ds_sync_logs_ran_at ON ds_sync_logs(ran_at);

INSERT OR IGNORE INTO settings (key, value, updated_at)
VALUES
  ('ds_markup_pct', '50', '2026-11-20T00:00:00.000Z'),
  ('ds_delivery_fee', '5.00', '2026-11-20T00:00:00.000Z'),
  ('ds_free_delivery_threshold', '50.00', '2026-11-20T00:00:00.000Z'),
  ('ds_cutoff_dow', '1', '2026-11-20T00:00:00.000Z'),
  ('ds_cutoff_time', '13:00', '2026-11-20T00:00:00.000Z'),
  ('ds_last_sync_at', '', '2026-11-20T00:00:00.000Z'),
  ('ds_last_cursor', '', '2026-11-20T00:00:00.000Z'),
  ('ds_last_etag', '', '2026-11-20T00:00:00.000Z');
