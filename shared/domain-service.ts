import type { DbClient } from './db-adapter';
import {
  buildSharedImageMap,
  fetchPizzortoSource,
  slugify,
  type ScrapedMenuItem,
} from './pizzorto-scraper';
import type {
  AggregatedProductLine,
  AvailabilityResponse,
  AvailablePickupDate,
  CalendarOverrideRow,
  CustomerRow,
  LabReportResponse,
  MenuItem,
  MenuSource,
  OrderItemRow,
  OrderNotificationEntry,
  OrderRow,
  OrderStatus,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
} from './types';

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

let initializedInMemory = false;

export async function ensureSeeded(db: DbClient): Promise<void> {
  if (initializedInMemory) return;

  const existing = await db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['seeded_v1']);
  if (existing) {
    initializedInMemory = true;
    return;
  }

  const now = nowIso();
  const defaultSettings: Array<[string, string]> = [
    ['point_name', "Pizz'Orto Point Cesate"],
    ['point_address', 'Via dei Mille 8, Cesate (MI)'],
    ['point_phone', '+39 392 079 7630'],
    ['cutoff_hour', '18'],
    ['sync_source_cesate', 'true'],
    ['sync_source_arese', 'true'],
    ['admin_pin', '2026'],
    ['seeded_v1', 'true'],
  ];

  for (const [k, v] of defaultSettings) {
    await db.run(
      'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      [k, v, now]
    );
  }

  // Default opening hours for Cesate Point (Lunedì chiuso, Martedì-Sabato aperto, Domenica mattina)
  const defaultHours: Array<{
    dow: number;
    open: number;
    om: string;
    cm: string;
    oa: string;
    ca: string;
    slots: string[];
  }> = [
    { dow: 0, open: 1, om: '09:00', cm: '13:00', oa: '', ca: '', slots: ['09:30 - 11:30', '11:30 - 13:00'] },
    { dow: 1, open: 0, om: '', cm: '', oa: '', ca: '', slots: [] }, // Lunedì chiuso di default (modificabile)
    { dow: 2, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
    { dow: 3, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
    { dow: 4, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
    { dow: 5, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:00', slots: ['10:00 - 13:00', '17:00 - 19:30'] },
    { dow: 6, open: 1, om: '09:00', cm: '13:30', oa: '16:30', ca: '20:30', slots: ['10:00 - 13:00', '17:00 - 20:00'] },
  ];

  for (const h of defaultHours) {
    await db.run(
      `INSERT OR IGNORE INTO store_hours
        (day_of_week, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [h.dow, h.open, h.om, h.cm, h.oa, h.ca, JSON.stringify(h.slots)]
    );
  }

  // Exclusive local products of Pizz'Orto Point Cesate (never disabled by pizzorto.it sync)
  const localSpecialBreads = [
    {
      id: 'local__pane-alle-noci',
      name: 'Pane alle Noci (Point Cesate)',
      category: 'Il Nostro Pane Speciale',
      description: 'Pane artigianale cotto a legna arricchito con noci croccanti selezionate (al kg).',
      price: 7.5,
      sort_order: 1,
    },
    {
      id: 'local__pane-ai-semi-di-sesamo',
      name: 'Pane ai Semi di Sesamo (Point Cesate)',
      category: 'Il Nostro Pane Speciale',
      description: 'Pagnotta croccante a lievitazione naturale ricoperta di semi di sesamo tostati (al kg).',
      price: 6.5,
      sort_order: 2,
    },
  ];

  for (const bread of localSpecialBreads) {
    await db.run(
      `INSERT OR IGNORE INTO menu_items
        (id, name, category, description, price, source, source_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'local', NULL, 1, 0, 'local', ?, ?, ?, ?)`,
      [bread.id, bread.name, bread.category, bread.description, bread.price, bread.sort_order, now, now, now]
    );
  }

  // Run initial live sync from https://pizzorto.it/
  try {
    await syncMenuFromPizzorto(db, 'manual');
  } catch (err) {
    console.error('Initial sync warning:', err);
  }

  initializedInMemory = true;
}

export async function getPublicSettings(db: DbClient): Promise<PublicSettings> {
  await ensureSeeded(db);
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    point_name: map.get('point_name') ?? "Pizz'Orto Point Cesate",
    point_address: map.get('point_address') ?? 'Via dei Mille 8, Cesate (MI)',
    point_phone: map.get('point_phone') ?? '+39 392 079 7630',
    cutoff_hour: Number(map.get('cutoff_hour') ?? '18'),
    sync_source_cesate: (map.get('sync_source_cesate') ?? 'true') === 'true',
    sync_source_arese: (map.get('sync_source_arese') ?? 'true') === 'true',
    last_sync_at: map.get('last_sync_at') ?? null,
  };
}

export async function verifyAdminPin(db: DbClient, pin: string): Promise<boolean> {
  await ensureSeeded(db);
  const row = await db.first<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['admin_pin']);
  const expected = row?.value || '2026';
  return pin.trim() === expected.trim();
}

export async function syncMenuFromPizzorto(
  db: DbClient,
  triggerType: 'cron' | 'manual' | 'source_toggle' = 'manual'
): Promise<SyncLogRow> {
  const settingsRows = await db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('sync_source_cesate', 'sync_source_arese')"
  );
  const settingsMap = new Map(settingsRows.map((r) => [r.key, r.value]));
  const cesateEnabled = (settingsMap.get('sync_source_cesate') ?? 'true') === 'true';
  const areseEnabled = (settingsMap.get('sync_source_arese') ?? 'true') === 'true';

  const now = nowIso();
  const added: string[] = [];
  const reactivated: string[] = [];
  const deactivated: string[] = [];
  let unchangedCount = 0;
  const errors: string[] = [];

  const sharedImagesBySlug = await buildSharedImageMap();

  async function processSource(source: 'pizzorto_cesate' | 'pizzorto_arese', enabled: boolean) {
    const existingRows = await db.all<MenuItem>(
      'SELECT * FROM menu_items WHERE source = ?',
      [source]
    );
    const existingById = new Map(existingRows.map((r) => [r.id, r]));

    if (!enabled) {
      // Source disabled from Admin -> mark active items of this source as disabled / not orderable
      for (const item of existingRows) {
        if (item.is_active === 1 && item.manual_override === 0) {
          await db.run(
            `UPDATE menu_items SET is_active = 0, sync_status = 'source_disabled', updated_at = ? WHERE id = ?`,
            [now, item.id]
          );
          deactivated.push(`${item.name} (fonte disattivata)`);
        }
      }
      return;
    }

    let scraped: ScrapedMenuItem[] = [];
    try {
      const res = await fetchPizzortoSource(source, sharedImagesBySlug);
      scraped = res.items;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return;
    }

    const scrapedIds = new Set<string>();

    for (const sItem of scraped) {
      scrapedIds.add(sItem.id);
      const existing = existingById.get(sItem.id);

      if (!existing) {
        await db.run(
          `INSERT INTO menu_items
            (id, name, category, description, price, source, source_url, image_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'active', ?, ?, ?, ?)`,
          [
            sItem.id,
            sItem.name,
            sItem.category,
            sItem.description,
            sItem.price,
            sItem.source,
            sItem.source_url,
            sItem.image_url,
            sItem.sort_order,
            now,
            now,
            now,
          ]
        );
        added.push(sItem.name);
      } else {
        const wasInactiveFromSync =
          existing.is_active === 0 &&
          existing.manual_override === 0 &&
          (existing.sync_status === 'removed_from_source' || existing.sync_status === 'source_disabled');

        const nextActive = existing.manual_override === 1 ? existing.is_active : 1;
        const nextPrice = existing.manual_override === 1 ? existing.price : sItem.price;
        const nextImageUrl = sItem.image_url ?? existing.image_url ?? null;

        await db.run(
          `UPDATE menu_items
           SET name = ?, category = ?, description = ?, price = ?, source_url = ?, image_url = ?,
               is_active = ?, sync_status = 'active', sort_order = ?, last_seen_at = ?, updated_at = ?
           WHERE id = ?`,
          [
            sItem.name,
            sItem.category,
            sItem.description,
            nextPrice,
            sItem.source_url,
            nextImageUrl,
            nextActive,
            sItem.sort_order,
            now,
            now,
            existing.id,
          ]
        );

        if (wasInactiveFromSync) {
          reactivated.push(sItem.name);
        } else {
          unchangedCount += 1;
        }
      }
    }

    // Any existing item from this source NOT found in today's pizzorto.it listino -> deactivate automatically!
    for (const existing of existingRows) {
      if (!scrapedIds.has(existing.id)) {
        if (existing.is_active === 1 || existing.sync_status !== 'removed_from_source') {
          await db.run(
            `UPDATE menu_items
             SET is_active = 0, sync_status = 'removed_from_source', updated_at = ?
             WHERE id = ?`,
            [now, existing.id]
          );
          if (existing.is_active === 1) {
            deactivated.push(`${existing.name} (rimosso da pizzorto.it)`);
          }
        }
      }
    }
  }

  await processSource('pizzorto_cesate', cesateEnabled);
  await processSource('pizzorto_arese', areseEnabled);

  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['last_sync_at', now, now]
  );

  const logId = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const status: 'success' | 'partial' | 'error' =
    errors.length === 0 ? 'success' : errors.length === 2 ? 'error' : 'partial';

  const detailsJson = JSON.stringify({
    added,
    reactivated,
    deactivated,
  });

  const logRow: SyncLogRow = {
    id: logId,
    ran_at: now,
    trigger_type: triggerType,
    cesate_enabled: cesateEnabled ? 1 : 0,
    arese_enabled: areseEnabled ? 1 : 0,
    added_count: added.length,
    reactivated_count: reactivated.length,
    deactivated_count: deactivated.length,
    unchanged_count: unchangedCount,
    details_json: detailsJson,
    status,
    error_message: errors.length > 0 ? errors.join(' | ') : null,
  };

  await db.run(
    `INSERT INTO sync_logs
      (id, ran_at, trigger_type, cesate_enabled, arese_enabled, added_count, reactivated_count, deactivated_count, unchanged_count, details_json, status, error_message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      logRow.id,
      logRow.ran_at,
      logRow.trigger_type,
      logRow.cesate_enabled,
      logRow.arese_enabled,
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

export async function getMenuItems(db: DbClient, includeInactive = true): Promise<MenuItem[]> {
  await ensureSeeded(db);
  if (includeInactive) {
    return db.all<MenuItem>(
      `SELECT * FROM menu_items
       ORDER BY CASE source WHEN 'local' THEN 0 WHEN 'pizzorto_cesate' THEN 1 ELSE 2 END, sort_order ASC, name ASC`
    );
  }
  return db.all<MenuItem>(
    `SELECT * FROM menu_items WHERE is_active = 1
     ORDER BY CASE source WHEN 'local' THEN 0 WHEN 'pizzorto_cesate' THEN 1 ELSE 2 END, sort_order ASC, name ASC`
  );
}

export async function getStoreHours(db: DbClient): Promise<StoreHoursRow[]> {
  await ensureSeeded(db);
  return db.all<StoreHoursRow>('SELECT * FROM store_hours ORDER BY day_of_week ASC');
}

export async function getCalendarOverrides(db: DbClient): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  return db.all<CalendarOverrideRow>('SELECT * FROM calendar_overrides ORDER BY date ASC');
}

export async function getAvailableDates(db: DbClient, daysWindow = 21): Promise<AvailabilityResponse> {
  await ensureSeeded(db);
  const settings = await getPublicSettings(db);
  const cutoffHour = settings.cutoff_hour;
  const rome = getRomeDateTimeParts();
  const isAfterCutoff = rome.hour >= cutoffHour;
  const minOffset = isAfterCutoff ? 2 : 1; // mai oggi per oggi; dopo le 18:00 salta anche domani
  const earliestCandidateDate = addDaysToIsoDate(rome.dateStr, minOffset);

  const hoursList = await getStoreHours(db);
  const hoursByDow = new Map(hoursList.map((h) => [h.day_of_week, h]));

  const overrides = await getCalendarOverrides(db);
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
    rome_date: rome.dateStr,
    rome_time: rome.timeStr,
    rome_hour: rome.hour,
    cutoff_hour: cutoffHour,
    is_after_cutoff: isAfterCutoff,
    earliest_candidate_date: earliestCandidateDate,
    available_dates: availableDates,
  };
}

export async function createOrder(
  db: DbClient,
  input: {
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date: string;
    pickup_slot?: string;
    notes?: string;
    items: Array<{ menu_item_id: string; quantity: number }>;
  }
): Promise<OrderRow> {
  await ensureSeeded(db);

  const customerName = (input.customer_name || '').trim();
  if (customerName.length < 2) {
    throw new Error('Il nome è obbligatorio (almeno 2 caratteri).');
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Seleziona almeno un prodotto prima di confermare.');
  }

  // Server-side enforcement of 18:00 cut-off + Admin calendar opening dates
  const availability = await getAvailableDates(db, 30);
  const validDate = availability.available_dates.find((d) => d.date === input.pickup_date);
  if (!validDate) {
    throw new Error(
      availability.is_after_cutoff
        ? `Ordini per domani chiusi dopo le ${availability.cutoff_hour}:00 o giorno non aperto al ritiro. Scegli una delle date disponibili.`
        : 'La data selezionata non è disponibile per il ritiro.'
    );
  }

  const allMenu = await getMenuItems(db, true);
  const menuById = new Map(allMenu.map((m) => [m.id, m]));

  const resolvedItems: OrderItemRow[] = [];
  let totalAmount = 0;

  for (const reqItem of input.items) {
    const qty = Math.floor(Number(reqItem.quantity));
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const product = menuById.get(reqItem.menu_item_id);
    if (!product) {
      throw new Error(`Prodotto non trovato: ${reqItem.menu_item_id}`);
    }
    if (product.is_active !== 1) {
      throw new Error(`Il prodotto "${product.name}" è attualmente disattivato e non ordinabile.`);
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
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  const orderCode = `PZ-${randomDigits}`;

  const initialNotification: OrderNotificationEntry[] = [];
  if (email || phone) {
    initialNotification.push({
      at: now,
      channel: email ? 'email' : 'sms_ready',
      recipient: email || phone,
      message: `Ordine ${orderCode} registrato per il ${validDate.formatted_date}. Riceverai avviso quando pronto al Point.`,
    });
  } else {
    initialNotification.push({
      at: now,
      channel: 'none',
      recipient: null,
      message: 'Nessun telefono o email inserito: il cliente ritirerà presentando il codice ordine.',
    });
  }

  const pickupSlot = (input.pickup_slot || validDate.pickup_slots[0] || validDate.hours_summary).trim();

  await db.run(
    `INSERT INTO orders
      (id, order_code, customer_id, customer_name, customer_phone, customer_email, is_guest, marketing_opt_in, pickup_date, pickup_slot, notes, total_amount, status, notification_log, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [
      orderId,
      orderCode,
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

  return {
    id: orderId,
    order_code: orderCode,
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
    status: 'pending',
    notification_log: JSON.stringify(initialNotification),
    created_at: now,
    updated_at: now,
    items: resolvedItems,
  };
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
    ? await db.first<CustomerRow & { password_hash?: string }>('SELECT * FROM customers WHERE email = ? AND is_registered = 1', [email])
    : await db.first<CustomerRow & { password_hash?: string }>('SELECT * FROM customers WHERE phone = ? AND is_registered = 1', [phone]);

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

  const orders = await db.all<OrderRow>(
    'SELECT * FROM orders WHERE customer_id = ? OR (customer_email IS NOT NULL AND LOWER(customer_email) = ?) ORDER BY created_at DESC LIMIT 25',
    [row.id, row.email ?? '']
  );

  for (const ord of orders) {
    ord.items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [ord.id]);
  }

  const { password_hash: _ignored, ...safeCustomer } = row;
  return { customer: safeCustomer, orders };
}

export async function lookupOrderByCode(db: DbClient, code: string): Promise<OrderRow | null> {
  await ensureSeeded(db);
  const normalized = code.trim().toUpperCase();
  const order = await db.first<OrderRow>('SELECT * FROM orders WHERE UPPER(order_code) = ?', [normalized]);
  if (!order) return null;
  order.items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
  return order;
}

export async function getLabReport(db: DbClient, pickupDate: string): Promise<LabReportResponse> {
  await ensureSeeded(db);
  const orders = await db.all<OrderRow>(
    'SELECT * FROM orders WHERE pickup_date = ? ORDER BY created_at ASC',
    [pickupDate]
  );

  const items = await db.all<OrderItemRow>(
    `SELECT oi.* FROM order_items oi
     INNER JOIN orders o ON o.id = oi.order_id
     WHERE o.pickup_date = ? AND o.status != 'cancelled'`,
    [pickupDate]
  );

  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of items) {
    const arr = itemsByOrder.get(item.order_id) ?? [];
    arr.push(item);
    itemsByOrder.set(item.order_id, arr);
  }
  for (const ord of orders) {
    ord.items = itemsByOrder.get(ord.id) ?? [];
  }

  const aggMap = new Map<string, AggregatedProductLine & { orderIds: Set<string> }>();
  for (const item of items) {
    const existing = aggMap.get(item.menu_item_id);
    if (!existing) {
      aggMap.set(item.menu_item_id, {
        menu_item_id: item.menu_item_id,
        item_name: item.item_name,
        category: item.category,
        source: item.source,
        total_quantity: item.quantity,
        total_revenue: item.line_total,
        order_count: 1,
        orderIds: new Set([item.order_id]),
      });
    } else {
      existing.total_quantity += item.quantity;
      existing.total_revenue = Math.round((existing.total_revenue + item.line_total) * 100) / 100;
      existing.orderIds.add(item.order_id);
      existing.order_count = existing.orderIds.size;
    }
  }

  const aggregatedItems: AggregatedProductLine[] = Array.from(aggMap.values())
    .map(({ orderIds: _ids, ...rest }) => rest)
    .sort((a, b) => a.category.localeCompare(b.category) || b.total_quantity - a.total_quantity);

  const activeOrders = orders.filter((o) => o.status !== 'cancelled');
  const statusCounts: Record<OrderStatus, number> = {
    pending: 0,
    sent_to_lab: 0,
    ready_for_pickup: 0,
    picked_up: 0,
    cancelled: 0,
  };
  for (const ord of orders) {
    statusCounts[ord.status] = (statusCounts[ord.status] || 0) + 1;
  }

  const totalItems = aggregatedItems.reduce((acc, i) => acc + i.total_quantity, 0);
  const totalRevenue = activeOrders.reduce((acc, o) => acc + o.total_amount, 0);

  const formattedDate = formatItalianDate(pickupDate);
  const linesText =
    aggregatedItems.length > 0
      ? aggregatedItems.map((i) => `- ${i.total_quantity}x ${i.item_name} [${i.category}]`).join('\n')
      : 'Nessun ordine confermato per questa data.';

  return {
    pickup_date: pickupDate,
    total_orders: activeOrders.length,
    total_items: totalItems,
    total_revenue: Math.round(totalRevenue * 100) / 100,
    status_counts: statusCounts,
    aggregated_items: aggregatedItems,
    orders,
    email_preview_subject: `Ordine Aggregato Laboratorio — Point Cesate (${formattedDate})`,
    email_preview_body: `Riepilogo preparazione per Pizz'Orto Point Cesate — Ritiro ${formattedDate}\nTotale ordini clienti: ${activeOrders.length} | Pezzi totali: ${totalItems}\n\nRIEPILOGO QUANTITÀ AGGREGATE:\n${linesText}`,
  };
}

export async function updateOrdersBatchStatus(
  db: DbClient,
  input: { pickup_date: string; status: OrderStatus; order_id?: string }
): Promise<{ updated_count: number; notified_customers: number; no_contact_customers: number }> {
  await ensureSeeded(db);
  const now = nowIso();

  const targetOrders = input.order_id
    ? await db.all<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.order_id])
    : await db.all<OrderRow>("SELECT * FROM orders WHERE pickup_date = ? AND status != 'cancelled'", [input.pickup_date]);

  let updatedCount = 0;
  let notifiedCustomers = 0;
  let noContactCustomers = 0;

  for (const ord of targetOrders) {
    let logs: OrderNotificationEntry[] = [];
    try {
      logs = JSON.parse(ord.notification_log || '[]') as OrderNotificationEntry[];
    } catch {
      logs = [];
    }

    if (input.status === 'ready_for_pickup') {
      if (ord.customer_email || ord.customer_phone) {
        notifiedCustomers += 1;
        logs.push({
          at: now,
          channel: ord.customer_email ? 'email' : 'sms_ready',
          recipient: ord.customer_email || ord.customer_phone,
          message: `Avviso "Ordine ${ord.order_code} pronto al Point Cesate" accodato per ${ord.customer_name}.`,
        });
      } else {
        noContactCustomers += 1;
        logs.push({
          at: now,
          channel: 'none',
          recipient: null,
          message: `Ordine ${ord.order_code} segnato pronto (nessun recapito email/telefono lasciato dal cliente).`,
        });
      }
    }

    await db.run(
      'UPDATE orders SET status = ?, notification_log = ?, updated_at = ? WHERE id = ?',
      [input.status, JSON.stringify(logs), now, ord.id]
    );
    updatedCount += 1;
  }

  return {
    updated_count: updatedCount,
    notified_customers: notifiedCustomers,
    no_contact_customers: noContactCustomers,
  };
}

export async function upsertLocalProduct(
  db: DbClient,
  input: {
    id?: string;
    name: string;
    category: string;
    description: string;
    price: number;
    image_url?: string | null;
    is_active?: boolean;
  }
): Promise<MenuItem> {
  await ensureSeeded(db);
  const now = nowIso();
  const name = input.name.trim();
  if (!name) throw new Error('Nome prodotto obbligatorio.');

  const id = input.id || `local__${slugify(name)}-${Date.now().toString(36).slice(-4)}`;
  const existing = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [id]);
  const isActive = input.is_active === false ? 0 : 1;
  const price = Math.max(0, Math.round(Number(input.price) * 100) / 100);
  const imageUrl = input.image_url?.trim() ? input.image_url.trim() : null;

  if (existing) {
    await db.run(
      `UPDATE menu_items SET name = ?, category = ?, description = ?, price = ?, image_url = COALESCE(?, image_url), is_active = ?, updated_at = ? WHERE id = ?`,
      [name, input.category.trim() || 'Il Nostro Pane Speciale', input.description.trim(), price, imageUrl, isActive, now, id]
    );
  } else {
    await db.run(
      `INSERT INTO menu_items
        (id, name, category, description, price, source, source_url, image_url, is_active, manual_override, sync_status, sort_order, last_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'local', NULL, ?, ?, 0, 'local', 50, ?, ?, ?)`,
      [id, name, input.category.trim() || 'Il Nostro Pane Speciale', input.description.trim(), price, imageUrl, isActive, now, now, now]
    );
  }

  const saved = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [id]);
  if (!saved) throw new Error('Errore nel salvataggio del prodotto.');
  return saved;
}

export async function toggleMenuItemAdmin(
  db: DbClient,
  input: { id: string; is_active: boolean; price?: number }
): Promise<MenuItem> {
  await ensureSeeded(db);
  const existing = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [input.id]);
  if (!existing) throw new Error('Prodotto non trovato.');

  const now = nowIso();
  const nextPrice = typeof input.price === 'number' ? Math.max(0, Math.round(input.price * 100) / 100) : existing.price;

  await db.run(
    `UPDATE menu_items SET is_active = ?, price = ?, manual_override = 1, updated_at = ? WHERE id = ?`,
    [input.is_active ? 1 : 0, nextPrice, now, input.id]
  );

  const updated = await db.first<MenuItem>('SELECT * FROM menu_items WHERE id = ?', [input.id]);
  if (!updated) throw new Error('Errore aggiornamento prodotto.');
  return updated;
}

export async function updateStoreHours(db: DbClient, hours: StoreHoursRow[]): Promise<StoreHoursRow[]> {
  await ensureSeeded(db);
  for (const row of hours) {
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
  return getStoreHours(db);
}

export async function upsertCalendarOverride(
  db: DbClient,
  input: {
    date: string;
    is_open: boolean;
    open_morning?: string;
    close_morning?: string;
    open_afternoon?: string;
    close_afternoon?: string;
    pickup_slots?: string[];
    note?: string;
  }
): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  const now = nowIso();
  await db.run(
    `INSERT OR REPLACE INTO calendar_overrides
      (date, is_open, open_morning, close_morning, open_afternoon, close_afternoon, pickup_slots, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
  return getCalendarOverrides(db);
}

export async function deleteCalendarOverride(db: DbClient, date: string): Promise<CalendarOverrideRow[]> {
  await ensureSeeded(db);
  await db.run('DELETE FROM calendar_overrides WHERE date = ?', [date]);
  return getCalendarOverrides(db);
}

export async function updateSyncSources(
  db: DbClient,
  input: { sync_source_cesate: boolean; sync_source_arese: boolean; run_sync_now?: boolean }
): Promise<{ settings: PublicSettings; sync_log?: SyncLogRow }> {
  await ensureSeeded(db);
  const now = nowIso();
  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['sync_source_cesate', input.sync_source_cesate ? 'true' : 'false', now]
  );
  await db.run(
    'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
    ['sync_source_arese', input.sync_source_arese ? 'true' : 'false', now]
  );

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

export async function getCustomersAdmin(db: DbClient): Promise<CustomerRow[]> {
  await ensureSeeded(db);
  return db.all<CustomerRow>(
    'SELECT id, name, phone, email, marketing_opt_in, is_registered, created_at, updated_at FROM customers ORDER BY created_at DESC LIMIT 200'
  );
}
