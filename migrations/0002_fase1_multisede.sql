-- Pizz'Orto Multi-Sede Fase 1 — Idempotent Additive Migration (D1 / SQLite)

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  order_prefix TEXT NOT NULL,
  pizzorto_slug TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO locations (id, name, short_name, address, phone, order_prefix, pizzorto_slug, is_active, sort_order, created_at)
VALUES
  ('cesate', 'Punto Pizz''Orto Cesate', 'Cesate', 'Via dei Mille 8, Cesate', '+39 392 079 7630', 'CS', 'cesate', 1, 1, '2026-11-18T00:00:00.000Z'),
  ('garbagnate', 'Pizz''Orto Garbagnate', 'Garbagnate', 'Via Venezia 3, Garbagnate Milanese', '+39 393 530 9716', 'GB', 'garbagnate', 1, 2, '2026-11-18T00:00:00.000Z'),
  ('arese', 'Pizz''Orto Arese', 'Arese', 'Via Mazzini 2/A, Arese', '+39 347 199 1123', 'AR', 'arese', 1, 3, '2026-11-18T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pin TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL, -- 'super_admin' | 'manager' | 'staff' | 'lab'
  location_id TEXT, -- NULL per super_admin e lab
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO admin_users (id, name, pin, role, location_id, is_active, created_at, updated_at)
VALUES
  ('usr_super_admin', 'Amministratore', '121212', 'super_admin', NULL, 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_mgr_cesate', 'Gabi', '011180', 'manager', 'cesate', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_mgr_garbagnate', 'Letizia', '021724', 'manager', 'garbagnate', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_mgr_arese', 'Simone', '081278', 'manager', 'arese', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_staff_cesate', 'Dipendente Cesate', '111111', 'staff', 'cesate', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_staff_garbagnate', 'Dipendente Garbagnate', '222222', 'staff', 'garbagnate', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_staff_arese', 'Dipendente Arese', '333333', 'staff', 'arese', 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z'),
  ('usr_lab_central', 'Laboratorio Centrale', '191919', 'lab', NULL, 1, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS location_menu_items (
  location_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  custom_price REAL,
  manual_override INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (location_id, menu_item_id)
);

CREATE TABLE IF NOT EXISTS location_store_hours (
  location_id TEXT NOT NULL,
  day_of_week INTEGER NOT NULL,
  is_open INTEGER NOT NULL DEFAULT 1,
  open_morning TEXT NOT NULL DEFAULT '09:00',
  close_morning TEXT NOT NULL DEFAULT '13:30',
  open_afternoon TEXT NOT NULL DEFAULT '16:30',
  close_afternoon TEXT NOT NULL DEFAULT '20:00',
  pickup_slots TEXT NOT NULL DEFAULT '["10:00 - 13:00","17:00 - 19:30"]',
  PRIMARY KEY (location_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS location_calendar_overrides (
  location_id TEXT NOT NULL,
  date TEXT NOT NULL,
  is_open INTEGER NOT NULL,
  open_morning TEXT,
  close_morning TEXT,
  open_afternoon TEXT,
  close_afternoon TEXT,
  pickup_slots TEXT,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (location_id, date)
);

CREATE INDEX IF NOT EXISTS idx_location_menu_items_loc ON location_menu_items(location_id, is_enabled);
CREATE INDEX IF NOT EXISTS idx_admin_users_pin ON admin_users(pin, is_active);

INSERT OR IGNORE INTO settings (key, value, updated_at)
VALUES
  ('payment_threshold_eur', '20.00', '2026-11-18T00:00:00.000Z'),
  ('consolidation_hour', '19', '2026-11-18T00:00:00.000Z'),
  ('sync_source_garbagnate', 'true', '2026-11-18T00:00:00.000Z');
