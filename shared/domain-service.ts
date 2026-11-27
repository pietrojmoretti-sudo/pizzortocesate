import {
  BOTTEGA_CHANNEL,
  adjustBottegaWarehouseStock as _adjustBottegaWarehouseStock,
  buildBottegaDailyEmailSection,
  createBottegaOrder,
  createBottegaPointRequest as _createBottegaPointRequest,
  dispatchPendingBottegaOrdersToDropSync as _dispatchPendingBottegaOrdersToDropSync,
  exportBottegaBatchCsv as _exportBottegaBatchCsv,
  finalizeBottegaOrderOnPaid,
  getBottegaAdminOverview as _getBottegaAdminOverview,
  getBottegaBatchSchedule,
  getBottegaMenuItems as _getBottegaMenuItems,
  getBottegaSettings as _getBottegaSettings,
  importBottegaManualFallback as _importBottegaManualFallback,
  listDropSyncOrdersForAdmin as _listDropSyncOrdersForAdmin,
  sanitizeBottegaCatalogForViewer,
  submitBottegaBatchToDropSync as _submitBottegaBatchToDropSync,
  syncBottegaFromDropSync as _syncBottegaFromDropSync,
  transferBottegaWarehouseStock as _transferBottegaWarehouseStock,
  updateBottegaLogisticsStatus as _updateBottegaLogisticsStatus,
  updateBottegaProductPricing as _updateBottegaProductPricing,
  updateBottegaSettings as _updateBottegaSettings,
  type DropSyncBatchSubmitResult,
  type DropSyncDailyDispatchSummary,
} from './bottega-service';
import type { DbClient } from './db-adapter';
import {
  calculateBottegaSellingPrice,
  createDropSyncStripeCheckout,
  getDropSyncConfig,
  getDropSyncOrder,
  verifyDropSyncWebhookSignature,
  type DropSyncEnv,
  type DropSyncOrderResponse,
} from './dropsync-client';
import { getGeneratedProductImage } from './generated-images';
import {
  cleanNotificationEnvValue,
  getNotificationCapabilities,
  sendRealEmail,
  sendRealSmsOrWhatsapp,
  type NotificationEnv,
} from './notification-providers';
import {
  cleanPaymentEnvValue,
  createCheckoutForOrder,
  getPaymentCapabilities,
  verifyProviderSession,
  type PaymentEnv,
} from './payment-providers';
import {
  buildSharedImageMap,
  fetchPizzortoSource,
  slugify,
  type ScrapedMenuItem,
} from './pizzorto-scraper';
import {
  AppError,
  claimWebhookEvent,
  hasDisallowedControlChars,
  hashSecretPbkdf2,
  isValidEmailAddress,
  isValidIsoDate,
  maskPersonName,
  recordSecurityAudit,
  resolveSessionSecret,
  sha256Hex,
  signOrderAccessToken,
  timingSafeEqualString,
  verifyOrderAccessToken,
  verifySecretPbkdf2,
} from './security';
import type {
  AdminRole,
  AdminSessionUser,
  AdminUserRow,
  AggregatedProductLine,
  AvailabilityResponse,
  AvailablePickupDate,
  BottegaFulfillmentMethod,
  BottegaLogisticsOverview,
  BottegaPointRequestRow,
  BottegaSettings,
  BottegaSupplierRow,
  BottegaSyncLogRow,
  BottegaVariantRow,
  CalendarOverrideRow,
  CatalogSourceRow,
  CustomerRow,
  FornoPointRequestRow,
  LabDispatchLogRow,
  LabReportResponse,
  LocationId,
  LocationMenuConfig,
  LocationMenuItemRow,
  LocationRow,
  LocationSortingSlip,
  MenuItem,
  MenuSource,
  NotificationDeliveryRow,
  OrderItemRow,
  OrderNotificationEntry,
  OrderRow,
  OrderStatus,
  PaymentChoice,
  PaymentProvider,
  PaymentStatus,
  PaymentTransactionRow,
  ProductChannel,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
  UnifiedListinoRow,
} from './types';

export const LOCATION_IDS: LocationId[] = ['cesate', 'garbagnate', 'arese'];

export function isValidLocationId(value: string | null | undefined): value is LocationId {
  return value === 'cesate' || value === 'garbagnate' || value === 'arese';
}

const LOCATIONS_SEED: Array<Omit<LocationRow, 'created_at'>> = [
  {
    id: 'cesate',
    name: "Punto Pizz'Orto Cesate",
    short_name: 'Cesate',
    address: 'Via dei Mille 8, Cesate',
    phone: '+39 392 079 7630',
    order_prefix: 'CS',
    pizzorto_slug: 'cesate',
    is_active: 1,
    sort_order: 1,
  },
  {
    id: 'garbagnate',
    name: "Pizz'Orto Garbagnate",
    short_name: 'Garbagnate',
    address: 'Via Venezia 3, Garbagnate Milanese',
    phone: '+39 393 530 9716',
    order_prefix: 'GB',
    pizzorto_slug: 'garbagnate',
    is_active: 1,
    sort_order: 2,
  },
  {
    id: 'arese',
    name: "Pizz'Orto Arese",
    short_name: 'Arese',
    address: 'Via Mazzini 2/A, Arese',
    phone: '+39 347 199 1123',
    order_prefix: 'AR',
    pizzorto_slug: 'arese',
    is_active: 1,
    sort_order: 3,
  },
];

const DEFAULT_ADMIN_USERS: Array<{
  id: string;
  name: string;
  pin: string;
  role: AdminRole;
  location_id: LocationId | null;
}> = [
  { id: 'usr_super_admin', name: 'Amministratore', pin: '121212', role: 'super_admin', location_id: null },
  { id: 'usr_mgr_cesate', name: 'Gabi', pin: '011180', role: 'manager', location_id: 'cesate' },
  { id: 'usr_mgr_garbagnate', name: 'Letizia', pin: '021724', role: 'manager', location_id: 'garbagnate' },
  { id: 'usr_mgr_arese', name: 'Simone', pin: '081278', role: 'manager', location_id: 'arese' },
  { id: 'usr_staff_cesate', name: 'Dipendente Cesate', pin: '111111', role: 'staff', location_id: 'cesate' },
  { id: 'usr_staff_garbagnate', name: 'Dipendente Garbagnate', pin: '222222', role: 'staff', location_id: 'garbagnate' },
  { id: 'usr_staff_arese', name: 'Dipendente Arese', pin: '333333', role: 'staff', location_id: 'arese' },
  { id: 'usr_warehouse_garbagnate', name: 'Magazzino Hub Garbagnate', pin: '444444', role: 'warehouse', location_id: 'garbagnate' },
  { id: 'usr_lab_central', name: 'Laboratorio Centrale', pin: '191919', role: 'lab', location_id: null },
];

const DEFAULT_HOURS_TEMPLATE: Array<{
  dow: number;
  open: number;
  om: string;
  cm: string;
  oa: string;
  ca: string;
  slots: string[];
}> = [
  { dow: 0, open: 1, om: '09:00', cm: '13:00', oa: '', ca: '', slots: ['09:30 - 11:30', '11:30 - 13:00'] },
  { dow: 1, open: 0, om: '', cm: '', oa: '', ca: '', slots: [] },
  { dow: 2, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
  { dow: 3, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
  { dow: 4, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
  { dow: 5, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
  { dow: 6, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:30', slots: ['10:00 - 13:00', '17:00 - 20:00'] },
];

const WEEKDAYS_IT = [
  'Domenica',
  'Lunedì',
  'Martedì',
  'Mercoledì',
  'Giovedì',
  'Venerdì',
  'Sabato',
];

const MONTHS_IT = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
];

function nowIso(): string {
  return new Date().toISOString();
}

export function getRomeDateTimeParts(referenceDate: Date = new Date()): {
  dateStr: string;
  timeStr: string;
  hour: number;
  minute: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(referenceDate);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const rawHour = Number(get('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get('minute'));
  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    hour,
    minute,
  };
}

function addDaysToIsoDate(dateStr: string, daysToAdd: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + daysToAdd));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getDayOfWeekFromIso(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function formatItalianDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MONTHS_IT[m - 1]} ${y}`;
}

async function ensureTableColumns(
  db: DbClient,
  table: string,
  columns: Array<[string, string]>
): Promise<void> {
  const existing = await db.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`);
  const existingSet = new Set(existing.map((c) => c.name));
  for (const [column, definition] of columns) {
    if (!existingSet.has(column)) {
      try {
        await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes('duplicate column')) {
          throw err;
        }
      }
    }
  }
}

async function ensureMultisedeSchema(db: DbClient): Promise<void> {
  await db.execRaw(`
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
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      pin TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      location_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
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
  `);

  await ensureTableColumns(db, 'menu_items', [
    ['canonical_slug', 'TEXT'],
    ['official_price', 'REAL'],
    ['source_presence', "TEXT NOT NULL DEFAULT '[]'"],
    ['owner_location_id', 'TEXT'],
    ['channel', "TEXT NOT NULL DEFAULT 'point_forno'"],
    ['external_id', 'TEXT'],
    ['supplier_id', 'TEXT'],
    ['supplier_name', 'TEXT'],
    ['supplier_sku', 'TEXT'],
    ['supplier_price', 'REAL'],
    ['pricing_mode', "TEXT NOT NULL DEFAULT 'markup_pct'"],
    ['markup_pct', 'REAL'],
    ['supplier_availability', "TEXT NOT NULL DEFAULT 'in_stock'"],
    ['has_variants', 'INTEGER NOT NULL DEFAULT 0'],
    ['missing_price', 'INTEGER NOT NULL DEFAULT 0'],
    ['dropsync_updated_at', 'TEXT'],
    ['min_stock', 'INTEGER NOT NULL DEFAULT 0'],
    ['brand', 'TEXT'],
    ['ean_gtin', 'TEXT'],
    ['unit_measure', 'TEXT'],
    ['pack_quantity', 'REAL'],
    ['format', 'TEXT'],
    ['category_slug', 'TEXT'],
    ['region', 'TEXT'],
    ['is_new', 'INTEGER NOT NULL DEFAULT 0'],
    ['short_description', 'TEXT'],
    ['long_description', 'TEXT'],
    ['price_net', 'REAL'],
    ['vat_rate', 'REAL'],
    ['images_json', 'TEXT'],
    ['attributes_json', 'TEXT'],
    ['is_orderable', 'INTEGER NOT NULL DEFAULT 1'],
  ]);

  await ensureTableColumns(db, 'orders', [
    ['location_id', "TEXT NOT NULL DEFAULT 'cesate'"],
    ['payment_required', 'INTEGER NOT NULL DEFAULT 0'],
    ['payment_status', "TEXT NOT NULL DEFAULT 'pay_on_pickup'"],
    ['payment_provider', 'TEXT'],
    ['payment_reference', 'TEXT'],
    ['paid_at', 'TEXT'],
    ['payment_checkout_url', 'TEXT'],
    ['ready_notified_at', 'TEXT'],
    ['channel', "TEXT NOT NULL DEFAULT 'point_forno'"],
    ['fulfillment_method', 'TEXT'],
    ['delivery_address', 'TEXT'],
    ['delivery_fee', 'REAL NOT NULL DEFAULT 0'],
    ['subtotal_amount', 'REAL'],
    ['batch_week', 'TEXT'],
    ['refunded_amount_cents', 'INTEGER NOT NULL DEFAULT 0'],
    ['refunded_at', 'TEXT'],
    ['dropsync_order_id', 'TEXT'],
    ['dropsync_checkout_session_id', 'TEXT'],
    ['application_fee_cents', 'INTEGER'],
  ]);

  await ensureTableColumns(db, 'order_items', [
    ['variant_id', 'TEXT'],
    ['variant_label', 'TEXT'],
    ['fulfillment_type', 'TEXT'],
    ['batch_week', 'TEXT'],
    ['logistics_status', 'TEXT'],
  ]);

  await ensureTableColumns(db, 'sync_logs', [
    ['garbagnate_enabled', 'INTEGER NOT NULL DEFAULT 1'],
  ]);

  await ensureTableColumns(db, 'admin_users', [
    ['pin_hash', 'TEXT'],
    ['pin_salt', 'TEXT'],
    ['pin_algo', "TEXT NOT NULL DEFAULT 'pbkdf2_sha256'"],
    ['pin_updated_at', 'TEXT'],
    ['token_version', 'INTEGER NOT NULL DEFAULT 1'],
  ]);

  await db.execRaw(`
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_session_id TEXT NOT NULL,
      provider_payment_intent TEXT,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'EUR',
      status TEXT NOT NULL DEFAULT 'created',
      checkout_url TEXT,
      last_event_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      event_type TEXT NOT NULL,
      channel TEXT NOT NULL,
      provider TEXT NOT NULL,
      recipient TEXT NOT NULL,
      subject TEXT,
      body_preview TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      provider_message_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lab_dispatch_logs (
      id TEXT PRIMARY KEY,
      pickup_date TEXT NOT NULL,
      dispatch_type TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      total_orders INTEGER NOT NULL DEFAULT 0,
      total_items INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      provider_message_id TEXT,
      error_message TEXT,
      sent_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_rate_limits (
      scope TEXT NOT NULL,
      subject_key TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      window_start TEXT NOT NULL,
      locked_until TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, subject_key)
    );
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      revoked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webhook_events (
      provider TEXT NOT NULL,
      event_id TEXT NOT NULL,
      order_id TEXT,
      received_at TEXT NOT NULL,
      PRIMARY KEY (provider, event_id)
    );
    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      actor_id TEXT,
      ip_hash TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ds_suppliers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT '',
      base_url TEXT NOT NULL DEFAULT '',
      strategy TEXT NOT NULL DEFAULT 'dropsync_api',
      product_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      default_markup_pct REAL NOT NULL DEFAULT 50,
      enabled_cesate INTEGER NOT NULL DEFAULT 1,
      enabled_garbagnate INTEGER NOT NULL DEFAULT 1,
      enabled_arese INTEGER NOT NULL DEFAULT 1,
      delivery_hub TEXT NOT NULL DEFAULT 'garbagnate',
      cutoff_dow INTEGER NOT NULL DEFAULT 1,
      cutoff_time TEXT NOT NULL DEFAULT '13:00',
      last_synced_at TEXT,
      last_cursor TEXT,
      last_etag TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ds_variants (
      id TEXT PRIMARY KEY,
      menu_item_id TEXT NOT NULL,
      external_variant_id TEXT NOT NULL,
      sku TEXT,
      title TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '{}',
      supplier_price REAL,
      manual_price REAL,
      pricing_mode TEXT NOT NULL DEFAULT 'markup_pct',
      price REAL NOT NULL DEFAULT 0,
      availability TEXT NOT NULL DEFAULT 'in_stock',
      supplier_stock_qty INTEGER,
      min_stock INTEGER NOT NULL DEFAULT 0,
      image_url TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ds_warehouse_stock (
      warehouse_id TEXT NOT NULL,
      menu_item_id TEXT NOT NULL,
      variant_id TEXT NOT NULL DEFAULT '',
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
      movement_type TEXT NOT NULL,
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
      location_id TEXT NOT NULL,
      menu_item_id TEXT NOT NULL,
      variant_id TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL,
      logistics_status TEXT NOT NULL DEFAULT 'requested',
      requested_by TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ds_sync_logs (
      id TEXT PRIMARY KEY,
      ran_at TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      sources_count INTEGER NOT NULL DEFAULT 0,
      added_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      deactivated_count INTEGER NOT NULL DEFAULT 0,
      missing_price_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT,
      details_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS catalog_sources (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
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
    INSERT OR IGNORE INTO catalog_sources
      (id, kind, name, description, url_or_domain, is_active, markup_pct, enabled_cesate, enabled_garbagnate, enabled_arese, product_count, last_synced_at, updated_at)
    VALUES
      ('pizzorto_cesate', 'pizzorto', 'Pizz''Orto Cesate (pizzorto.it/cesate/menu)', 'Menu forno ufficiale di Cesate', 'https://www.pizzorto.it/cesate/menu', 1, 0, 1, 0, 0, 0, NULL, '2026-01-01T00:00:00.000Z'),
      ('pizzorto_arese', 'pizzorto', 'Pizz''Orto Arese (pizzorto.it/arese/menu)', 'Menu forno ufficiale di Arese', 'https://www.pizzorto.it/arese/menu', 1, 0, 0, 0, 1, 0, NULL, '2026-01-01T00:00:00.000Z'),
      ('pizzorto_garbagnate', 'pizzorto', 'Pizz''Orto Garbagnate (pizzorto.it/garbagnate/menu)', 'Menu forno ufficiale di Garbagnate', 'https://www.pizzorto.it/garbagnate/menu', 1, 0, 0, 1, 0, 0, NULL, '2026-01-01T00:00:00.000Z');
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
    CREATE INDEX IF NOT EXISTS idx_ds_categories_slug ON ds_categories(slug);
    CREATE INDEX IF NOT EXISTS idx_orders_location_pickup ON orders(location_id, pickup_date, status);
    CREATE INDEX IF NOT EXISTS idx_menu_items_canonical_slug ON menu_items(canonical_slug);
    CREATE INDEX IF NOT EXISTS idx_menu_items_channel ON menu_items(channel, is_active);
    CREATE INDEX IF NOT EXISTS idx_orders_channel ON orders(channel, batch_week, payment_status);
    CREATE INDEX IF NOT EXISTS idx_ds_variants_item ON ds_variants(menu_item_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_ds_point_req_batch ON ds_point_requests(batch_week, location_id);
    CREATE INDEX IF NOT EXISTS idx_ds_stock_wh ON ds_warehouse_stock(warehouse_id, menu_item_id);
    CREATE INDEX IF NOT EXISTS idx_catalog_sources_kind ON catalog_sources(kind, is_active);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_provider_session ON payment_transactions(provider, provider_session_id);
    CREATE INDEX IF NOT EXISTS idx_payment_tx_order ON payment_transactions(order_id);
    CREATE INDEX IF NOT EXISTS idx_notif_deliveries_order ON notification_deliveries(order_id, event_type);
    CREATE INDEX IF NOT EXISTS idx_lab_dispatch_date ON lab_dispatch_logs(pickup_date, dispatch_type);
    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
    CREATE INDEX IF NOT EXISTS idx_security_audit_created ON security_audit_logs(created_at);
  `);

  await ensureTableColumns(db, 'ds_suppliers', [
    ['enabled_cesate', 'INTEGER NOT NULL DEFAULT 1'],
    ['enabled_garbagnate', 'INTEGER NOT NULL DEFAULT 1'],
    ['enabled_arese', 'INTEGER NOT NULL DEFAULT 1'],
  ]);
  await ensureTableColumns(db, 'ds_variants', [
    ['min_stock', 'INTEGER NOT NULL DEFAULT 0'],
  ]);
}

let initializedInMemory = false;
let initPromise: Promise<void> | null = null;

export function resetSeedCacheForTests(): void {
  initializedInMemory = false;
  initPromise = null;
}

export async function ensureSeeded(db: DbClient): Promise<void> {
  if (initializedInMemory) return;
  if (!initPromise) {
    initPromise = runEnsureSeeded(db).catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

async function runChunkedLocationMenuInserts(
  db: DbClient,
  rows: Array<{
    location_id: LocationId;
    menu_item_id: string;
    is_enabled: number;
    custom_price: number | null;
    manual_override: number;
    updated_at: string;
  }>
): Promise<void> {
  if (rows.length === 0) return;
  const CHUNK_SIZE = 15; // 15 * 6 = 90 params (< 100 D1 variable limit)
  const chunks: typeof rows[] = [];
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    chunks.push(rows.slice(i, i + CHUNK_SIZE));
  }
  const CONCURRENCY = 4;
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map((chunk) => {
        const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
        const params: unknown[] = [];
        for (const r of chunk) {
          params.push(
            r.location_id,
            r.menu_item_id,
            r.is_enabled,
            r.custom_price,
            r.manual_override,
            r.updated_at
          );
        }
        return db.run(
          `INSERT OR IGNORE INTO location_menu_items
            (location_id, menu_item_id, is_enabled, custom_price, manual_override, updated_at)
           VALUES ${placeholders}`,
          params
        );
      })
    );
  }
}

async function migrateAdminPinsToPbkdf2(db: DbClient): Promise<void> {
  const now = nowIso();
  const rows = await db.all<{
    id: string;
    pin: string;
    pin_hash?: string | null;
    pin_salt?: string | null;
  }>('SELECT id, pin, pin_hash, pin_salt FROM admin_users');

  for (const row of rows) {
    const needsMigration = !row.pin_hash || !row.pin_salt || !row.pin.startsWith('pbkdf2$');
    if (!needsMigration) continue;

    let hashed: { encoded: string; salt: string; hash: string };
    if (row.pin_hash && row.pin_salt) {
      hashed = { encoded: row.pin_hash, salt: row.pin_salt, hash: row.pin_hash };
    } else {
      const plainPin = row.pin && !row.pin.startsWith('pbkdf2$') ? row.pin : '121212';
      hashed = await hashSecretPbkdf2(plainPin);
    }

    await db.run(
      `UPDATE admin_users
       SET pin = ?,
           pin_hash = ?,
           pin_salt = ?,
           pin_algo = 'pbkdf2_sha256',
           pin_updated_at = COALESCE(pin_updated_at, ?),
           token_version = COALESCE(token_version, 1)
       WHERE id = ?`,
      [`pbkdf2$${row.id}`, hashed.encoded, hashed.salt, now, row.id]
    );
  }

  // Remove legacy plaintext admin_pin setting if present
  await db.run("DELETE FROM settings WHERE key = 'admin_pin'").catch(() => {});
}

async function runEnsureSeeded(db: DbClient): Promise<void> {
  try {
    const [fase2Check, hardeningCheck, fase3Check, fase3V2Check, rbacV1Check, dropsyncV2Check] =
      await Promise.all([
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['seeded_fase2_v1']),
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
          'seeded_hardening_v1',
        ]),
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['seeded_fase3_v1']),
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['seeded_fase3_v2']),
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['seeded_rbac_v1']),
        db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', [
          'seeded_dropsync_v2',
        ]),
      ]);
    if (
      fase2Check?.value === 'true' &&
      hardeningCheck?.value === 'true' &&
      fase3Check?.value === 'true' &&
      fase3V2Check?.value === 'true' &&
      rbacV1Check?.value === 'true' &&
      dropsyncV2Check?.value === 'true'
    ) {
      initializedInMemory = true;
      return;
    }
  } catch {
    // Table may not exist yet; proceed with full schema + seed
  }

  await ensureMultisedeSchema(db);

  const now = nowIso();
  const defaultSettings: Array<[string, string]> = [
    ['point_name', "Pizz'Orto Multi-Point"],
    ['point_address', 'Cesate · Garbagnate Milanese · Arese'],
    ['point_phone', '+39 392 079 7630'],
    ['cutoff_hour', '18'],
    ['consolidation_hour', '19'],
    ['payment_threshold_eur', '20.00'],
    ['lab_report_email', ''],
    ['sync_source_cesate', 'true'],
    ['sync_source_arese', 'true'],
    ['sync_source_garbagnate', 'true'],
    ['ds_markup_pct', '50'],
    ['ds_delivery_fee', '5.00'],
    ['ds_free_delivery_threshold', '50.00'],
    ['ds_cutoff_dow', '1'],
    ['ds_cutoff_time', '13:00'],
    ['ds_last_sync_at', ''],
    ['ds_last_cursor', ''],
    ['ds_last_etag', ''],
  ];

  const existingAdminCount = await db.first<{ cnt: number }>('SELECT COUNT(*) as cnt FROM admin_users');
  const seededAdminsWithHashes =
    (existingAdminCount?.cnt ?? 0) === 0
      ? await Promise.all(
          DEFAULT_ADMIN_USERS.map(async (u) => ({
            ...u,
            hashed: await hashSecretPbkdf2(u.pin),
          }))
        )
      : [];

  // Batched multi-row inserts (all strictly <= 80 params for Cloudflare D1 100-param limit)
  await Promise.all([
    db.run(
      `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ${defaultSettings
        .map(() => '(?, ?, ?)')
        .join(', ')}`,
      defaultSettings.flatMap(([k, v]) => [k, v, now])
    ),
    db.run(
      `INSERT OR IGNORE INTO locations
        (id, name, short_name, address, phone, order_prefix, pizzorto_slug, is_active, sort_order, created_at)
       VALUES ${LOCATIONS_SEED.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      LOCATIONS_SEED.flatMap((loc) => [
        loc.id,
        loc.name,
        loc.short_name,
        loc.address,
        loc.phone,
        loc.order_prefix,
        loc.pizzorto_slug,
        loc.is_active,
        loc.sort_order,
        now,
      ])
    ),
    ...(seededAdminsWithHashes.length > 0
      ? [
          db.run(
            `INSERT OR IGNORE INTO admin_users
              (id, name, pin, pin_hash, pin_salt, pin_algo, pin_updated_at, token_version, role, location_id, is_active, created_at, updated_at)
             VALUES ${seededAdminsWithHashes
               .map(() => "(?, ?, ?, ?, ?, 'pbkdf2_sha256', ?, 1, ?, ?, 1, ?, ?)")
               .join(', ')}`,
            seededAdminsWithHashes.flatMap((u) => [
              u.id,
              u.name,
              `pbkdf2$${u.id}`,
              u.hashed.encoded,
              u.hashed.salt,
              now,
              u.role,
              u.location_id,
              now,
              now,
            ])
          ),
        ]
      : []),
    db.run(
      `INSERT OR IGNORE INTO store_hours
        (day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
       VALUES ${DEFAULT_HOURS_TEMPLATE.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      DEFAULT_HOURS_TEMPLATE.flatMap((h) => [
        h.dow,
        h.open,
        h.om,
        h.cm,
        h.oa,
        h.ca,
        JSON.stringify(h.slots),
      ])
    ),
  ]);

  await migrateAdminPinsToPbkdf2(db);

  // Seed per-location store hours using 1 count check query
  const locHoursCounts = await db.all<{ location_id: string; cnt: number }>(
    'SELECT location_id, COUNT(*) as cnt FROM location_store_hours GROUP BY location_id'
  );
  const existingHoursLocs = new Set(
    locHoursCounts.filter((r) => r.cnt > 0).map((r) => r.location_id)
  );

  for (const locId of LOCATION_IDS) {
    if (existingHoursLocs.has(locId)) continue;
    let insertedFromLegacy = false;
    if (locId === 'cesate') {
      const legacyHours = await db.all<StoreHoursRow>('SELECT * FROM store_hours ORDER BY day_of_week ASC');
      if (legacyHours.length > 0) {
        insertedFromLegacy = true;
        await db.run(
          `INSERT OR IGNORE INTO location_store_hours
            (location_id, day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
           VALUES ${legacyHours.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
          legacyHours.flatMap((row) => [
            'cesate',
            row.day_of_week,
            row.is_open,
            row.open_morning,
            row.close_morning,
            row.open_afternoon,
            row.close_afternoon,
            row.pickup_slots,
          ])
        );
        const legacyOverrides = await db.all<CalendarOverrideRow>('SELECT * FROM calendar_overrides');
        if (legacyOverrides.length > 0) {
          for (let i = 0; i < legacyOverrides.length; i += 8) {
            const chunk = legacyOverrides.slice(i, i + 8);
            await db.run(
              `INSERT OR IGNORE INTO location_calendar_overrides
                (location_id, date, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots, note, updated_at)
               VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
              chunk.flatMap((ov) => [
                'cesate',
                ov.date,
                ov.is_open,
                ov.open_morning,
                ov.close_morning,
                ov.open_afternoon,
                ov.close_afternoon,
                ov.pickup_slots,
                ov.note,
                ov.updated_at,
              ])
            );
          }
        }
      }
    }

    if (!insertedFromLegacy) {
      await db.run(
        `INSERT OR IGNORE INTO location_store_hours
          (location_id, day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
         VALUES ${DEFAULT_HOURS_TEMPLATE.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        DEFAULT_HOURS_TEMPLATE.flatMap((h) => [
          locId,
          h.dow,
          h.open,
          h.om,
          h.cm,
          h.oa,
          h.ca,
          JSON.stringify(h.slots),
        ])
      );
    }
  }

  // Exclusive local products of Point Cesate (if not yet seeded)
  const localSpecialBreads = [
    {
      id: 'local__pane-alle-noci',
      name: 'Pane alle Noci (Point Cesate)',
      category: 'Il Nostro Pane Speciale',
      description: 'Pane artigianale cotto a legna arricchito con noci croccanti selezionate (al kg).',
      price: 7.5,
      sort_order: 1,
      owner_location_id: 'cesate' as LocationId,
    },
    {
      id: 'local__pane-ai-semi-di-sesamo',
      name: 'Pane ai Semi di Sesamo (Point Cesate)',
      category: 'Il Nostro Pane Speciale',
      description: 'Pagnotta croccante a lievitazione naturale ricoperta di semi di sesamo tostati (al kg).',
      price: 6.5,
      sort_order: 2,
      owner_location_id: 'cesate' as LocationId,
    },
  ];

  await db.run(
    `INSERT OR IGNORE INTO menu_items
      (id, name, category, description, price, official_price, canonical_slug, source, source_url, source_presence, owner_location_id, image_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
     VALUES ${localSpecialBreads
       .map(() => "(?, ?, ?, ?, ?, ?, ?, 'local', NULL, '[]', ?, ?, 1, 0, 'local', ?, ?, ?, ?)")
       .join(', ')}`,
    localSpecialBreads.flatMap((bread) => [
      bread.id,
      bread.name,
      bread.category,
      bread.description,
      bread.price,
      bread.price,
      slugify(bread.name),
      bread.owner_location_id,
      getGeneratedProductImage(bread.id, bread.name),
      bread.sort_order,
      now,
      now,
      now,
    ])
  );

  const migratedFlag = await db.first<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    ['seeded_multisede_v1']
  );

  if (!migratedFlag) {
    await migrateExistingCatalogToMaster(db);
    await db.run(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?), (?, ?, ?)`,
      ['seeded_multisede_v1', 'true', now, 'seeded_v1', 'true', now]
    );
  }

  const migratedV2Flag = await db.first<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    ['seeded_multisede_v2']
  );

  if (!migratedV2Flag) {
    // Activate Arese source & catalog items that were legacy 'source_disabled' under single-Point Cesate
    await Promise.all([
      db.run(
        `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, 'true', ?), (?, 'true', ?)`,
        ['sync_source_arese', now, 'sync_source_garbagnate', now]
      ),
      db.run(
        `UPDATE menu_items
         SET is_active = 1, sync_status = 'active', updated_at = ?
         WHERE sync_status = 'source_disabled' AND source_presence LIKE '%"arese"%'`,
        [now]
      ),
      db.run(
        `UPDATE location_menu_items
         SET is_enabled = 1, updated_at = ?
         WHERE location_id = 'arese'
           AND manual_override = 0
           AND menu_item_id IN (
             SELECT id FROM menu_items
             WHERE source_presence LIKE '%"arese"%' AND sync_status != 'removed_from_source'
           )`,
        [now]
      ),
    ]);
    await db.run(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['seeded_multisede_v2', 'true', now]
    );
  }

  const existingMasterCount = await db.first<{ cnt: number }>(
    "SELECT COUNT(*) as cnt FROM menu_items WHERE source != 'local' AND COALESCE(channel, 'point_forno') = 'point_forno'"
  );
  if ((existingMasterCount?.cnt ?? 0) === 0) {
    try {
      await syncMenuFromPizzorto(db, 'manual');
    } catch (err) {
      console.error('Initial sync warning:', err);
    }
  }

  const fase3V2Flag = await db.first<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    ['seeded_fase3_v2']
  );
  if (!fase3V2Flag || fase3V2Flag.value !== 'true') {
    const srcSettings = await db.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('sync_source_cesate', 'sync_source_arese', 'sync_source_garbagnate')"
    );
    const srcSettingMap = new Map(srcSettings.map((s) => [s.key, s.value]));
    await Promise.all([
      db.run(
        `UPDATE menu_items
         SET price = COALESCE(official_price, price),
             markup_pct = COALESCE(markup_pct, 0),
             pricing_mode = COALESCE(pricing_mode, 'markup_pct'),
             min_stock = COALESCE(min_stock, 0),
             updated_at = ?
         WHERE COALESCE(channel, 'point_forno') = 'point_forno'
           AND COALESCE(pricing_mode, 'markup_pct') != 'manual'`,
        [now]
      ),
      db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
        (srcSettingMap.get('sync_source_cesate') ?? 'true') === 'true' ? 1 : 0,
        now,
        'pizzorto_cesate',
      ]),
      db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
        (srcSettingMap.get('sync_source_arese') ?? 'true') === 'true' ? 1 : 0,
        now,
        'pizzorto_arese',
      ]),
      db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
        (srcSettingMap.get('sync_source_garbagnate') ?? 'true') === 'true' ? 1 : 0,
        now,
        'pizzorto_garbagnate',
      ]),
    ]);
  }

  // Seed warehouse user (Magazzino Hub Garbagnate) on existing installations if missing
  const warehouseCount = await db.first<{ cnt: number }>(
    "SELECT COUNT(*) as cnt FROM admin_users WHERE role = 'warehouse'"
  );
  if ((warehouseCount?.cnt ?? 0) === 0) {
    const whSeed = DEFAULT_ADMIN_USERS.find((u) => u.role === 'warehouse');
    if (whSeed) {
      const hashed = await hashSecretPbkdf2(whSeed.pin);
      await db.run(
        `INSERT OR IGNORE INTO admin_users
          (id, name, pin, pin_hash, pin_salt, pin_algo, pin_updated_at, token_version, role, location_id, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pbkdf2_sha256', ?, 1, ?, ?, 1, ?, ?)`,
        [
          whSeed.id,
          whSeed.name,
          `pbkdf2$${whSeed.id}`,
          hashed.encoded,
          hashed.salt,
          now,
          whSeed.role,
          whSeed.location_id,
          now,
          now,
        ]
      );
    }
  }

  await db.run(
    `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)`,
    [
      'seeded_fase2_v1',
      'true',
      now,
      'seeded_hardening_v1',
      'true',
      now,
      'seeded_fase3_v1',
      'true',
      now,
      'seeded_fase3_v2',
      'true',
      now,
      'seeded_rbac_v1',
      'true',
      now,
      'seeded_dropsync_v2',
      'true',
      now,
    ]
  );

  initializedInMemory = true;
}

async function migrateExistingCatalogToMaster(db: DbClient): Promise<void> {
  const now = nowIso();
  const rows = await db.all<MenuItem>(
    "SELECT * FROM menu_items WHERE COALESCE(channel, 'point_forno') = 'point_forno' ORDER BY created_at ASC"
  );
  if (rows.length === 0) return;

  const locMenuInserts: Array<{
    location_id: LocationId;
    menu_item_id: string;
    is_enabled: number;
    custom_price: number | null;
    manual_override: number;
    updated_at: string;
  }> = [];

  const localUpdates: Array<{
    id: string;
    canonical_slug: string;
    official_price: number;
    owner_location_id: LocationId;
  }> = [];

  // 1. Handle exclusive local items
  for (const row of rows) {
    if (row.source === 'local') {
      const owner: LocationId = isValidLocationId(row.owner_location_id)
        ? row.owner_location_id
        : 'cesate';
      const cSlug = row.canonical_slug || slugify(row.name);
      const offPrice = row.official_price ?? row.price;
      localUpdates.push({
        id: row.id,
        canonical_slug: cSlug,
        official_price: offPrice,
        owner_location_id: owner,
      });
      for (const locId of LOCATION_IDS) {
        const enabled = locId === owner ? (row.is_active === 1 ? 1 : 0) : 0;
        locMenuInserts.push({
          location_id: locId,
          menu_item_id: row.id,
          is_enabled: enabled,
          custom_price: null,
          manual_override: 0,
          updated_at: now,
        });
      }
    }
  }

  if (localUpdates.length > 0) {
    await Promise.all(
      localUpdates.map((u) =>
        db.run(
          `UPDATE menu_items
           SET canonical_slug = ?, official_price = ?, owner_location_id = ?, source_presence = '[]'
           WHERE id = ?`,
          [u.canonical_slug, u.official_price, u.owner_location_id, u.id]
        )
      )
    );
  }

  // 2. Deduplicate synced items by canonical_slug
  const syncedRows = rows.filter((r) => r.source !== 'local');
  const groups = new Map<string, MenuItem[]>();
  for (const row of syncedRows) {
    const cSlug = row.canonical_slug || slugify(row.name);
    const list = groups.get(cSlug) ?? [];
    list.push(row);
    groups.set(cSlug, list);
  }

  const masterUpdates: Array<{
    id: string;
    canonical_slug: string;
    official_price: number;
    source_presence: string;
  }> = [];
  const dupReassigns: Array<{ primaryId: string; dupId: string }> = [];

  for (const [cSlug, group] of groups.entries()) {
    group.sort((a, b) => {
      const rank = (x: MenuItem) =>
        x.source === 'pizzorto_master' ? 0 : x.source === 'pizzorto_cesate' ? 1 : 2;
      return rank(a) - rank(b);
    });

    const primary = group[0];
    const presence = new Set<LocationId>();
    const priceByLoc = new Map<LocationId, { price: number; active: boolean; manual: boolean }>();

    for (const item of group) {
      let locKey: LocationId | null = null;
      if (item.source === 'pizzorto_cesate') locKey = 'cesate';
      else if (item.source === 'pizzorto_arese') locKey = 'arese';
      else if (item.source === 'pizzorto_garbagnate') locKey = 'garbagnate';

      if (locKey) {
        if (item.sync_status !== 'removed_from_source') {
          presence.add(locKey);
        }
        const activeInLegacy =
          item.is_active === 1 ||
          (locKey === 'arese' && item.sync_status === 'source_disabled' && item.manual_override === 0);
        priceByLoc.set(locKey, {
          price: item.price,
          active: activeInLegacy,
          manual: item.manual_override === 1,
        });
      }
      try {
        const parsed = JSON.parse(item.source_presence || '[]') as LocationId[];
        for (const p of parsed) {
          if (isValidLocationId(p)) presence.add(p);
        }
      } catch {
        // ignore
      }
    }

    const officialPrice = primary.official_price ?? primary.price;
    const presenceArr = Array.from(presence);

    masterUpdates.push({
      id: primary.id,
      canonical_slug: cSlug,
      official_price: officialPrice,
      source_presence: JSON.stringify(presenceArr),
    });

    for (const locId of LOCATION_IDS) {
      const info = priceByLoc.get(locId);
      let enabled = 0;
      let customPrice: number | null = null;
      let manualOverride = 0;

      if (info) {
        enabled = info.active ? 1 : 0;
        manualOverride = info.manual ? 1 : 0;
        if (Math.abs(info.price - officialPrice) > 0.001) {
          customPrice = info.price;
        }
      } else if (locId === 'garbagnate') {
        const cesateInfo = priceByLoc.get('cesate');
        enabled = cesateInfo?.active ? 1 : 0;
      }

      locMenuInserts.push({
        location_id: locId,
        menu_item_id: primary.id,
        is_enabled: enabled,
        custom_price: customPrice,
        manual_override: manualOverride,
        updated_at: now,
      });
    }

    for (const dup of group.slice(1)) {
      dupReassigns.push({ primaryId: primary.id, dupId: dup.id });
    }
  }

  // Batch UPDATE menu_items using CASE WHEN (12 items * 7 params = 84 params < 100 D1 limit)
  const MASTER_CHUNK = 12;
  const masterChunks: typeof masterUpdates[] = [];
  for (let i = 0; i < masterUpdates.length; i += MASTER_CHUNK) {
    masterChunks.push(masterUpdates.slice(i, i + MASTER_CHUNK));
  }
  for (let i = 0; i < masterChunks.length; i += 4) {
    await Promise.all(
      masterChunks.slice(i, i + 4).map((chunk) => {
        const slugCases = chunk.map(() => 'WHEN ? THEN ?').join(' ');
        const priceCases = chunk.map(() => 'WHEN ? THEN ?').join(' ');
        const presCases = chunk.map(() => 'WHEN ? THEN ?').join(' ');
        const inList = chunk.map(() => '?').join(', ');
        const params: unknown[] = [
          ...chunk.flatMap((c) => [c.id, c.canonical_slug]),
          ...chunk.flatMap((c) => [c.id, c.official_price]),
          ...chunk.flatMap((c) => [c.id, c.source_presence]),
          ...chunk.map((c) => c.id),
        ];
        return db.run(
          `UPDATE menu_items
           SET canonical_slug = CASE id ${slugCases} END,
               official_price = CASE id ${priceCases} END,
               source_presence = CASE id ${presCases} END,
               owner_location_id = NULL,
               is_active = 1
           WHERE id IN (${inList})`,
          params
        );
      })
    );
  }

  // Batch INSERT OR IGNORE into location_menu_items
  await runChunkedLocationMenuInserts(db, locMenuInserts);

  // Batch duplicate order_items reassignment & deletion
  if (dupReassigns.length > 0) {
    for (let i = 0; i < dupReassigns.length; i += 6) {
      await Promise.all(
        dupReassigns.slice(i, i + 6).map((d) =>
          db.run('UPDATE order_items SET menu_item_id = ? WHERE menu_item_id = ?', [
            d.primaryId,
            d.dupId,
          ])
        )
      );
    }
    for (let i = 0; i < dupReassigns.length; i += 40) {
      const dupIds = dupReassigns.slice(i, i + 40).map((d) => d.dupId);
      const placeholders = dupIds.map(() => '?').join(', ');
      await Promise.all([
        db.run(`DELETE FROM location_menu_items WHERE menu_item_id IN (${placeholders})`, dupIds),
        db.run(`DELETE FROM menu_items WHERE id IN (${placeholders})`, dupIds),
      ]);
    }
  }
}

export async function getLocations(db: DbClient): Promise<LocationRow[]> {
  await ensureSeeded(db);
  return db.all<LocationRow>('SELECT * FROM locations ORDER BY sort_order ASC');
}

export async function getLocationById(db: DbClient, locationId: LocationId): Promise<LocationRow> {
  await ensureSeeded(db);
  const loc = await db.first<LocationRow>('SELECT * FROM locations WHERE id = ?', [locationId]);
  if (!loc) throw new Error(`Sede non trovata: ${locationId}`);
  return loc;
}

export async function getPublicSettings(
  db: DbClient,
  paymentEnv?: PaymentEnv & DropSyncEnv,
  dropSyncEnv?: DropSyncEnv
): Promise<PublicSettings> {
  await ensureSeeded(db);
  const effectiveDsEnv = dropSyncEnv || paymentEnv;
  const [rows, bottega] = await Promise.all([
    db.all<{ key: string; value: string }>('SELECT key, value FROM settings'),
    _getBottegaSettings(db, effectiveDsEnv),
  ]);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    point_name: map.get('point_name') ?? "Pizz'Orto Multi-Point",
    point_address: map.get('point_address') ?? 'Cesate · Garbagnate Milanese · Arese',
    point_phone: map.get('point_phone') ?? '+39 392 079 7630',
    cutoff_hour: Number(map.get('cutoff_hour') ?? '18'),
    consolidation_hour: Number(map.get('consolidation_hour') ?? '19'),
    payment_threshold_eur: Number(map.get('payment_threshold_eur') ?? '20.00'),
    sync_source_cesate: (map.get('sync_source_cesate') ?? 'true') === 'true',
    sync_source_arese: (map.get('sync_source_arese') ?? 'true') === 'true',
    sync_source_garbagnate: (map.get('sync_source_garbagnate') ?? 'true') === 'true',
    last_sync_at: map.get('last_sync_at') ?? null,
    lab_report_email: map.get('lab_report_email') ?? '',
    bottega,
    ...(paymentEnv ? { payment_capabilities: getPaymentCapabilities(paymentEnv) } : {}),
  };
}

export async function verifyAdminUser(
  db: DbClient,
  pin: string,
  envPasscode?: string
): Promise<(AdminSessionUser & { token_version: number }) | null> {
  await ensureSeeded(db);
  const trimmed = (pin || '').trim();
  if (!trimmed || trimmed.length > 32) return null;

  const activeUsers = await db.all<
    AdminUserRow & { pin_hash?: string | null; pin_salt?: string | null; token_version?: number }
  >(
    'SELECT id, name, pin, pin_hash, pin_salt, role, location_id, is_active, token_version FROM admin_users WHERE is_active = 1'
  );

  for (const user of activeUsers) {
    if (user.pin_hash) {
      const matched = await verifySecretPbkdf2(trimmed, user.pin_hash, user.pin_salt);
      if (matched) {
        return {
          id: user.id,
          name: user.name,
          role: user.role as AdminRole,
          location_id: isValidLocationId(user.location_id) ? user.location_id : null,
          token_version: Number(user.token_version ?? 1),
        };
      }
    } else if (user.pin && !user.pin.startsWith('pbkdf2$') && timingSafeEqualString(trimmed, user.pin)) {
      const hashed = await hashSecretPbkdf2(trimmed);
      await db.run(
        `UPDATE admin_users
         SET pin = ?, pin_hash = ?, pin_salt = ?, pin_algo = 'pbkdf2_sha256', pin_updated_at = ?
         WHERE id = ?`,
        [`pbkdf2$${user.id}`, hashed.encoded, hashed.salt, nowIso(), user.id]
      );
      return {
        id: user.id,
        name: user.name,
        role: user.role as AdminRole,
        location_id: isValidLocationId(user.location_id) ? user.location_id : null,
        token_version: Number(user.token_version ?? 1),
      };
    }
  }

  const cleanEnvPasscode = cleanPaymentEnvValue(envPasscode);
  if (cleanEnvPasscode && timingSafeEqualString(trimmed, cleanEnvPasscode)) {
    return {
      id: 'env_super_admin',
      name: 'Amministratore',
      role: 'super_admin',
      location_id: null,
      token_version: 1,
    };
  }

  return null;
}

export async function validateActiveAdminSession(
  db: DbClient,
  claims: { sub: string; ver: number; name: string; role: AdminRole; loc: LocationId | null }
): Promise<AdminSessionUser | null> {
  await ensureSeeded(db);
  if (claims.sub === 'env_super_admin') {
    return {
      id: claims.sub,
      name: claims.name,
      role: claims.role,
      location_id: claims.loc,
    };
  }

  const user = await db.first<{
    id: string;
    name: string;
    role: string;
    location_id: string | null;
    is_active: number;
    token_version: number;
  }>(
    'SELECT id, name, role, location_id, is_active, token_version FROM admin_users WHERE id = ? AND is_active = 1',
    [claims.sub]
  );

  if (!user) return null;
  if (Number(user.token_version ?? 1) !== Number(claims.ver ?? 1)) {
    return null;
  }

  return {
    id: user.id,
    name: user.name,
    role: user.role as AdminRole,
    location_id: isValidLocationId(user.location_id) ? user.location_id : null,
  };
}

export async function verifyAdminPin(db: DbClient, pin: string): Promise<boolean> {
  const user = await verifyAdminUser(db, pin);
  return user !== null;
}

export async function getAdminUsers(
  db: DbClient,
  actor: AdminSessionUser
): Promise<AdminUserRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato: accesso riservato a Super Admin o Manager.', 403);
  }
  const whereClause =
    actor.role === 'manager' ? "WHERE role = 'staff' AND location_id = ?" : '';
  const params = actor.role === 'manager' ? [actor.location_id || 'cesate'] : [];
  const rows = await db.all<{
    id: string;
    name: string;
    role: AdminRole;
    location_id: LocationId | null;
    is_active: number;
    pin_updated_at: string | null;
    token_version: number;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, name, role, location_id, is_active, pin_updated_at, token_version, created_at, updated_at
     FROM admin_users
     ${whereClause}
     ORDER BY CASE role
       WHEN 'super_admin' THEN 0
       WHEN 'manager' THEN 1
       WHEN 'warehouse' THEN 2
       WHEN 'staff' THEN 3
       ELSE 4
     END, location_id ASC, name ASC`,
    params
  );
  return rows.map((u) => ({
    ...u,
    pin_configured: true,
  }));
}

export async function upsertAdminUser(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    id?: string;
    name: string;
    pin?: string;
    role: AdminRole;
    location_id?: LocationId | null;
    is_active?: boolean;
  }
): Promise<AdminUserRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato: solo Super Admin e Manager possono gestire le utenze.', 403);
  }

  const name = (input.name || '').trim();
  const pin = (input.pin || '').trim();
  if (name.length < 2 || name.length > 80 || hasDisallowedControlChars(name)) {
    throw new AppError('Inserisci il nome dell’utenza (2-80 caratteri validi).', 400);
  }

  const role: AdminRole = input.role;
  if (!['super_admin', 'manager', 'warehouse', 'staff', 'lab'].includes(role)) {
    throw new AppError('Ruolo non valido.', 400);
  }

  if (actor.role === 'manager') {
    if (role !== 'staff') {
      throw new AppError(
        'Permesso negato: il Manager può creare o modificare esclusivamente utenze Dipendente della propria sede.',
        403
      );
    }
    if (input.location_id && actor.location_id && input.location_id !== actor.location_id) {
      throw new AppError('Permesso negato: puoi gestire utenze solo per la tua sede.', 403);
    }
  }

  let locationId: LocationId | null = null;
  if (role === 'warehouse') {
    if (input.location_id && input.location_id !== 'garbagnate') {
      throw new AppError(
        'Il ruolo Magazzino Hub è vincolato esclusivamente alla sede di Garbagnate.',
        400
      );
    }
    locationId = 'garbagnate';
  } else if (role === 'manager' || role === 'staff') {
    const resolvedLoc =
      actor.role === 'manager' && actor.location_id ? actor.location_id : input.location_id;
    if (!isValidLocationId(resolvedLoc)) {
      throw new AppError(
        'Seleziona una sede valida (Cesate, Garbagnate o Arese) per Manager/Dipendente.',
        400
      );
    }
    locationId = resolvedLoc;
  }

  if (!input.id && !pin) {
    throw new AppError('Inserisci il PIN per la nuova utenza (4-12 cifre numeriche).', 400);
  }

  let hashedPin: { encoded: string; salt: string; hash: string } | null = null;
  if (pin) {
    if (!/^\d{4,12}$/.test(pin)) {
      throw new AppError('Il PIN deve contenere da 4 a 12 cifre numeriche.', 400);
    }

    const otherUsers = await db.all<{
      id: string;
      name: string;
      pin: string;
      pin_hash?: string | null;
      pin_salt?: string | null;
    }>('SELECT id, name, pin, pin_hash, pin_salt FROM admin_users');
    for (const other of otherUsers) {
      if (other.id === input.id) continue;
      const matchesExisting = other.pin_hash
        ? await verifySecretPbkdf2(pin, other.pin_hash, other.pin_salt)
        : !other.pin.startsWith('pbkdf2$') && timingSafeEqualString(pin, other.pin);
      if (matchesExisting) {
        throw new AppError(
          `Il PIN inserito è già assegnato a "${other.name}". Scegli un PIN univoco.`,
          400
        );
      }
    }
    hashedPin = await hashSecretPbkdf2(pin);
  }

  const now = nowIso();
  const isActive = input.is_active === false ? 0 : 1;

  if (input.id) {
    const existing = await db.first<{
      id: string;
      role: AdminRole;
      location_id: LocationId | null;
      token_version?: number;
    }>('SELECT id, role, location_id, token_version FROM admin_users WHERE id = ?', [input.id]);
    if (!existing) throw new AppError('Utenza non trovata.', 404);
    if (actor.role === 'manager') {
      if (existing.role !== 'staff' || existing.location_id !== actor.location_id) {
        throw new AppError(
          'Permesso negato: puoi modificare esclusivamente i dipendenti della tua sede.',
          403
        );
      }
    }

    if (hashedPin) {
      await db.run(
        `UPDATE admin_users
         SET name = ?,
             pin = ?,
             pin_hash = ?,
             pin_salt = ?,
             pin_algo = 'pbkdf2_sha256',
             pin_updated_at = ?,
             token_version = COALESCE(token_version, 1) + 1,
             role = ?,
             location_id = ?,
             is_active = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          name,
          `pbkdf2$${existing.id}`,
          hashedPin.encoded,
          hashedPin.salt,
          now,
          role,
          locationId,
          isActive,
          now,
          input.id,
        ]
      );
    } else {
      await db.run(
        `UPDATE admin_users
         SET name = ?,
             role = ?,
             location_id = ?,
             is_active = ?,
             token_version = COALESCE(token_version, 1) + 1,
             updated_at = ?
         WHERE id = ?`,
        [name, role, locationId, isActive, now, input.id]
      );
    }
  } else {
    const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await db.run(
      `INSERT INTO admin_users
        (id, name, pin, pin_hash, pin_salt, pin_algo, pin_updated_at, token_version, role, location_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pbkdf2_sha256', ?, 1, ?, ?, ?, ?, ?)`,
      [
        id,
        name,
        `pbkdf2$${id}`,
        hashedPin!.encoded,
        hashedPin!.salt,
        now,
        role,
        locationId,
        isActive,
        now,
        now,
      ]
    );
  }

  return getAdminUsers(db, actor);
}

export async function deleteAdminUser(
  db: DbClient,
  actor: AdminSessionUser,
  userId: string
): Promise<AdminUserRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato.', 403);
  }
  const target = await db.first<{ id: string; role: AdminRole; location_id: LocationId | null }>(
    'SELECT id, role, location_id FROM admin_users WHERE id = ?',
    [userId]
  );
  if (!target) throw new AppError('Utenza non trovata.', 404);
  if (target.role === 'super_admin') {
    throw new AppError('L’utenza Super Admin non può essere eliminata.', 403);
  }
  if (actor.role === 'manager') {
    if (target.role !== 'staff' || target.location_id !== actor.location_id) {
      throw new AppError(
        'Permesso negato: puoi eliminare esclusivamente dipendenti della tua sede.',
        403
      );
    }
  }
  if (target.id === actor.id) {
    throw new AppError('Non puoi eliminare la tua stessa utenza attiva.', 400);
  }
  await db.run('DELETE FROM admin_users WHERE id = ?', [userId]);
  return getAdminUsers(db, actor);
}

export async function syncMenuFromPizzorto(
  db: DbClient,
  triggerType: 'cron' | 'manual' | 'source_toggle' = 'manual'
): Promise<SyncLogRow> {
  await ensureMultisedeSchema(db);

  const [settingsRows, catalogSourceRows] = await Promise.all([
    db.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('sync_source_cesate', 'sync_source_arese', 'sync_source_garbagnate')"
    ),
    db.all<{
      id: string;
      is_active: number;
      markup_pct: number;
      enabled_cesate: number;
      enabled_garbagnate: number;
      enabled_arese: number;
    }>("SELECT id, is_active, markup_pct, enabled_cesate, enabled_garbagnate, enabled_arese FROM catalog_sources WHERE kind = 'pizzorto'"),
  ]);
  const settingsMap = new Map(settingsRows.map((r) => [r.key, r.value]));
  const catSourceMap = new Map(catalogSourceRows.map((c) => [c.id, c]));

  const cesateEnabled =
    catSourceMap.has('pizzorto_cesate')
      ? catSourceMap.get('pizzorto_cesate')!.is_active === 1
      : (settingsMap.get('sync_source_cesate') ?? 'true') === 'true';
  const areseEnabled =
    catSourceMap.has('pizzorto_arese')
      ? catSourceMap.get('pizzorto_arese')!.is_active === 1
      : (settingsMap.get('sync_source_arese') ?? 'true') === 'true';
  const garbagnateEnabled =
    catSourceMap.has('pizzorto_garbagnate')
      ? catSourceMap.get('pizzorto_garbagnate')!.is_active === 1
      : (settingsMap.get('sync_source_garbagnate') ?? 'true') === 'true';

  const now = nowIso();
  const added: string[] = [];
  const reactivated: string[] = [];
  const deactivated: string[] = [];
  let unchangedCount = 0;
  const errors: string[] = [];

  const sharedImagesBySlug = await buildSharedImageMap();

  const sourceConfigs: Array<{
    locId: LocationId;
    source: 'pizzorto_cesate' | 'pizzorto_arese' | 'pizzorto_garbagnate';
    enabled: boolean;
  }> = [
    { locId: 'cesate', source: 'pizzorto_cesate', enabled: cesateEnabled },
    { locId: 'arese', source: 'pizzorto_arese', enabled: areseEnabled },
    { locId: 'garbagnate', source: 'pizzorto_garbagnate', enabled: garbagnateEnabled },
  ];

  const scrapedByLoc = new Map<LocationId, ScrapedMenuItem[]>();
  const succeededLocs = new Set<LocationId>();
  let garbagnatePendingPublication = false;

  for (const cfg of sourceConfigs) {
    if (!cfg.enabled) continue;
    try {
      const res = await fetchPizzortoSource(cfg.source, sharedImagesBySlug);
      if (res.notPublishedYet) {
        garbagnatePendingPublication = true;
        continue;
      }
      scrapedByLoc.set(cfg.locId, res.items);
      succeededLocs.add(cfg.locId);
    } catch (err) {
      if (cfg.locId === 'garbagnate') {
        garbagnatePendingPublication = true;
      } else {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  // Merge scraped items across all endpoints into a deduplicated master catalog map keyed by canonical_slug
  interface MergedMasterEntry {
    canonical_slug: string;
    name: string;
    category: string;
    description: string;
    official_price: number;
    primary_source: MenuSource;
    source_url: string;
    image_url: string | null;
    sort_order: number;
    presence: Set<LocationId>;
    price_by_loc: Map<LocationId, number>;
  }

  const mergedMaster = new Map<string, MergedMasterEntry>();

  for (const locId of ['cesate', 'garbagnate', 'arese'] as LocationId[]) {
    const items = scrapedByLoc.get(locId) ?? [];
    for (const sItem of items) {
      const existing = mergedMaster.get(sItem.canonical_slug);
      if (!existing) {
        const priceByLoc = new Map<LocationId, number>();
        priceByLoc.set(locId, sItem.price);
        mergedMaster.set(sItem.canonical_slug, {
          canonical_slug: sItem.canonical_slug,
          name: sItem.name,
          category: sItem.category,
          description: sItem.description,
          official_price: sItem.price,
          primary_source: sItem.source,
          source_url: sItem.source_url,
          image_url: sItem.image_url,
          sort_order: sItem.sort_order,
          presence: new Set([locId]),
          price_by_loc: priceByLoc,
        });
      } else {
        existing.presence.add(locId);
        existing.price_by_loc.set(locId, sItem.price);
        if (!existing.image_url && sItem.image_url) {
          existing.image_url = sItem.image_url;
        }
        if (!existing.description && sItem.description) {
          existing.description = sItem.description;
        }
      }
    }
  }

  const existingMasterRows = await db.all<MenuItem>(
    "SELECT * FROM menu_items WHERE source != 'local' AND owner_location_id IS NULL AND COALESCE(channel, 'point_forno') = 'point_forno'"
  );
  const existingBySlug = new Map<string, MenuItem>();
  for (const row of existingMasterRows) {
    const cSlug = row.canonical_slug || slugify(row.name);
    if (!existingBySlug.has(cSlug)) {
      existingBySlug.set(cSlug, row);
    }
  }

  const existingLocConfigs = await db.all<LocationMenuItemRow>('SELECT * FROM location_menu_items');
  const locConfigMap = new Map<string, LocationMenuItemRow>();
  for (const cfg of existingLocConfigs) {
    locConfigMap.set(`${cfg.location_id}::${cfg.menu_item_id}`, cfg);
  }

  const seenSlugs = new Set<string>();

  for (const [cSlug, entry] of mergedMaster.entries()) {
    seenSlugs.add(cSlug);
    const existing = existingBySlug.get(cSlug);
    const presenceList = Array.from(entry.presence);
    const generatedImg =
      entry.image_url ??
      getGeneratedProductImage(`master__${cSlug}`, entry.name) ??
      getGeneratedProductImage(`cesate__${cSlug}`, entry.name) ??
      getGeneratedProductImage(`arese__${cSlug}`, entry.name);

    const srcMarkupPct = Number(catSourceMap.get(entry.primary_source)?.markup_pct ?? 0);
    const calcPrice = Math.max(
      0,
      Math.round(entry.official_price * (1 + srcMarkupPct / 100) * 100) / 100
    );

    let masterId: string;

    if (!existing) {
      masterId = `master__${cSlug}`;
      // Safeguard against ID collision if a row with same ID exists under different slug
      const idClash = await db.first<{ id: string }>('SELECT id FROM menu_items WHERE id = ?', [masterId]);
      if (idClash) {
        masterId = `master__${cSlug}_${Date.now().toString(36).slice(-4)}`;
      }
      await db.run(
        `INSERT INTO menu_items
          (id, name, category, description, price, official_price, canonical_slug, source, source_url, source_presence, owner_location_id, image_url, is_active, manual_override, sync_status, sort_order, pricing_mode, markup_pct, min_stock, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, 0, 'active', ?, 'markup_pct', ?, 0, ?, ?, ?)`,
        [
          masterId,
          entry.name,
          entry.category,
          entry.description,
          calcPrice,
          entry.official_price,
          cSlug,
          entry.primary_source,
          entry.source_url,
          JSON.stringify(presenceList),
          generatedImg,
          entry.sort_order,
          srcMarkupPct,
          now,
          now,
          now,
        ]
      );
      added.push(entry.name);
    } else {
      masterId = existing.id;
      const wasInactive =
        existing.is_active === 0 &&
        existing.manual_override === 0 &&
        (existing.sync_status === 'removed_from_source' || existing.sync_status === 'source_disabled');

      const nextImg = generatedImg ?? existing.image_url ?? null;
      const nextIsActive = existing.manual_override === 1 ? existing.is_active : 1;

      await db.run(
        `UPDATE menu_items
         SET name = ?, category = ?, description = ?,
             price = CASE WHEN COALESCE(pricing_mode, 'markup_pct') = 'manual' THEN price ELSE ? END,
             official_price = ?,
             markup_pct = ?,
             canonical_slug = ?,
             source = ?,
             source_url = ?, source_presence = ?, image_url = ?,
             is_active = ?,
             sync_status = CASE WHEN ? = 1 AND ? = 0 THEN sync_status ELSE 'active' END,
             sort_order = ?, last_seen_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          entry.name,
          entry.category,
          entry.description,
          calcPrice,
          entry.official_price,
          srcMarkupPct,
          cSlug,
          entry.primary_source,
          entry.source_url,
          JSON.stringify(presenceList),
          nextImg,
          nextIsActive,
          existing.manual_override,
          nextIsActive,
          entry.sort_order,
          now,
          now,
          masterId,
        ]
      );

      if (wasInactive) {
        reactivated.push(entry.name);
      } else {
        unchangedCount += 1;
      }
    }

    // Sync per-location availability & custom price if not manually overridden
    for (const locId of LOCATION_IDS) {
      const cfgKey = `${locId}::${masterId}`;
      const existingCfg = locConfigMap.get(cfgKey);
      const locEnabledSetting =
        locId === 'cesate' ? cesateEnabled : locId === 'arese' ? areseEnabled : garbagnateEnabled;

      if (!existingCfg) {
        let initialEnabled = 0;
        let initialCustomPrice: number | null = null;
        if (locEnabledSetting) {
          if (locId === 'garbagnate' && garbagnatePendingPublication) {
            // While pizzorto.it/garbagnate is pending publication, inherit Cesate's menu availability initially
            initialEnabled = entry.presence.has('cesate') ? 1 : 0;
          } else if (succeededLocs.has(locId)) {
            initialEnabled = entry.presence.has(locId) ? 1 : 0;
            const locPrice = entry.price_by_loc.get(locId);
            if (locPrice !== undefined && Math.abs(locPrice - entry.official_price) > 0.001) {
              initialCustomPrice = locPrice;
            }
          }
        }
        await db.run(
          `INSERT OR IGNORE INTO location_menu_items
            (location_id, menu_item_id, is_enabled, custom_price, manual_override, updated_at)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [locId, masterId, initialEnabled, initialCustomPrice, now]
        );
      } else if (existingCfg.manual_override === 0) {
        let nextEnabled = existingCfg.is_enabled;
        let nextCustomPrice = existingCfg.custom_price;

        if (!locEnabledSetting) {
          nextEnabled = 0;
        } else if (succeededLocs.has(locId)) {
          nextEnabled = entry.presence.has(locId) ? 1 : 0;
          const locPrice = entry.price_by_loc.get(locId);
          if (locPrice !== undefined && Math.abs(locPrice - entry.official_price) > 0.001) {
            nextCustomPrice = locPrice;
          } else {
            nextCustomPrice = null;
          }
        }

        if (nextEnabled !== existingCfg.is_enabled || nextCustomPrice !== existingCfg.custom_price) {
          await db.run(
            `UPDATE location_menu_items
             SET is_enabled = ?, custom_price = ?, updated_at = ?
             WHERE location_id = ? AND menu_item_id = ?`,
            [nextEnabled, nextCustomPrice, now, locId, masterId]
          );
        }
      }
    }
  }

  // Handle items no longer returned by any succeeded source
  const allActiveSourcesSucceeded =
    (!cesateEnabled || succeededLocs.has('cesate')) &&
    (!areseEnabled || succeededLocs.has('arese'));

  if (allActiveSourcesSucceeded && (cesateEnabled || areseEnabled)) {
    for (const existing of existingMasterRows) {
      const cSlug = existing.canonical_slug || slugify(existing.name);
      if (!seenSlugs.has(cSlug)) {
        if (existing.is_active === 1 || existing.sync_status !== 'removed_from_source') {
          await db.run(
            `UPDATE menu_items
             SET is_active = 0, sync_status = 'removed_from_source', source_presence = '[]', updated_at = ?
             WHERE id = ?`,
            [now, existing.id]
          );
          await db.run(
            `UPDATE location_menu_items
             SET is_enabled = 0, updated_at = ?
             WHERE menu_item_id = ? AND manual_override = 0`,
            [now, existing.id]
          );
          deactivated.push(`${existing.name} (rimosso da pizzorto.it)`);
        }
      }
    }
  }

  for (const cfg of sourceConfigs) {
    if (!cfg.enabled) continue;
    const countForSource = scrapedByLoc.get(cfg.locId)?.length ?? 0;
    await db.run(
      `UPDATE catalog_sources
       SET product_count = CASE WHEN ? > 0 THEN ? ELSE product_count END,
           last_synced_at = ?,
           updated_at = ?
       WHERE id = ?`,
      [countForSource, countForSource, now, now, cfg.source]
    );
  }

  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['last_sync_at', now, now]
  );

  const logId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const status: 'success' | 'partial' | 'error' =
    errors.length === 0 ? 'success' : errors.length >= 2 ? 'error' : 'partial';

  const detailsJson = JSON.stringify({
    added,
    reactivated,
    deactivated,
    garbagnate_pending: garbagnatePendingPublication,
  });

  const logRow: SyncLogRow = {
    id: logId,
    ran_at: now,
    trigger_type: triggerType,
    cesate_enabled: cesateEnabled ? 1 : 0,
    arese_enabled: areseEnabled ? 1 : 0,
    garbagnate_enabled: garbagnateEnabled ? 1 : 0,
    added_count: added.length,
    reactivated_count: reactivated.length,
    deactivated_count: deactivated.length,
    unchanged_count: unchangedCount,
    details_json: detailsJson,
    status,
    error_message:
      errors.length > 0
        ? errors.join(' | ')
        : garbagnatePendingPublication
        ? 'pizzorto.it/garbagnate/menu non ancora pubblicato (predisposizione attiva).'
        : null,
  };

  await db.run(
    `INSERT INTO sync_logs
      (id, ran_at, trigger_type, cesate_enabled, arese_enabled, garbagnate_enabled, added_count, reactivated_count, deactivated_count, unchanged_count, details_json, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      logRow.id,
      logRow.ran_at,
      logRow.trigger_type,
      logRow.cesate_enabled,
      logRow.arese_enabled,
      logRow.garbagnate_enabled ?? 1,
      logRow.added_count,
      logRow.reactivated_count,
      logRow.deactivated_count,
      logRow.unchanged_count,
      logRow.details_json,
      logRow.status,
      logRow.error_message,
    ]
  );

  return logRow;
}

export async function getMenuItems(
  db: DbClient,
  includeInactive = true,
  locationId: LocationId | null = null,
  channelFilter: ProductChannel | 'all' = 'point_forno'
): Promise<MenuItem[]> {
  await ensureSeeded(db);

  if (channelFilter === 'bottega_dropship') {
    return _getBottegaMenuItems(db, { publicOnly: !includeInactive });
  }

  const sqlFilter =
    channelFilter === 'point_forno' ? "WHERE COALESCE(channel, 'point_forno') = 'point_forno'" : '';

  const [items, pizzortoSources] = await Promise.all([
    db.all<MenuItem>(
      `SELECT * FROM menu_items
       ${sqlFilter}
       ORDER BY CASE WHEN source = 'local' THEN 0 ELSE 1 END, sort_order ASC, name ASC`
    ),
    db.all<{
      id: string;
      is_active: number;
      enabled_cesate: number;
      enabled_garbagnate: number;
      enabled_arese: number;
    }>("SELECT id, is_active, enabled_cesate, enabled_garbagnate, enabled_arese FROM catalog_sources WHERE kind = 'pizzorto'"),
  ]);

  const srcMap = new Map(pizzortoSources.map((s) => [s.id, s]));
  const enriched: MenuItem[] = [];

  for (const item of items) {
    let enabledLocations: LocationId[] = [];
    if (item.owner_location_id && isValidLocationId(item.owner_location_id)) {
      enabledLocations = [item.owner_location_id];
    } else {
      let presenceLocs: LocationId[] = [];
      try {
        const parsed = JSON.parse(item.source_presence || '[]') as unknown;
        if (Array.isArray(parsed)) {
          presenceLocs = parsed.filter((v): v is LocationId => isValidLocationId(String(v)));
        }
      } catch {
        presenceLocs = [];
      }
      if (presenceLocs.length === 0 && item.source.startsWith('pizzorto_')) {
        const fallbackLoc = item.source.replace('pizzorto_', '');
        if (isValidLocationId(fallbackLoc)) presenceLocs = [fallbackLoc];
      }

      const locSet = new Set<LocationId>();
      for (const srcLoc of presenceLocs) {
        const srcCfg = srcMap.get(`pizzorto_${srcLoc}`);
        if (!srcCfg) {
          locSet.add(srcLoc);
        } else {
          if (srcCfg.enabled_cesate === 1) locSet.add('cesate');
          if (srcCfg.enabled_garbagnate === 1) locSet.add('garbagnate');
          if (srcCfg.enabled_arese === 1) locSet.add('arese');
        }
      }
      enabledLocations = LOCATION_IDS.filter((lid) => locSet.has(lid));
    }

    const configs: Record<LocationId, LocationMenuConfig> = {
      cesate: {
        is_enabled: enabledLocations.includes('cesate'),
        custom_price: null,
        manual_override: item.manual_override === 1,
      },
      garbagnate: {
        is_enabled: enabledLocations.includes('garbagnate'),
        custom_price: null,
        manual_override: item.manual_override === 1,
      },
      arese: {
        is_enabled: enabledLocations.includes('arese'),
        custom_price: null,
        manual_override: item.manual_override === 1,
      },
    };

    const officialPrice = item.official_price ?? item.price;
    const unifiedPrice = item.price;

    if (locationId) {
      if (item.owner_location_id && item.owner_location_id !== locationId) {
        continue;
      }
      const effectiveActive =
        item.is_active === 1 && enabledLocations.includes(locationId) ? 1 : 0;
      if (!includeInactive && effectiveActive !== 1) continue;

      enriched.push({
        ...item,
        supplier_price: item.channel === BOTTEGA_CHANNEL ? null : item.supplier_price,
        markup_pct: item.channel === BOTTEGA_CHANNEL ? null : item.markup_pct,
        official_price: item.channel === BOTTEGA_CHANNEL ? null : officialPrice,
        price: unifiedPrice,
        min_stock: Number(item.min_stock ?? 0),
        is_active: effectiveActive,
        location_configs: configs,
        enabled_locations: enabledLocations,
      });
    } else {
      const effectiveActive = item.is_active === 1 && enabledLocations.length > 0 ? 1 : 0;
      if (!includeInactive && effectiveActive !== 1) continue;

      enriched.push({
        ...item,
        supplier_price: item.channel === BOTTEGA_CHANNEL ? null : item.supplier_price,
        markup_pct: item.channel === BOTTEGA_CHANNEL ? null : item.markup_pct,
        official_price: item.channel === BOTTEGA_CHANNEL ? null : officialPrice,
        price: unifiedPrice,
        min_stock: Number(item.min_stock ?? 0),
        is_active: effectiveActive,
        location_configs: configs,
        enabled_locations: enabledLocations,
      });
    }
  }

  return enriched;
}

export async function getStoreHours(
  db: DbClient,
  locationId: LocationId = 'cesate'
): Promise<StoreHoursRow[]> {
  await ensureSeeded(db);
  return db.all<StoreHoursRow>(
    'SELECT * FROM location_store_hours WHERE location_id = ? ORDER BY day_of_week ASC',
    [locationId]
  );
}

export async function getAllLocationsHours(
  db: DbClient
): Promise<Record<LocationId, StoreHoursRow[]>> {
  await ensureSeeded(db);
  const rows = await db.all<StoreHoursRow>(
    'SELECT * FROM location_store_hours ORDER BY location_id ASC, day_of_week ASC'
  );
  const out: Record<LocationId, StoreHoursRow[]> = {
    cesate: [],
    garbagnate: [],
    arese: [],
  };
  for (const r of rows) {
    if (r.location_id && isValidLocationId(r.location_id)) {
      out[r.location_id].push(r);
    }
  }
  return out;
}

export async function getCalendarOverrides(
  db: DbClient,
  locationId: LocationId = 'cesate'
): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  return db.all<CalendarOverrideRow>(
    'SELECT * FROM location_calendar_overrides WHERE location_id = ? ORDER BY date ASC',
    [locationId]
  );
}

export async function getAllLocationsOverrides(
  db: DbClient
): Promise<Record<LocationId, CalendarOverrideRow[]>> {
  await ensureSeeded(db);
  const rows = await db.all<CalendarOverrideRow>(
    'SELECT * FROM location_calendar_overrides ORDER BY location_id ASC, date ASC'
  );
  const out: Record<LocationId, CalendarOverrideRow[]> = {
    cesate: [],
    garbagnate: [],
    arese: [],
  };
  for (const r of rows) {
    if (r.location_id && isValidLocationId(r.location_id)) {
      out[r.location_id].push(r);
    }
  }
  return out;
}

function buildAvailabilityForLocation(
  locationId: LocationId,
  settings: PublicSettings,
  hoursList: StoreHoursRow[],
  overrides: CalendarOverrideRow[],
  daysWindow = 21
): AvailabilityResponse {
  const cutoffHour = settings.cutoff_hour;
  const consolidationHour = settings.consolidation_hour;
  const rome = getRomeDateTimeParts();
  const isAfterCutoff = rome.hour >= cutoffHour;
  const isInConsolidationBuffer = rome.hour >= cutoffHour && rome.hour < consolidationHour;
  const isConsolidated = rome.hour >= consolidationHour;
  const minOffset = isAfterCutoff ? 2 : 1;
  const earliestCandidateDate = addDaysToIsoDate(rome.dateStr, minOffset);

  const hoursByDow = new Map(hoursList.map((h) => [h.day_of_week, h]));
  const overrideByDate = new Map(overrides.map((o) => [o.date, o]));

  const availableDates: AvailablePickupDate[] = [];

  for (let offset = minOffset; offset <= minOffset + daysWindow; offset += 1) {
    const candidate = addDaysToIsoDate(rome.dateStr, offset);
    const dow = getDayOfWeekFromIso(candidate);
    const override = overrideByDate.get(candidate);
    const weekly = hoursByDow.get(dow);

    const isOpen = override ? override.is_open === 1 : (weekly?.is_open ?? 0) === 1;
    if (!isOpen) continue;

    const om = override?.open_morning ?? weekly?.open_morning ?? '';
    const cm = override?.close_morning ?? weekly?.close_morning ?? '';
    const oa = override?.open_afternoon ?? weekly?.open_afternoon ?? '';
    const ca = override?.close_afternoon ?? weekly?.close_afternoon ?? '';

    const parts: string[] = [];
    if (om && cm) parts.push(`${om}–${cm}`);
    if (oa && ca) parts.push(`${oa}–${ca}`);

    let slots: string[] = [];
    try {
      const rawSlots = override?.pickup_slots || weekly?.pickup_slots || '[]';
      slots = JSON.parse(rawSlots) as string[];
    } catch {
      slots = [];
    }
    if (slots.length === 0 && parts.length > 0) {
      slots = parts;
    }

    availableDates.push({
      date: candidate,
      weekday_name: WEEKDAYS_IT[dow],
      formatted_date: formatItalianDate(candidate),
      hours_summary: parts.join(' · ') || 'Orario punto vendita',
      pickup_slots: slots,
      is_override: Boolean(override),
      override_note: override?.note ?? '',
    });
  }

  return {
    location_id: locationId,
    rome_date: rome.dateStr,
    rome_time: rome.timeStr,
    rome_hour: rome.hour,
    cutoff_hour: cutoffHour,
    consolidation_hour: consolidationHour,
    is_after_cutoff: isAfterCutoff,
    is_in_consolidation_buffer: isInConsolidationBuffer,
    is_consolidated: isConsolidated,
    earliest_candidate_date: earliestCandidateDate,
    available_dates: availableDates,
  };
}

export async function getAvailableDates(
  db: DbClient,
  locationId: LocationId = 'cesate',
  daysWindow = 21
): Promise<AvailabilityResponse> {
  await ensureSeeded(db);
  const [settings, hoursList, overrides] = await Promise.all([
    getPublicSettings(db),
    getStoreHours(db, locationId),
    getCalendarOverrides(db, locationId),
  ]);
  return buildAvailabilityForLocation(locationId, settings, hoursList, overrides, daysWindow);
}

export async function getAllLocationsAvailability(
  db: DbClient,
  daysWindow = 21
): Promise<Record<LocationId, AvailabilityResponse>> {
  await ensureSeeded(db);
  const [settings, hoursByLocation, overridesByLocation] = await Promise.all([
    getPublicSettings(db),
    getAllLocationsHours(db),
    getAllLocationsOverrides(db),
  ]);
  return {
    cesate: buildAvailabilityForLocation('cesate', settings, hoursByLocation.cesate, overridesByLocation.cesate, daysWindow),
    garbagnate: buildAvailabilityForLocation('garbagnate', settings, hoursByLocation.garbagnate, overridesByLocation.garbagnate, daysWindow),
    arese: buildAvailabilityForLocation('arese', settings, hoursByLocation.arese, overridesByLocation.arese, daysWindow),
  };
}

export function isWorkableOrderRow(ord: Pick<OrderRow, 'status' | 'payment_required' | 'payment_status'>): boolean {
  if (ord.status === 'cancelled' || ord.payment_status === 'refunded') return false;
  if (ord.payment_status === 'paid' || ord.payment_status === 'partially_refunded') return true;
  return Number(ord.payment_required ?? 0) === 0 && ord.payment_status === 'pay_on_pickup';
}

const WORKABLE_ORDER_SQL_COND =
  "o.status != 'cancelled' AND o.payment_status != 'refunded' AND (o.payment_status IN ('paid', 'partially_refunded') OR (COALESCE(o.payment_required, 0) = 0 AND o.payment_status = 'pay_on_pickup'))";

async function recordNotificationDelivery(
  db: DbClient,
  entry: Omit<NotificationDeliveryRow, 'id' | 'created_at'>
): Promise<NotificationDeliveryRow> {
  const row: NotificationDeliveryRow = {
    id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    created_at: nowIso(),
    ...entry,
  };
  await db.run(
    `INSERT INTO notification_deliveries
      (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.id,
      row.order_id,
      row.event_type,
      row.channel,
      row.provider,
      row.recipient,
      row.subject,
      row.body_preview,
      row.status,
      row.provider_message_id,
      row.error_message,
      row.created_at,
    ]
  );
  return row;
}

async function sendOrderConfirmationEmail(
  db: DbClient,
  notifEnv: NotificationEnv | undefined,
  order: OrderRow,
  location: LocationRow,
  formattedDate: string,
  eventType: 'order_confirmed' | 'payment_paid'
): Promise<NotificationDeliveryRow | null> {
  if (!order.customer_email) return null;
  const isBottega = order.channel === BOTTEGA_CHANNEL;
  const isHomeDelivery = isBottega && order.fulfillment_method === 'home_delivery';
  const itemsText = (order.items || [])
    .map((i) => {
      const tag = isBottega
        ? i.fulfillment_type === 'local_stock'
          ? ' [Pronta consegna]'
          : i.batch_week
          ? ` [Lotto ${i.batch_week}]`
          : ''
        : '';
      return `- ${i.quantity}× ${i.item_name}${tag} (${i.line_total.toFixed(2)} €)`;
    })
    .join('\n');
  const paymentLine =
    order.payment_status === 'paid'
      ? `Pagamento confermato online (${order.payment_provider || 'online'}) — ${order.total_amount.toFixed(2)} €`
      : `Totale da saldare al ritiro al Point — ${order.total_amount.toFixed(2)} €`;

  const subject =
    eventType === 'payment_paid'
      ? `Pagamento confermato · Ordine ${order.order_code} (${isHomeDelivery ? 'Domicilio Garbagnate' : location.short_name})`
      : `Prenotazione confermata · Ordine ${order.order_code} (${location.short_name})`;

  const logisticsLines = isBottega
    ? isHomeDelivery
      ? [
          `Canale: Bottega Tipica (Consegna a domicilio da Centro Garbagnate)`,
          order.delivery_address ? `Indirizzo di consegna: ${order.delivery_address}` : '',
          `Spese di spedizione: ${Number(order.delivery_fee ?? 0) > 0 ? `${Number(order.delivery_fee).toFixed(2)} €` : 'Gratis'}`,
          order.batch_week ? `Lotto fornitore: ${order.batch_week}` : '',
        ].filter(Boolean)
      : [
          `Canale: Bottega Tipica · Ritiro presso ${location.name}`,
          `Indirizzo Point: ${location.address}`,
          `Telefono Point: ${location.phone}`,
          order.batch_week ? `Lotto settimanale: ${order.batch_week}` : '',
        ].filter(Boolean)
    : [
        `Sede di ritiro: ${location.name}`,
        `Indirizzo: ${location.address}`,
        `Telefono Point: ${location.phone}`,
        `Data ritiro: ${formattedDate}`,
        `Fascia oraria: ${order.pickup_slot}`,
      ];

  const text = [
    `Ciao ${order.customer_name},`,
    '',
    eventType === 'payment_paid'
      ? `Il tuo pagamento online per l'ordine ${order.order_code} è stato confermato!`
      : `Il tuo ordine ${order.order_code} è stato registrato.`,
    '',
    ...logisticsLines,
    paymentLine,
    '',
    'Riepilogo prodotti:',
    itemsText || '- Prodotti come da riepilogo ordine',
    '',
    isHomeDelivery
      ? `Ti avviseremo appena il collo partirà dal Centro Logistico di Garbagnate (codice ${order.order_code}).`
      : `Mostra il codice ${order.order_code} al banco quando ritiri.`,
    "A presto da Pizz'Orto!",
  ].join('\n');

  const emailRes = await sendRealEmail(notifEnv || {}, {
    to: order.customer_email,
    subject,
    text,
  });

  return recordNotificationDelivery(db, {
    order_id: order.id,
    event_type: eventType,
    channel: 'email',
    provider: emailRes.provider,
    recipient: order.customer_email,
    subject,
    body_preview: text.slice(0, 400),
    status: emailRes.status,
    provider_message_id: emailRes.message_id,
    error_message: emailRes.error,
  });
}

export async function getBootstrapPayload(
  db: DbClient,
  activeLocationId: LocationId | null = null,
  env?: PaymentEnv & DropSyncEnv
) {
  await ensureSeeded(db);
  const [settings, locations, menu, bottegaMenu, hoursByLocation, overridesByLocation] = await Promise.all([
    getPublicSettings(db, env, env),
    getLocations(db),
    getMenuItems(db, true, activeLocationId, 'point_forno'),
    _getBottegaMenuItems(db, { publicOnly: true }),
    getAllLocationsHours(db),
    getAllLocationsOverrides(db),
  ]);
  const availabilityByLocation: Record<LocationId, AvailabilityResponse> = {
    cesate: buildAvailabilityForLocation('cesate', settings, hoursByLocation.cesate, overridesByLocation.cesate, 21),
    garbagnate: buildAvailabilityForLocation('garbagnate', settings, hoursByLocation.garbagnate, overridesByLocation.garbagnate, 21),
    arese: buildAvailabilityForLocation('arese', settings, hoursByLocation.arese, overridesByLocation.arese, 21),
  };
  return {
    settings,
    locations,
    active_location_id: activeLocationId,
    availability_by_location: availabilityByLocation,
    availability: availabilityByLocation[activeLocationId ?? 'cesate'],
    menu,
    bottega_menu: bottegaMenu,
    hours_by_location: hoursByLocation,
    overrides_by_location: overridesByLocation,
  };
}

export interface OrderAuthOptions {
  order_token?: string | null;
  verify?: string | null;
  authenticatedCustomerId?: string | null;
  sessionSecret?: string;
  trustedWebhook?: boolean;
}

async function resolveSecretForOrders(db: DbClient, sessionSecret?: string): Promise<string> {
  return sessionSecret || resolveSessionSecret(db);
}

async function attachOrderToken(
  db: DbClient,
  order: OrderRow,
  sessionSecret?: string
): Promise<OrderRow> {
  const secret = await resolveSecretForOrders(db, sessionSecret);
  const token = await signOrderAccessToken(secret, order.id, order.order_code);
  return {
    ...order,
    order_token: token,
    requires_verification: false,
    verification_unavailable: false,
  };
}

export async function isOrderAuthorized(
  db: DbClient,
  order: Pick<OrderRow, 'id' | 'order_code' | 'customer_id' | 'customer_phone' | 'customer_email'>,
  auth?: OrderAuthOptions
): Promise<boolean> {
  if (!auth) return false;
  if (auth.trustedWebhook) return true;

  if (auth.authenticatedCustomerId && order.customer_id && auth.authenticatedCustomerId === order.customer_id) {
    return true;
  }

  if (auth.order_token && typeof auth.order_token === 'string') {
    const secret = await resolveSecretForOrders(db, auth.sessionSecret);
    const claims = await verifyOrderAccessToken(secret, auth.order_token, order.id, order.order_code);
    if (claims) return true;
  }

  if (auth.verify && typeof auth.verify === 'string') {
    const verify = auth.verify.trim();
    if (!verify) return false;
    if (order.customer_email && verify.includes('@')) {
      return timingSafeEqualString(verify.toLowerCase(), order.customer_email.trim().toLowerCase());
    }
    if (order.customer_phone) {
      const phoneDigits = order.customer_phone.replace(/\D/g, '');
      const verifyDigits = verify.replace(/\D/g, '');
      if (phoneDigits.length >= 4 && verifyDigits.length >= 4) {
        if (phoneDigits === verifyDigits) return true;
        if (verifyDigits.length === 4 && phoneDigits.endsWith(verifyDigits)) return true;
      }
    }
  }

  return false;
}

export function maskOrderRow(order: OrderRow): OrderRow {
  const hasContact = Boolean(order.customer_phone || order.customer_email);
  return {
    ...order,
    customer_id: null,
    customer_name: maskPersonName(order.customer_name),
    customer_phone: null,
    customer_email: null,
    delivery_address: null,
    notes: '',
    payment_reference: null,
    payment_checkout_url: null,
    notification_log: '[]',
    items: [],
    requires_verification: hasContact,
    verification_unavailable: !hasContact,
  };
}

export async function authorizeAndLookupOrder(
  db: DbClient,
  code: string,
  auth?: OrderAuthOptions
): Promise<OrderRow | null> {
  const order = await lookupOrderByCode(db, code);
  if (!order) return null;

  const authorized = await isOrderAuthorized(db, order, auth);
  if (!authorized) {
    if (auth?.verify && auth.verify.trim().length > 0) {
      throw new AppError(
        'Verifica intestatario non riuscita. Controlla email o ultime 4 cifre del telefono.',
        403
      );
    }
    return maskOrderRow(order);
  }

  return attachOrderToken(db, order, auth?.sessionSecret);
}

async function resolveOrCreateCustomerForOrder(
  db: DbClient,
  params: {
    authenticatedCustomerId?: string | null;
    customerName: string;
    phone: string | null;
    email: string | null;
    marketingOptIn: number;
    now: string;
  }
): Promise<string | null> {
  const { authenticatedCustomerId, customerName, phone, email, marketingOptIn, now } = params;
  let customerId: string | null = authenticatedCustomerId || null;

  if (customerId) {
    const authCust = await db.first<CustomerRow>(
      'SELECT * FROM customers WHERE id = ? AND is_registered = 1',
      [customerId]
    );
    if (!authCust) {
      throw new AppError('Account cliente non trovato o disabilitato.', 401);
    }
    await db.run(
      'UPDATE customers SET name = ?, phone = COALESCE(?, phone), email = COALESCE(?, email), marketing_opt_in = MAX(marketing_opt_in, ?), updated_at = ? WHERE id = ?',
      [customerName, phone, email, marketingOptIn, now, customerId]
    );
    return customerId;
  }

  if (email || phone) {
    const existingGuest = email
      ? await db.first<CustomerRow>('SELECT * FROM customers WHERE email = ? AND is_registered = 0', [email])
      : await db.first<CustomerRow>('SELECT * FROM customers WHERE phone = ? AND is_registered = 0', [phone]);
    if (existingGuest) {
      await db.run(
        'UPDATE customers SET name = ?, phone = COALESCE(?, phone), email = COALESCE(?, email), marketing_opt_in = MAX(marketing_opt_in, ?), updated_at = ? WHERE id = ?',
        [customerName, phone, email, marketingOptIn, now, existingGuest.id]
      );
      return existingGuest.id;
    }

    const registeredMatch = email
      ? await db.first<{ id: string }>('SELECT id FROM customers WHERE email = ? AND is_registered = 1', [email])
      : await db.first<{ id: string }>('SELECT id FROM customers WHERE phone = ? AND is_registered = 1', [phone]);
    if (registeredMatch) {
      return null;
    }

    const guestId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await db.run(
      `INSERT INTO customers (id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      [guestId, customerName, phone, email, marketingOptIn, now, now]
    );
    return guestId;
  }

  const anonId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await db.run(
    `INSERT INTO customers (id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at)
     VALUES (?, ?, NULL, NULL, 0, 0, ?, ?)`,
    [anonId, customerName, now, now]
  );
  return anonId;
}

export async function createOrder(
  db: DbClient,
  input: {
    channel?: ProductChannel;
    fulfillment_method?: BottegaFulfillmentMethod;
    delivery_address?: string;
    location_id?: LocationId;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date?: string;
    pickup_slot?: string;
    notes?: string;
    payment_choice?: PaymentChoice;
    items: Array<{ menu_item_id: string; variant_id?: string | null; quantity: number }>;
  },
  notifEnv?: NotificationEnv,
  options?: {
    authenticatedCustomerId?: string | null;
    sessionSecret?: string;
    referenceDate?: Date;
  }
): Promise<OrderRow> {
  await ensureSeeded(db);

  const requestedCustomerId =
    typeof input.customer_id === 'string' ? input.customer_id.trim() : '';
  if (requestedCustomerId) {
    if (!options?.authenticatedCustomerId || options.authenticatedCustomerId !== requestedCustomerId) {
      throw new AppError('Sessione cliente non valida o scaduta.', 401);
    }
  }

  const customerName = (input.customer_name || '').trim();
  if (customerName.length < 2 || customerName.length > 100 || hasDisallowedControlChars(customerName)) {
    throw new AppError('Il nome deve avere tra 2 e 100 caratteri validi.', 400);
  }

  const rawPhone = (input.customer_phone || '').trim();
  if (rawPhone) {
    if (rawPhone.length > 30 || !/^[+0-9\s\-().]{5,30}$/.test(rawPhone)) {
      throw new AppError('Numero di telefono non valido.', 400);
    }
  }
  const phone = rawPhone || null;

  const rawEmail = (input.customer_email || '').trim().toLowerCase();
  if (rawEmail && !isValidEmailAddress(rawEmail)) {
    throw new AppError('Indirizzo email non valido.', 400);
  }
  const email = rawEmail || null;

  const notes = (input.notes || '').trim();
  if (notes.length > 500 || hasDisallowedControlChars(notes, true)) {
    throw new AppError('Le note ordine possono contenere al massimo 500 caratteri validi.', 400);
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new AppError('Seleziona almeno un prodotto prima di confermare.', 400);
  }
  if (input.items.length > 50) {
    throw new AppError('Troppi articoli diversi in un unico ordine (massimo 50).', 400);
  }

  const itemIds = Array.from(
    new Set(
      input.items
        .map((it) => (typeof it?.menu_item_id === 'string' ? it.menu_item_id.trim() : ''))
        .filter(Boolean)
    )
  );
  if (itemIds.length === 0) {
    throw new AppError('Identificativo prodotto non valido.', 400);
  }

  // Isolamento rigoroso canali: mai mescolare Menu Forno e Bottega Tipica nello stesso ordine
  const ph = itemIds.map(() => '?').join(', ');
  const itemChannelRows = await db.all<{ id: string; channel: string }>(
    `SELECT id, COALESCE(channel, 'point_forno') as channel FROM menu_items WHERE id IN (${ph})`,
    itemIds
  );
  const foundChannels = new Set(itemChannelRows.map((r) => r.channel));
  if (foundChannels.size > 1) {
    throw new AppError(
      'Carrello misto non consentito: completa separatamente l’ordine Menu Forno e l’ordine Bottega Tipica.',
      400
    );
  }
  const detectedChannel: ProductChannel = foundChannels.has(BOTTEGA_CHANNEL)
    ? BOTTEGA_CHANNEL
    : input.channel === BOTTEGA_CHANNEL
    ? BOTTEGA_CHANNEL
    : 'point_forno';

  if (foundChannels.size === 1 && input.channel && !foundChannels.has(input.channel)) {
    throw new AppError(
      'Canale ordine non coerente con i prodotti selezionati.',
      400
    );
  }

  const now = nowIso();
  const marketingOptIn = input.marketing_opt_in ? 1 : 0;

  if (detectedChannel === BOTTEGA_CHANNEL) {
    if (!email) {
      throw new AppError(
        'Inserisci un indirizzo email valido (obbligatorio per pagamento online e ricevuta Bottega Tipica).',
        400
      );
    }
    const [locations, customerId] = await Promise.all([
      getLocations(db),
      resolveOrCreateCustomerForOrder(db, {
        authenticatedCustomerId: options?.authenticatedCustomerId,
        customerName,
        phone,
        email,
        marketingOptIn,
        now,
      }),
    ]);

    let fulfillmentMethod = input.fulfillment_method;
    if (!fulfillmentMethod && isValidLocationId(input.location_id)) {
      fulfillmentMethod = `pickup_${input.location_id}` as BottegaFulfillmentMethod;
    }

    const bottegaRes = await createBottegaOrder(
      db,
      {
        fulfillment_method: fulfillmentMethod,
        delivery_address: input.delivery_address,
        customer_name: customerName,
        customer_phone: rawPhone,
        customer_email: rawEmail,
        customer_id: customerId,
        is_guest: input.is_guest,
        marketing_opt_in: input.marketing_opt_in,
        notes,
        items: input.items,
      },
      customerId,
      Boolean(options?.authenticatedCustomerId),
      locations,
      options?.referenceDate
    );

    return attachOrderToken(db, bottegaRes.order, options?.sessionSecret);
  }

  // Canale Menu Forno (comportamento originale intatto)
  const locationId: LocationId = isValidLocationId(input.location_id)
    ? input.location_id
    : 'cesate';
  const location = await getLocationById(db, locationId);

  if (!isValidIsoDate(input.pickup_date || '')) {
    throw new AppError('Data di ritiro non valida.', 400);
  }
  const pickupDateStr = input.pickup_date!;

  const rawPickupSlot = (input.pickup_slot || '').trim();
  if (rawPickupSlot.length > 80 || hasDisallowedControlChars(rawPickupSlot)) {
    throw new AppError('Fascia oraria di ritiro non valida.', 400);
  }

  // Server-side enforcement of 18:00 cut-off + selected location's opening calendar
  const availability = await getAvailableDates(db, locationId, 30);
  const validDate = availability.available_dates.find((d) => d.date === pickupDateStr);
  if (!validDate) {
    throw new AppError(
      availability.is_after_cutoff
        ? `Ordini per domani chiusi dopo le ${availability.cutoff_hour}:00 o sede ${location.short_name} chiusa in quella data. Scegli una delle date disponibili.`
        : `La data selezionata non è disponibile per il ritiro presso ${location.name}.`,
      400
    );
  }

  const locationMenu = await getMenuItems(db, true, locationId, 'point_forno');
  const menuById = new Map(locationMenu.map((m) => [m.id, m]));

  const resolvedItems: OrderItemRow[] = [];
  let totalAmount = 0;

  for (const reqItem of input.items) {
    if (!reqItem || typeof reqItem.menu_item_id !== 'string' || !reqItem.menu_item_id.trim()) {
      throw new AppError('Identificativo prodotto non valido.', 400);
    }
    const rawQty = Number(reqItem.quantity);
    if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 1 || rawQty > 200) {
      throw new AppError('Quantità prodotto non valida (consentito intero tra 1 e 200).', 400);
    }

    const product = menuById.get(reqItem.menu_item_id.trim());
    if (!product) {
      throw new AppError(`Prodotto non ordinabile presso ${location.short_name}.`, 400);
    }
    if (product.is_active !== 1) {
      throw new AppError(`Il prodotto "${product.name}" non è ordinabile presso ${location.short_name}.`, 400);
    }

    const lineTotal = Math.round(product.price * rawQty * 100) / 100;
    totalAmount = Math.round((totalAmount + lineTotal) * 100) / 100;

    resolvedItems.push({
      id: `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      order_id: '',
      menu_item_id: product.id,
      item_name: product.name,
      category: product.category,
      source: product.source,
      quantity: rawQty,
      unit_price: product.price,
      line_total: lineTotal,
    });
  }

  if (resolvedItems.length === 0) {
    throw new AppError('Nessun prodotto valido nel carrello.', 400);
  }
  if (totalAmount > 5000) {
    throw new AppError('Importo totale ordine oltre il limite consentito online (5.000 €).', 400);
  }

  const settings = await getPublicSettings(db);
  const threshold = settings.payment_threshold_eur || 20.0;
  const paymentRequired = totalAmount > threshold ? 1 : 0;
  const wantsOnlineUnderThreshold = !paymentRequired && input.payment_choice === 'pay_online';
  const paymentStatus: PaymentStatus =
    paymentRequired || wantsOnlineUnderThreshold ? 'awaiting_payment' : 'pay_on_pickup';

  const customerId = await resolveOrCreateCustomerForOrder(db, {
    authenticatedCustomerId: options?.authenticatedCustomerId,
    customerName,
    phone,
    email,
    marketingOptIn,
    now,
  });

  const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let orderCode = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const randomDigits = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${location.order_prefix}-${randomDigits}`;
    const clash = await db.first<{ id: string }>('SELECT id FROM orders WHERE order_code = ?', [candidate]);
    if (!clash) {
      orderCode = candidate;
      break;
    }
  }
  if (!orderCode) {
    orderCode = `${location.order_prefix}-${Date.now().toString().slice(-4)}`;
  }

  const initialNotification: OrderNotificationEntry[] = [];
  if (paymentStatus === 'awaiting_payment') {
    initialNotification.push({
      at: now,
      channel: 'none',
      recipient: email || phone,
      message: `Ordine ${orderCode} registrato presso ${location.name} in attesa di pagamento online.`,
      status: 'queued',
    });
  } else if (email || phone) {
    initialNotification.push({
      at: now,
      channel: email ? 'email' : 'sms_ready',
      recipient: email || phone,
      message: `Ordine ${orderCode} registrato presso ${location.name} per il ${validDate.formatted_date}.`,
      status: 'queued',
    });
  } else {
    initialNotification.push({
      at: now,
      channel: 'none',
      recipient: null,
      message: `Nessun telefono o email inserito: ritiro presso ${location.name} con codice ${orderCode}.`,
    });
  }

  const pickupSlot = (rawPickupSlot || validDate.pickup_slots[0] || validDate.hours_summary).trim();

  await db.run(
    `INSERT INTO orders
      (id, order_code, location_id, customer_id, customer_name, customer_phone, customer_email, is_guest, marketing_opt_in, pickup_date, pickup_slot, notes, total_amount, payment_required, payment_status, payment_provider, payment_reference, payment_checkout_url, paid_at, ready_notified_at, status, notification_log, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, 'pending', ?, ?, ?)`,
    [
      orderId,
      orderCode,
      locationId,
      customerId,
      customerName,
      phone,
      email,
      options?.authenticatedCustomerId ? 0 : 1,
      marketingOptIn,
      input.pickup_date!,
      pickupSlot,
      notes,
      totalAmount,
      paymentRequired,
      paymentStatus,
      JSON.stringify(initialNotification),
      now,
      now,
    ]
  );

  for (const item of resolvedItems) {
    item.order_id = orderId;
    await db.run(
      `INSERT INTO order_items
        (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.id,
        orderId,
        item.menu_item_id,
        item.item_name,
        item.category,
        item.source,
        item.quantity,
        item.unit_price,
        item.line_total,
      ]
    );
  }

  const createdOrder: OrderRow = {
    id: orderId,
    order_code: orderCode,
    location_id: locationId,
    location_name: location.name,
    location_address: location.address,
    location_phone: location.phone,
    customer_id: customerId,
    customer_name: customerName,
    customer_phone: phone,
    customer_email: email,
    is_guest: options?.authenticatedCustomerId ? 0 : 1,
    marketing_opt_in: marketingOptIn,
    pickup_date: pickupDateStr,
    pickup_slot: pickupSlot,
    notes,
    total_amount: totalAmount,
    payment_required: paymentRequired,
    payment_status: paymentStatus,
    payment_provider: null,
    payment_reference: null,
    payment_checkout_url: null,
    paid_at: null,
    ready_notified_at: null,
    status: 'pending',
    notification_log: JSON.stringify(initialNotification),
    created_at: now,
    updated_at: now,
    items: resolvedItems,
  };

  if (paymentStatus === 'pay_on_pickup' && email) {
    const delivery = await sendOrderConfirmationEmail(
      db,
      notifEnv,
      createdOrder,
      location,
      validDate.formatted_date,
      'order_confirmed'
    );
    if (delivery) {
      initialNotification.push({
        at: delivery.created_at,
        channel: 'email',
        recipient: email,
        message:
          delivery.status === 'sent'
            ? `Email di conferma ordine inviata (${delivery.provider}).`
            : delivery.status === 'skipped'
            ? `Email conferma in log (provider non configurato).`
            : `Errore invio email conferma: ${delivery.error_message || 'errore'}`,
        status: delivery.status,
        provider: delivery.provider,
      });
      createdOrder.notification_log = JSON.stringify(initialNotification);
      await db.run('UPDATE orders SET notification_log = ? WHERE id = ?', [
        createdOrder.notification_log,
        orderId,
      ]);
    }
  }

  return attachOrderToken(db, createdOrder, options?.sessionSecret);
}

export async function initiateOrderPayment(
  db: DbClient,
  paymentEnv: PaymentEnv & DropSyncEnv,
  input: {
    order_code: string;
    provider: PaymentProvider;
    origin: string;
    auth?: OrderAuthOptions;
  }
): Promise<{
  order: OrderRow;
  provider: PaymentProvider;
  session_id: string;
  checkout_url: string;
}> {
  await ensureSeeded(db);
  const order = await lookupOrderByCode(db, input.order_code);
  if (!order) {
    throw new AppError('Ordine non trovato.', 404);
  }
  const authorized = await isOrderAuthorized(db, order, input.auth);
  if (!authorized) {
    throw new AppError('Autorizzazione ordine richiesta per avviare il pagamento.', 403);
  }
  if (order.status === 'cancelled') {
    throw new AppError('Ordine annullato: non è più pagabile.', 400);
  }
  if (
    order.payment_status === 'paid' ||
    order.payment_status === 'partially_refunded' ||
    order.payment_status === 'refunded'
  ) {
    throw new AppError('Questo ordine risulta già pagato online.', 400);
  }

  const dsCfg = getDropSyncConfig(paymentEnv);
  const useDropSyncStripe =
    order.channel === BOTTEGA_CHANNEL &&
    (input.provider === 'dropsync_stripe' ||
      (input.provider === 'stripe' &&
        !cleanPaymentEnvValue(paymentEnv.STRIPE_SECRET_KEY) &&
        dsCfg.configured));
  const targetProvider: PaymentProvider = useDropSyncStripe ? 'dropsync_stripe' : input.provider;

  const expectedCents = Math.round(Number(order.total_amount) * 100);
  const subtotalCents =
    order.subtotal_amount !== null && order.subtotal_amount !== undefined
      ? Math.round(Number(order.subtotal_amount) * 100)
      : expectedCents;

  const existingTxs = await db.all<PaymentTransactionRow>(
    'SELECT * FROM payment_transactions WHERE order_id = ? ORDER BY created_at DESC',
    [order.id]
  );

  const nowMs = Date.now();
  const reusableTx = existingTxs.find((tx) => {
    if (tx.provider !== targetProvider || tx.status !== 'created' || !tx.checkout_url) return false;
    const validAmount =
      tx.amount_cents === expectedCents ||
      (useDropSyncStripe && tx.amount_cents === subtotalCents);
    if (!validAmount) return false;
    const ageMs = nowMs - Date.parse(tx.created_at);
    return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 10 * 60 * 1000;
  });

  if (reusableTx && reusableTx.checkout_url) {
    const withToken = await attachOrderToken(db, order, input.auth?.sessionSecret);
    return {
      order: withToken,
      provider: reusableTx.provider,
      session_id: reusableTx.provider_session_id,
      checkout_url: reusableTx.checkout_url,
    };
  }

  if (existingTxs.length >= 10) {
    throw new AppError(
      'Limite massimo di sessioni di pagamento raggiunto per questo ordine.',
      429,
      900
    );
  }

  const recentAttempts = existingTxs.filter((tx) => {
    const ageMs = nowMs - Date.parse(tx.created_at);
    return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 15 * 60 * 1000;
  });
  if (recentAttempts.length >= 5) {
    throw new AppError(
      'Troppi tentativi di avvio pagamento per questo ordine. Riprova tra qualche minuto.',
      429,
      300
    );
  }

  const secret = await resolveSecretForOrders(db, input.auth?.sessionSecret);
  const orderToken = await signOrderAccessToken(secret, order.id, order.order_code);
  const now = nowIso();

  if (useDropSyncStripe) {
    if (!dsCfg.configured) {
      throw new AppError(
        'DropSync API non configurato sul server per il checkout Bottega.',
        400
      );
    }
    if (!order.customer_email || !isValidEmailAddress(order.customer_email)) {
      throw new AppError(
        'Indirizzo email cliente obbligatorio per avviare il pagamento Stripe Connect.',
        400
      );
    }

    const itemIds = Array.from(new Set((order.items || []).map((i) => i.menu_item_id)));
    if (itemIds.length === 0) {
      throw new AppError('Ordine privo di articoli per il checkout.', 400);
    }
    const ph = itemIds.map(() => '?').join(', ');
    const [menuRows, variantRows] = await Promise.all([
      db.all<{
        id: string;
        supplier_sku: string | null;
        external_id: string | null;
        supplier_price: number | null;
      }>(
        `SELECT id, supplier_sku, external_id, supplier_price FROM menu_items WHERE id IN (${ph})`,
        itemIds
      ),
      db.all<{
        menu_item_id: string;
        external_variant_id: string;
        sku: string | null;
        supplier_price: number | null;
      }>(
        `SELECT menu_item_id, external_variant_id, sku, supplier_price FROM ds_variants WHERE menu_item_id IN (${ph})`,
        itemIds
      ),
    ]);

    const menuById = new Map(menuRows.map((m) => [m.id, m]));
    const variantByKey = new Map(
      variantRows.map((v) => [`${v.menu_item_id}::${v.external_variant_id}`, v])
    );

    const itemsBySku = new Map<
      string,
      { sku: string; quantity: number; prezzo_pubblico: number }
    >();
    for (const item of order.items || []) {
      const mRow = menuById.get(item.menu_item_id);
      const vRow = item.variant_id
        ? variantByKey.get(`${item.menu_item_id}::${item.variant_id}`)
        : undefined;
      const resolvedSku = (
        vRow?.sku ||
        mRow?.supplier_sku ||
        mRow?.external_id ||
        ''
      ).trim();
      if (!resolvedSku) {
        throw new AppError(
          `L'articolo "${item.item_name}" non ha uno SKU DropSync associato per il checkout online.`,
          400
        );
      }
      const b2bCost = vRow?.supplier_price ?? mRow?.supplier_price ?? null;
      if (b2bCost !== null && b2bCost !== undefined && Number(item.unit_price) < Number(b2bCost)) {
        throw new AppError(
          `Il prezzo di "${item.item_name}" risulta inferiore al costo fornitore: contatta il punto vendita.`,
          400
        );
      }
      const existingLine = itemsBySku.get(resolvedSku);
      if (existingLine) {
        existingLine.quantity += Number(item.quantity);
      } else {
        itemsBySku.set(resolvedSku, {
          sku: resolvedSku,
          quantity: Number(item.quantity),
          prezzo_pubblico: roundCents(Number(item.unit_price)),
        });
      }
    }

    const baseOrigin = (
      input.origin ||
      cleanPaymentEnvValue(paymentEnv.APP_URL) ||
      'https://pizzortocesate.phoenixonline.it'
    ).replace(/\/+$/, '');
    const deliveryWarehouseCode =
      order.fulfillment_method === 'home_delivery'
        ? 'HUB-GARBAGNATE'
        : `POINT-${order.location_id.toUpperCase()}`;

    const dsCheckout = await createDropSyncStripeCheckout(paymentEnv, {
      external_order_ref: order.order_code,
      mode: dsCfg.checkoutMode,
      customer: {
        name: order.customer_name,
        email: order.customer_email,
      },
      delivery_warehouse_code: deliveryWarehouseCode,
      delivery_address: order.delivery_address || undefined,
      success_url: `${baseOrigin}/checkout/success?ref=${encodeURIComponent(order.order_code)}`,
      cancel_url: `${baseOrigin}/checkout/cancel?ref=${encodeURIComponent(order.order_code)}`,
      items: Array.from(itemsBySku.values()),
    });

    const txId = `ptx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await db.run(
      `INSERT OR IGNORE INTO payment_transactions
        (id, order_id, provider, provider_session_id, provider_payment_intent, amount_cents, currency, status, checkout_url, last_event_id, metadata_json, created_at, updated_at)
       VALUES (?, ?, 'dropsync_stripe', ?, NULL, ?, 'EUR', 'created', ?, NULL, ?, ?, ?)`,
      [
        txId,
        order.id,
        dsCheckout.checkout_session_id,
        dsCheckout.amount_total_cents,
        dsCheckout.checkout_url,
        JSON.stringify({
          order_code: order.order_code,
          location_id: order.location_id,
          dropsync_order_id: dsCheckout.order_id,
          application_fee_cents: dsCheckout.application_fee_cents,
          mode: dsCfg.checkoutMode,
        }),
        now,
        now,
      ]
    );

    await db.run(
      `UPDATE orders
       SET payment_status = 'awaiting_payment',
           payment_provider = 'dropsync_stripe',
           payment_checkout_url = ?,
           dropsync_order_id = ?,
           dropsync_checkout_session_id = ?,
           application_fee_cents = ?,
           updated_at = ?
       WHERE id = ? AND payment_status NOT IN ('paid', 'partially_refunded', 'refunded')`,
      [
        dsCheckout.checkout_url,
        dsCheckout.order_id,
        dsCheckout.checkout_session_id,
        dsCheckout.application_fee_cents,
        now,
        order.id,
      ]
    );

    const updated = (await lookupOrderByCode(db, order.order_code)) || order;
    return {
      order: await attachOrderToken(db, updated, secret),
      provider: 'dropsync_stripe',
      session_id: dsCheckout.checkout_session_id,
      checkout_url: dsCheckout.checkout_url,
    };
  }

  const session = await createCheckoutForOrder(
    paymentEnv,
    order,
    input.provider,
    input.origin,
    orderToken
  );
  const txId = `ptx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  await db.run(
    `INSERT OR IGNORE INTO payment_transactions
      (id, order_id, provider, provider_session_id, provider_payment_intent, amount_cents, currency, status, checkout_url, last_event_id, metadata_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 'created', ?, NULL, ?, ?, ?)`,
    [
      txId,
      order.id,
      session.provider,
      session.session_id,
      session.amount_cents,
      session.currency,
      session.checkout_url,
      JSON.stringify({ order_code: order.order_code, location_id: order.location_id }),
      now,
      now,
    ]
  );

  await db.run(
    `UPDATE orders
     SET payment_status = 'awaiting_payment', payment_provider = ?, payment_checkout_url = ?, updated_at = ?
     WHERE id = ? AND payment_status != 'paid'`,
    [session.provider, session.checkout_url, now, order.id]
  );

  const updated = (await lookupOrderByCode(db, order.order_code)) || order;
  return {
    order: await attachOrderToken(db, updated, secret),
    provider: session.provider,
    session_id: session.session_id,
    checkout_url: session.checkout_url,
  };
}

export async function markOrderPaid(
  db: DbClient,
  notifEnv: NotificationEnv | undefined,
  input: {
    orderId?: string;
    orderCode?: string;
    dropsyncOrderId?: string | null;
    provider: PaymentProvider;
    sessionId: string;
    paymentIntent?: string | null;
    amountCents?: number;
    currency?: string;
    eventId?: string | null;
    applicationFeeCents?: number | null;
  }
): Promise<OrderRow> {
  await ensureSeeded(db);

  let rawOrder: OrderRow | null = null;
  if (input.orderId) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.orderId]);
  }
  if (!rawOrder && input.orderCode) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE UPPER(order_code) = ?', [
      input.orderCode.trim().toUpperCase(),
    ]);
  }
  if (!rawOrder && input.dropsyncOrderId) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE dropsync_order_id = ?', [
      input.dropsyncOrderId.trim(),
    ]);
  }
  if (!rawOrder) {
    throw new AppError('Ordine associato al pagamento non trovato.', 404);
  }

  const now = nowIso();
  const existingTx = await db.first<PaymentTransactionRow>(
    'SELECT * FROM payment_transactions WHERE provider = ? AND provider_session_id = ?',
    [input.provider, input.sessionId]
  );

  const expectedCents = Math.round(Number(rawOrder.total_amount) * 100);
  const subtotalCents =
    rawOrder.subtotal_amount !== null && rawOrder.subtotal_amount !== undefined
      ? Math.round(Number(rawOrder.subtotal_amount) * 100)
      : expectedCents;
  if (input.currency && input.currency.toUpperCase() !== 'EUR') {
    throw new AppError(`Valuta non valida (${input.currency}): atteso EUR.`, 400);
  }
  if (typeof input.amountCents === 'number' && input.amountCents > 0) {
    const validAmount =
      input.amountCents === expectedCents ||
      (input.provider === 'dropsync_stripe' &&
        (input.amountCents === subtotalCents ||
          (existingTx && input.amountCents === existingTx.amount_cents)));
    if (!validAmount) {
      throw new AppError(
        `Importo pagamento (${input.amountCents}c) non corrispondente al totale ordine (${expectedCents}c).`,
        400
      );
    }
  }

  if (existingTx) {
    await db.run(
      `UPDATE payment_transactions
       SET status = 'paid', provider_payment_intent = COALESCE(?, provider_payment_intent), last_event_id = COALESCE(?, last_event_id), updated_at = ?
       WHERE id = ?`,
      [input.paymentIntent || null, input.eventId || null, now, existingTx.id]
    );
  } else {
    const txId = `ptx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await db.run(
      `INSERT OR IGNORE INTO payment_transactions
        (id, order_id, provider, provider_session_id, provider_payment_intent, amount_cents, currency, status, checkout_url, last_event_id, metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'EUR', 'paid', NULL, ?, ?, ?, ?)`,
      [
        txId,
        rawOrder.id,
        input.provider,
        input.sessionId,
        input.paymentIntent || null,
        input.amountCents && input.amountCents > 0 ? input.amountCents : expectedCents,
        input.eventId || null,
        JSON.stringify({
          order_code: rawOrder.order_code,
          dropsync_order_id: input.dropsyncOrderId || null,
        }),
        now,
        now,
      ]
    );
  }

  if (
    rawOrder.payment_status !== 'paid' &&
    rawOrder.payment_status !== 'partially_refunded' &&
    rawOrder.payment_status !== 'refunded'
  ) {
    let logs: OrderNotificationEntry[] = [];
    try {
      logs = JSON.parse(rawOrder.notification_log || '[]') as OrderNotificationEntry[];
    } catch {
      logs = [];
    }
    const paymentRef = input.paymentIntent || input.sessionId;
    logs.push({
      at: now,
      channel: 'none',
      recipient: rawOrder.customer_email || rawOrder.customer_phone,
      message: `Pagamento online confermato tramite ${input.provider} (rif. ${paymentRef}). Ordine ammesso in produzione.`,
      status: 'sent',
      provider: input.provider,
    });

    await db.run(
      `UPDATE orders
       SET payment_status = 'paid',
           payment_provider = ?,
           payment_reference = ?,
           payment_checkout_url = NULL,
           paid_at = ?,
           dropsync_order_id = COALESCE(?, dropsync_order_id),
           application_fee_cents = COALESCE(?, application_fee_cents),
           notification_log = ?,
           updated_at = ?
       WHERE id = ? AND payment_status NOT IN ('paid', 'partially_refunded', 'refunded')`,
      [
        input.provider,
        paymentRef,
        now,
        input.dropsyncOrderId || null,
        input.applicationFeeCents ?? null,
        JSON.stringify(logs),
        now,
        rawOrder.id,
      ]
    );

    if (rawOrder.channel === BOTTEGA_CHANNEL) {
      await finalizeBottegaOrderOnPaid(db, rawOrder);
    }

    const enriched = await lookupOrderByCode(db, rawOrder.order_code);
    if (enriched && enriched.customer_email) {
      const location = await getLocationById(db, enriched.location_id);
      const delivery = await sendOrderConfirmationEmail(
        db,
        notifEnv,
        enriched,
        location,
        formatItalianDate(enriched.pickup_date),
        'payment_paid'
      );
      if (delivery) {
        logs.push({
          at: delivery.created_at,
          channel: 'email',
          recipient: enriched.customer_email,
          message:
            delivery.status === 'sent'
              ? `Ricevuta pagamento inviata via email (${delivery.provider}).`
              : delivery.status === 'skipped'
              ? 'Ricevuta pagamento registrata (provider email non configurato).'
              : `Errore invio ricevuta pagamento: ${delivery.error_message || 'errore'}`,
          status: delivery.status,
          provider: delivery.provider,
        });
        await db.run('UPDATE orders SET notification_log = ? WHERE id = ?', [
          JSON.stringify(logs),
          rawOrder.id,
        ]);
      }
    }
  }

  const finalOrder = await lookupOrderByCode(db, rawOrder.order_code);
  if (!finalOrder) throw new Error('Errore rilettura ordine pagato.');
  return finalOrder;
}

export async function markOrderRefunded(
  db: DbClient,
  input: {
    orderId?: string;
    orderCode?: string;
    dropsyncOrderId?: string | null;
    paymentStatus?: string | null;
    refundedAmountCents?: number | null;
    eventId?: string | null;
  }
): Promise<OrderRow | null> {
  await ensureSeeded(db);

  let rawOrder: OrderRow | null = null;
  if (input.orderId) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.orderId]);
  }
  if (!rawOrder && input.orderCode) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE UPPER(order_code) = ?', [
      input.orderCode.trim().toUpperCase(),
    ]);
  }
  if (!rawOrder && input.dropsyncOrderId) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE dropsync_order_id = ?', [
      input.dropsyncOrderId.trim(),
    ]);
  }
  if (!rawOrder) {
    return null;
  }

  const nextPaymentStatus: PaymentStatus =
    input.paymentStatus === 'partially_refunded' ? 'partially_refunded' : 'refunded';
  const refundedCents = Math.max(
    Number(rawOrder.refunded_amount_cents ?? 0),
    Math.max(0, Math.round(Number(input.refundedAmountCents ?? 0)))
  );
  const now = nowIso();

  let logs: OrderNotificationEntry[] = [];
  try {
    logs = JSON.parse(rawOrder.notification_log || '[]') as OrderNotificationEntry[];
  } catch {
    logs = [];
  }
  const euroStr = (refundedCents / 100).toFixed(2);
  logs.push({
    at: now,
    channel: 'none',
    recipient: rawOrder.customer_email || rawOrder.customer_phone,
    message:
      nextPaymentStatus === 'partially_refunded'
        ? `Rimborso parziale registrato (${euroStr} €) tramite DropSync.`
        : `Rimborso totale registrato (${euroStr} €) tramite DropSync.`,
    status: 'sent',
    provider: 'dropsync_stripe',
  });

  await db.run(
    `UPDATE orders
     SET payment_status = ?,
         refunded_amount_cents = ?,
         refunded_at = ?,
         dropsync_order_id = COALESCE(?, dropsync_order_id),
         notification_log = ?,
         updated_at = ?
     WHERE id = ?`,
    [
      nextPaymentStatus,
      refundedCents,
      now,
      input.dropsyncOrderId || null,
      JSON.stringify(logs),
      now,
      rawOrder.id,
    ]
  );

  if (nextPaymentStatus === 'refunded') {
    await db.run(
      `UPDATE payment_transactions
       SET status = 'refunded', last_event_id = COALESCE(?, last_event_id), updated_at = ?
       WHERE order_id = ? AND status = 'paid'`,
      [input.eventId || null, now, rawOrder.id]
    );

    if (rawOrder.channel === BOTTEGA_CHANNEL) {
      const existingRelease = await db.first<{ id: string }>(
        `SELECT id FROM ds_stock_movements WHERE reference_id = ? AND movement_type = 'release_refund' LIMIT 1`,
        [rawOrder.order_code]
      );
      if (!existingRelease) {
        const reservedMoves = await db.all<{
          warehouse_id: string;
          menu_item_id: string;
          variant_id: string;
          quantity_delta: number;
        }>(
          `SELECT warehouse_id, menu_item_id, variant_id, quantity_delta
           FROM ds_stock_movements
           WHERE reference_id = ? AND movement_type = 'reserve_local'`,
          [rawOrder.order_code]
        );
        for (const mv of reservedMoves) {
          const releaseQty = Math.abs(Number(mv.quantity_delta || 0));
          if (releaseQty <= 0) continue;
          await db.run(
            `UPDATE ds_warehouse_stock
             SET reserved_quantity = MAX(0, reserved_quantity - ?), updated_at = ?
             WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ?`,
            [releaseQty, now, mv.warehouse_id, mv.menu_item_id, mv.variant_id || '']
          );
          await db.run(
            `INSERT INTO ds_stock_movements
              (id, warehouse_id, menu_item_id, variant_id, movement_type, quantity_delta, batch_week, reference_id, actor_id, note, created_at)
             VALUES (?, ?, ?, ?, 'release_refund', ?, NULL, ?, 'dropsync_webhook', ?, ?)`,
            [
              `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              mv.warehouse_id,
              mv.menu_item_id,
              mv.variant_id || '',
              releaseQty,
              rawOrder.order_code,
              `Sblocco riserva per rimborso totale ${rawOrder.order_code}`,
              now,
            ]
          );
        }
      }
    }
  }

  return lookupOrderByCode(db, rawOrder.order_code);
}

export async function verifyOrderPayment(
  db: DbClient,
  paymentEnv: PaymentEnv & DropSyncEnv,
  notifEnv: NotificationEnv | undefined,
  input: {
    order_code: string;
    provider?: PaymentProvider;
    session_id?: string;
    auth?: OrderAuthOptions;
  }
): Promise<{ order: OrderRow; verified: boolean; already_paid: boolean; status: string }> {
  await ensureSeeded(db);
  const order = await lookupOrderByCode(db, input.order_code);
  if (!order) throw new AppError('Ordine non trovato.', 404);

  const isDropSyncBottega =
    order.channel === BOTTEGA_CHANNEL &&
    (input.provider === 'dropsync_stripe' ||
      order.payment_provider === 'dropsync_stripe' ||
      Boolean(order.dropsync_order_id));

  const authorized = await isOrderAuthorized(db, order, input.auth);
  if (!authorized && !isDropSyncBottega) {
    throw new AppError('Autorizzazione ordine richiesta per verificare il pagamento.', 403);
  }

  const returnOrder = async (ord: OrderRow): Promise<OrderRow> =>
    authorized
      ? attachOrderToken(db, ord, input.auth?.sessionSecret)
      : maskOrderRow(ord);

  if (order.payment_status === 'paid') {
    return {
      order: await returnOrder(order),
      verified: true,
      already_paid: true,
      status: 'paid',
    };
  }

  if (isDropSyncBottega) {
    const dsCfg = getDropSyncConfig(paymentEnv);
    if (dsCfg.configured) {
      const dsRef = order.order_code || order.dropsync_order_id || '';
      const dsOrder = await getDropSyncOrder(paymentEnv, dsRef);
      const dsPayStatus = (dsOrder.payment_status || '').toLowerCase();
      if (dsPayStatus === 'paid') {
        const paidOrder = await markOrderPaid(db, notifEnv, {
          orderId: order.id,
          orderCode: order.order_code,
          dropsyncOrderId: dsOrder.order_id || dsOrder.id || null,
          provider: 'dropsync_stripe',
          sessionId:
            dsOrder.checkout_session_id ||
            order.dropsync_checkout_session_id ||
            dsOrder.order_id ||
            dsOrder.id ||
            order.order_code,
          amountCents:
            dsOrder.amount_total_cents ?? dsOrder.amounts?.total_cents ?? undefined,
          currency: 'EUR',
          applicationFeeCents: dsOrder.application_fee_cents ?? null,
        });
        return {
          order: await returnOrder(paidOrder),
          verified: true,
          already_paid: false,
          status: 'paid',
        };
      }
      if (dsPayStatus === 'refunded' || dsPayStatus === 'partially_refunded') {
        const refundedOrder =
          (await markOrderRefunded(db, {
            orderId: order.id,
            orderCode: order.order_code,
            dropsyncOrderId: dsOrder.order_id || dsOrder.id || null,
            paymentStatus: dsPayStatus,
            refundedAmountCents:
              dsOrder.amounts?.refunded_amount_cents ??
              dsOrder.refunded_amount_cents ??
              0,
          })) || order;
        return {
          order: await returnOrder(refundedOrder),
          verified: false,
          already_paid: false,
          status: refundedOrder.payment_status,
        };
      }
      return {
        order: await returnOrder(order),
        verified: false,
        already_paid: false,
        status: dsOrder.payment_status || order.payment_status,
      };
    }
    return {
      order: await returnOrder(order),
      verified: false,
      already_paid: false,
      status: order.payment_status,
    };
  }

  let tx: PaymentTransactionRow | null = null;
  if (input.session_id) {
    tx = await db.first<PaymentTransactionRow>(
      'SELECT * FROM payment_transactions WHERE order_id = ? AND provider_session_id = ?',
      [order.id, input.session_id]
    );
  }
  if (!tx) {
    tx = await db.first<PaymentTransactionRow>(
      'SELECT * FROM payment_transactions WHERE order_id = ? ORDER BY created_at DESC LIMIT 1',
      [order.id]
    );
  }

  const provider = (input.provider || tx?.provider || order.payment_provider) as PaymentProvider | null;
  const sessionId = input.session_id || tx?.provider_session_id;
  if (!provider || !sessionId) {
    return {
      order: await returnOrder(order),
      verified: false,
      already_paid: false,
      status: order.payment_status,
    };
  }

  if (provider === 'demo') {
    return {
      order: await returnOrder(order),
      verified: false,
      already_paid: false,
      status: tx?.status || 'created',
    };
  }

  const verifiedRes = await verifyProviderSession(paymentEnv, provider, sessionId);
  if (verifiedRes.paid) {
    const paidOrder = await markOrderPaid(db, notifEnv, {
      orderId: order.id,
      provider,
      sessionId,
      paymentIntent: verifiedRes.payment_intent,
      amountCents: verifiedRes.amount_cents,
      currency: verifiedRes.currency,
    });
    return {
      order: await returnOrder(paidOrder),
      verified: true,
      already_paid: false,
      status: 'paid',
    };
  }

  if (verifiedRes.status === 'expired' || verifiedRes.status === 'failed') {
    await db.run(
      'UPDATE payment_transactions SET status = ?, updated_at = ? WHERE provider = ? AND provider_session_id = ?',
      [verifiedRes.status, nowIso(), provider, sessionId]
    );
  }

  return {
    order: await returnOrder(order),
    verified: false,
    already_paid: false,
    status: verifiedRes.status,
  };
}

export async function processDropSyncWebhookEvent(
  db: DbClient,
  env: PaymentEnv & NotificationEnv & DropSyncEnv,
  params: {
    rawBody: string;
    signatureHeader: string | null | undefined;
    eventHeader?: string | null;
    deliveryHeader?: string | null;
    clientIp?: string;
    scheduleBackground?: (promise: Promise<unknown>) => void;
  }
): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensureSeeded(db);
  const dsCfg = getDropSyncConfig(env);
  if (!dsCfg.webhookSecret) {
    return {
      status: 503,
      body: { error: 'Webhook DropSync non configurato sul server.' },
    };
  }
  const valid = await verifyDropSyncWebhookSignature(
    params.rawBody,
    params.signatureHeader,
    dsCfg.webhookSecret
  );
  if (!valid) {
    await recordSecurityAudit(
      db,
      'webhook_invalid_sig',
      { provider: 'dropsync' },
      null,
      params.clientIp
    );
    return {
      status: 401,
      body: { error: 'Firma webhook DropSync non valida.' },
    };
  }

  let payload: {
    id?: string;
    event?: string;
    supplier_id?: string;
    data?: {
      id?: string;
      order_id?: string;
      external_order_ref?: string;
      checkout_session_id?: string;
      payment_intent?: string;
      payment_status?: string;
      amount_total_cents?: number;
      application_fee_cents?: number;
      refunded_amount_cents?: number;
      amounts?: {
        total_cents?: number;
        refunded_amount_cents?: number;
      };
    };
  };
  try {
    payload = JSON.parse(params.rawBody || '{}');
  } catch {
    return {
      status: 400,
      body: { error: 'Payload webhook JSON non valido.' },
    };
  }

  const eventName =
    (params.eventHeader || '').trim() || (payload.event || '').trim() || 'unknown';
  const deliveryId =
    (params.deliveryHeader || '').trim() || (payload.id || '').trim() || '';

  if (deliveryId) {
    const claimed = await claimWebhookEvent(db, 'dropsync', deliveryId, eventName);
    if (!claimed) {
      return {
        status: 200,
        body: { received: true, deduplicated: true, event: eventName },
      };
    }
  }

  const syncEvents = new Set([
    'product.created',
    'product.price_changed',
    'product.availability_changed',
    'catalog.synced',
  ]);
  if (syncEvents.has(eventName) && dsCfg.configured) {
    const syncJob = _syncBottegaFromDropSync(db, env, {
      triggerType: 'cron',
      fullReconcile: false,
    }).catch((syncErr) => console.error('[DropSync Webhook Sync Error]', syncErr));
    if (params.scheduleBackground) {
      params.scheduleBackground(syncJob);
    } else {
      void syncJob;
    }
  } else if (eventName === 'order.paid') {
    const data = payload.data || {};
    const externalRef = (data.external_order_ref || '').trim();
    const dsOrderId = (data.order_id || data.id || '').trim();
    if (externalRef || dsOrderId) {
      try {
        await markOrderPaid(db, env, {
          orderCode: externalRef || undefined,
          dropsyncOrderId: dsOrderId || undefined,
          provider: 'dropsync_stripe',
          sessionId:
            (data.checkout_session_id || '').trim() ||
            dsOrderId ||
            externalRef,
          paymentIntent: data.payment_intent || null,
          amountCents:
            data.amounts?.total_cents ?? data.amount_total_cents ?? undefined,
          currency: 'EUR',
          eventId: deliveryId || null,
          applicationFeeCents: data.application_fee_cents ?? null,
        });
      } catch (err) {
        if (err instanceof AppError && err.status === 404) {
          console.warn('[DropSync Webhook order.paid] Ordine locale non trovato:', externalRef || dsOrderId);
        } else {
          throw err;
        }
      }
    }
  } else if (eventName === 'order.refunded') {
    const data = payload.data || {};
    const externalRef = (data.external_order_ref || '').trim();
    const dsOrderId = (data.order_id || data.id || '').trim();
    if (externalRef || dsOrderId) {
      await markOrderRefunded(db, {
        orderCode: externalRef || undefined,
        dropsyncOrderId: dsOrderId || undefined,
        paymentStatus: data.payment_status || 'refunded',
        refundedAmountCents:
          data.amounts?.refunded_amount_cents ?? data.refunded_amount_cents ?? 0,
        eventId: deliveryId || null,
      });
    }
  }

  return {
    status: 200,
    body: { received: true, event: eventName },
  };
}

export async function completeDemoPayment(
  db: DbClient,
  paymentEnv: PaymentEnv,
  notifEnv: NotificationEnv | undefined,
  input: { order_code: string; session_id: string; auth?: OrderAuthOptions }
): Promise<OrderRow> {
  await ensureSeeded(db);
  if (cleanPaymentEnvValue(paymentEnv.PAYMENT_DEMO_MODE).toLowerCase() !== 'true') {
    throw new AppError('Modalità test pagamenti non attiva.', 400);
  }
  const order = await lookupOrderByCode(db, input.order_code);
  if (!order) throw new AppError('Ordine non trovato.', 404);

  const authorized = await isOrderAuthorized(db, order, input.auth);
  if (!authorized) {
    throw new AppError('Autorizzazione ordine richiesta per completare il pagamento demo.', 403);
  }

  const tx = await db.first<PaymentTransactionRow>(
    "SELECT * FROM payment_transactions WHERE order_id = ? AND provider = 'demo' AND provider_session_id = ?",
    [order.id, input.session_id]
  );
  if (!tx) {
    throw new AppError('Sessione demo non valida per questo ordine.', 400);
  }

  const paid = await markOrderPaid(db, notifEnv, {
    orderId: order.id,
    provider: 'demo',
    sessionId: input.session_id,
    paymentIntent: `demo_pi_${Date.now()}`,
    amountCents: Math.round(order.total_amount * 100),
    currency: 'EUR',
  });
  return attachOrderToken(db, paid, input.auth?.sessionSecret);
}

export async function switchUnderThresholdOrderToPickup(
  db: DbClient,
  notifEnv: NotificationEnv | undefined,
  orderCode: string,
  auth?: OrderAuthOptions
): Promise<OrderRow> {
  await ensureSeeded(db);
  const order = await lookupOrderByCode(db, orderCode);
  if (!order) throw new AppError('Ordine non trovato.', 404);

  const authorized = await isOrderAuthorized(db, order, auth);
  if (!authorized) {
    throw new AppError('Autorizzazione ordine richiesta per cambiare modalità di pagamento.', 403);
  }

  if (order.channel === BOTTEGA_CHANNEL) {
    throw new AppError(
      'Gli ordini Bottega Tipica richiedono il pre-pagamento online obbligatorio.',
      400
    );
  }
  if (order.status === 'cancelled') {
    throw new AppError('Ordine annullato.', 400);
  }
  if (order.payment_status === 'paid') {
    throw new AppError('Ordine già pagato online.', 400);
  }
  if (order.payment_required === 1) {
    throw new AppError(
      'Questo ordine supera la soglia di pagamento anticipato: è richiesto il pagamento online.',
      400
    );
  }

  const now = nowIso();
  let logs: OrderNotificationEntry[] = [];
  try {
    logs = JSON.parse(order.notification_log || '[]') as OrderNotificationEntry[];
  } catch {
    logs = [];
  }
  logs.push({
    at: now,
    channel: 'none',
    recipient: order.customer_email || order.customer_phone,
    message: `Cliente ha scelto il pagamento al ritiro al Point per l'ordine ${order.order_code}.`,
    status: 'sent',
  });

  await db.run(
    `UPDATE orders
     SET payment_status = 'pay_on_pickup',
         payment_provider = NULL,
         payment_checkout_url = NULL,
         notification_log = ?,
         updated_at = ?
     WHERE id = ?`,
    [JSON.stringify(logs), now, order.id]
  );

  const updated = await lookupOrderByCode(db, order.order_code);
  if (!updated) throw new AppError('Ordine non trovato.', 404);

  if (updated.customer_email) {
    const location = await getLocationById(db, updated.location_id);
    const delivery = await sendOrderConfirmationEmail(
      db,
      notifEnv,
      updated,
      location,
      formatItalianDate(updated.pickup_date),
      'order_confirmed'
    );
    if (delivery) {
      logs.push({
        at: delivery.created_at,
        channel: 'email',
        recipient: updated.customer_email,
        message:
          delivery.status === 'sent'
            ? `Email conferma prenotazione inviata (${delivery.provider}).`
            : `Email conferma in log (${delivery.status}).`,
        status: delivery.status,
        provider: delivery.provider,
      });
      await db.run('UPDATE orders SET notification_log = ? WHERE id = ?', [
        JSON.stringify(logs),
        updated.id,
      ]);
      updated.notification_log = JSON.stringify(logs);
    }
  }

  return attachOrderToken(db, updated, auth?.sessionSecret);
}

async function enrichOrdersWithLocations(db: DbClient, orders: OrderRow[]): Promise<OrderRow[]> {
  if (orders.length === 0) return orders;
  const locations = await getLocations(db);
  const locMap = new Map(locations.map((l) => [l.id, l]));
  return orders.map((ord) => {
    const lid = isValidLocationId(ord.location_id) ? ord.location_id : 'cesate';
    const loc = locMap.get(lid);
    return {
      ...ord,
      location_id: lid,
      location_name: loc?.name ?? "Punto Pizz'Orto Cesate",
      location_address: loc?.address ?? 'Via dei Mille 8, Cesate',
      location_phone: loc?.phone ?? '+39 392 079 7630',
    };
  });
}

export async function registerCustomer(
  db: DbClient,
  input: {
    name: string;
    email?: string;
    phone?: string;
    password: string;
    marketing_opt_in?: boolean;
  }
): Promise<{ customer: CustomerRow; orders: OrderRow[] }> {
  await ensureSeeded(db);
  const name = (input.name || '').trim();
  const rawEmail = (input.email || '').trim().toLowerCase();
  const rawPhone = (input.phone || '').trim();
  const password = (input.password || '').trim();

  if (name.length < 2 || name.length > 100 || hasDisallowedControlChars(name)) {
    throw new AppError('Inserisci un nome valido (2–100 caratteri).', 400);
  }
  if (rawEmail && !isValidEmailAddress(rawEmail)) {
    throw new AppError('Indirizzo email non valido.', 400);
  }
  if (rawPhone && !/^[+0-9\s\-().]{5,30}$/.test(rawPhone)) {
    throw new AppError('Numero di telefono non valido.', 400);
  }

  const email = rawEmail || null;
  const phone = rawPhone || null;

  if (!email && !phone) {
    throw new AppError('Per registrarti inserisci almeno Email o Telefono.', 400);
  }
  if (password.length < 4 || password.length > 128) {
    throw new AppError('Scegli una password tra 4 e 128 caratteri.', 400);
  }

  const existing = email
    ? await db.first<CustomerRow & { password_hash?: string }>(
        'SELECT * FROM customers WHERE LOWER(email) = ? AND is_registered = 1',
        [email]
      )
    : await db.first<CustomerRow & { password_hash?: string }>(
        'SELECT * FROM customers WHERE phone = ? AND is_registered = 1',
        [phone]
      );

  if (existing) {
    throw new AppError(
      'Esiste già un account registrato con questi recapiti. Effettua il login.',
      409
    );
  }

  const pbkdf2 = await hashSecretPbkdf2(password);
  const now = nowIso();
  const id = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  await db.run(
    `INSERT INTO customers (id, name, phone, email, marketing_opt_in, password_hash, is_registered, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [id, name, phone, email, input.marketing_opt_in ? 1 : 0, pbkdf2.encoded, now, now]
  );

  const customer: CustomerRow = {
    id,
    name,
    phone,
    email,
    marketing_opt_in: input.marketing_opt_in ? 1 : 0,
    is_registered: 1,
    created_at: now,
    updated_at: now,
  };

  return { customer, orders: [] };
}

async function loadOrdersForCustomer(
  db: DbClient,
  customerId: string,
  sessionSecret?: string
): Promise<OrderRow[]> {
  const rawOrders = await db.all<OrderRow>(
    'SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 25',
    [customerId]
  );
  for (const ord of rawOrders) {
    ord.items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [ord.id]);
  }
  const enriched = await enrichOrdersWithLocations(db, rawOrders);
  const secret = await resolveSecretForOrders(db, sessionSecret);
  return Promise.all(enriched.map((ord) => attachOrderToken(db, ord, secret)));
}

export async function loginCustomer(
  db: DbClient,
  input: { identifier: string; password: string; sessionSecret?: string }
): Promise<{ customer: CustomerRow; orders: OrderRow[] }> {
  await ensureSeeded(db);
  const identifier = (input.identifier || '').trim().toLowerCase();
  const password = (input.password || '').trim();
  if (!identifier || !password || identifier.length > 160 || password.length > 128) {
    throw new AppError('Credenziali non valide.', 401);
  }

  const row = await db.first<CustomerRow & { password_hash?: string }>(
    'SELECT * FROM customers WHERE is_registered = 1 AND (LOWER(email) = ? OR phone = ?)',
    [identifier, identifier]
  );

  let passwordMatched = false;
  let needsPbkdf2Upgrade = false;

  if (row?.password_hash) {
    if (row.password_hash.startsWith('pbkdf2_sha256$')) {
      passwordMatched = await verifySecretPbkdf2(password, row.password_hash);
    } else {
      const legacySha = await sha256Hex(password);
      passwordMatched = timingSafeEqualString(legacySha, row.password_hash);
      needsPbkdf2Upgrade = passwordMatched;
    }
  } else {
    // Perform dummy digest to equalize response timing on missing accounts
    await sha256Hex(password);
  }

  if (!row || !passwordMatched) {
    throw new AppError('Credenziali non valide.', 401);
  }

  if (needsPbkdf2Upgrade) {
    const upgraded = await hashSecretPbkdf2(password);
    await db.run('UPDATE customers SET password_hash = ?, updated_at = ? WHERE id = ?', [
      upgraded.encoded,
      nowIso(),
      row.id,
    ]);
  }

  const orders = await loadOrdersForCustomer(db, row.id, input.sessionSecret);
  const { password_hash: _ignored, ...safeCustomer } = row;
  return { customer: safeCustomer, orders };
}

export async function getCustomerSessionProfile(
  db: DbClient,
  customerId: string,
  sessionSecret?: string
): Promise<{ customer: CustomerRow; orders: OrderRow[] } | null> {
  await ensureSeeded(db);
  const row = await db.first<CustomerRow & { password_hash?: string }>(
    'SELECT id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at FROM customers WHERE id = ? AND is_registered = 1',
    [customerId]
  );
  if (!row) return null;
  const orders = await loadOrdersForCustomer(db, row.id, sessionSecret);
  return { customer: row, orders };
}

export async function lookupOrderByCode(db: DbClient, code: string): Promise<OrderRow | null> {
  await ensureSeeded(db);
  const normalized = code.trim().toUpperCase();
  if (!normalized || normalized.length > 32) return null;
  const order = await db.first<OrderRow>('SELECT * FROM orders WHERE UPPER(order_code) = ?', [normalized]);
  if (!order) return null;
  order.items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
  const [enriched] = await enrichOrdersWithLocations(db, [order]);
  return enriched;
}

export async function getLabReport(
  db: DbClient,
  pickupDate: string,
  actor?: AdminSessionUser,
  requestedLocation?: LocationId | 'all'
): Promise<LabReportResponse> {
  await ensureSeeded(db);
  if (!isValidIsoDate(pickupDate)) {
    throw new AppError('Formato data non valido (atteso YYYY-MM-DD).', 400);
  }
  const locations = await getLocations(db);
  const settings = await getPublicSettings(db);
  const rome = getRomeDateTimeParts();

  let effectiveLocation: LocationId | 'all' = requestedLocation || 'all';
  const isLabLike = actor?.role === 'lab' || actor?.role === 'warehouse';
  const isStaff = actor?.role === 'staff';
  const hidePrices = Boolean(isLabLike);
  const hideFinancialSummary = hidePrices || Boolean(isStaff);

  if (actor) {
    if (isLabLike) {
      effectiveLocation = 'all';
    } else if (actor.role === 'manager') {
      effectiveLocation = requestedLocation || 'all';
    } else if (actor.role === 'staff') {
      const ownLocation = actor.location_id ?? 'cesate';
      if (requestedLocation && requestedLocation !== 'all' && requestedLocation !== ownLocation) {
        throw new AppError('Permesso negato: non puoi visualizzare report di un’altra sede.', 403);
      }
      effectiveLocation = ownLocation;
    }
  }

  const allDateOrdersRaw =
    effectiveLocation === 'all'
      ? await db.all<OrderRow>(
          "SELECT * FROM orders WHERE pickup_date = ? AND COALESCE(channel, 'point_forno') = 'point_forno' ORDER BY created_at ASC",
          [pickupDate]
        )
      : await db.all<OrderRow>(
          "SELECT * FROM orders WHERE pickup_date = ? AND COALESCE(location_id, 'cesate') = ? AND COALESCE(channel, 'point_forno') = 'point_forno' ORDER BY created_at ASC",
          [pickupDate, effectiveLocation]
        );

  const allEnrichedOrders = await enrichOrdersWithLocations(db, allDateOrdersRaw);

  // Only confirmed orders (paid online OR under-threshold pay_on_pickup) enter Point & Lab queues
  const workableOrders = allEnrichedOrders.filter((o) => isWorkableOrderRow(o));
  const unpaidPendingOrders = allEnrichedOrders.filter(
    (o) => o.status !== 'cancelled' && !isWorkableOrderRow(o)
  );
  const cancelledOrders = allEnrichedOrders.filter((o) => o.status === 'cancelled');

  // Load items ONLY for workable orders (strictly excluding unpaid awaiting_payment/pending_phase2 orders)
  const items =
    effectiveLocation === 'all'
      ? await db.all<OrderItemRow & { order_location_id: string }>(
          `SELECT oi.*, COALESCE(o.location_id, 'cesate') as order_location_id
           FROM order_items oi
           INNER JOIN orders o ON o.id = oi.order_id
           WHERE o.pickup_date = ? AND COALESCE(o.channel, 'point_forno') = 'point_forno' AND ${WORKABLE_ORDER_SQL_COND}`,
          [pickupDate]
        )
      : await db.all<OrderItemRow & { order_location_id: string }>(
          `SELECT oi.*, COALESCE(o.location_id, 'cesate') as order_location_id
           FROM order_items oi
           INNER JOIN orders o ON o.id = oi.order_id
           WHERE o.pickup_date = ? AND COALESCE(o.location_id, 'cesate') = ? AND COALESCE(o.channel, 'point_forno') = 'point_forno' AND ${WORKABLE_ORDER_SQL_COND}`,
          [pickupDate, effectiveLocation]
        );

  // Also load items for unpaid orders for super_admin/manager visibility (not counted in production!)
  const unpaidItemsByOrder = new Map<string, OrderItemRow[]>();
  if (!hideFinancialSummary && unpaidPendingOrders.length > 0) {
    const unpaidIds = unpaidPendingOrders.map((u) => u.id);
    for (let i = 0; i < unpaidIds.length; i += 40) {
      const chunk = unpaidIds.slice(i, i + 40);
      const placeholders = chunk.map(() => '?').join(', ');
      const uItems = await db.all<OrderItemRow>(
        `SELECT * FROM order_items WHERE order_id IN (${placeholders})`,
        chunk
      );
      for (const it of uItems) {
        const arr = unpaidItemsByOrder.get(it.order_id) ?? [];
        arr.push(it);
        unpaidItemsByOrder.set(it.order_id, arr);
      }
    }
    for (const u of unpaidPendingOrders) {
      u.items = unpaidItemsByOrder.get(u.id) ?? [];
    }
  }

  // Load notification deliveries for workable orders when !hidePrices
  const notifByOrder = new Map<string, NotificationDeliveryRow[]>();
  if (!hidePrices && workableOrders.length > 0) {
    const wIds = workableOrders.map((o) => o.id);
    for (let i = 0; i < wIds.length; i += 40) {
      const chunk = wIds.slice(i, i + 40);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await db.all<NotificationDeliveryRow>(
        `SELECT * FROM notification_deliveries WHERE order_id IN (${placeholders}) ORDER BY created_at DESC`,
        chunk
      );
      for (const n of rows) {
        if (!n.order_id) continue;
        const arr = notifByOrder.get(n.order_id) ?? [];
        arr.push(n);
        notifByOrder.set(n.order_id, arr);
      }
    }
  }

  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of items) {
    const arr = itemsByOrder.get(item.order_id) ?? [];
    arr.push(
      hidePrices
        ? { ...item, unit_price: 0, line_total: 0 }
        : item
    );
    itemsByOrder.set(item.order_id, arr);
  }
  for (const ord of workableOrders) {
    ord.items = itemsByOrder.get(ord.id) ?? [];
    if (hidePrices) {
      ord.total_amount = 0;
    } else {
      ord.notifications = notifByOrder.get(ord.id) ?? [];
    }
  }

  const aggMap = new Map<string, AggregatedProductLine & { orderIds: Set<string> }>();
  const locBreakdownMap = new Map<
    LocationId,
    Map<string, { menu_item_id: string; item_name: string; category: string; total_quantity: number }>
  >();
  for (const lid of LOCATION_IDS) {
    locBreakdownMap.set(lid, new Map());
  }

  const itemsByLocation: Record<LocationId, number> = { cesate: 0, garbagnate: 0, arese: 0 };

  for (const item of items) {
    const lid: LocationId = isValidLocationId(item.order_location_id)
      ? item.order_location_id
      : 'cesate';
    itemsByLocation[lid] += item.quantity;

    const existing = aggMap.get(item.menu_item_id);
    if (!existing) {
      const byLoc: Record<LocationId, number> = { cesate: 0, garbagnate: 0, arese: 0 };
      byLoc[lid] = item.quantity;
      aggMap.set(item.menu_item_id, {
        menu_item_id: item.menu_item_id,
        item_name: item.item_name,
        category: item.category,
        source: item.source,
        total_quantity: item.quantity,
        total_revenue: hideFinancialSummary ? 0 : item.line_total,
        order_count: 1,
        by_location: byLoc,
        orderIds: new Set([item.order_id]),
      });
    } else {
      existing.total_quantity += item.quantity;
      existing.by_location[lid] += item.quantity;
      if (!hideFinancialSummary) {
        existing.total_revenue = Math.round((existing.total_revenue + item.line_total) * 100) / 100;
      }
      existing.orderIds.add(item.order_id);
      existing.order_count = existing.orderIds.size;
    }

    const slipMap = locBreakdownMap.get(lid)!;
    const slipItem = slipMap.get(item.menu_item_id);
    if (!slipItem) {
      slipMap.set(item.menu_item_id, {
        menu_item_id: item.menu_item_id,
        item_name: item.item_name,
        category: item.category,
        total_quantity: item.quantity,
      });
    } else {
      slipItem.total_quantity += item.quantity;
    }
  }

  const aggregatedItems: AggregatedProductLine[] = Array.from(aggMap.values())
    .map(({ orderIds: _ids, ...rest }) => rest)
    .sort((a, b) => a.category.localeCompare(b.category) || b.total_quantity - a.total_quantity);

  const ordersByLocation: Record<LocationId, number> = { cesate: 0, garbagnate: 0, arese: 0 };
  const statusCounts: Record<OrderStatus, number> = {
    pending: 0,
    sent_to_lab: 0,
    ready_for_pickup: 0,
    picked_up: 0,
    cancelled: cancelledOrders.length,
  };

  for (const ord of workableOrders) {
    statusCounts[ord.status] = (statusCounts[ord.status] || 0) + 1;
    ordersByLocation[ord.location_id] = (ordersByLocation[ord.location_id] || 0) + 1;
  }

  const locationBreakdowns: LocationSortingSlip[] = locations
    .filter((l) => effectiveLocation === 'all' || l.id === effectiveLocation)
    .map((loc) => ({
      location: loc,
      total_orders: ordersByLocation[loc.id] || 0,
      total_items: itemsByLocation[loc.id] || 0,
      items: Array.from(locBreakdownMap.get(loc.id)?.values() ?? []).sort(
        (a, b) => a.category.localeCompare(b.category) || b.total_quantity - a.total_quantity
      ),
    }));

  const totalItems = aggregatedItems.reduce((acc, i) => acc + i.total_quantity, 0);
  const totalRevenue = hideFinancialSummary
    ? 0
    : Math.round(workableOrders.reduce((acc, o) => acc + o.total_amount, 0) * 100) / 100;

  const phase: 'collecting' | 'buffer_18_19' | 'consolidated_19' =
    rome.hour >= settings.consolidation_hour
      ? 'consolidated_19'
      : rome.hour >= settings.cutoff_hour
      ? 'buffer_18_19'
      : 'collecting';

  const formattedDate = formatItalianDate(pickupDate);
  const phaseLabel =
    phase === 'consolidated_19'
      ? `Consuntivo consolidato ore ${settings.consolidation_hour}:00`
      : phase === 'buffer_18_19'
      ? `Finestra cuscinetto ${settings.cutoff_hour}:00–${settings.consolidation_hour}:00 (consolidamento alle ${settings.consolidation_hour}:00)`
      : `Raccolta in corso (cut-off ordini ${settings.cutoff_hour}:00 · consuntivo alle ${settings.consolidation_hour}:00)`;

  const linesText =
    aggregatedItems.length > 0
      ? aggregatedItems
          .map((i) => {
            if (effectiveLocation === 'all') {
              const splitParts = locations
                .map((l) => `${l.short_name}: ${i.by_location[l.id] || 0}`)
                .join(' · ');
              return `- ${i.total_quantity}× ${i.item_name} [${i.category}] -> ${splitParts}`;
            }
            return `- ${i.total_quantity}× ${i.item_name} [${i.category}]`;
          })
          .join('\n')
      : '0 ordini previsti per questa data.';

  const sortingText =
    effectiveLocation === 'all'
      ? '\n\nDISTINTA SMISTAMENTO PER PUNTO VENDITA:\n' +
        locationBreakdowns
          .map((slip) => {
            const list =
              slip.items.length > 0
                ? slip.items.map((it) => `  • ${it.total_quantity}× ${it.item_name}`).join('\n')
                : '  • Nessun articolo';
            return `[${slip.location.name} — ${slip.total_orders} ordini / ${slip.total_items} pz]\n${list}`;
          })
          .join('\n\n')
      : '';

  const scopeTitle =
    effectiveLocation === 'all'
      ? 'Tutte le Sedi (Cesate · Garbagnate · Arese)'
      : locations.find((l) => l.id === effectiveLocation)?.name || effectiveLocation;

  return {
    pickup_date: pickupDate,
    location_id: effectiveLocation,
    hide_prices: hidePrices,
    total_orders: workableOrders.length,
    total_items: totalItems,
    total_revenue: totalRevenue,
    orders_by_location: ordersByLocation,
    items_by_location: itemsByLocation,
    status_counts: statusCounts,
    aggregated_items: aggregatedItems,
    location_breakdowns: locationBreakdowns,
    orders: hidePrices ? [] : workableOrders,
    unpaid_pending_orders: hideFinancialSummary ? [] : unpaidPendingOrders,
    unpaid_pending_count: hideFinancialSummary ? 0 : unpaidPendingOrders.length,
    consolidation_status: {
      cutoff_hour: settings.cutoff_hour,
      consolidation_hour: settings.consolidation_hour,
      rome_time: rome.timeStr,
      phase,
    },
    email_preview_subject: hideFinancialSummary
      ? ''
      : `Consuntivo Laboratorio Pizz'Orto — ${scopeTitle} (${formattedDate})`,
    email_preview_body: hideFinancialSummary
      ? ''
      : `CONSUNTIVO PRODUZIONE LABORATORIO — Ritiro ${formattedDate}\nAmbito: ${scopeTitle}\nStato: ${phaseLabel}\nTotale ordini confermati: ${workableOrders.length} (Cesate: ${ordersByLocation.cesate} · Garbagnate: ${ordersByLocation.garbagnate} · Arese: ${ordersByLocation.arese}) | Pezzi totali: ${totalItems}\n\nRIEPILOGO QUANTITÀ AGGREGATE:\n${linesText}${sortingText}`,
  };
}

export async function updateOrdersBatchStatus(
  db: DbClient,
  input: {
    pickup_date: string;
    status: OrderStatus;
    order_id?: string;
    location_id?: LocationId | 'all';
  },
  actor?: AdminSessionUser,
  notifEnv?: NotificationEnv
): Promise<{
  updated_count: number;
  notified_customers: number;
  no_contact_customers: number;
  email_sent: number;
  sms_sent: number;
  whatsapp_sent: number;
  failed_count: number;
  skipped_no_provider_count: number;
}> {
  await ensureSeeded(db);

  if (actor?.role === 'lab' || actor?.role === 'warehouse') {
    throw new AppError('Questo ruolo è in sola lettura sulla produzione Forno.', 403);
  }
  if (!input.order_id && !isValidIsoDate(input.pickup_date || '')) {
    throw new AppError('Formato data non valido (atteso YYYY-MM-DD).', 400);
  }
  const validStatuses: OrderStatus[] = ['pending', 'sent_to_lab', 'ready_for_pickup', 'picked_up', 'cancelled'];
  if (!validStatuses.includes(input.status)) {
    throw new AppError('Stato ordine non valido.', 400);
  }
  if (
    actor?.role === 'staff' &&
    input.status !== 'ready_for_pickup' &&
    input.status !== 'picked_up'
  ) {
    throw new AppError(
      'Permesso negato: i dipendenti di sede possono impostare solo "Pronto per il ritiro" o "Ritirato".',
      403
    );
  }

  const now = nowIso();
  const locations = await getLocations(db);
  const locMap = new Map(locations.map((l) => [l.id, l]));

  let targetOrders: OrderRow[];

  if (input.order_id) {
    const row = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.order_id]);
    if (!row) throw new AppError('Ordine non trovato.', 404);
    if (row.channel === BOTTEGA_CHANNEL) {
      throw new AppError(
        'Ordine Bottega Tipica: usa il flusso logistico Bottega Tipica (/api/admin/bottega/logistics).',
        400
      );
    }
    if ((actor?.role === 'manager' || actor?.role === 'staff') && actor.location_id) {
      const ordLoc = isValidLocationId(row.location_id) ? row.location_id : 'cesate';
      if (ordLoc !== actor.location_id) {
        throw new AppError('Permesso negato: puoi gestire solo gli ordini della tua sede.', 403);
      }
    }
    if (input.status !== 'cancelled' && !isWorkableOrderRow(row)) {
      throw new AppError(
        `Ordine ${row.order_code} in attesa di pagamento online: non può entrare in lavorazione finché il pagamento non è confermato.`,
        400
      );
    }
    targetOrders = [row];
  } else {
    let filterLoc: LocationId | 'all' = input.location_id || 'all';
    if ((actor?.role === 'manager' || actor?.role === 'staff') && actor.location_id) {
      if (input.location_id && input.location_id !== actor.location_id) {
        throw new AppError(
          'Permesso negato: puoi aggiornare gli ordini solo della tua sede.',
          403
        );
      }
      filterLoc = actor.location_id;
    }

    targetOrders =
      filterLoc === 'all'
        ? await db.all<OrderRow>(
            `SELECT * FROM orders o WHERE o.pickup_date = ? AND COALESCE(o.channel, 'point_forno') = 'point_forno' AND ${WORKABLE_ORDER_SQL_COND}`,
            [input.pickup_date]
          )
        : await db.all<OrderRow>(
            `SELECT * FROM orders o WHERE o.pickup_date = ? AND COALESCE(o.location_id, 'cesate') = ? AND COALESCE(o.channel, 'point_forno') = 'point_forno' AND ${WORKABLE_ORDER_SQL_COND}`,
            [input.pickup_date, filterLoc]
          );
  }

  let updatedCount = 0;
  let notifiedCustomers = 0;
  let noContactCustomers = 0;
  let emailSent = 0;
  let smsSent = 0;
  let whatsappSent = 0;
  let failedCount = 0;
  let skippedNoProviderCount = 0;

  for (const ord of targetOrders) {
    const loc = locMap.get(isValidLocationId(ord.location_id) ? ord.location_id : 'cesate');
    const pointName = loc?.name || "Punto Pizz'Orto";
    const pointAddress = loc?.address || '';
    let logs: OrderNotificationEntry[] = [];
    try {
      logs = JSON.parse(ord.notification_log || '[]') as OrderNotificationEntry[];
    } catch {
      logs = [];
    }

    let nextReadyNotifiedAt = ord.ready_notified_at || null;

    if (input.status === 'ready_for_pickup' && !ord.ready_notified_at) {
      const hasContact = Boolean(ord.customer_email || ord.customer_phone);
      if (hasContact) {
        notifiedCustomers += 1;

        if (ord.customer_email) {
          const subject = `Ordine ${ord.order_code} pronto per il ritiro · ${pointName}`;
          const text = [
            `Ciao ${ord.customer_name},`,
            '',
            `Il tuo ordine ${ord.order_code} è arrivato ed è pronto per il ritiro presso ${pointName}!`,
            pointAddress ? `Indirizzo: ${pointAddress}` : '',
            `Fascia oraria indicativa: ${ord.pickup_slot}`,
            ord.payment_status === 'paid'
              ? 'Stato pagamento: già saldato online.'
              : `Totale al ritiro: ${Number(ord.total_amount).toFixed(2)} €`,
            '',
            `Mostra il codice ${ord.order_code} al banco.`,
            "Ti aspettiamo da Pizz'Orto!",
          ]
            .filter(Boolean)
            .join('\n');

          const emailRes = await sendRealEmail(notifEnv || {}, {
            to: ord.customer_email,
            subject,
            text,
          });
          await recordNotificationDelivery(db, {
            order_id: ord.id,
            event_type: 'ready_for_pickup',
            channel: 'email',
            provider: emailRes.provider,
            recipient: ord.customer_email,
            subject,
            body_preview: text.slice(0, 400),
            status: emailRes.status,
            provider_message_id: emailRes.message_id,
            error_message: emailRes.error,
          });

          if (emailRes.status === 'sent') emailSent += 1;
          else if (emailRes.status === 'failed') failedCount += 1;
          else skippedNoProviderCount += 1;

          logs.push({
            at: now,
            channel: 'email',
            recipient: ord.customer_email,
            message:
              emailRes.status === 'sent'
                ? `Email "Ordine ${ord.order_code} pronto al Point" inviata via ${emailRes.provider}.`
                : emailRes.status === 'skipped'
                ? `Email pronto registrata in log (provider non configurato).`
                : `Errore invio email pronto: ${emailRes.error || 'errore'}`,
            status: emailRes.status,
            provider: emailRes.provider,
          });
        }

        if (ord.customer_phone) {
          const smsText = `Pizz'Orto ${loc?.short_name || ''}: il tuo ordine ${ord.order_code} è pronto per il ritiro! Ti aspettiamo in ${pointAddress || pointName}.`;
          const msgResults = await sendRealSmsOrWhatsapp(notifEnv || {}, {
            phone: ord.customer_phone,
            text: smsText,
            orderCode: ord.order_code,
            pointName,
          });

          for (const mRes of msgResults) {
            await recordNotificationDelivery(db, {
              order_id: ord.id,
              event_type: 'ready_for_pickup',
              channel: mRes.channel,
              provider: mRes.provider,
              recipient: mRes.recipient,
              subject: null,
              body_preview: smsText,
              status: mRes.status,
              provider_message_id: mRes.message_id,
              error_message: mRes.error,
            });

            if (mRes.status === 'sent') {
              if (mRes.channel === 'sms') smsSent += 1;
              if (mRes.channel === 'whatsapp') whatsappSent += 1;
            } else if (mRes.status === 'failed') {
              failedCount += 1;
            } else {
              skippedNoProviderCount += 1;
            }

            logs.push({
              at: now,
              channel: mRes.channel === 'whatsapp' ? 'whatsapp' : 'sms',
              recipient: mRes.recipient,
              message:
                mRes.status === 'sent'
                  ? `${mRes.channel.toUpperCase()} "Ordine ${ord.order_code} pronto" inviato via ${mRes.provider}.`
                  : mRes.status === 'skipped'
                  ? `${mRes.channel.toUpperCase()} pronto accodato in log (${mRes.error || 'provider non configurato'}).`
                  : `Errore invio ${mRes.channel.toUpperCase()}: ${mRes.error || 'errore'}`,
              status: mRes.status,
              provider: mRes.provider,
            });
          }
        }
      } else {
        noContactCustomers += 1;
        logs.push({
          at: now,
          channel: 'none',
          recipient: null,
          message: `Ordine ${ord.order_code} segnato pronto presso ${pointName} (nessun recapito lasciato dal cliente).`,
          status: 'skipped',
        });
      }
      nextReadyNotifiedAt = now;
    }

    await db.run(
      'UPDATE orders SET status = ?, notification_log = ?, ready_notified_at = ?, updated_at = ? WHERE id = ?',
      [input.status, JSON.stringify(logs), nextReadyNotifiedAt, now, ord.id]
    );
    updatedCount += 1;
  }

  return {
    updated_count: updatedCount,
    notified_customers: notifiedCustomers,
    no_contact_customers: noContactCustomers,
    email_sent: emailSent,
    sms_sent: smsSent,
    whatsapp_sent: whatsappSent,
    failed_count: failedCount,
    skipped_no_provider_count: skippedNoProviderCount,
  };
}

export async function sendLabConsolidatedReport(
  db: DbClient,
  notifEnv: NotificationEnv,
  options: {
    pickupDate?: string;
    dispatchType: 'auto_19' | 'manual';
    overrideRecipient?: string;
    actor?: AdminSessionUser;
    dropSyncSummary?: DropSyncDailyDispatchSummary;
  }
): Promise<{
  skipped_already_sent: boolean;
  log: LabDispatchLogRow;
}> {
  await ensureSeeded(db);
  if (options.actor && options.actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può inviare il consuntivo laboratorio.',
      403
    );
  }
  if (options.pickupDate && !isValidIsoDate(options.pickupDate)) {
    throw new AppError('Formato data non valido (atteso YYYY-MM-DD).', 400);
  }
  if (options.overrideRecipient) {
    const trimmedOverride = options.overrideRecipient.trim();
    if (trimmedOverride && !isValidEmailAddress(trimmedOverride)) {
      throw new AppError('Indirizzo email destinatario non valido.', 400);
    }
  }

  const rome = getRomeDateTimeParts();
  const targetDate = options.pickupDate || addDaysToIsoDate(rome.dateStr, 1);

  if (options.dispatchType === 'auto_19') {
    const already = await db.first<LabDispatchLogRow>(
      "SELECT * FROM lab_dispatch_logs WHERE pickup_date = ? AND dispatch_type = 'auto_19' AND status = 'sent' LIMIT 1",
      [targetDate]
    );
    if (already) {
      return { skipped_already_sent: true, log: already };
    }
  }

  const settings = await getPublicSettings(db);
  const recipientEmail = (
    options.overrideRecipient ||
    cleanNotificationEnvValue(settings.lab_report_email) ||
    cleanNotificationEnvValue(notifEnv.LAB_REPORT_EMAIL) ||
    ''
  ).trim();

  const labActor: AdminSessionUser = {
    id: 'system_lab_dispatch',
    name: 'Consuntivo 19:00',
    role: 'lab',
    location_id: null,
  };
  const locations = await getLocations(db);
  const report = await getLabReport(db, targetDate, labActor, 'all');
  const bottegaDigest = await buildBottegaDailyEmailSection(
    db,
    rome.dateStr,
    locations,
    options.dropSyncSummary
  );
  const formattedDate = formatItalianDate(targetDate);

  const fornoBody =
    report.total_orders === 0
      ? `CONSUNTIVO PRODUZIONE FORNO PIZZ'ORTO — Ritiro ${formattedDate}\n\n0 ordini Forno previsti per domani (${formattedDate}) su tutte le sedi (Cesate · Garbagnate · Arese).`
      : report.email_preview_body;

  const subject = `Consuntivo Giornaliero Pizz'Orto & Bottega — ${formattedDate} (Forno: ${report.total_orders} · Bottega oggi: ${bottegaDigest.paid_today_count})`;
  const text = `${fornoBody}\n\n${bottegaDigest.section_text}\n\nNota: gestione completa e dettagli aggiornati disponibili dal pannello Admin.`;

  const sentAt = nowIso();
  const emailRes = await sendRealEmail(notifEnv, {
    to: recipientEmail,
    subject,
    text,
  });

  const logRow: LabDispatchLogRow = {
    id: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    pickup_date: targetDate,
    dispatch_type: options.dispatchType,
    recipient_email: recipientEmail || '(non configurato)',
    total_orders: report.total_orders,
    total_items: report.total_items,
    status: emailRes.status,
    provider_message_id: emailRes.message_id,
    error_message: emailRes.error,
    sent_at: sentAt,
  };

  await db.run(
    `INSERT INTO lab_dispatch_logs
      (id, pickup_date, dispatch_type, recipient_email, total_orders, total_items, status, provider_message_id, error_message, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      logRow.id,
      logRow.pickup_date,
      logRow.dispatch_type,
      logRow.recipient_email,
      logRow.total_orders,
      logRow.total_items,
      logRow.status,
      logRow.provider_message_id,
      logRow.error_message,
      logRow.sent_at,
    ]
  );

  await recordNotificationDelivery(db, {
    order_id: null,
    event_type: 'lab_consolidated',
    channel: 'email',
    provider: emailRes.provider,
    recipient: logRow.recipient_email,
    subject,
    body_preview: text.slice(0, 400),
    status: emailRes.status,
    provider_message_id: emailRes.message_id,
    error_message: emailRes.error,
  });

  return { skipped_already_sent: false, log: logRow };
}

export async function getAdminNotificationOverview(
  db: DbClient,
  actor: AdminSessionUser,
  notifEnv: NotificationEnv,
  paymentEnv: PaymentEnv
) {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin') {
    throw new AppError('Permesso negato: sezione notifiche riservata al Super Admin.', 403);
  }
  const settings = await getPublicSettings(db);
  const [labLogs, deliveries] = await Promise.all([
    db.all<LabDispatchLogRow>('SELECT * FROM lab_dispatch_logs ORDER BY sent_at DESC LIMIT 20'),
    db.all<NotificationDeliveryRow>(
      'SELECT * FROM notification_deliveries ORDER BY created_at DESC LIMIT 30'
    ),
  ]);

  return {
    notification_capabilities: getNotificationCapabilities(notifEnv, settings.lab_report_email),
    payment_capabilities: getPaymentCapabilities(paymentEnv),
    lab_dispatch_logs: labLogs,
    recent_deliveries: deliveries,
  };
}

export async function updateNotificationSettings(
  db: DbClient,
  actor: AdminSessionUser,
  input: { lab_report_email: string }
): Promise<{ lab_report_email: string }> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin') {
    throw new AppError('Permesso negato: solo il Super Admin può modificare i recapiti.', 403);
  }
  const raw = (input.lab_report_email || '').trim();
  if (raw.length > 500 || hasDisallowedControlChars(raw)) {
    throw new AppError('Formato lista email non valido.', 400);
  }
  if (raw) {
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 10) {
      throw new AppError('Massimo 10 indirizzi email consentiti.', 400);
    }
    for (const part of parts) {
      if (!isValidEmailAddress(part)) {
        throw new AppError(`Indirizzo email non valido: "${part}"`, 400);
      }
    }
  }
  const now = nowIso();
  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['lab_report_email', raw, now]
  );
  return { lab_report_email: raw };
}

export async function upsertLocalProduct(
  db: DbClient,
  input: {
    id?: string;
    name: string;
    category: string;
    description: string;
    price: number;
    owner_location_id?: LocationId;
    image_url?: string | null;
    is_active?: boolean;
  },
  actor?: AdminSessionUser
): Promise<MenuItem> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può creare o modificare prodotti esclusivi.',
      403
    );
  }

  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.owner_location_id) &&
    input.owner_location_id !== actor.location_id
  ) {
    throw new AppError('Permesso negato: puoi creare prodotti esclusivi solo per la tua sede.', 403);
  }
  const ownerLoc: LocationId =
    actor?.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLocationId(input.owner_location_id)
      ? input.owner_location_id
      : 'cesate';

  const now = nowIso();
  const name = (input.name || '').trim();
  if (!name || name.length > 120 || hasDisallowedControlChars(name)) {
    throw new AppError('Nome prodotto obbligatorio (max 120 caratteri validi).', 400);
  }
  const category = (input.category || '').trim() || 'Esclusive del Point';
  if (category.length > 80 || hasDisallowedControlChars(category)) {
    throw new AppError('Categoria non valida (max 80 caratteri).', 400);
  }
  const description = (input.description || '').trim();
  if (description.length > 600 || hasDisallowedControlChars(description, true)) {
    throw new AppError('Descrizione troppo lunga (max 600 caratteri).', 400);
  }
  const rawPrice = Number(input.price);
  if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 1000) {
    throw new AppError('Prezzo prodotto non valido (0 – 1000 €).', 400);
  }

  const rawImageUrl = input.image_url?.trim() || '';
  if (rawImageUrl) {
    if (
      rawImageUrl.length > 500 ||
      hasDisallowedControlChars(rawImageUrl) ||
      !(
        rawImageUrl.startsWith('https://') ||
        rawImageUrl.startsWith('http://') ||
        rawImageUrl.startsWith('/')
      )
    ) {
      throw new AppError('URL immagine non valido.', 400);
    }
  }

  const cSlug = slugify(name);
  const id = input.id || `local__${ownerLoc}__${cSlug}-${Date.now().toString(36).slice(-4)}`;
  const existing = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [id]);

  if (existing && actor?.role === 'manager' && existing.owner_location_id !== ownerLoc) {
    throw new AppError('Non puoi modificare un prodotto esclusivo di un’altra sede.', 403);
  }

  const isActive = input.is_active === false ? 0 : 1;
  const price = Math.max(0, Math.round(rawPrice * 100) / 100);
  const imageUrl = rawImageUrl ? rawImageUrl : getGeneratedProductImage(id, name);

  if (existing) {
    await db.run(
      `UPDATE menu_items
       SET name = ?, category = ?, description = ?, price = ?, official_price = ?, canonical_slug = ?,
           owner_location_id = ?, image_url = COALESCE(?, image_url), is_active = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        category,
        description,
        price,
        price,
        cSlug,
        ownerLoc,
        imageUrl,
        isActive,
        now,
        id,
      ]
    );
  } else {
    await db.run(
      `INSERT INTO menu_items
        (id, name, category, description, price, official_price, canonical_slug, source, source_url, source_presence, owner_location_id, image_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'local', NULL, '[]', ?, ?, ?, 0, 'local', 50, ?, ?, ?)`,
      [
        id,
        name,
        category,
        description,
        price,
        price,
        cSlug,
        ownerLoc,
        imageUrl,
        isActive,
        now,
        now,
        now,
      ]
    );
  }

  for (const lid of LOCATION_IDS) {
    await db.run(
      `INSERT OR REPLACE INTO location_menu_items
        (location_id, menu_item_id, is_enabled, custom_price, manual_override, updated_at)
       VALUES (?, ?, ?, NULL, 1, ?)`,
      [lid, id, lid === ownerLoc ? isActive : 0, now]
    );
  }

  const items = await getMenuItems(db, true, ownerLoc);
  const saved = items.find((m) => m.id === id);
  if (!saved) throw new AppError('Errore nel salvataggio del prodotto.', 500);
  return saved;
}

export async function updateLocationMenuItem(
  db: DbClient,
  input: {
    location_id: LocationId;
    menu_item_id: string;
    is_enabled?: boolean;
    custom_price?: number | null;
    realign_price?: boolean;
  },
  actor?: AdminSessionUser
): Promise<MenuItem> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin') {
    throw new AppError('Permesso negato: modifica catalogo riservata al Super Admin.', 403);
  }

  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.location_id) &&
    input.location_id !== actor.location_id
  ) {
    throw new AppError('Permesso negato: puoi modificare il listino solo della tua sede.', 403);
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id ? actor.location_id : input.location_id;

  if (!isValidLocationId(targetLoc)) {
    throw new AppError('Sede non valida.', 400);
  }

  const product = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [input.menu_item_id]);
  if (!product) throw new AppError('Prodotto non trovato.', 404);

  if (product.owner_location_id && product.owner_location_id !== targetLoc) {
    throw new AppError('Questo prodotto è esclusivo di un’altra sede.', 403);
  }

  const existingCfg = await db.first<LocationMenuItemRow>(
    'SELECT * FROM location_menu_items WHERE location_id = ? AND menu_item_id = ?',
    [targetLoc, input.menu_item_id]
  );

  const now = nowIso();
  const nextEnabled =
    typeof input.is_enabled === 'boolean'
      ? input.is_enabled
        ? 1
        : 0
      : existingCfg?.is_enabled ?? 1;

  let nextCustomPrice: number | null = existingCfg?.custom_price ?? null;
  if (input.realign_price) {
    nextCustomPrice = null;
  } else if (input.custom_price !== undefined) {
    if (input.custom_price === null) {
      nextCustomPrice = null;
    } else {
      const parsed = Number(input.custom_price);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
        throw new AppError('Prezzo personalizzato non valido (0 – 1000 €).', 400);
      }
      nextCustomPrice = Math.max(0, Math.round(parsed * 100) / 100);
    }
  }

  await db.run(
    `INSERT OR REPLACE INTO location_menu_items
      (location_id, menu_item_id, is_enabled, custom_price, manual_override, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)`,
    [targetLoc, input.menu_item_id, nextEnabled, nextCustomPrice, now]
  );

  if (product.owner_location_id === targetLoc) {
    const newBasePrice = nextCustomPrice ?? product.official_price ?? product.price;
    await db.run(
      'UPDATE menu_items SET is_active = ?, price = ?, updated_at = ? WHERE id = ?',
      [nextEnabled, newBasePrice, now, product.id]
    );
  }

  const updatedList = await getMenuItems(db, true, targetLoc);
  const updated = updatedList.find((m) => m.id === input.menu_item_id);
  if (!updated) throw new AppError('Errore aggiornamento prodotto.', 500);
  return updated;
}

export async function toggleMenuItemAdmin(
  db: DbClient,
  input: { id: string; is_active: boolean; price?: number; location_id?: LocationId },
  actor?: AdminSessionUser
): Promise<MenuItem> {
  const locationId: LocationId =
    actor?.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLocationId(input.location_id)
      ? input.location_id
      : 'cesate';

  return updateLocationMenuItem(
    db,
    {
      location_id: locationId,
      menu_item_id: input.id,
      is_enabled: input.is_active,
      custom_price: typeof input.price === 'number' ? input.price : undefined,
    },
    actor
  );
}

export async function updateStoreHours(
  db: DbClient,
  hours: StoreHoursRow[],
  locationId: LocationId = 'cesate',
  actor?: AdminSessionUser
): Promise<StoreHoursRow[]> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato.', 403);
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(locationId) &&
    locationId !== actor.location_id
  ) {
    throw new AppError('Permesso negato: puoi modificare gli orari solo della tua sede.', 403);
  }
  if (!Array.isArray(hours) || hours.length === 0 || hours.length > 7) {
    throw new AppError('Dati orari settimanali non validi.', 400);
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id ? actor.location_id : locationId;

  for (const row of hours) {
    const dow = Number(row.day_of_week);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      throw new AppError('Giorno settimana non valido (0–6).', 400);
    }
    await db.run(
      `INSERT OR REPLACE INTO location_store_hours
        (location_id, day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        targetLoc,
        dow,
        row.is_open ? 1 : 0,
        (row.open_morning || '').slice(0, 10),
        (row.close_morning || '').slice(0, 10),
        (row.open_afternoon || '').slice(0, 10),
        (row.close_afternoon || '').slice(0, 10),
        (row.pickup_slots || '[]').slice(0, 500),
      ]
    );
    if (targetLoc === 'cesate') {
      await db.run(
        `INSERT OR REPLACE INTO store_hours
          (day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          dow,
          row.is_open ? 1 : 0,
          (row.open_morning || '').slice(0, 10),
          (row.close_morning || '').slice(0, 10),
          (row.open_afternoon || '').slice(0, 10),
          (row.close_afternoon || '').slice(0, 10),
          (row.pickup_slots || '[]').slice(0, 500),
        ]
      );
    }
  }
  return getStoreHours(db, targetLoc);
}

export async function upsertCalendarOverride(
  db: DbClient,
  input: {
    location_id?: LocationId;
    date: string;
    is_open: boolean;
    open_morning?: string;
    close_morning?: string;
    open_afternoon?: string;
    close_afternoon?: string;
    pickup_slots?: string[];
    note?: string;
  },
  actor?: AdminSessionUser
): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato.', 403);
  }
  if (!isValidIsoDate(input.date || '')) {
    throw new AppError('Formato data eccezione non valido (atteso YYYY-MM-DD).', 400);
  }
  const note = (input.note || '').trim();
  if (note.length > 250 || hasDisallowedControlChars(note)) {
    throw new AppError('Nota calendario non valida (max 250 caratteri).', 400);
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.location_id) &&
    input.location_id !== actor.location_id
  ) {
    throw new AppError('Permesso negato: puoi modificare il calendario solo della tua sede.', 403);
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLocationId(input.location_id)
      ? input.location_id
      : 'cesate';

  const now = nowIso();
  await db.run(
    `INSERT OR REPLACE INTO location_calendar_overrides
      (location_id, date, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      targetLoc,
      input.date,
      input.is_open ? 1 : 0,
      input.open_morning ? input.open_morning.slice(0, 10) : null,
      input.close_morning ? input.close_morning.slice(0, 10) : null,
      input.open_afternoon ? input.open_afternoon.slice(0, 10) : null,
      input.close_afternoon ? input.close_afternoon.slice(0, 10) : null,
      input.pickup_slots ? JSON.stringify(input.pickup_slots.slice(0, 20)) : null,
      note,
      now,
    ]
  );
  return getCalendarOverrides(db, targetLoc);
}

export async function deleteCalendarOverride(
  db: DbClient,
  date: string,
  locationId: LocationId = 'cesate',
  actor?: AdminSessionUser
): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato.', 403);
  }
  if (!isValidIsoDate(date || '')) {
    throw new AppError('Formato data non valido (atteso YYYY-MM-DD).', 400);
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(locationId) &&
    locationId !== actor.location_id
  ) {
    throw new AppError(
      'Permesso negato: puoi eliminare eccezioni calendario solo della tua sede.',
      403
    );
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id ? actor.location_id : locationId;

  await db.run('DELETE FROM location_calendar_overrides WHERE location_id = ? AND date = ?', [
    targetLoc,
    date,
  ]);
  return getCalendarOverrides(db, targetLoc);
}

export async function updateSyncSources(
  db: DbClient,
  input: {
    sync_source_cesate: boolean;
    sync_source_arese: boolean;
    sync_source_garbagnate?: boolean;
    run_sync_now?: boolean;
  },
  actor?: AdminSessionUser
): Promise<{ settings: PublicSettings; sync_log?: SyncLogRow }> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin') {
    throw new AppError(
      'Solo il Super Admin può attivare o disattivare le fonti globali pizzorto.it.',
      403
    );
  }
  const now = nowIso();
  await Promise.all([
    db.run(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['sync_source_cesate', input.sync_source_cesate ? 'true' : 'false', now]
    ),
    db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
      input.sync_source_cesate ? 1 : 0,
      now,
      'pizzorto_cesate',
    ]),
    db.run(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['sync_source_arese', input.sync_source_arese ? 'true' : 'false', now]
    ),
    db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
      input.sync_source_arese ? 1 : 0,
      now,
      'pizzorto_arese',
    ]),
    ...(typeof input.sync_source_garbagnate === 'boolean'
      ? [
          db.run(
            'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
            ['sync_source_garbagnate', input.sync_source_garbagnate ? 'true' : 'false', now]
          ),
          db.run('UPDATE catalog_sources SET is_active = ?, updated_at = ? WHERE id = ?', [
            input.sync_source_garbagnate ? 1 : 0,
            now,
            'pizzorto_garbagnate',
          ]),
        ]
      : []),
  ]);

  let syncLog: SyncLogRow | undefined;
  if (input.run_sync_now !== false) {
    syncLog = await syncMenuFromPizzorto(db, 'source_toggle');
  }
  const settings = await getPublicSettings(db);
  return { settings, sync_log: syncLog };
}

export async function getSyncLogs(db: DbClient, limit = 15): Promise<SyncLogRow[]> {
  await ensureSeeded(db);
  return db.all<SyncLogRow>('SELECT * FROM sync_logs ORDER BY ran_at DESC LIMIT ?', [limit]);
}

export async function getCustomersAdmin(
  db: DbClient,
  actor?: AdminSessionUser
): Promise<CustomerRow[]> {
  await ensureSeeded(db);
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato.', 403);
  }
  if (actor?.role === 'manager') {
    const locId = actor.location_id || 'cesate';
    return db.all<CustomerRow>(
      `SELECT id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at
       FROM customers
       WHERE EXISTS (
         SELECT 1 FROM orders o
         WHERE o.customer_id = customers.id AND COALESCE(o.location_id, 'cesate') = ?
       )
       ORDER BY created_at DESC LIMIT 200`,
      [locId]
    );
  }
  return db.all<CustomerRow>(
    'SELECT id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at FROM customers ORDER BY created_at DESC LIMIT 200'
  );
}

// ============================================================
// Fase 3: Bottega Tipica & DropSync Engine Wrappers
// ============================================================

export {
  BOTTEGA_CHANNEL,
  getBottegaBatchSchedule,
  calculateBottegaSellingPrice,
  getDropSyncConfig,
  sanitizeBottegaCatalogForViewer,
};

export async function getBottegaMenuItems(
  db: DbClient,
  options?: { publicOnly?: boolean }
): Promise<MenuItem[]> {
  await ensureSeeded(db);
  return _getBottegaMenuItems(db, options);
}

export async function getBottegaSettings(
  db: DbClient,
  dropSyncEnv?: DropSyncEnv
): Promise<BottegaSettings> {
  await ensureSeeded(db);
  return _getBottegaSettings(db, dropSyncEnv);
}

export async function syncBottegaFromDropSync(
  db: DbClient,
  env: DropSyncEnv,
  options?: { triggerType?: 'cron' | 'manual'; fullReconcile?: boolean }
): Promise<BottegaSyncLogRow> {
  await ensureSeeded(db);
  return _syncBottegaFromDropSync(db, env, options);
}

export async function importBottegaManualFallback(
  db: DbClient,
  actor: AdminSessionUser,
  input: { format: 'json' | 'csv'; payload: unknown; supplier_name?: string }
): Promise<BottegaSyncLogRow> {
  await ensureSeeded(db);
  return _importBottegaManualFallback(db, actor, input);
}

export async function updateBottegaProductPricing(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    menu_item_id: string;
    variant_id?: string | null;
    pricing_mode?: 'markup_pct' | 'manual';
    manual_price?: number | null;
    is_active?: boolean;
  }
): Promise<MenuItem> {
  await ensureSeeded(db);
  return _updateBottegaProductPricing(db, actor, input);
}

export async function updateBottegaSettings(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    delivery_fee?: number;
    free_delivery_threshold?: number;
    cutoff_dow?: number;
    cutoff_time?: string;
    markup_pct?: number;
  }
): Promise<BottegaSettings> {
  await ensureSeeded(db);
  return _updateBottegaSettings(db, actor, input);
}

export async function adjustBottegaWarehouseStock(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    warehouse_id: LocationId;
    menu_item_id: string;
    variant_id?: string;
    quantity_delta: number;
    movement_type?: 'load_from_supplier' | 'manual_adjust';
    batch_week?: string | null;
    note?: string;
  }
): Promise<void> {
  await ensureSeeded(db);
  return _adjustBottegaWarehouseStock(db, actor, input);
}

export async function transferBottegaWarehouseStock(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    from_warehouse_id: LocationId;
    to_warehouse_id: LocationId;
    menu_item_id: string;
    variant_id?: string;
    quantity: number;
    batch_week?: string | null;
    note?: string;
  }
): Promise<void> {
  await ensureSeeded(db);
  return _transferBottegaWarehouseStock(db, actor, input);
}

export async function createBottegaPointRequest(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    location_id?: LocationId;
    menu_item_id: string;
    variant_id?: string;
    quantity: number;
    batch_week?: string;
    note?: string;
  }
): Promise<BottegaPointRequestRow> {
  await ensureSeeded(db);
  return _createBottegaPointRequest(db, actor, input);
}

export async function createPointStockRequest(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    channel?: ProductChannel;
    location_id?: LocationId;
    menu_item_id: string;
    variant_id?: string;
    quantity: number;
    batch_week?: string;
    pickup_date?: string;
    note?: string;
  }
): Promise<{
  channel: ProductChannel;
  request?: BottegaPointRequestRow;
  forno_order?: OrderRow | null;
  message: string;
}> {
  await ensureSeeded(db);

  const requestedChannel: ProductChannel =
    input.channel === 'point_forno' ? 'point_forno' : BOTTEGA_CHANNEL;

  if (requestedChannel !== 'point_forno') {
    const request = await _createBottegaPointRequest(db, actor, input);
    return {
      channel: BOTTEGA_CHANNEL,
      request,
      message: `Richiesta scorta Bottega (${request.quantity}× ${request.item_name || 'articolo'}) inserita nel lotto ${request.batch_week}.`,
    };
  }

  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError(
      'Permesso negato: solo Super Admin e Manager di sede possono inserire richieste scorta Point.',
      403
    );
  }

  const targetLoc: LocationId =
    actor.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLocationId(input.location_id)
      ? input.location_id
      : 'cesate';

  if (
    actor.role === 'manager' &&
    input.location_id &&
    actor.location_id &&
    input.location_id !== actor.location_id
  ) {
    throw new AppError('Permesso negato: puoi inserire richieste scorta solo per la tua sede.', 403);
  }

  const qty = Number(input.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
    throw new AppError('Quantità richiesta non valida (intero tra 1 e 5000).', 400);
  }

  const rome = getRomeDateTimeParts();
  const pickupDate = (input.pickup_date || '').trim() || addDaysToIsoDate(rome.dateStr, 1);
  if (!isValidIsoDate(pickupDate)) {
    throw new AppError('Data produzione/consegna non valida (atteso YYYY-MM-DD).', 400);
  }
  if (pickupDate < rome.dateStr) {
    throw new AppError('Non puoi accodare richieste Forno su una data già passata.', 400);
  }
  if (pickupDate > addDaysToIsoDate(rome.dateStr, 90)) {
    throw new AppError('Data consegna troppo lontana (massimo 90 giorni).', 400);
  }

  const menuItemId = typeof input.menu_item_id === 'string' ? input.menu_item_id.trim() : '';
  if (!menuItemId) {
    throw new AppError('Seleziona un articolo del Menu Forno.', 400);
  }

  const product = await db.first<MenuItem>(
    "SELECT * FROM menu_items WHERE id = ? AND COALESCE(channel, 'point_forno') = 'point_forno'",
    [menuItemId]
  );
  if (!product) {
    throw new AppError('Articolo Menu Forno non trovato.', 404);
  }
  if (product.is_active !== 1) {
    throw new AppError(`Il prodotto "${product.name}" risulta disattivato nel listino Forno.`, 400);
  }
  if (product.owner_location_id && product.owner_location_id !== targetLoc) {
    throw new AppError(
      `Il prodotto "${product.name}" è esclusivo di un'altra sede (${product.owner_location_id}).`,
      400
    );
  }

  const note = (input.note || '').trim().slice(0, 250);
  if (hasDisallowedControlChars(note, true)) {
    throw new AppError('Nota non valida.', 400);
  }

  const location = await getLocationById(db, targetLoc);
  const now = nowIso();
  const stockPrefix = `SC-${location.order_prefix}-`;

  const existingOpenOrder = await db.first<OrderRow>(
    `SELECT * FROM orders
     WHERE location_id = ?
       AND pickup_date = ?
       AND COALESCE(channel, 'point_forno') = 'point_forno'
       AND order_code LIKE ?
       AND status = 'pending'
     ORDER BY created_at DESC
     LIMIT 1`,
    [targetLoc, pickupDate, `${stockPrefix}%`]
  );

  let targetOrderCode = '';

  if (existingOpenOrder) {
    targetOrderCode = existingOpenOrder.order_code;
    const existingLine = await db.first<OrderItemRow>(
      'SELECT * FROM order_items WHERE order_id = ? AND menu_item_id = ? LIMIT 1',
      [existingOpenOrder.id, product.id]
    );

    if (existingLine) {
      await db.run(
        `UPDATE order_items
         SET quantity = quantity + ?, unit_price = 0, line_total = 0
         WHERE id = ?`,
        [qty, existingLine.id]
      );
    } else {
      await db.run(
        `INSERT INTO order_items
          (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`,
        [
          `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          existingOpenOrder.id,
          product.id,
          product.name,
          product.category,
          product.source,
          qty,
        ]
      );
    }

    let logs: OrderNotificationEntry[] = [];
    try {
      logs = JSON.parse(existingOpenOrder.notification_log || '[]') as OrderNotificationEntry[];
    } catch {
      logs = [];
    }
    logs.push({
      at: now,
      channel: 'none',
      recipient: null,
      message: `Aggiunti ${qty}× ${product.name} da ${actor.name}${note ? ` (${note})` : ''}.`,
    });

    const combinedNotes = note
      ? existingOpenOrder.notes
        ? existingOpenOrder.notes.includes(note)
          ? existingOpenOrder.notes
          : `${existingOpenOrder.notes} | ${note}`.slice(0, 500)
        : note
      : existingOpenOrder.notes;

    await db.run(
      `UPDATE orders
       SET notes = ?, notification_log = ?, updated_at = ?
       WHERE id = ?`,
      [combinedNotes, JSON.stringify(logs), now, existingOpenOrder.id]
    );
  } else {
    const baseCode = `${stockPrefix}${pickupDate.replace(/-/g, '').slice(2)}`;
    for (let suffix = 1; suffix <= 25; suffix += 1) {
      const candidate = suffix === 1 ? baseCode : `${baseCode}-${suffix}`;
      const clash = await db.first<{ id: string }>(
        'SELECT id FROM orders WHERE order_code = ?',
        [candidate]
      );
      if (!clash) {
        targetOrderCode = candidate;
        break;
      }
    }
    if (!targetOrderCode) {
      targetOrderCode = `${baseCode}-${Date.now().toString().slice(-4)}`;
    }

    const orderId = `ord_sc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const initialLogs: OrderNotificationEntry[] = [
      {
        at: now,
        channel: 'none',
        recipient: null,
        message: `Ordine scorta interna Forno ${targetOrderCode} creato da ${actor.name}: ${qty}× ${product.name}.`,
      },
    ];

    await db.run(
      `INSERT INTO orders
        (id, order_code, location_id, customer_id, customer_name, customer_phone, customer_email, is_guest, marketing_opt_in, pickup_date, pickup_slot, notes, total_amount, payment_required, payment_status, payment_provider, payment_reference, payment_checkout_url, paid_at, ready_notified_at, status, notification_log, created_at, updated_at, channel)
       VALUES (?, ?, ?, NULL, ?, NULL, NULL, 0, 0, ?, ?, ?, 0, 0, 'pay_on_pickup', NULL, NULL, NULL, NULL, NULL, 'pending', ?, ?, ?, 'point_forno')`,
      [
        orderId,
        targetOrderCode,
        targetLoc,
        `Scorta Magazzino ${location.short_name}`,
        pickupDate,
        `Ordine Interno Laboratorio (${actor.name})`,
        note,
        JSON.stringify(initialLogs),
        now,
        now,
      ]
    );

    await db.run(
      `INSERT INTO order_items
        (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      [
        `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        orderId,
        product.id,
        product.name,
        product.category,
        product.source,
        qty,
      ]
    );
  }

  const fornoOrder = await lookupOrderByCode(db, targetOrderCode);
  return {
    channel: 'point_forno',
    forno_order: fornoOrder,
    message: `Accodati ${qty}× ${product.name} nell'ordine giornaliero ${targetOrderCode} (${location.short_name} · consegna ${formatItalianDate(pickupDate)}) per il Laboratorio.`,
  };
}

export async function updateBottegaLogisticsStatus(
  db: DbClient,
  actor: AdminSessionUser,
  notifEnv: NotificationEnv | undefined,
  input: {
    target_type: 'order_item' | 'order' | 'point_request' | 'batch_hub_arrival' | 'forno_stock_item';
    target_id: string;
    action: 'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled';
  }
): Promise<{ updated_count: number; message: string }> {
  await ensureSeeded(db);

  if (input.target_type === 'forno_stock_item') {
    if (actor.role !== 'super_admin' && actor.role !== 'manager') {
      throw new AppError(
        'Permesso negato: solo Super Admin o Manager possono rimuovere righe scorta Forno.',
        403
      );
    }
    if (input.action !== 'cancelled') {
      throw new AppError('Azione non supportata su riga scorta Forno.', 400);
    }
    const line = await db.first<OrderItemRow>('SELECT * FROM order_items WHERE id = ?', [
      input.target_id,
    ]);
    if (!line) throw new AppError('Riga scorta Forno non trovata.', 404);
    const parentOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [
      line.order_id,
    ]);
    if (
      !parentOrder ||
      !parentOrder.order_code.startsWith('SC-') ||
      (parentOrder.channel && parentOrder.channel !== 'point_forno')
    ) {
      throw new AppError('Riga non appartenente a una richiesta scorta interna Forno.', 400);
    }
    if (actor.role === 'manager' && actor.location_id && parentOrder.location_id !== actor.location_id) {
      throw new AppError('Permesso negato: puoi gestire solo richieste della tua sede.', 403);
    }
    if (parentOrder.status !== 'pending') {
      throw new AppError(
        'Ordine già preso in carico dal Laboratorio: gestisci lo stato dalla scheda Report & Ordini.',
        400
      );
    }

    await db.run('DELETE FROM order_items WHERE id = ?', [line.id]);
    const remaining = await db.first<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM order_items WHERE order_id = ?',
      [parentOrder.id]
    );
    const now = nowIso();
    if (!remaining || Number(remaining.cnt) === 0) {
      await db.run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [
        now,
        parentOrder.id,
      ]);
    } else {
      await db.run('UPDATE orders SET updated_at = ? WHERE id = ?', [now, parentOrder.id]);
    }

    return {
      updated_count: 1,
      message: `Rimossa la riga ${line.quantity}× ${line.item_name} dall'ordine Laboratorio ${parentOrder.order_code}.`,
    };
  }

  const locations = await getLocations(db);
  return _updateBottegaLogisticsStatus(
    db,
    actor,
    notifEnv,
    {
      ...input,
      target_type: input.target_type,
    },
    locations
  );
}

export async function markBottegaOrderPaidInStore(
  db: DbClient,
  actor: AdminSessionUser,
  notifEnv: NotificationEnv | undefined,
  input: { order_id?: string }
): Promise<{ order: OrderRow; already_paid: boolean; message: string }> {
  await ensureSeeded(db);

  if (actor.role === 'lab' || actor.role === 'warehouse') {
    throw new AppError(
      'Permesso negato: la registrazione pagamenti in negozio è riservata a Super Admin, Manager o Staff di sede.',
      403
    );
  }

  const orderId = String(input.order_id || '').trim();
  if (!orderId) {
    throw new AppError('ID ordine obbligatorio.', 400);
  }

  const rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!rawOrder) {
    throw new AppError('Ordine Bottega non trovato.', 404);
  }
  if (rawOrder.channel !== BOTTEGA_CHANNEL) {
    throw new AppError('Questa azione è riservata agli ordini Bottega Tipica.', 400);
  }
  if (rawOrder.status === 'cancelled') {
    throw new AppError('Impossibile segnare come pagato un ordine già annullato.', 400);
  }

  if (
    (actor.role === 'manager' || actor.role === 'staff') &&
    actor.location_id &&
    rawOrder.location_id !== actor.location_id
  ) {
    throw new AppError(
      'Permesso negato: puoi registrare pagamenti solo per gli ordini della tua sede.',
      403
    );
  }

  if (rawOrder.payment_status === 'paid') {
    const existing = await lookupOrderByCode(db, rawOrder.order_code);
    return {
      order: existing || rawOrder,
      already_paid: true,
      message: `Ordine ${rawOrder.order_code} già registrato come pagato.`,
    };
  }

  const now = nowIso();
  const paymentRef = `IN_STORE_${actor.id}_${Date.now()}`;
  let logs: OrderNotificationEntry[] = [];
  try {
    logs = JSON.parse(rawOrder.notification_log || '[]') as OrderNotificationEntry[];
  } catch {
    logs = [];
  }
  logs.push({
    at: now,
    channel: 'none',
    recipient: rawOrder.customer_email || rawOrder.customer_phone,
    message: `Pagamento in negozio confermato da ${actor.name} (${actor.role}). Ordine ammesso in lavorazione/lotto.`,
    status: 'sent',
    provider: 'in_store',
  });

  const upd = await db.run(
    `UPDATE orders
     SET payment_status = 'paid',
         payment_provider = 'in_store',
         payment_reference = ?,
         payment_checkout_url = NULL,
         paid_at = ?,
         notification_log = ?,
         updated_at = ?
     WHERE id = ? AND payment_status != 'paid' AND status != 'cancelled'`,
    [paymentRef, now, JSON.stringify(logs), now, rawOrder.id]
  );

  if (upd.changes > 0) {
    await finalizeBottegaOrderOnPaid(db, rawOrder);

    const enrichedAfter = await lookupOrderByCode(db, rawOrder.order_code);
    if (enrichedAfter && enrichedAfter.customer_email) {
      const location = await getLocationById(db, enrichedAfter.location_id);
      const delivery = await sendOrderConfirmationEmail(
        db,
        notifEnv,
        enrichedAfter,
        location,
        formatItalianDate(enrichedAfter.pickup_date),
        'payment_paid'
      );
      if (delivery) {
        logs.push({
          at: delivery.created_at,
          channel: 'email',
          recipient: enrichedAfter.customer_email,
          message:
            delivery.status === 'sent'
              ? `Ricevuta pagamento inviata via email (${delivery.provider}).`
              : delivery.status === 'skipped'
              ? 'Ricevuta pagamento registrata (provider email non configurato).'
              : `Errore invio ricevuta pagamento: ${delivery.error_message || 'errore'}`,
          status: delivery.status,
          provider: delivery.provider,
        });
        await db.run('UPDATE orders SET notification_log = ? WHERE id = ?', [
          JSON.stringify(logs),
          rawOrder.id,
        ]);
      }
    }
  }

  const finalOrder = (await lookupOrderByCode(db, rawOrder.order_code)) || rawOrder;
  return {
    order: finalOrder,
    already_paid: upd.changes === 0,
    message: finalOrder.batch_week
      ? `Ordine ${finalOrder.order_code} segnato come pagato in negozio e inserito nel lotto ${finalOrder.batch_week}.`
      : `Ordine ${finalOrder.order_code} segnato come pagato in negozio (pronta consegna impegnata).`,
  };
}

export async function getBottegaAdminOverview(
  db: DbClient,
  actor: AdminSessionUser,
  options?: { batchWeek?: string; locationId?: LocationId | 'all' }
): Promise<BottegaLogisticsOverview> {
  await ensureSeeded(db);
  const locations = await getLocations(db);
  const overview = await _getBottegaAdminOverview(db, actor, {
    batchWeek: options?.batchWeek,
    locationId: options?.locationId,
    locations,
  });

  const rome = getRomeDateTimeParts();
  const defaultFornoPickupDate = addDaysToIsoDate(rome.dateStr, 1);

  const enforcedLoc: LocationId | 'all' =
    (actor.role === 'staff' || actor.role === 'manager') && actor.location_id
      ? actor.location_id
      : options?.locationId && options.locationId !== 'all' && isValidLocationId(options.locationId)
      ? options.locationId
      : 'all';

  const fornoStockRows =
    enforcedLoc === 'all'
      ? await db.all<{
          id: string;
          order_id: string;
          order_code: string;
          location_id: LocationId;
          pickup_date: string;
          pickup_slot: string;
          menu_item_id: string;
          item_name: string;
          category: string;
          quantity: number;
          order_status: OrderStatus;
          note: string;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT oi.id, o.id AS order_id, o.order_code, COALESCE(o.location_id, 'cesate') AS location_id,
                  o.pickup_date, o.pickup_slot, oi.menu_item_id, oi.item_name, oi.category, oi.quantity,
                  o.status AS order_status, o.notes AS note, o.created_at, o.updated_at
           FROM order_items oi
           INNER JOIN orders o ON o.id = oi.order_id
           WHERE COALESCE(o.channel, 'point_forno') = 'point_forno'
             AND o.order_code LIKE 'SC-%'
             AND o.status != 'cancelled'
             AND o.pickup_date >= ?
           ORDER BY o.pickup_date ASC, o.created_at DESC
           LIMIT 100`,
          [rome.dateStr]
        )
      : await db.all<{
          id: string;
          order_id: string;
          order_code: string;
          location_id: LocationId;
          pickup_date: string;
          pickup_slot: string;
          menu_item_id: string;
          item_name: string;
          category: string;
          quantity: number;
          order_status: OrderStatus;
          note: string;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT oi.id, o.id AS order_id, o.order_code, COALESCE(o.location_id, 'cesate') AS location_id,
                  o.pickup_date, o.pickup_slot, oi.menu_item_id, oi.item_name, oi.category, oi.quantity,
                  o.status AS order_status, o.notes AS note, o.created_at, o.updated_at
           FROM order_items oi
           INNER JOIN orders o ON o.id = oi.order_id
           WHERE COALESCE(o.channel, 'point_forno') = 'point_forno'
             AND o.order_code LIKE 'SC-%'
             AND o.status != 'cancelled'
             AND o.pickup_date >= ?
             AND COALESCE(o.location_id, 'cesate') = ?
           ORDER BY o.pickup_date ASC, o.created_at DESC
           LIMIT 100`,
          [rome.dateStr, enforcedLoc]
        );

  const fornoPointRequests: FornoPointRequestRow[] = fornoStockRows.map((row) => ({
    id: row.id,
    order_id: row.order_id,
    order_code: row.order_code,
    location_id: isValidLocationId(row.location_id) ? row.location_id : 'cesate',
    pickup_date: row.pickup_date,
    menu_item_id: row.menu_item_id,
    item_name: row.item_name,
    category: row.category,
    quantity: Number(row.quantity || 0),
    order_status: row.order_status,
    note: row.note || '',
    requested_by: row.pickup_slot || 'Point',
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));

  return {
    ...overview,
    default_forno_pickup_date: defaultFornoPickupDate,
    forno_point_requests: fornoPointRequests,
  };
}

export async function exportBottegaBatchCsv(
  db: DbClient,
  actor: AdminSessionUser,
  batchWeek: string
): Promise<{ filename: string; csv: string }> {
  await ensureSeeded(db);
  const locations = await getLocations(db);
  return _exportBottegaBatchCsv(db, actor, batchWeek, locations);
}

export async function submitBottegaBatchToDropSync(
  db: DbClient,
  actor: AdminSessionUser,
  env: DropSyncEnv,
  batchWeek: string,
  locationsOrOptions?: { notes?: string }
): Promise<DropSyncBatchSubmitResult> {
  await ensureSeeded(db);
  const locations = await getLocations(db);
  return _submitBottegaBatchToDropSync(db, actor, env, batchWeek, locations, locationsOrOptions);
}

export async function dispatchDailyBottegaOrdersToDropSync(
  db: DbClient,
  env: DropSyncEnv
): Promise<DropSyncDailyDispatchSummary> {
  await ensureSeeded(db);
  const locations = await getLocations(db);
  return _dispatchPendingBottegaOrdersToDropSync(db, env, locations);
}

export async function listDropSyncOrdersAdmin(
  actor: AdminSessionUser,
  env: DropSyncEnv
): Promise<DropSyncOrderResponse[]> {
  return _listDropSyncOrdersForAdmin(actor, env);
}

// ============================================================
// Fase 3.1: Fonti Catalogo Unificate & Listino Unico Globale
// ============================================================

function roundCents(value: number): number {
  return Math.max(0, Math.round(value * 100) / 100);
}

export async function getCatalogSources(
  db: DbClient,
  actor: AdminSessionUser
): Promise<CatalogSourceRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato: accesso fonti catalogo riservato a Super Admin o Manager.', 403);
  }

  const [pizzortoRows, dsSuppliers, pizzortoItems, bottegaCounts] = await Promise.all([
    db.all<{
      id: string;
      kind: string;
      name: string;
      description: string;
      url_or_domain: string;
      is_active: number;
      markup_pct: number;
      enabled_cesate: number;
      enabled_garbagnate: number;
      enabled_arese: number;
      product_count: number;
      last_synced_at: string | null;
      updated_at: string;
    }>('SELECT * FROM catalog_sources ORDER BY CASE id WHEN \'pizzorto_cesate\' THEN 0 WHEN \'pizzorto_arese\' THEN 1 ELSE 2 END, name ASC'),
    db.all<BottegaSupplierRow>('SELECT * FROM ds_suppliers ORDER BY name ASC'),
    db.all<{ source: string; source_presence: string }>(
      "SELECT source, source_presence FROM menu_items WHERE COALESCE(channel, 'point_forno') = 'point_forno' AND owner_location_id IS NULL"
    ),
    db.all<{ supplier_id: string; cnt: number }>(
      "SELECT supplier_id, COUNT(*) as cnt FROM menu_items WHERE COALESCE(channel, 'point_forno') = 'bottega_dropship' AND supplier_id IS NOT NULL GROUP BY supplier_id"
    ),
  ]);

  const pizzortoCountByLoc: Record<LocationId, number> = {
    cesate: 0,
    arese: 0,
    garbagnate: 0,
  };
  for (const row of pizzortoItems) {
    let locs: LocationId[] = [];
    try {
      const parsed = JSON.parse(row.source_presence || '[]') as unknown;
      if (Array.isArray(parsed)) {
        locs = parsed.filter((v): v is LocationId => isValidLocationId(String(v)));
      }
    } catch {
      locs = [];
    }
    if (locs.length === 0 && row.source.startsWith('pizzorto_')) {
      const sLoc = row.source.replace('pizzorto_', '');
      if (isValidLocationId(sLoc)) locs = [sLoc];
    }
    for (const l of locs) {
      pizzortoCountByLoc[l] += 1;
    }
  }

  const bottegaCountMap = new Map(bottegaCounts.map((b) => [b.supplier_id, Number(b.cnt || 0)]));

  const hideMarkup = actor.role !== 'super_admin';

  const out: CatalogSourceRow[] = pizzortoRows.map((row) => {
    const locKey = row.id.replace('pizzorto_', '') as LocationId;
    const computedCount = isValidLocationId(locKey) ? pizzortoCountByLoc[locKey] : 0;
    return {
      id: row.id,
      kind: 'pizzorto',
      name: row.name,
      description: row.description,
      url_or_domain: row.url_or_domain,
      is_active: row.is_active === 1,
      markup_pct: hideMarkup ? 0 : Number(row.markup_pct ?? 0),
      enabled_cesate: row.enabled_cesate === 1,
      enabled_garbagnate: row.enabled_garbagnate === 1,
      enabled_arese: row.enabled_arese === 1,
      product_count: computedCount > 0 ? computedCount : Number(row.product_count ?? 0),
      last_synced_at: row.last_synced_at ?? null,
      updated_at: row.updated_at,
    };
  });

  for (const sup of dsSuppliers) {
    out.push({
      id: sup.id,
      kind: sup.strategy === 'manual_import' ? 'manual_import' : 'dropsync',
      name: sup.name,
      description:
        sup.strategy === 'manual_import'
          ? 'Importazione manuale fallback (JSON/CSV)'
          : `Fornitore DropSync Engine (${sup.domain || 'catalogo remoto'})`,
      url_or_domain: sup.base_url || sup.domain || '',
      is_active: sup.is_active === 1,
      markup_pct: hideMarkup ? 0 : Number(sup.default_markup_pct ?? 50),
      enabled_cesate: sup.enabled_cesate === undefined || Number(sup.enabled_cesate) === 1,
      enabled_garbagnate: sup.enabled_garbagnate === undefined || Number(sup.enabled_garbagnate) === 1,
      enabled_arese: sup.enabled_arese === undefined || Number(sup.enabled_arese) === 1,
      product_count: bottegaCountMap.get(sup.id) ?? Number(sup.product_count ?? 0),
      last_synced_at: sup.last_synced_at ?? null,
      updated_at: sup.updated_at,
    });
  }

  return out;
}

export async function updateCatalogSource(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    id: string;
    is_active?: boolean;
    markup_pct?: number;
    enabled_cesate?: boolean;
    enabled_garbagnate?: boolean;
    enabled_arese?: boolean;
  }
): Promise<CatalogSourceRow> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può modificare fonti, ricarichi e punti vendita abilitati.',
      403
    );
  }

  const sourceId = (input.id || '').trim();
  if (!sourceId) {
    throw new AppError('ID fonte non valido.', 400);
  }

  const now = nowIso();

  if (sourceId.startsWith('pizzorto_')) {
    const existing = await db.first<{
      id: string;
      is_active: number;
      markup_pct: number;
      enabled_cesate: number;
      enabled_garbagnate: number;
      enabled_arese: number;
    }>('SELECT * FROM catalog_sources WHERE id = ?', [sourceId]);
    if (!existing) {
      throw new AppError('Fonte pizzorto.it non trovata.', 404);
    }

    const nextActive = typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : existing.is_active;
    let nextMarkup = Number(existing.markup_pct ?? 0);
    let markupChanged = false;
    if (input.markup_pct !== undefined) {
      const parsed = Number(input.markup_pct);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
        throw new AppError('Ricarico percentuale non valido (0 – 500%).', 400);
      }
      const rounded = Math.round(parsed * 100) / 100;
      markupChanged = Math.abs(rounded - nextMarkup) > 0.001;
      nextMarkup = rounded;
    }

    const nextCes =
      typeof input.enabled_cesate === 'boolean' ? (input.enabled_cesate ? 1 : 0) : existing.enabled_cesate;
    const nextGar =
      typeof input.enabled_garbagnate === 'boolean'
        ? input.enabled_garbagnate
          ? 1
          : 0
        : existing.enabled_garbagnate;
    const nextAre =
      typeof input.enabled_arese === 'boolean' ? (input.enabled_arese ? 1 : 0) : existing.enabled_arese;

    await db.run(
      `UPDATE catalog_sources
       SET is_active = ?, markup_pct = ?, enabled_cesate = ?, enabled_garbagnate = ?, enabled_arese = ?, updated_at = ?
       WHERE id = ?`,
      [nextActive, nextMarkup, nextCes, nextGar, nextAre, now, sourceId]
    );

    const settingKeyMap: Record<string, string> = {
      pizzorto_cesate: 'sync_source_cesate',
      pizzorto_arese: 'sync_source_arese',
      pizzorto_garbagnate: 'sync_source_garbagnate',
    };
    const sk = settingKeyMap[sourceId];
    if (sk) {
      await db.run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [
        sk,
        nextActive === 1 ? 'true' : 'false',
        now,
      ]);
    }

    if (markupChanged) {
      const targetItems = await db.all<MenuItem>(
        `SELECT * FROM menu_items
         WHERE COALESCE(channel, 'point_forno') = 'point_forno'
           AND owner_location_id IS NULL
           AND source = ?
           AND COALESCE(pricing_mode, 'markup_pct') != 'manual'`,
        [sourceId]
      );
      for (const it of targetItems) {
        const base = Number(it.official_price ?? it.price ?? 0);
        const newPrice = roundCents(base * (1 + nextMarkup / 100));
        await db.run(
          'UPDATE menu_items SET price = ?, markup_pct = ?, updated_at = ? WHERE id = ?',
          [newPrice, nextMarkup, now, it.id]
        );
      }
    }
  } else {
    const existing = await db.first<BottegaSupplierRow>(
      'SELECT * FROM ds_suppliers WHERE id = ?',
      [sourceId]
    );
    if (!existing) {
      throw new AppError('Fornitore / fonte non trovato.', 404);
    }

    const nextActive = typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : existing.is_active;
    let nextMarkup = Number(existing.default_markup_pct ?? 50);
    let markupChanged = false;
    if (input.markup_pct !== undefined) {
      const parsed = Number(input.markup_pct);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
        throw new AppError('Ricarico percentuale non valido (0 – 500%).', 400);
      }
      const rounded = Math.round(parsed * 100) / 100;
      markupChanged = Math.abs(rounded - nextMarkup) > 0.001;
      nextMarkup = rounded;
    }

    const nextCes =
      typeof input.enabled_cesate === 'boolean'
        ? input.enabled_cesate
          ? 1
          : 0
        : existing.enabled_cesate ?? 1;
    const nextGar =
      typeof input.enabled_garbagnate === 'boolean'
        ? input.enabled_garbagnate
          ? 1
          : 0
        : existing.enabled_garbagnate ?? 1;
    const nextAre =
      typeof input.enabled_arese === 'boolean'
        ? input.enabled_arese
          ? 1
          : 0
        : existing.enabled_arese ?? 1;

    await db.run(
      `UPDATE ds_suppliers
       SET is_active = ?, default_markup_pct = ?, enabled_cesate = ?, enabled_garbagnate = ?, enabled_arese = ?, updated_at = ?
       WHERE id = ?`,
      [nextActive, nextMarkup, nextCes, nextGar, nextAre, now, sourceId]
    );

    if (markupChanged) {
      const supplierItems = await db.all<MenuItem>(
        `SELECT * FROM menu_items
         WHERE COALESCE(channel, 'point_forno') = ? AND supplier_id = ?`,
        [BOTTEGA_CHANNEL, sourceId]
      );
      const itemUpdates: Array<() => Promise<unknown>> = [];
      for (const it of supplierItems) {
        if (it.pricing_mode !== 'manual' && it.supplier_price !== null && it.supplier_price !== undefined) {
          const nextPrice = calculateBottegaSellingPrice(it.supplier_price, nextMarkup);
          itemUpdates.push(() =>
            db.run(
              'UPDATE menu_items SET price = ?, official_price = ?, markup_pct = ?, has_variants = 0, updated_at = ? WHERE id = ?',
              [nextPrice, nextPrice, nextMarkup, now, it.id]
            )
          );
        } else {
          itemUpdates.push(() =>
            db.run('UPDATE menu_items SET markup_pct = ?, updated_at = ? WHERE id = ?', [
              nextMarkup,
              now,
              it.id,
            ])
          );
        }
      }
      for (let i = 0; i < itemUpdates.length; i += 15) {
        await Promise.all(itemUpdates.slice(i, i + 15).map((fn) => fn()));
      }
    }
  }

  const all = await getCatalogSources(db, actor);
  const updated = all.find((s) => s.id === sourceId);
  if (!updated) throw new AppError('Errore aggiornamento fonte.', 500);
  return updated;
}

export async function getUnifiedListino(
  db: DbClient,
  actor: AdminSessionUser
): Promise<UnifiedListinoRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError('Permesso negato: accesso listino riservato a Super Admin o Manager.', 403);
  }

  const [fornoItems, bottegaItems, catalogSources] = await Promise.all([
    getMenuItems(db, true, null, 'point_forno'),
    _getBottegaMenuItems(db, { publicOnly: false }),
    getCatalogSources(db, actor),
  ]);

  const sourceMetaMap = new Map(catalogSources.map((s) => [s.id, s]));
  const rows: UnifiedListinoRow[] = [];

  for (const item of fornoItems) {
    const isLocal = item.source === 'local';
    const srcId = isLocal
      ? `local_${item.owner_location_id || 'cesate'}`
      : item.source.startsWith('pizzorto_')
      ? item.source
      : 'pizzorto_cesate';
    const srcMeta = sourceMetaMap.get(srcId);
    const markupPct = isLocal ? 0 : Number(srcMeta?.markup_pct ?? item.markup_pct ?? 0);
    const basePrice =
      item.official_price !== null && item.official_price !== undefined
        ? Number(item.official_price)
        : Number(item.price);
    const calculatedPrice = roundCents(basePrice * (1 + markupPct / 100));
    const sourceLabel = isLocal
      ? `Esclusiva ${
          item.owner_location_id === 'garbagnate'
            ? 'Garbagnate'
            : item.owner_location_id === 'arese'
            ? 'Arese'
            : 'Cesate'
        }`
      : srcMeta?.name || item.source;

    rows.push({
      row_key: item.id,
      menu_item_id: item.id,
      variant_id: null,
      variant_title: null,
      sku: null,
      channel: 'point_forno',
      name: item.name,
      category: item.category,
      description: item.description || '',
      image_url: item.image_url,
      source_id: srcId,
      source_label: sourceLabel,
      base_price: basePrice,
      source_markup_pct: markupPct,
      calculated_price: calculatedPrice,
      selling_price: roundCents(Number(item.price)),
      pricing_mode: item.pricing_mode === 'manual' ? 'manual' : 'markup_pct',
      min_stock: Number(item.min_stock ?? 0),
      is_active: item.is_active === 1,
      missing_price: item.price <= 0,
      enabled_locations: item.enabled_locations ?? [],
      owner_location_id: item.owner_location_id ?? null,
      updated_at: item.updated_at,
    });
  }

  for (const item of bottegaItems) {
    const srcId = item.supplier_id || 'dropsync';
    const srcMeta = sourceMetaMap.get(srcId);
    const markupPct = Number(srcMeta?.markup_pct ?? item.markup_pct ?? 50);
    const sourceLabel = item.supplier_name || srcMeta?.name || 'Bottega DropSync';
    const variants = item.source === 'dropsync' ? [] : item.variants ?? [];

    if (variants.length > 0) {
      for (const v of variants) {
        const basePrice =
          v.supplier_price !== null && v.supplier_price !== undefined
            ? Number(v.supplier_price)
            : null;
        const calculatedPrice =
          basePrice !== null ? calculateBottegaSellingPrice(basePrice, markupPct) : null;

        rows.push({
          row_key: `${item.id}::${v.external_variant_id}`,
          menu_item_id: item.id,
          variant_id: v.external_variant_id,
          variant_title: v.title,
          sku: v.sku || item.supplier_sku || null,
          channel: 'bottega_dropship',
          name: item.name,
          category: item.category,
          description: item.description || '',
          image_url: v.image_url || item.image_url,
          source_id: srcId,
          source_label: sourceLabel,
          base_price: basePrice,
          source_markup_pct: markupPct,
          calculated_price: calculatedPrice,
          selling_price: roundCents(Number(v.price)),
          pricing_mode: v.pricing_mode === 'manual' ? 'manual' : 'markup_pct',
          min_stock: Number(v.min_stock ?? 0),
          is_active: item.is_active === 1 && v.is_active === 1,
          missing_price: basePrice === null || v.price <= 0,
          enabled_locations: item.enabled_locations ?? ['cesate', 'garbagnate', 'arese'],
          owner_location_id: null,
          updated_at: v.updated_at || item.updated_at,
        });
      }
    } else {
      const basePrice =
        item.supplier_price !== null && item.supplier_price !== undefined
          ? Number(item.supplier_price)
          : null;
      const calculatedPrice =
        basePrice !== null ? calculateBottegaSellingPrice(basePrice, markupPct) : null;

      rows.push({
        row_key: item.id,
        menu_item_id: item.id,
        variant_id: null,
        variant_title: null,
        sku: item.supplier_sku || null,
        channel: 'bottega_dropship',
        name: item.name,
        category: item.category,
        description: item.description || '',
        image_url: item.image_url,
        source_id: srcId,
        source_label: sourceLabel,
        base_price: basePrice,
        source_markup_pct: markupPct,
        calculated_price: calculatedPrice,
        selling_price: roundCents(Number(item.price)),
        pricing_mode: item.pricing_mode === 'manual' ? 'manual' : 'markup_pct',
        min_stock: Number(item.min_stock ?? 0),
        is_active: item.is_active === 1,
        missing_price: item.missing_price === 1 || basePrice === null || item.price <= 0,
        enabled_locations: item.enabled_locations ?? ['cesate', 'garbagnate', 'arese'],
        owner_location_id: null,
        updated_at: item.updated_at,
      });
    }
  }

  if (actor.role !== 'super_admin') {
    return rows.map((row) => ({
      ...row,
      base_price: null,
      source_markup_pct: null,
      calculated_price: null,
    }));
  }

  return rows;
}

export async function updateUnifiedListinoItem(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    menu_item_id: string;
    variant_id?: string | null;
    action?: 'recalculate';
    price?: number;
    min_stock?: number;
    is_active?: boolean;
  }
): Promise<UnifiedListinoRow> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può modificare il listino prezzi e le soglie scorta.',
      403
    );
  }

  const menuItemId = (input.menu_item_id || '').trim();
  const variantId = input.variant_id ? input.variant_id.trim() : null;
  if (!menuItemId) {
    throw new AppError('ID prodotto mancante.', 400);
  }

  const product = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [menuItemId]);
  if (!product) {
    throw new AppError('Prodotto non trovato nel listino.', 404);
  }

  let parsedMinStock: number | undefined;
  if (input.min_stock !== undefined) {
    const ms = Number(input.min_stock);
    if (!Number.isFinite(ms) || !Number.isInteger(ms) || ms < 0 || ms > 100000) {
      throw new AppError('Giacenza minima non valida (intero >= 0).', 400);
    }
    parsedMinStock = ms;
  }

  let parsedPrice: number | undefined;
  if (input.price !== undefined) {
    const p = Number(input.price);
    if (!Number.isFinite(p) || p < 0 || p > 50000) {
      throw new AppError('Prezzo vendita non valido (0 – 50.000 €).', 400);
    }
    parsedPrice = roundCents(p);
  }

  const now = nowIso();
  const isBottega = (product.channel || 'point_forno') === BOTTEGA_CHANNEL;

  if (isBottega && variantId) {
    const variant = await db.first<BottegaVariantRow>(
      'SELECT * FROM ds_variants WHERE menu_item_id = ? AND external_variant_id = ?',
      [menuItemId, variantId]
    );
    if (!variant) {
      throw new AppError('Variante formato non trovata.', 404);
    }

    const sup = product.supplier_id
      ? await db.first<BottegaSupplierRow>('SELECT * FROM ds_suppliers WHERE id = ?', [
          product.supplier_id,
        ])
      : null;
    const markupPct = Number(sup?.default_markup_pct ?? product.markup_pct ?? 50);

    let nextPricingMode = variant.pricing_mode === 'manual' ? 'manual' : 'markup_pct';
    let nextManualPrice = variant.manual_price ?? null;
    let nextPrice = Number(variant.price);

    if (input.action === 'recalculate') {
      if (variant.supplier_price === null || variant.supplier_price === undefined) {
        throw new AppError('Prezzo base fornitore assente: impossibile ricalcolare.', 400);
      }
      nextPricingMode = 'markup_pct';
      nextManualPrice = null;
      nextPrice = calculateBottegaSellingPrice(Number(variant.supplier_price), markupPct);
    } else if (parsedPrice !== undefined) {
      if (
        product.source === 'dropsync' &&
        variant.supplier_price !== null &&
        variant.supplier_price !== undefined &&
        parsedPrice < Number(variant.supplier_price)
      ) {
        throw new AppError(
          `Il prezzo vendita (${parsedPrice.toFixed(2)} €) non può essere inferiore al costo fornitore (${Number(variant.supplier_price).toFixed(2)} €).`,
          400
        );
      }
      nextPricingMode = 'manual';
      nextManualPrice = parsedPrice;
      nextPrice = parsedPrice;
    }

    const nextActive =
      typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : variant.is_active;
    const nextMinStock = parsedMinStock !== undefined ? parsedMinStock : Number(variant.min_stock ?? 0);

    await db.run(
      `UPDATE ds_variants
       SET pricing_mode = ?, manual_price = ?, price = ?, min_stock = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
      [nextPricingMode, nextManualPrice, nextPrice, nextMinStock, nextActive, now, variant.id]
    );

    const allVariants = await db.all<BottegaVariantRow>(
      'SELECT * FROM ds_variants WHERE menu_item_id = ?',
      [menuItemId]
    );
    const activePrices = allVariants
      .filter((v) => v.is_active === 1 && v.price > 0)
      .map((v) => Number(v.price));
    const nextParentPrice = activePrices.length > 0 ? Math.min(...activePrices) : product.price;
    const parentShouldActivate = nextActive === 1 && product.is_active === 0;
    await db.run(
      `UPDATE menu_items
       SET price = ?,
           is_active = CASE WHEN ? = 1 THEN 1 ELSE is_active END,
           manual_override = CASE WHEN ? = 1 THEN 0 ELSE manual_override END,
           updated_at = ?
       WHERE id = ?`,
      [nextParentPrice, parentShouldActivate ? 1 : 0, parentShouldActivate ? 1 : 0, now, menuItemId]
    );
  } else if (isBottega) {
    const sup = product.supplier_id
      ? await db.first<BottegaSupplierRow>('SELECT * FROM ds_suppliers WHERE id = ?', [
          product.supplier_id,
        ])
      : null;
    const markupPct = Number(sup?.default_markup_pct ?? product.markup_pct ?? 50);

    let nextPricingMode = product.pricing_mode === 'manual' ? 'manual' : 'markup_pct';
    let nextPrice = Number(product.price);
    let nextMissing = Number(product.missing_price ?? 0);

    if (input.action === 'recalculate') {
      if (product.supplier_price === null || product.supplier_price === undefined) {
        throw new AppError('Prezzo base fornitore assente: impossibile ricalcolare.', 400);
      }
      nextPricingMode = 'markup_pct';
      nextPrice = calculateBottegaSellingPrice(Number(product.supplier_price), markupPct);
      nextMissing = 0;
    } else if (parsedPrice !== undefined) {
      if (
        product.source === 'dropsync' &&
        product.supplier_price !== null &&
        product.supplier_price !== undefined &&
        parsedPrice < Number(product.supplier_price)
      ) {
        throw new AppError(
          `Il prezzo vendita (${parsedPrice.toFixed(2)} €) non può essere inferiore al costo fornitore (${Number(product.supplier_price).toFixed(2)} €).`,
          400
        );
      }
      nextPricingMode = 'manual';
      nextPrice = parsedPrice;
      nextMissing = parsedPrice > 0 ? 0 : 1;
    }

    const nextActive =
      typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : product.is_active;
    const nextOverride =
      typeof input.is_active === 'boolean' ? (input.is_active ? 0 : 1) : product.manual_override;
    const nextMinStock = parsedMinStock !== undefined ? parsedMinStock : Number(product.min_stock ?? 0);

    await db.run(
      `UPDATE menu_items
       SET pricing_mode = ?, price = ?, missing_price = ?, min_stock = ?, is_active = ?, manual_override = ?, updated_at = ?
       WHERE id = ?`,
      [nextPricingMode, nextPrice, nextMissing, nextMinStock, nextActive, nextOverride, now, menuItemId]
    );
  } else {
    // Canale Menu Forno (listino unico globale)
    let markupPct = 0;
    if (product.source !== 'local') {
      const srcRow = await db.first<{ markup_pct: number }>(
        'SELECT markup_pct FROM catalog_sources WHERE id = ?',
        [product.source]
      );
      markupPct = Number(srcRow?.markup_pct ?? product.markup_pct ?? 0);
    }

    const basePrice = Number(product.official_price ?? product.price);
    let nextPricingMode = product.pricing_mode === 'manual' ? 'manual' : 'markup_pct';
    let nextPrice = Number(product.price);

    if (input.action === 'recalculate') {
      nextPricingMode = 'markup_pct';
      nextPrice = roundCents(basePrice * (1 + markupPct / 100));
    } else if (parsedPrice !== undefined) {
      nextPricingMode = 'manual';
      nextPrice = parsedPrice;
    }

    const nextActive =
      typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : product.is_active;
    const nextOverride =
      typeof input.is_active === 'boolean' ? (input.is_active ? 0 : 1) : product.manual_override;
    const nextMinStock = parsedMinStock !== undefined ? parsedMinStock : Number(product.min_stock ?? 0);

    await db.run(
      `UPDATE menu_items
       SET pricing_mode = ?, price = ?, markup_pct = ?, min_stock = ?, is_active = ?, manual_override = ?, updated_at = ?
       WHERE id = ?`,
      [nextPricingMode, nextPrice, markupPct, nextMinStock, nextActive, nextOverride, now, menuItemId]
    );
  }

  const allRows = await getUnifiedListino(db, actor);
  const targetKey = variantId ? `${menuItemId}::${variantId}` : menuItemId;
  const updated = allRows.find((r) => r.row_key === targetKey);
  if (!updated) throw new AppError('Riga listino aggiornata non trovata.', 404);
  return updated;
}

