-- Pizz'Orto Multi-Sede Fase 2 — Pagamenti Online & Notifiche Reali (D1 / SQLite Idempotent)

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  provider TEXT NOT NULL, -- 'stripe' | 'revolut' | 'satispay' | 'demo'
  provider_session_id TEXT NOT NULL,
  provider_payment_intent TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'created', -- 'created' | 'paid' | 'failed' | 'expired' | 'refunded'
  checkout_url TEXT,
  last_event_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  event_type TEXT NOT NULL, -- 'order_confirmed' | 'payment_paid' | 'ready_for_pickup' | 'lab_consolidated'
  channel TEXT NOT NULL, -- 'email' | 'sms' | 'whatsapp'
  provider TEXT NOT NULL, -- 'resend' | 'brevo' | 'twilio_sms' | 'twilio_whatsapp' | 'whatsapp_cloud' | 'log'
  recipient TEXT NOT NULL,
  subject TEXT,
  body_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, -- 'sent' | 'failed' | 'skipped'
  provider_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lab_dispatch_logs (
  id TEXT PRIMARY KEY,
  pickup_date TEXT NOT NULL,
  dispatch_type TEXT NOT NULL, -- 'auto_19' | 'manual'
  recipient_email TEXT NOT NULL,
  total_orders INTEGER NOT NULL DEFAULT 0,
  total_items INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, -- 'sent' | 'failed' | 'skipped'
  provider_message_id TEXT,
  error_message TEXT,
  sent_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_provider_session ON payment_transactions(provider, provider_session_id);
CREATE INDEX IF NOT EXISTS idx_payment_tx_order ON payment_transactions(order_id);
CREATE INDEX IF NOT EXISTS idx_notif_deliveries_order ON notification_deliveries(order_id, event_type);
CREATE INDEX IF NOT EXISTS idx_lab_dispatch_date ON lab_dispatch_logs(pickup_date, dispatch_type);

INSERT OR IGNORE INTO settings (key, value, updated_at)
VALUES
  ('lab_report_email', '', '2026-11-18T00:00:00.000Z');
