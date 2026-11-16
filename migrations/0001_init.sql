-- Pizz'Orto Point Cesate — Cloudflare D1 Schema

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_hours (
  day_of_week INTEGER PRIMARY KEY, -- 0=Domenica, 1=Lunedì ... 6=Sabato
  is_open INTEGER NOT NULL DEFAULT 1,
  open_morning TEXT NOT NULL DEFAULT '09:00',
  close_morning TEXT NOT NULL DEFAULT '13:30',
  open_afternoon TEXT NOT NULL DEFAULT '16:30',
  close_afternoon TEXT NOT NULL DEFAULT '20:00',
  pickup_slots TEXT NOT NULL DEFAULT '["10:00 - 13:00","17:00 - 19:30"]'
);

CREATE TABLE IF NOT EXISTS calendar_overrides (
  date TEXT PRIMARY KEY, -- YYYY-MM-DD
  is_open INTEGER NOT NULL,
  open_morning TEXT,
  close_morning TEXT,
  open_afternoon TEXT,
  close_afternoon TEXT,
  pickup_slots TEXT,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL, -- 'pizzorto_cesate' | 'pizzorto_arese' | 'local'
  source_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  manual_override INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'removed_from_source' | 'source_disabled' | 'local'
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_logs (
  id TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL,
  trigger_type TEXT NOT NULL, -- 'cron' | 'manual' | 'source_toggle'
  cesate_enabled INTEGER NOT NULL,
  arese_enabled INTEGER NOT NULL,
  added_count INTEGER NOT NULL DEFAULT 0,
  reactivated_count INTEGER NOT NULL DEFAULT 0,
  deactivated_count INTEGER NOT NULL DEFAULT 0,
  unchanged_count INTEGER NOT NULL DEFAULT 0,
  details_json TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,
  is_registered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  is_guest INTEGER NOT NULL DEFAULT 1,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  pickup_date TEXT NOT NULL,
  pickup_slot TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  total_amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'sent_to_lab' | 'ready_for_pickup' | 'picked_up' | 'cancelled'
  notification_log TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL,
  source TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_menu_items_source_active ON menu_items(source, is_active);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_date ON orders(pickup_date, status);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
