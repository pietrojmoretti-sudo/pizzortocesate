import type { DbClient } from './db-adapter';
import { getGeneratedProductImage } from './generated-images';
import {
  getNotificationCapabilities,
  sendRealEmail,
  sendRealSmsOrWhatsapp,
  type NotificationEnv,
} from './notification-providers';
import {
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
import type {
  AdminRole,
  AdminSessionUser,
  AdminUserRow,
  AggregatedProductLine,
  AvailabilityResponse,
  AvailablePickupDate,
  CalendarOverrideRow,
  CustomerRow,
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
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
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

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  ]);

  await ensureTableColumns(db, 'sync_logs', [
    ['garbagnate_enabled', 'INTEGER NOT NULL DEFAULT 1'],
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
    CREATE INDEX IF NOT EXISTS idx_orders_location_pickup ON orders(location_id, pickup_date, status);
    CREATE INDEX IF NOT EXISTS idx_menu_items_canonical_slug ON menu_items(canonical_slug);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_provider_session ON payment_transactions(provider, provider_session_id);
    CREATE INDEX IF NOT EXISTS idx_payment_tx_order ON payment_transactions(order_id);
    CREATE INDEX IF NOT EXISTS idx_notif_deliveries_order ON notification_deliveries(order_id, event_type);
    CREATE INDEX IF NOT EXISTS idx_lab_dispatch_date ON lab_dispatch_logs(pickup_date, dispatch_type);
  `);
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

async function runEnsureSeeded(db: DbClient): Promise<void> {
  try {
    const fastCheck = await db.first<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      ['seeded_fase2_v1']
    );
    if (fastCheck?.value === 'true') {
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
    ['admin_pin', '121212'],
  ];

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
    db.run(
      `INSERT OR IGNORE INTO admin_users
        (id, name, pin, role, location_id, is_active, created_at, updated_at)
       VALUES ${DEFAULT_ADMIN_USERS.map(() => '(?, ?, ?, ?, ?, 1, ?, ?)').join(', ')}`,
      DEFAULT_ADMIN_USERS.flatMap((u) => [u.id, u.name, u.pin, u.role, u.location_id, now, now])
    ),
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
    "SELECT COUNT(*) as cnt FROM menu_items WHERE source != 'local'"
  );
  if ((existingMasterCount?.cnt ?? 0) === 0) {
    try {
      await syncMenuFromPizzorto(db, 'manual');
    } catch (err) {
      console.error('Initial sync warning:', err);
    }
  }

  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['seeded_fase2_v1', 'true', now]
  );

  initializedInMemory = true;
}

async function migrateExistingCatalogToMaster(db: DbClient): Promise<void> {
  const now = nowIso();
  const rows = await db.all<MenuItem>('SELECT * FROM menu_items ORDER BY created_at ASC');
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
  paymentEnv?: PaymentEnv
): Promise<PublicSettings> {
  await ensureSeeded(db);
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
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
    ...(paymentEnv ? { payment_capabilities: getPaymentCapabilities(paymentEnv) } : {}),
  };
}

export async function verifyAdminUser(
  db: DbClient,
  pin: string,
  envPasscode?: string
): Promise<AdminSessionUser | null> {
  await ensureSeeded(db);
  const trimmed = (pin || '').trim();
  if (!trimmed) return null;

  const user = await db.first<AdminUserRow>(
    'SELECT * FROM admin_users WHERE pin = ? AND is_active = 1',
    [trimmed]
  );
  if (user) {
    return {
      id: user.id,
      name: user.name,
      role: user.role as AdminRole,
      location_id: isValidLocationId(user.location_id) ? user.location_id : null,
    };
  }

  if (envPasscode && trimmed === envPasscode.trim()) {
    return {
      id: 'env_super_admin',
      name: 'Amministratore',
      role: 'super_admin',
      location_id: null,
    };
  }

  // Fallback check against legacy settings.admin_pin if customized
  const legacyPin = await db.first<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    ['admin_pin']
  );
  if (legacyPin?.value && trimmed === legacyPin.value.trim()) {
    return {
      id: 'legacy_super_admin',
      name: 'Amministratore',
      role: 'super_admin',
      location_id: null,
    };
  }

  return null;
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
    throw new Error('Permesso negato: accesso riservato a Super Admin o Manager.');
  }
  return db.all<AdminUserRow>(
    `SELECT * FROM admin_users
     ORDER BY CASE role
       WHEN 'super_admin' THEN 0
       WHEN 'manager' THEN 1
       WHEN 'staff' THEN 2
       ELSE 3
     END, location_id ASC, name ASC`
  );
}

export async function upsertAdminUser(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    id?: string;
    name: string;
    pin: string;
    role: AdminRole;
    location_id?: LocationId | null;
    is_active?: boolean;
  }
): Promise<AdminUserRow[]> {
  await ensureSeeded(db);
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new Error('Permesso negato: solo Super Admin e Manager possono gestire le utenze.');
  }

  const name = (input.name || '').trim();
  const pin = (input.pin || '').trim();
  if (name.length < 2) throw new Error('Inserisci il nome dell’utenza (almeno 2 caratteri).');
  if (!/^\d{4,12}$/.test(pin)) {
    throw new Error('Il PIN deve contenere da 4 a 12 cifre numeriche.');
  }

  const role: AdminRole = input.role;
  if (!['super_admin', 'manager', 'staff', 'lab'].includes(role)) {
    throw new Error('Ruolo non valido.');
  }

  if (actor.role === 'manager' && role === 'super_admin') {
    throw new Error('Solo il Super Admin può creare o promuovere un altro Super Admin.');
  }

  let locationId: LocationId | null = null;
  if (role === 'manager' || role === 'staff') {
    if (!isValidLocationId(input.location_id)) {
      throw new Error('Seleziona una sede valida (Cesate, Garbagnate o Arese) per Manager/Dipendente.');
    }
    locationId = input.location_id;
  }

  const existingByPin = await db.first<AdminUserRow>(
    'SELECT * FROM admin_users WHERE pin = ?',
    [pin]
  );
  if (existingByPin && existingByPin.id !== input.id) {
    throw new Error(`Il PIN inserito è già assegnato a "${existingByPin.name}". Scegli un PIN univoco.`);
  }

  const now = nowIso();
  const isActive = input.is_active === false ? 0 : 1;

  if (input.id) {
    const existing = await db.first<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [input.id]);
    if (!existing) throw new Error('Utenza non trovata.');
    if (actor.role === 'manager' && existing.role === 'super_admin') {
      throw new Error('Non puoi modificare l’utenza Super Admin.');
    }
    await db.run(
      `UPDATE admin_users
       SET name = ?, pin = ?, role = ?, location_id = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
      [name, pin, role, locationId, isActive, now, input.id]
    );
  } else {
    const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await db.run(
      `INSERT INTO admin_users (id, name, pin, role, location_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, pin, role, locationId, isActive, now, now]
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
    throw new Error('Permesso negato.');
  }
  const target = await db.first<AdminUserRow>('SELECT * FROM admin_users WHERE id = ?', [userId]);
  if (!target) throw new Error('Utenza non trovata.');
  if (target.role === 'super_admin') {
    throw new Error('L’utenza Super Admin non può essere eliminata.');
  }
  if (target.id === actor.id) {
    throw new Error('Non puoi eliminare la tua stessa utenza attiva.');
  }
  await db.run('DELETE FROM admin_users WHERE id = ?', [userId]);
  return getAdminUsers(db, actor);
}

export async function syncMenuFromPizzorto(
  db: DbClient,
  triggerType: 'cron' | 'manual' | 'source_toggle' = 'manual'
): Promise<SyncLogRow> {
  await ensureMultisedeSchema(db);

  const settingsRows = await db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('sync_source_cesate', 'sync_source_arese', 'sync_source_garbagnate')"
  );
  const settingsMap = new Map(settingsRows.map((r) => [r.key, r.value]));
  const cesateEnabled = (settingsMap.get('sync_source_cesate') ?? 'true') === 'true';
  const areseEnabled = (settingsMap.get('sync_source_arese') ?? 'true') === 'true';
  const garbagnateEnabled = (settingsMap.get('sync_source_garbagnate') ?? 'true') === 'true';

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
    "SELECT * FROM menu_items WHERE source != 'local' AND owner_location_id IS NULL"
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
          (id, name, category, description, price, official_price, canonical_slug, source, source_url, source_presence, owner_location_id, image_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, 0, 'active', ?, ?, ?, ?)`,
        [
          masterId,
          entry.name,
          entry.category,
          entry.description,
          entry.official_price,
          entry.official_price,
          cSlug,
          entry.primary_source,
          entry.source_url,
          JSON.stringify(presenceList),
          generatedImg,
          entry.sort_order,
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

      await db.run(
        `UPDATE menu_items
         SET name = ?, category = ?, description = ?, price = ?, official_price = ?, canonical_slug = ?,
             source_url = ?, source_presence = ?, image_url = ?, is_active = 1, sync_status = 'active',
             sort_order = ?, last_seen_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          entry.name,
          entry.category,
          entry.description,
          entry.official_price,
          entry.official_price,
          cSlug,
          entry.source_url,
          JSON.stringify(presenceList),
          nextImg,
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
  locationId: LocationId | null = null
): Promise<MenuItem[]> {
  await ensureSeeded(db);

  const [items, locRows] = await Promise.all([
    db.all<MenuItem>(
      `SELECT * FROM menu_items
       ORDER BY CASE WHEN source = 'local' THEN 0 ELSE 1 END, sort_order ASC, name ASC`
    ),
    db.all<LocationMenuItemRow>('SELECT * FROM location_menu_items'),
  ]);

  const locMap = new Map<string, Record<LocationId, LocationMenuConfig>>();
  for (const row of locRows) {
    let record = locMap.get(row.menu_item_id);
    if (!record) {
      record = {
        cesate: { is_enabled: false, custom_price: null, manual_override: false },
        garbagnate: { is_enabled: false, custom_price: null, manual_override: false },
        arese: { is_enabled: false, custom_price: null, manual_override: false },
      };
      locMap.set(row.menu_item_id, record);
    }
    if (isValidLocationId(row.location_id)) {
      record[row.location_id] = {
        is_enabled: row.is_enabled === 1,
        custom_price: row.custom_price ?? null,
        manual_override: row.manual_override === 1,
      };
    }
  }

  const enriched: MenuItem[] = [];

  for (const item of items) {
    const configs: Record<LocationId, LocationMenuConfig> = locMap.get(item.id) ?? {
      cesate: { is_enabled: item.owner_location_id === 'cesate' || (item.source === 'pizzorto_cesate' && item.is_active === 1), custom_price: null, manual_override: false },
      garbagnate: { is_enabled: item.owner_location_id === 'garbagnate', custom_price: null, manual_override: false },
      arese: { is_enabled: item.owner_location_id === 'arese' || (item.source === 'pizzorto_arese' && item.is_active === 1), custom_price: null, manual_override: false },
    };

    // Exclusive items can only ever be enabled at their owner location
    if (item.owner_location_id && isValidLocationId(item.owner_location_id)) {
      for (const lid of LOCATION_IDS) {
        if (lid !== item.owner_location_id) {
          configs[lid] = { is_enabled: false, custom_price: null, manual_override: false };
        }
      }
    }

    const enabledLocations = LOCATION_IDS.filter((lid) => configs[lid].is_enabled);
    const officialPrice = item.official_price ?? item.price;

    if (locationId) {
      // Exclusive item belonging to another location is never visible in this location's view
      if (item.owner_location_id && item.owner_location_id !== locationId) {
        continue;
      }
      const cfg = configs[locationId];
      const effectiveActive = item.is_active === 1 && cfg.is_enabled ? 1 : 0;
      if (!includeInactive && effectiveActive !== 1) continue;

      enriched.push({
        ...item,
        official_price: officialPrice,
        price: cfg.custom_price ?? officialPrice,
        is_active: effectiveActive,
        location_configs: configs,
        enabled_locations: enabledLocations,
      });
    } else {
      const effectiveActive = item.is_active === 1 && enabledLocations.length > 0 ? 1 : 0;
      if (!includeInactive && effectiveActive !== 1) continue;

      enriched.push({
        ...item,
        official_price: officialPrice,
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
  if (ord.status === 'cancelled') return false;
  if (ord.payment_status === 'paid') return true;
  return Number(ord.payment_required ?? 0) === 0 && ord.payment_status === 'pay_on_pickup';
}

const WORKABLE_ORDER_SQL_COND =
  "o.status != 'cancelled' AND (o.payment_status = 'paid' OR (COALESCE(o.payment_required, 0) = 0 AND o.payment_status = 'pay_on_pickup'))";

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
  const itemsText = (order.items || [])
    .map((i) => `- ${i.quantity}× ${i.item_name} (${i.line_total.toFixed(2)} €)`)
    .join('\n');
  const paymentLine =
    order.payment_status === 'paid'
      ? `Pagamento confermato online (${order.payment_provider || 'online'}) — ${order.total_amount.toFixed(2)} €`
      : `Totale da saldare al ritiro al Point — ${order.total_amount.toFixed(2)} €`;

  const subject =
    eventType === 'payment_paid'
      ? `Pagamento confermato · Ordine ${order.order_code} (${location.short_name})`
      : `Prenotazione confermata · Ordine ${order.order_code} (${location.short_name})`;

  const text = [
    `Ciao ${order.customer_name},`,
    '',
    eventType === 'payment_paid'
      ? `Il tuo pagamento online per l'ordine ${order.order_code} è stato confermato!`
      : `Il tuo ordine ${order.order_code} è stato registrato.`,
    '',
    `Sede di ritiro: ${location.name}`,
    `Indirizzo: ${location.address}`,
    `Telefono Point: ${location.phone}`,
    `Data ritiro: ${formattedDate}`,
    `Fascia oraria: ${order.pickup_slot}`,
    paymentLine,
    '',
    'Riepilogo prodotti:',
    itemsText || '- Prodotti come da riepilogo ordine',
    '',
    `Mostra il codice ${order.order_code} al banco quando ritiri.`,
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
  paymentEnv?: PaymentEnv
) {
  await ensureSeeded(db);
  const [settings, locations, menu, hoursByLocation, overridesByLocation] = await Promise.all([
    getPublicSettings(db, paymentEnv),
    getLocations(db),
    getMenuItems(db, true, activeLocationId),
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
    hours_by_location: hoursByLocation,
    overrides_by_location: overridesByLocation,
  };
}

export async function createOrder(
  db: DbClient,
  input: {
    location_id?: LocationId;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date: string;
    pickup_slot?: string;
    notes?: string;
    payment_choice?: PaymentChoice;
    items: Array<{ menu_item_id: string; quantity: number }>;
  },
  notifEnv?: NotificationEnv
): Promise<OrderRow> {
  await ensureSeeded(db);

  const locationId: LocationId = isValidLocationId(input.location_id)
    ? input.location_id
    : 'cesate';
  const location = await getLocationById(db, locationId);

  const customerName = (input.customer_name || '').trim();
  if (customerName.length < 2) {
    throw new Error('Il nome è obbligatorio (almeno 2 caratteri).');
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Seleziona almeno un prodotto prima di confermare.');
  }

  // Server-side enforcement of 18:00 cut-off + selected location's opening calendar
  const availability = await getAvailableDates(db, locationId, 30);
  const validDate = availability.available_dates.find((d) => d.date === input.pickup_date);
  if (!validDate) {
    throw new Error(
      availability.is_after_cutoff
        ? `Ordini per domani chiusi dopo le ${availability.cutoff_hour}:00 o sede ${location.short_name} chiusa in quella data. Scegli una delle date disponibili.`
        : `La data selezionata non è disponibile per il ritiro presso ${location.name}.`
    );
  }

  const locationMenu = await getMenuItems(db, true, locationId);
  const menuById = new Map(locationMenu.map((m) => [m.id, m]));

  const resolvedItems: OrderItemRow[] = [];
  let totalAmount = 0;

  for (const reqItem of input.items) {
    const qty = Math.floor(Number(reqItem.quantity));
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const product = menuById.get(reqItem.menu_item_id);
    if (!product) {
      throw new Error(`Prodotto non ordinabile presso ${location.short_name}.`);
    }
    if (product.is_active !== 1) {
      throw new Error(`Il prodotto "${product.name}" non è ordinabile presso ${location.short_name}.`);
    }

    const lineTotal = Math.round(product.price * qty * 100) / 100;
    totalAmount = Math.round((totalAmount + lineTotal) * 100) / 100;

    resolvedItems.push({
      id: `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      order_id: '',
      menu_item_id: product.id,
      item_name: product.name,
      category: product.category,
      source: product.source,
      quantity: qty,
      unit_price: product.price,
      line_total: lineTotal,
    });
  }

  if (resolvedItems.length === 0) {
    throw new Error('Nessun prodotto valido nel carrello.');
  }

  const settings = await getPublicSettings(db);
  const threshold = settings.payment_threshold_eur || 20.0;
  const paymentRequired = totalAmount > threshold ? 1 : 0;
  const wantsOnlineUnderThreshold = !paymentRequired && input.payment_choice === 'pay_online';
  const paymentStatus: PaymentStatus =
    paymentRequired || wantsOnlineUnderThreshold ? 'awaiting_payment' : 'pay_on_pickup';

  const now = nowIso();
  const phone = (input.customer_phone || '').trim() || null;
  const email = (input.customer_email || '').trim().toLowerCase() || null;
  const marketingOptIn = input.marketing_opt_in ? 1 : 0;

  let customerId = input.customer_id || null;
  if (!customerId && (email || phone)) {
    const existingCust = email
      ? await db.first<CustomerRow>('SELECT * FROM customers WHERE email = ?', [email])
      : await db.first<CustomerRow>('SELECT * FROM customers WHERE phone = ?', [phone]);
    if (existingCust) {
      customerId = existingCust.id;
      await db.run(
        'UPDATE customers SET name = ?, phone = COALESCE(?, phone), email = COALESCE(?, email), marketing_opt_in = MAX(marketing_opt_in, ?), updated_at = ? WHERE id = ?',
        [customerName, phone, email, marketingOptIn, now, existingCust.id]
      );
    } else {
      customerId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await db.run(
        `INSERT INTO customers (id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [customerId, customerName, phone, email, marketingOptIn, input.is_guest ? 0 : 1, now, now]
      );
    }
  } else if (!customerId) {
    customerId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await db.run(
      `INSERT INTO customers (id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, 0, 0, ?, ?)`,
      [customerId, customerName, now, now]
    );
  }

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

  const pickupSlot = (input.pickup_slot || validDate.pickup_slots[0] || validDate.hours_summary).trim();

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
      input.is_guest ? 1 : 0,
      marketingOptIn,
      input.pickup_date,
      pickupSlot,
      (input.notes || '').trim(),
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
    is_guest: input.is_guest ? 1 : 0,
    marketing_opt_in: marketingOptIn,
    pickup_date: input.pickup_date,
    pickup_slot: pickupSlot,
    notes: (input.notes || '').trim(),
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

  return createdOrder;
}

export async function initiateOrderPayment(
  db: DbClient,
  paymentEnv: PaymentEnv,
  input: {
    order_code: string;
    provider: PaymentProvider;
    origin: string;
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
    throw new Error('Ordine non trovato.');
  }
  if (order.status === 'cancelled') {
    throw new Error('Ordine annullato: non è più pagabile.');
  }
  if (order.payment_status === 'paid') {
    throw new Error('Questo ordine risulta già pagato online.');
  }

  const session = await createCheckoutForOrder(paymentEnv, order, input.provider, input.origin);
  const now = nowIso();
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

  const updated = await lookupOrderByCode(db, order.order_code);
  return {
    order: updated || order,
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
    provider: PaymentProvider;
    sessionId: string;
    paymentIntent?: string | null;
    amountCents?: number;
    currency?: string;
    eventId?: string | null;
  }
): Promise<OrderRow> {
  await ensureSeeded(db);

  let rawOrder: OrderRow | null = null;
  if (input.orderId) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.orderId]);
  } else if (input.orderCode) {
    rawOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE UPPER(order_code) = ?', [
      input.orderCode.trim().toUpperCase(),
    ]);
  }
  if (!rawOrder) {
    throw new Error('Ordine associato al pagamento non trovato.');
  }

  const expectedCents = Math.round(Number(rawOrder.total_amount) * 100);
  if (input.currency && input.currency.toUpperCase() !== 'EUR') {
    throw new Error(`Valuta non valida (${input.currency}): atteso EUR.`);
  }
  if (typeof input.amountCents === 'number' && input.amountCents > 0 && input.amountCents !== expectedCents) {
    throw new Error(
      `Importo pagamento (${input.amountCents}c) non corrispondente al totale ordine (${expectedCents}c).`
    );
  }

  const now = nowIso();
  const existingTx = await db.first<PaymentTransactionRow>(
    'SELECT * FROM payment_transactions WHERE provider = ? AND provider_session_id = ?',
    [input.provider, input.sessionId]
  );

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
        expectedCents,
        input.eventId || null,
        JSON.stringify({ order_code: rawOrder.order_code }),
        now,
        now,
      ]
    );
  }

  if (rawOrder.payment_status !== 'paid') {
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
           notification_log = ?,
           updated_at = ?
       WHERE id = ? AND payment_status != 'paid'`,
      [input.provider, paymentRef, now, JSON.stringify(logs), now, rawOrder.id]
    );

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

export async function verifyOrderPayment(
  db: DbClient,
  paymentEnv: PaymentEnv,
  notifEnv: NotificationEnv | undefined,
  input: {
    order_code: string;
    provider?: PaymentProvider;
    session_id?: string;
  }
): Promise<{ order: OrderRow; verified: boolean; already_paid: boolean; status: string }> {
  await ensureSeeded(db);
  const order = await lookupOrderByCode(db, input.order_code);
  if (!order) throw new Error('Ordine non trovato.');

  if (order.payment_status === 'paid') {
    return { order, verified: true, already_paid: true, status: 'paid' };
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
    return { order, verified: false, already_paid: false, status: order.payment_status };
  }

  if (provider === 'demo') {
    return {
      order,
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
    return { order: paidOrder, verified: true, already_paid: false, status: 'paid' };
  }

  if (verifiedRes.status === 'expired' || verifiedRes.status === 'failed') {
    await db.run(
      'UPDATE payment_transactions SET status = ?, updated_at = ? WHERE provider = ? AND provider_session_id = ?',
      [verifiedRes.status, nowIso(), provider, sessionId]
    );
  }

  return { order, verified: false, already_paid: false, status: verifiedRes.status };
}

export async function completeDemoPayment(
  db: DbClient,
  paymentEnv: PaymentEnv,
  notifEnv: NotificationEnv | undefined,
  input: { order_code: string; session_id: string }
): Promise<OrderRow> {
  await ensureSeeded(db);
  if ((paymentEnv.PAYMENT_DEMO_MODE || '').trim().toLowerCase() !== 'true') {
    throw new Error('Modalità test pagamenti non attiva.');
  }
  const order = await lookupOrderByCode(db, input.order_code);
  if (!order) throw new Error('Ordine non trovato.');
  const tx = await db.first<PaymentTransactionRow>(
    "SELECT * FROM payment_transactions WHERE order_id = ? AND provider = 'demo' AND provider_session_id = ?",
    [order.id, input.session_id]
  );
  if (!tx) {
    throw new Error('Sessione demo non valida per questo ordine.');
  }

  return markOrderPaid(db, notifEnv, {
    orderId: order.id,
    provider: 'demo',
    sessionId: input.session_id,
    paymentIntent: `demo_pi_${Date.now()}`,
    amountCents: Math.round(order.total_amount * 100),
    currency: 'EUR',
  });
}

export async function switchUnderThresholdOrderToPickup(
  db: DbClient,
  notifEnv: NotificationEnv | undefined,
  orderCode: string
): Promise<OrderRow> {
  await ensureSeeded(db);
  const order = await lookupOrderByCode(db, orderCode);
  if (!order) throw new Error('Ordine non trovato.');
  if (order.status === 'cancelled') {
    throw new Error('Ordine annullato.');
  }
  if (order.payment_status === 'paid') {
    throw new Error('Ordine già pagato online.');
  }
  if (order.payment_required === 1) {
    throw new Error(
      'Questo ordine supera la soglia di pagamento anticipato: è richiesto il pagamento online.'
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
  if (!updated) throw new Error('Ordine non trovato.');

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

  return updated;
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
  const email = (input.email || '').trim().toLowerCase() || null;
  const phone = (input.phone || '').trim() || null;
  const password = (input.password || '').trim();

  if (name.length < 2) throw new Error('Inserisci il tuo nome.');
  if (!email && !phone) throw new Error('Per registrarti inserisci almeno Email o Telefono.');
  if (password.length < 4) throw new Error('Scegli una password di almeno 4 caratteri.');

  const existing = email
    ? await db.first<CustomerRow & { password_hash?: string }>(
        'SELECT * FROM customers WHERE email = ? AND is_registered = 1',
        [email]
      )
    : await db.first<CustomerRow & { password_hash?: string }>(
        'SELECT * FROM customers WHERE phone = ? AND is_registered = 1',
        [phone]
      );

  if (existing) {
    throw new Error('Esiste già un account registrato con questi recapiti. Effettua il login.');
  }

  const hash = await sha256Hex(password);
  const now = nowIso();
  const id = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  await db.run(
    `INSERT INTO customers (id, name, phone, email, marketing_opt_in, password_hash, is_registered, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [id, name, phone, email, input.marketing_opt_in ? 1 : 0, hash, now, now]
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

export async function loginCustomer(
  db: DbClient,
  input: { identifier: string; password: string }
): Promise<{ customer: CustomerRow; orders: OrderRow[] }> {
  await ensureSeeded(db);
  const identifier = (input.identifier || '').trim().toLowerCase();
  const password = (input.password || '').trim();
  if (!identifier || !password) throw new Error('Inserisci email/telefono e password.');

  const row = await db.first<CustomerRow & { password_hash?: string }>(
    'SELECT * FROM customers WHERE is_registered = 1 AND (LOWER(email) = ? OR phone = ?)',
    [identifier, identifier]
  );
  if (!row) throw new Error('Account non trovato.');

  const hash = await sha256Hex(password);
  if (row.password_hash !== hash) throw new Error('Password non corretta.');

  const rawOrders = await db.all<OrderRow>(
    'SELECT * FROM orders WHERE customer_id = ? OR (customer_email IS NOT NULL AND LOWER(customer_email) = ?) ORDER BY created_at DESC LIMIT 25',
    [row.id, row.email ?? '']
  );

  for (const ord of rawOrders) {
    ord.items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [ord.id]);
  }

  const orders = await enrichOrdersWithLocations(db, rawOrders);
  const { password_hash: _ignored, ...safeCustomer } = row;
  return { customer: safeCustomer, orders };
}

export async function lookupOrderByCode(db: DbClient, code: string): Promise<OrderRow | null> {
  await ensureSeeded(db);
  const normalized = code.trim().toUpperCase();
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
  const locations = await getLocations(db);
  const settings = await getPublicSettings(db);
  const rome = getRomeDateTimeParts();

  let effectiveLocation: LocationId | 'all' = requestedLocation || 'all';
  const hidePrices = actor?.role === 'lab';

  if (actor) {
    if (actor.role === 'lab') {
      effectiveLocation = 'all';
    } else if (actor.role === 'manager' || actor.role === 'staff') {
      effectiveLocation = actor.location_id ?? 'cesate';
    }
  }

  const allDateOrdersRaw =
    effectiveLocation === 'all'
      ? await db.all<OrderRow>('SELECT * FROM orders WHERE pickup_date = ? ORDER BY created_at ASC', [
          pickupDate,
        ])
      : await db.all<OrderRow>(
          "SELECT * FROM orders WHERE pickup_date = ? AND COALESCE(location_id, 'cesate') = ? ORDER BY created_at ASC",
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
           WHERE o.pickup_date = ? AND ${WORKABLE_ORDER_SQL_COND}`,
          [pickupDate]
        )
      : await db.all<OrderItemRow & { order_location_id: string }>(
          `SELECT oi.*, COALESCE(o.location_id, 'cesate') as order_location_id
           FROM order_items oi
           INNER JOIN orders o ON o.id = oi.order_id
           WHERE o.pickup_date = ? AND COALESCE(o.location_id, 'cesate') = ? AND ${WORKABLE_ORDER_SQL_COND}`,
          [pickupDate, effectiveLocation]
        );

  // Also load items for unpaid orders for super_admin/manager visibility (not counted in production!)
  const unpaidItemsByOrder = new Map<string, OrderItemRow[]>();
  if (!hidePrices && unpaidPendingOrders.length > 0) {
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
        total_revenue: hidePrices ? 0 : item.line_total,
        order_count: 1,
        by_location: byLoc,
        orderIds: new Set([item.order_id]),
      });
    } else {
      existing.total_quantity += item.quantity;
      existing.by_location[lid] += item.quantity;
      if (!hidePrices) {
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
  const totalRevenue = hidePrices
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
    unpaid_pending_orders: hidePrices ? [] : unpaidPendingOrders,
    unpaid_pending_count: hidePrices ? 0 : unpaidPendingOrders.length,
    consolidation_status: {
      cutoff_hour: settings.cutoff_hour,
      consolidation_hour: settings.consolidation_hour,
      rome_time: rome.timeStr,
      phase,
    },
    email_preview_subject: `Consuntivo Laboratorio Pizz'Orto — ${scopeTitle} (${formattedDate})`,
    email_preview_body: `CONSUNTIVO PRODUZIONE LABORATORIO — Ritiro ${formattedDate}\nAmbito: ${scopeTitle}\nStato: ${phaseLabel}\nTotale ordini confermati: ${workableOrders.length} (Cesate: ${ordersByLocation.cesate} · Garbagnate: ${ordersByLocation.garbagnate} · Arese: ${ordersByLocation.arese}) | Pezzi totali: ${totalItems}\n\nRIEPILOGO QUANTITÀ AGGREGATE:\n${linesText}${sortingText}`,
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

  if (actor?.role === 'lab') {
    throw new Error('Il ruolo Laboratorio è in sola lettura sulla produzione.');
  }

  const now = nowIso();
  const locations = await getLocations(db);
  const locMap = new Map(locations.map((l) => [l.id, l]));

  let targetOrders: OrderRow[];

  if (input.order_id) {
    const row = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.order_id]);
    if (!row) throw new Error('Ordine non trovato.');
    if ((actor?.role === 'manager' || actor?.role === 'staff') && actor.location_id) {
      const ordLoc = isValidLocationId(row.location_id) ? row.location_id : 'cesate';
      if (ordLoc !== actor.location_id) {
        throw new Error('Permesso negato: puoi gestire solo gli ordini della tua sede.');
      }
    }
    if (input.status !== 'cancelled' && !isWorkableOrderRow(row)) {
      throw new Error(
        `Ordine ${row.order_code} in attesa di pagamento online: non può entrare in lavorazione finché il pagamento non è confermato.`
      );
    }
    targetOrders = [row];
  } else {
    let filterLoc: LocationId | 'all' = input.location_id || 'all';
    if ((actor?.role === 'manager' || actor?.role === 'staff') && actor.location_id) {
      filterLoc = actor.location_id;
    }

    targetOrders =
      filterLoc === 'all'
        ? await db.all<OrderRow>(
            `SELECT * FROM orders o WHERE o.pickup_date = ? AND ${WORKABLE_ORDER_SQL_COND}`,
            [input.pickup_date]
          )
        : await db.all<OrderRow>(
            `SELECT * FROM orders o WHERE o.pickup_date = ? AND COALESCE(o.location_id, 'cesate') = ? AND ${WORKABLE_ORDER_SQL_COND}`,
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
  }
): Promise<{
  skipped_already_sent: boolean;
  log: LabDispatchLogRow;
}> {
  await ensureSeeded(db);
  if (
    options.actor &&
    options.actor.role !== 'super_admin' &&
    options.actor.role !== 'manager'
  ) {
    throw new Error('Permesso negato: solo Super Admin o Manager possono inviare il consuntivo.');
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
    settings.lab_report_email ||
    notifEnv.LAB_REPORT_EMAIL ||
    ''
  ).trim();

  const labActor: AdminSessionUser = {
    id: 'system_lab_dispatch',
    name: 'Consuntivo 19:00',
    role: 'lab',
    location_id: null,
  };
  const report = await getLabReport(db, targetDate, labActor, 'all');
  const formattedDate = formatItalianDate(targetDate);

  const subject =
    report.total_orders === 0
      ? `Consuntivo Laboratorio Pizz'Orto — ${formattedDate}: 0 ordini previsti per domani`
      : report.email_preview_subject;

  const text =
    report.total_orders === 0
      ? `CONSUNTIVO PRODUZIONE LABORATORIO — Ritiro ${formattedDate}\n\n0 ordini previsti per domani (${formattedDate}) su tutte le sedi (Cesate · Garbagnate · Arese).\n\nNota: eventuale aggiornamento manuale disponibile dal pannello Admin.`
      : report.email_preview_body;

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
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new Error('Permesso negato: sezione riservata a Super Admin e Manager.');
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
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new Error('Permesso negato: solo Super Admin e Manager possono modificare i recapiti.');
  }
  const raw = (input.lab_report_email || '').trim();
  if (raw) {
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    for (const part of parts) {
      if (!emailRegex.test(part)) {
        throw new Error(`Indirizzo email non valido: "${part}"`);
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
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new Error('Permesso negato: solo Super Admin e Manager possono creare prodotti esclusivi.');
  }

  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.owner_location_id) &&
    input.owner_location_id !== actor.location_id
  ) {
    throw new Error('Permesso negato: puoi creare prodotti esclusivi solo per la tua sede.');
  }
  const ownerLoc: LocationId =
    actor?.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLocationId(input.owner_location_id)
      ? input.owner_location_id
      : 'cesate';

  const now = nowIso();
  const name = input.name.trim();
  if (!name) throw new Error('Nome prodotto obbligatorio.');

  const cSlug = slugify(name);
  const id = input.id || `local__${ownerLoc}__${cSlug}-${Date.now().toString(36).slice(-4)}`;
  const existing = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [id]);

  if (existing && actor?.role === 'manager' && existing.owner_location_id !== ownerLoc) {
    throw new Error('Non puoi modificare un prodotto esclusivo di un’altra sede.');
  }

  const isActive = input.is_active === false ? 0 : 1;
  const price = Math.max(0, Math.round(Number(input.price) * 100) / 100);
  const imageUrl = input.image_url?.trim()
    ? input.image_url.trim()
    : getGeneratedProductImage(id, name);

  if (existing) {
    await db.run(
      `UPDATE menu_items
       SET name = ?, category = ?, description = ?, price = ?, official_price = ?, canonical_slug = ?,
           owner_location_id = ?, image_url = COALESCE(?, image_url), is_active = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        input.category.trim() || 'Esclusive del Point',
        input.description.trim(),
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
        input.category.trim() || 'Esclusive del Point',
        input.description.trim(),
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
  if (!saved) throw new Error('Errore nel salvataggio del prodotto.');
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
  if (actor && actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new Error('Permesso negato.');
  }

  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.location_id) &&
    input.location_id !== actor.location_id
  ) {
    throw new Error('Permesso negato: puoi modificare il listino solo della tua sede.');
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id ? actor.location_id : input.location_id;

  if (!isValidLocationId(targetLoc)) {
    throw new Error('Sede non valida.');
  }

  const product = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [input.menu_item_id]);
  if (!product) throw new Error('Prodotto non trovato.');

  if (product.owner_location_id && product.owner_location_id !== targetLoc) {
    throw new Error('Questo prodotto è esclusivo di un’altra sede.');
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
    nextCustomPrice =
      input.custom_price === null
        ? null
        : Math.max(0, Math.round(Number(input.custom_price) * 100) / 100);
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
  if (!updated) throw new Error('Errore aggiornamento prodotto.');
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
    throw new Error('Permesso negato.');
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(locationId) &&
    locationId !== actor.location_id
  ) {
    throw new Error('Permesso negato: puoi modificare gli orari solo della tua sede.');
  }
  const targetLoc: LocationId =
    actor?.role === 'manager' && actor.location_id ? actor.location_id : locationId;

  for (const row of hours) {
    await db.run(
      `INSERT OR REPLACE INTO location_store_hours
        (location_id, day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        targetLoc,
        row.day_of_week,
        row.is_open ? 1 : 0,
        row.open_morning || '',
        row.close_morning || '',
        row.open_afternoon || '',
        row.close_afternoon || '',
        row.pickup_slots || '[]',
      ]
    );
    if (targetLoc === 'cesate') {
      await db.run(
        `INSERT OR REPLACE INTO store_hours
          (day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          row.day_of_week,
          row.is_open ? 1 : 0,
          row.open_morning || '',
          row.close_morning || '',
          row.open_afternoon || '',
          row.close_afternoon || '',
          row.pickup_slots || '[]',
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
    throw new Error('Permesso negato.');
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(input.location_id) &&
    input.location_id !== actor.location_id
  ) {
    throw new Error('Permesso negato: puoi modificare il calendario solo della tua sede.');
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
      input.open_morning ?? null,
      input.close_morning ?? null,
      input.open_afternoon ?? null,
      input.close_afternoon ?? null,
      input.pickup_slots ? JSON.stringify(input.pickup_slots) : null,
      (input.note || '').trim(),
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
    throw new Error('Permesso negato.');
  }
  if (
    actor?.role === 'manager' &&
    actor.location_id &&
    isValidLocationId(locationId) &&
    locationId !== actor.location_id
  ) {
    throw new Error('Permesso negato: puoi eliminare eccezioni calendario solo della tua sede.');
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
    throw new Error('Solo il Super Admin può attivare o disattivare le fonti globali pizzorto.it.');
  }
  const now = nowIso();
  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['sync_source_cesate', input.sync_source_cesate ? 'true' : 'false', now]
  );
  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['sync_source_arese', input.sync_source_arese ? 'true' : 'false', now]
  );
  if (typeof input.sync_source_garbagnate === 'boolean') {
    await db.run(
      'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['sync_source_garbagnate', input.sync_source_garbagnate ? 'true' : 'false', now]
    );
  }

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
    throw new Error('Permesso negato.');
  }
  return db.all<CustomerRow>(
    'SELECT id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at FROM customers ORDER BY created_at DESC LIMIT 200'
  );
}
