import type { DbClient } from './db-adapter';
import {
  calculateBottegaSellingPrice,
  createDropSyncOrder,
  DEFAULT_DROPSYNC_BASE_URL,
  getDropSyncCategories,
  getDropSyncConfig,
  getDropSyncProducts,
  getDropSyncSuppliers,
  listDropSyncOrders,
  normalizeDropSyncTimestampToIso,
  sanitizeOptionalUrl,
  type DropSyncCategoryItem,
  type DropSyncEnv,
  type DropSyncOrderResponse,
  type DropSyncProduct,
} from './dropsync-client';
import type { NotificationEnv } from './notification-providers';
import { sendRealEmail, sendRealSmsOrWhatsapp } from './notification-providers';
import {
  AppError,
  hasDisallowedControlChars,
  sanitizeCsvCell,
} from './security';
import type {
  AdminSessionUser,
  BottegaBatchLineSummary,
  BottegaFulfillmentMethod,
  BottegaLogisticsOverview,
  BottegaLogisticsStatus,
  BottegaMinStockAlert,
  BottegaPointRequestRow,
  BottegaSettings,
  BottegaStockMovementRow,
  BottegaSupplierRow,
  BottegaSyncLogRow,
  BottegaVariantRow,
  BottegaWarehouseStockRow,
  LocationId,
  LocationRow,
  MenuItem,
  OrderItemRow,
  OrderNotificationEntry,
  OrderRow,
  OrderStatus,
} from './types';

export const BOTTEGA_CHANNEL = 'bottega_dropship' as const;
const LOCATION_LIST: LocationId[] = ['cesate', 'garbagnate', 'arese'];

function isValidLoc(v: string | null | undefined): v is LocationId {
  return v === 'cesate' || v === 'garbagnate' || v === 'arese';
}

function nowIso(): string {
  return new Date().toISOString();
}

function slugifyStr(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/**
 * Restituisce componenti data/ora correnti in Europe/Rome inclusa settimana ISO (YYYY-Wxx).
 */
export function getRomeFullParts(referenceDate: Date = new Date()): {
  dateStr: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dow: number; // 0=Dom, 1=Lun..6=Sab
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
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  const rawHour = Number(get('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get('minute'));
  const dateStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { dateStr, year, month, day, hour, minute, dow };
}

function getIsoWeekForUtcDate(utcDate: Date): { weekYear: number; weekNum: number; label: string } {
  const d = new Date(Date.UTC(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const weekYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(weekYear, 0, 1));
  const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return {
    weekYear,
    weekNum,
    label: `${weekYear}-W${String(weekNum).padStart(2, '0')}`,
  };
}

/**
 * Calcola il lotto settimanale Bottega (es. "2026-W47") rispetto al cut-off Europe/Rome
 * (default: Lunedì cutoff_dow=1 alle 13:00). Prima del cut-off entra nel lotto corrente;
 * dal momento esatto del cut-off slitta al lotto della settimana successiva.
 */
export function getBottegaBatchSchedule(
  cutoffDow = 1,
  cutoffTime = '13:00',
  referenceDate: Date = new Date()
): {
  batch_week: string;
  cutoff_date: string;
  cutoff_time: string;
  cutoff_label: string;
  is_past_this_week_cutoff: boolean;
} {
  const rome = getRomeFullParts(referenceDate);
  const [cutHourRaw, cutMinRaw] = (cutoffTime || '13:00').split(':').map((n) => Number(n));
  const cutHour = Number.isFinite(cutHourRaw) ? cutHourRaw : 13;
  const cutMin = Number.isFinite(cutMinRaw) ? cutMinRaw : 0;

  // Distanza giorni dentro la settimana ISO (Lun=1 .. Dom=7)
  const romeIsoDow = rome.dow === 0 ? 7 : rome.dow;
  const targetIsoDow = cutoffDow === 0 ? 7 : cutoffDow;

  const isPastThisWeekCutoff =
    romeIsoDow > targetIsoDow ||
    (romeIsoDow === targetIsoDow &&
      (rome.hour > cutHour || (rome.hour === cutHour && rome.minute >= cutMin)));

  // Data calendario del giorno di cut-off target (questa settimana o la prossima)
  const deltaDays = isPastThisWeekCutoff
    ? 7 - romeIsoDow + targetIsoDow
    : targetIsoDow - romeIsoDow;

  const cutoffUtc = new Date(Date.UTC(rome.year, rome.month - 1, rome.day + deltaDays));
  const weekInfo = getIsoWeekForUtcDate(cutoffUtc);
  const dd = String(cutoffUtc.getUTCDate()).padStart(2, '0');
  const mm = String(cutoffUtc.getUTCMonth() + 1).padStart(2, '0');
  const cutoffDateStr = `${cutoffUtc.getUTCFullYear()}-${mm}-${dd}`;
  const formattedTime = `${String(cutHour).padStart(2, '0')}:${String(cutMin).padStart(2, '0')}`;

  const DOW_NAMES = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
  const dowName = DOW_NAMES[cutoffUtc.getUTCDay()] || 'Lunedì';

  return {
    batch_week: weekInfo.label,
    cutoff_date: cutoffDateStr,
    cutoff_time: formattedTime,
    cutoff_label: `${dowName} ${dd}/${mm} entro le ${formattedTime}`,
    is_past_this_week_cutoff: isPastThisWeekCutoff,
  };
}

export async function getBottegaSettings(
  db: DbClient,
  dropSyncEnv?: DropSyncEnv
): Promise<BottegaSettings> {
  const rows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM settings
     WHERE key IN ('ds_markup_pct', 'ds_delivery_fee', 'ds_free_delivery_threshold', 'ds_cutoff_dow', 'ds_cutoff_time', 'ds_last_sync_at')`
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const markupPct = Number(map.get('ds_markup_pct') ?? '50');
  const deliveryFee = Number(map.get('ds_delivery_fee') ?? '5.00');
  const freeThreshold = Number(map.get('ds_free_delivery_threshold') ?? '50.00');
  const cutoffDow = Number(map.get('ds_cutoff_dow') ?? '1');
  const cutoffTime = map.get('ds_cutoff_time') || '13:00';
  const lastSync = map.get('ds_last_sync_at') || null;
  const schedule = getBottegaBatchSchedule(cutoffDow, cutoffTime);
  const dsConfig = getDropSyncConfig(dropSyncEnv);

  return {
    markup_pct: Number.isFinite(markupPct) ? markupPct : 50,
    delivery_fee: Number.isFinite(deliveryFee) ? deliveryFee : 5,
    free_delivery_threshold: Number.isFinite(freeThreshold) ? freeThreshold : 50,
    cutoff_dow: Number.isInteger(cutoffDow) ? cutoffDow : 1,
    cutoff_time: cutoffTime,
    last_sync_at: lastSync && lastSync.trim() ? lastSync : null,
    next_batch_week: schedule.batch_week,
    cutoff_label: schedule.cutoff_label,
    dropsync_configured: dsConfig.configured,
  };
}

function getSupplierEnabledLocations(sup?: BottegaSupplierRow | null): LocationId[] {
  if (!sup) return [...LOCATION_LIST];
  const out: LocationId[] = [];
  if (sup.enabled_cesate === undefined || Number(sup.enabled_cesate) === 1) out.push('cesate');
  if (sup.enabled_garbagnate === undefined || Number(sup.enabled_garbagnate) === 1) out.push('garbagnate');
  if (sup.enabled_arese === undefined || Number(sup.enabled_arese) === 1) out.push('arese');
  return out;
}

export async function getBottegaMenuItems(
  db: DbClient,
  options?: { publicOnly?: boolean }
): Promise<MenuItem[]> {
  const publicOnly = options?.publicOnly !== false;
  const [items, variants, stocks, suppliers] = await Promise.all([
    db.all<MenuItem>(
      `SELECT * FROM menu_items
       WHERE COALESCE(channel, 'point_forno') = ?
       ORDER BY sort_order ASC, name ASC`,
      [BOTTEGA_CHANNEL]
    ),
    db.all<BottegaVariantRow>(
      `SELECT * FROM ds_variants ORDER BY sort_order ASC, title ASC`
    ),
    db.all<{
      warehouse_id: LocationId;
      menu_item_id: string;
      variant_id: string;
      quantity: number;
      reserved_quantity: number;
    }>('SELECT warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity FROM ds_warehouse_stock'),
    db.all<BottegaSupplierRow>('SELECT * FROM ds_suppliers'),
  ]);

  const supplierLocMap = new Map<string, LocationId[]>();
  for (const sup of suppliers) {
    supplierLocMap.set(sup.id, getSupplierEnabledLocations(sup));
  }

  const stockMap = new Map<string, Record<LocationId, number>>();
  for (const s of stocks) {
    if (!isValidLoc(s.warehouse_id)) continue;
    const key = `${s.menu_item_id}::${s.variant_id || ''}`;
    const existing = stockMap.get(key) ?? { cesate: 0, garbagnate: 0, arese: 0 };
    existing[s.warehouse_id] = Math.max(0, Number(s.quantity || 0) - Number(s.reserved_quantity || 0));
    stockMap.set(key, existing);
  }

  const variantsByItem = new Map<string, BottegaVariantRow[]>();
  for (const v of variants) {
    if (publicOnly && (v.is_active !== 1 || v.supplier_price === null || v.price <= 0)) {
      continue;
    }
    const vStock = stockMap.get(`${v.menu_item_id}::${v.external_variant_id}`) ?? {
      cesate: 0,
      garbagnate: 0,
      arese: 0,
    };
    const arr = variantsByItem.get(v.menu_item_id) ?? [];
    arr.push({
      ...v,
      supplier_price: publicOnly ? null : v.supplier_price,
      manual_price: publicOnly ? null : v.manual_price,
      min_stock: Number(v.min_stock ?? 0),
      stock_by_warehouse: vStock,
    });
    variantsByItem.set(v.menu_item_id, arr);
  }

  const result: MenuItem[] = [];
  for (const item of items) {
    // I prodotti DropSync restano sempre 1 a 1 senza aggregazione varianti
    const itemVariants = item.source === 'dropsync' ? [] : variantsByItem.get(item.id) ?? [];
    let itemStock = stockMap.get(`${item.id}::`) ?? { cesate: 0, garbagnate: 0, arese: 0 };
    if (itemVariants.length > 0) {
      // Somma disponibile totale su tutte le varianti per mostrare se c'è almeno 1 pezzo pronto in sede
      itemStock = { cesate: 0, garbagnate: 0, arese: 0 };
      for (const v of itemVariants) {
        for (const loc of LOCATION_LIST) {
          itemStock[loc] += v.stock_by_warehouse?.[loc] ?? 0;
        }
      }
    }

    const enabledLocations =
      item.supplier_id && supplierLocMap.has(item.supplier_id)
        ? supplierLocMap.get(item.supplier_id)!
        : [...LOCATION_LIST];

    const totalLocalStock = itemStock.cesate + itemStock.garbagnate + itemStock.arese;
    const supplierStopped =
      item.supplier_availability === 'out_of_stock' ||
      item.supplier_availability === 'removed_from_source' ||
      item.sync_status === 'removed_from_source';

    if (publicOnly) {
      if (item.is_active !== 1) continue;
      if (Number(item.is_orderable ?? 1) === 0) continue;
      if (item.missing_price === 1) continue;
      if (item.source !== 'dropsync' && item.has_variants === 1 && itemVariants.length === 0) continue;
      if (enabledLocations.length === 0) continue;
      if (supplierStopped && totalLocalStock <= 0) continue;
    }

    result.push({
      ...item,
      has_variants: item.source === 'dropsync' ? 0 : item.has_variants,
      supplier_price: publicOnly ? null : item.supplier_price,
      price_net: publicOnly ? null : item.price_net ?? null,
      markup_pct: publicOnly ? null : item.markup_pct,
      official_price: publicOnly ? null : item.official_price,
      min_stock: Number(item.min_stock ?? 0),
      is_orderable: Number(item.is_orderable ?? 1),
      is_new: Number(item.is_new ?? 0),
      enabled_locations: enabledLocations,
      channel: BOTTEGA_CHANNEL,
      variants: itemVariants,
      stock_by_warehouse: itemStock,
    });
  }

  return result;
}

export function sanitizeBottegaCatalogForViewer(
  items: MenuItem[],
  actor?: AdminSessionUser | null
): MenuItem[] {
  if (actor?.role === 'super_admin') {
    return items;
  }
  return items.map((item) => ({
    ...item,
    supplier_price: null,
    price_net: null,
    markup_pct: null,
    official_price: null,
    variants: item.variants?.map((v) => ({
      ...v,
      supplier_price: null,
      manual_price: null,
    })),
  }));
}

interface NormalizedImportProduct {
  external_id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_domain: string;
  product_url: string | null;
  sku: string | null;
  title: string;
  category: string;
  description: string;
  supplier_price: number | null;
  availability: string;
  image_url: string | null;
  updated_at: string;
  brand?: string | null;
  ean_gtin?: string | null;
  unit_measure?: string | null;
  pack_quantity?: number | null;
  format?: string | null;
  category_slug?: string | null;
  region?: string | null;
  is_new?: boolean;
  short_description?: string | null;
  long_description?: string | null;
  price_net?: number | null;
  vat_rate?: number | null;
  images?: string[] | null;
  attributes?: Record<string, string | number | boolean | null> | null;
  is_orderable?: boolean;
  variants: Array<{
    external_variant_id: string;
    sku: string | null;
    title: string;
    options: Record<string, string>;
    supplier_price: number | null;
    availability: string;
    supplier_stock_qty: number | null;
    image_url: string | null;
  }>;
}

async function upsertNormalizedBottegaCatalog(
  db: DbClient,
  products: NormalizedImportProduct[],
  sources: Array<{
    id: string;
    name: string;
    domain: string;
    base_url: string;
    strategy: string;
    is_active: number;
    product_count?: number;
    last_synced_at?: string | null;
    last_etag?: string | null;
  }>,
  options: {
    triggerType: 'cron' | 'manual' | 'manual_import';
    reconcileSourceIds?: string[];
    baseUrl?: string;
    cursor?: string | null;
    etag?: string | null;
    categories?: DropSyncCategoryItem[];
  }
): Promise<BottegaSyncLogRow> {
  const now = nowIso();
  const baseUrl = options.baseUrl || DEFAULT_DROPSYNC_BASE_URL;
  const globalSettings = await getBottegaSettings(db);

  // 0. Upsert master categories from DropSync (`GET /api/v1/categories`)
  if (options.categories && options.categories.length > 0) {
    for (const cat of options.categories) {
      if (!cat?.id || !cat?.name) continue;
      await db.run(
        `INSERT INTO ds_categories (id, slug, name, parent_id, full_path, sort_order, is_active, products_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           slug = excluded.slug,
           name = excluded.name,
           parent_id = excluded.parent_id,
           full_path = excluded.full_path,
           sort_order = excluded.sort_order,
           is_active = excluded.is_active,
           products_count = excluded.products_count,
           updated_at = excluded.updated_at`,
        [
          cat.id,
          (cat.slug || slugifyStr(cat.name)).trim(),
          cat.name.trim(),
          cat.parent_id ?? null,
          cat.full_path ?? null,
          Number(cat.sort_order ?? 0),
          cat.is_active === false ? 0 : 1,
          Number(cat.products_count ?? 0),
          now,
        ]
      );
    }
  }

  // 1. Upsert suppliers (ogni nuovo fornitore entra automaticamente con default +50%, Lunedì 13:00, Garbagnate)
  const existingSuppliers = await db.all<BottegaSupplierRow>('SELECT * FROM ds_suppliers');
  const supplierMap = new Map(existingSuppliers.map((s) => [s.id, s]));

  for (const src of sources) {
    const existingSup = supplierMap.get(src.id);
    if (!existingSup) {
      await db.run(
        `INSERT INTO ds_suppliers
          (id, name, domain, base_url, strategy, product_count, is_active, default_markup_pct, enabled_cesate, enabled_garbagnate, enabled_arese, delivery_hub, cutoff_dow, cutoff_time, last_synced_at, last_cursor, last_etag, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 'garbagnate', ?, ?, ?, ?, ?, ?)`,
        [
          src.id,
          src.name,
          src.domain,
          src.base_url,
          src.strategy || 'dropsync_api',
          Number(src.product_count ?? 0),
          src.is_active,
          globalSettings.markup_pct || 50,
          globalSettings.cutoff_dow || 1,
          globalSettings.cutoff_time || '13:00',
          now,
          options.cursor ?? null,
          src.last_etag ?? null,
          now,
        ]
      );
      supplierMap.set(src.id, {
        id: src.id,
        name: src.name,
        domain: src.domain,
        base_url: src.base_url,
        strategy: src.strategy || 'dropsync_api',
        product_count: Number(src.product_count ?? 0),
        is_active: src.is_active,
        default_markup_pct: globalSettings.markup_pct || 50,
        enabled_cesate: 1,
        enabled_garbagnate: 1,
        enabled_arese: 1,
        delivery_hub: 'garbagnate',
        cutoff_dow: globalSettings.cutoff_dow || 1,
        cutoff_time: globalSettings.cutoff_time || '13:00',
        last_synced_at: now,
        last_cursor: options.cursor ?? null,
        last_etag: src.last_etag ?? null,
        updated_at: now,
      });
    } else {
      // Non sovrascrivere is_active, default_markup_pct e flag Point impostati localmente dal Super Admin
      await db.run(
        `UPDATE ds_suppliers
         SET name = ?, domain = ?, base_url = ?, strategy = ?,
             product_count = CASE WHEN ? > 0 THEN ? ELSE product_count END,
             last_synced_at = ?, last_etag = COALESCE(?, last_etag), updated_at = ?
         WHERE id = ?`,
        [
          src.name,
          src.domain,
          src.base_url,
          src.strategy || existingSup.strategy,
          Number(src.product_count ?? 0),
          Number(src.product_count ?? 0),
          now,
          src.last_etag ?? null,
          now,
          src.id,
        ]
      );
    }
  }

  // 2. Existing Bottega items (chiave univoca prodotto = sku, fallback external_id)
  const existingItems = await db.all<MenuItem>(
    "SELECT * FROM menu_items WHERE COALESCE(channel, 'point_forno') = ?",
    [BOTTEGA_CHANNEL]
  );
  const existingByExternalId = new Map<string, MenuItem>();
  const existingBySku = new Map<string, MenuItem>();
  for (const it of existingItems) {
    if (it.external_id) existingByExternalId.set(it.external_id, it);
    if (it.supplier_sku) existingBySku.set(it.supplier_sku, it);
  }

  let addedCount = 0;
  let updatedCount = 0;
  let deactivatedCount = 0;
  let missingPriceCount = 0;
  const seenExternalIdsBySource = new Map<string, Set<string>>();
  const writeOps: Array<() => Promise<unknown>> = [];

  for (let idx = 0; idx < products.length; idx += 1) {
    const p = products[idx];
    if (!p.external_id || !p.title || hasDisallowedControlChars(p.title)) {
      throw new AppError(`Articolo DropSync non valido all'indice ${idx}.`, 400);
    }
    if (p.supplier_price !== null && (!Number.isFinite(p.supplier_price) || p.supplier_price < 0 || p.supplier_price > 50000)) {
      throw new AppError(`Prezzo fornitore non valido (${p.supplier_price}) su "${p.title}".`, 400);
    }

    const supCfg = supplierMap.get(p.supplier_id);
    if (options.triggerType !== 'manual_import' && supCfg && supCfg.is_active === 0) {
      continue;
    }
    const markupPct = supCfg?.default_markup_pct ?? globalSettings.markup_pct ?? 50;
    const safeImage = sanitizeOptionalUrl(p.image_url, baseUrl);
    const safeProductUrl = sanitizeOptionalUrl(p.product_url, baseUrl);

    const prefixedImages: string[] = [];
    if (safeImage) prefixedImages.push(safeImage);
    if (Array.isArray(p.images)) {
      for (const rawImgEntry of p.images) {
        if (typeof rawImgEntry !== 'string') continue;
        const safeGalleryUrl = sanitizeOptionalUrl(rawImgEntry, baseUrl);
        if (safeGalleryUrl && !prefixedImages.includes(safeGalleryUrl)) {
          prefixedImages.push(safeGalleryUrl);
        }
      }
    }
    const imagesJson = JSON.stringify(prefixedImages);
    const attributesJson = p.attributes ? JSON.stringify(p.attributes) : '{}';

    if (!seenExternalIdsBySource.has(p.supplier_id)) {
      seenExternalIdsBySource.set(p.supplier_id, new Set());
    }
    seenExternalIdsBySource.get(p.supplier_id)!.add(p.external_id);

    // Upsert primario per `sku`, fallback su `external_id`
    const existing =
      (p.sku ? existingBySku.get(p.sku) : undefined) ||
      existingByExternalId.get(p.external_id);
    const menuItemId = existing?.id || `ds__${slugifyStr(p.sku || p.external_id)}`;

    // I prodotti DropSync restano strictly 1 a 1 (nessuna aggregazione varianti/formati)
    const hasVariants = 0;

    // Product pricing calculation (manual_price preservato al sync!)
    const itemPricingMode = existing?.pricing_mode === 'manual' ? 'manual' : 'markup_pct';
    let finalPrice = 0;
    let missingPrice = 0;

    if (itemPricingMode === 'manual' && existing) {
      finalPrice = existing.price;
      missingPrice = p.supplier_price === null && existing.price <= 0 ? 1 : 0;
    } else if (p.supplier_price !== null) {
      finalPrice = calculateBottegaSellingPrice(p.supplier_price, markupPct);
    } else {
      missingPrice = 1;
    }

    if (missingPrice === 1) missingPriceCount += 1;

    const isOrderableFlag = p.is_orderable === false ? 0 : 1;

    // Se `is_orderable === false` oppure manca prezzo valido -> disabilita l'acquisto su PizzOrto (is_active = 0);
    // se ha manual_override dall'admin (disattivato manualmente), rispettiamo is_active = 0.
    const nextIsActive =
      isOrderableFlag === 0 || missingPrice === 1
        ? 0
        : existing && existing.manual_override === 1 && existing.is_active === 0
        ? 0
        : 1;

    const cSlug = slugifyStr(`${p.title}-${p.sku || p.external_id}`);
    const sourceCol = options.triggerType === 'manual_import' ? 'manual_bottega' : 'dropsync';
    const nextBrand = p.brand ? p.brand.trim().slice(0, 120) : null;
    const nextEan = p.ean_gtin ? p.ean_gtin.trim().slice(0, 64) : null;
    const nextUnit = p.unit_measure ? p.unit_measure.trim().slice(0, 40) : null;
    const nextPackQty =
      typeof p.pack_quantity === 'number' && Number.isFinite(p.pack_quantity)
        ? p.pack_quantity
        : null;
    const nextFormat = p.format ? p.format.trim().slice(0, 120) : null;
    const nextCatSlug = p.category_slug ? p.category_slug.trim().slice(0, 120) : null;
    const nextRegion = p.region ? p.region.trim().slice(0, 80) : null;
    const nextIsNew = p.is_new ? 1 : 0;
    const nextShortDesc = p.short_description ? p.short_description.trim().slice(0, 600) : null;
    const nextLongDesc = p.long_description ? p.long_description.trim().slice(0, 4000) : null;
    const nextPriceNet =
      typeof p.price_net === 'number' && Number.isFinite(p.price_net) ? p.price_net : null;
    const nextVatRate =
      typeof p.vat_rate === 'number' && Number.isFinite(p.vat_rate) ? p.vat_rate : null;
    const nextAvail =
      isOrderableFlag === 0 ? 'out_of_stock' : p.availability || 'in_stock';

    if (!existing) {
      addedCount += 1;
      writeOps.push(() =>
        db.run(
          `INSERT INTO menu_items
            (id, name, category, description, price, official_price, canonical_slug, source, source_url, source_presence, owner_location_id, is_active, manual_override, sync_status, image_url, sort_order, last_seen_at, created_at, updated_at,
             channel, external_id, supplier_id, supplier_name, supplier_sku, supplier_price, pricing_mode, markup_pct, supplier_availability, has_variants, missing_price, dropsync_updated_at,
             brand, ean_gtin, unit_measure, pack_quantity, format, category_slug, region, is_new, short_description, long_description, price_net, vat_rate, images_json, attributes_json, is_orderable)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '["cesate","garbagnate","arese"]', NULL, ?, 0, 'active', ?, ?, ?, ?, ?,
                   ?, ?, ?, ?, ?, ?, 'markup_pct', ?, ?, 0, ?, ?,
                   ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            menuItemId,
            p.title.slice(0, 160),
            p.category.slice(0, 80) || 'Bottega Tipica',
            p.description.slice(0, 1200),
            finalPrice,
            finalPrice,
            cSlug,
            sourceCol,
            safeProductUrl,
            nextIsActive,
            safeImage,
            100 + idx,
            now,
            now,
            now,
            BOTTEGA_CHANNEL,
            p.external_id,
            p.supplier_id,
            p.supplier_name,
            p.sku,
            p.supplier_price,
            markupPct,
            nextAvail,
            missingPrice,
            p.updated_at || now,
            nextBrand,
            nextEan,
            nextUnit,
            nextPackQty,
            nextFormat,
            nextCatSlug,
            nextRegion,
            nextIsNew,
            nextShortDesc,
            nextLongDesc,
            nextPriceNet,
            nextVatRate,
            imagesJson,
            attributesJson,
            isOrderableFlag,
          ]
        )
      );
    } else {
      const nextName = p.title.slice(0, 160);
      const nextCat = p.category.slice(0, 80) || 'Bottega Tipica';
      const nextDesc = p.description.slice(0, 1200);
      const nextUpdatedAt = p.updated_at || now;
      const effectivePrice =
        existing.pricing_mode === 'manual' ? existing.price : finalPrice;
      const effectiveImg = safeImage || existing.image_url || null;
      const unchanged =
        existing.external_id === p.external_id &&
        existing.name === nextName &&
        existing.category === nextCat &&
        existing.description === nextDesc &&
        existing.price === effectivePrice &&
        existing.is_active === nextIsActive &&
        Number(existing.is_orderable ?? 1) === isOrderableFlag &&
        existing.sync_status === 'active' &&
        existing.supplier_id === p.supplier_id &&
        existing.supplier_name === p.supplier_name &&
        (existing.supplier_sku ?? null) === (p.sku ?? null) &&
        (existing.supplier_price ?? null) === (p.supplier_price ?? null) &&
        (existing.price_net ?? null) === nextPriceNet &&
        (existing.vat_rate ?? null) === nextVatRate &&
        Number(existing.markup_pct ?? 50) === Number(markupPct) &&
        (existing.supplier_availability ?? 'in_stock') === nextAvail &&
        Number(existing.has_variants ?? 0) === hasVariants &&
        Number(existing.missing_price ?? 0) === missingPrice &&
        (existing.image_url ?? null) === effectiveImg &&
        (existing.images_json ?? '[]') === imagesJson &&
        (existing.brand ?? null) === nextBrand &&
        (existing.ean_gtin ?? null) === nextEan &&
        (existing.unit_measure ?? null) === nextUnit &&
        (existing.pack_quantity ?? null) === nextPackQty &&
        (existing.format ?? null) === nextFormat &&
        (existing.category_slug ?? null) === nextCatSlug &&
        (existing.region ?? null) === nextRegion &&
        Number(existing.is_new ?? 0) === nextIsNew &&
        (existing.short_description ?? null) === nextShortDesc &&
        (existing.long_description ?? null) === nextLongDesc &&
        (existing.attributes_json ?? '{}') === attributesJson &&
        (existing.dropsync_updated_at ?? null) === nextUpdatedAt;

      if (!unchanged) {
        updatedCount += 1;
        if (existing.is_active === 1 && nextIsActive === 0) {
          deactivatedCount += 1;
        }
        const hadLegacyVariants = Number(existing.has_variants ?? 0) === 1;
        writeOps.push(async () => {
          if (hadLegacyVariants) {
            await db.run('DELETE FROM ds_variants WHERE menu_item_id = ?', [existing.id]);
          }
          await db.run(
            `UPDATE menu_items
             SET external_id = ?,
                 name = ?, category = ?, description = ?,
                 price = CASE WHEN COALESCE(pricing_mode, 'markup_pct') = 'manual' THEN price ELSE ? END,
                 official_price = CASE WHEN COALESCE(pricing_mode, 'markup_pct') = 'manual' THEN official_price ELSE ? END,
                 source_url = COALESCE(?, source_url),
                 image_url = COALESCE(?, image_url),
                 is_active = ?,
                 sync_status = 'active',
                 supplier_id = ?,
                 supplier_name = ?,
                 supplier_sku = ?,
                 supplier_price = ?,
                 markup_pct = ?,
                 supplier_availability = ?,
                 has_variants = 0,
                 missing_price = ?,
                 dropsync_updated_at = ?,
                 brand = ?,
                 ean_gtin = ?,
                 unit_measure = ?,
                 pack_quantity = ?,
                 format = ?,
                 category_slug = ?,
                 region = ?,
                 is_new = ?,
                 short_description = ?,
                 long_description = ?,
                 price_net = ?,
                 vat_rate = ?,
                 images_json = ?,
                 attributes_json = ?,
                 is_orderable = ?,
                 last_seen_at = ?,
                 updated_at = ?
             WHERE id = ?`,
            [
              p.external_id,
              nextName,
              nextCat,
              nextDesc,
              finalPrice,
              finalPrice,
              safeProductUrl,
              safeImage,
              nextIsActive,
              p.supplier_id,
              p.supplier_name,
              p.sku,
              p.supplier_price,
              markupPct,
              nextAvail,
              missingPrice,
              nextUpdatedAt,
              nextBrand,
              nextEan,
              nextUnit,
              nextPackQty,
              nextFormat,
              nextCatSlug,
              nextRegion,
              nextIsNew,
              nextShortDesc,
              nextLongDesc,
              nextPriceNet,
              nextVatRate,
              imagesJson,
              attributesJson,
              isOrderableFlag,
              now,
              now,
              existing.id,
            ]
          );
        });
      }
    }
  }

  // 3. Riconciliazione rimozioni se eseguita scansione completa
  if (options.reconcileSourceIds && options.reconcileSourceIds.length > 0) {
    const reconcileSet = new Set(options.reconcileSourceIds);
    for (const existing of existingItems) {
      if (!existing.external_id || !existing.supplier_id || !reconcileSet.has(existing.supplier_id)) {
        continue;
      }
      const seenForSource = seenExternalIdsBySource.get(existing.supplier_id);
      if (!seenForSource || !seenForSource.has(existing.external_id)) {
        if (existing.supplier_availability !== 'removed_from_source' || existing.sync_status !== 'removed_from_source') {
          deactivatedCount += 1;
          writeOps.push(() =>
            db.run(
              `UPDATE menu_items
               SET sync_status = 'removed_from_source', supplier_availability = 'removed_from_source', updated_at = ?
               WHERE id = ?`,
              [now, existing.id]
            )
          );
        }
      }
    }
  }

  for (let i = 0; i < writeOps.length; i += 15) {
    await Promise.all(writeOps.slice(i, i + 15).map((fn) => fn()));
  }

  await db.run(
    `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`,
    ['ds_last_sync_at', now, now]
  );
  if (options.cursor) {
    await db.run(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`,
      ['ds_last_cursor', options.cursor, now]
    );
  }
  if (options.etag) {
    await db.run(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`,
      ['ds_last_etag', options.etag, now]
    );
  }

  const logRow: BottegaSyncLogRow = {
    id: `dssync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ran_at: now,
    trigger_type: options.triggerType,
    sources_count: sources.length,
    added_count: addedCount,
    updated_count: updatedCount,
    deactivated_count: deactivatedCount,
    missing_price_count: missingPriceCount,
    status: 'success',
    error_message: null,
    details_json: JSON.stringify({
      reconciled_sources: options.reconcileSourceIds || [],
      cursor: options.cursor || null,
    }),
  };

  await db.run(
    `INSERT INTO ds_sync_logs
      (id, ran_at, trigger_type, sources_count, added_count, updated_count, deactivated_count, missing_price_count, status, error_message, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      logRow.id,
      logRow.ran_at,
      logRow.trigger_type,
      logRow.sources_count,
      logRow.added_count,
      logRow.updated_count,
      logRow.deactivated_count,
      logRow.missing_price_count,
      logRow.status,
      logRow.error_message,
      logRow.details_json,
    ]
  );

  return logRow;
}

function formatDropSyncCategory(raw: string | null | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Bottega Tipica';
  const parts = trimmed.split('/').map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : trimmed;
}

function formatDropSyncDescription(
  longDesc: string | null | undefined,
  shortDesc: string | null | undefined,
  format: string | null | undefined,
  region: string | null | undefined
): string {
  const clean = (val: string | null | undefined) =>
    (val || '')
      .trim()
      .replace(/^Descrizione(?=[^\s:])/i, '')
      .trim();
  const base = clean(longDesc) || clean(shortDesc) || '';
  const extras: string[] = [];
  if (format && format.trim() && !base.toLowerCase().includes(format.trim().toLowerCase())) {
    extras.push(`Formato: ${format.trim()}`);
  }
  if (region && region.trim() && !base.toLowerCase().includes(region.trim().toLowerCase())) {
    extras.push(`Origine: ${region.trim()}`);
  }
  if (extras.length === 0) return base;
  return base ? `${base} (${extras.join(' · ')})` : extras.join(' · ');
}

export async function syncBottegaFromDropSync(
  db: DbClient,
  env: DropSyncEnv,
  options?: {
    triggerType?: 'cron' | 'manual';
    fullReconcile?: boolean;
  }
): Promise<BottegaSyncLogRow> {
  const triggerType = options?.triggerType || 'manual';
  const cfg = getDropSyncConfig(env);
  const now = nowIso();

  try {
    // 1. Recupera categorie master e fornitori abilitati per il tenant PizzOrto
    const [remoteCategories, remoteSuppliersRaw] = await Promise.all([
      getDropSyncCategories(env).catch(() => [] as DropSyncCategoryItem[]),
      getDropSyncSuppliers(env),
    ]);
    const remoteSuppliers = remoteSuppliersRaw.filter((s) => Boolean(s && s.id));
    const supplierById = new Map(remoteSuppliers.map((s) => [s.id, s]));

    const settingsRows = await db.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('ds_last_cursor')"
    );
    const lastCursorRaw = settingsRows.find((r) => r.key === 'ds_last_cursor')?.value || '';
    const lastCursor = lastCursorRaw.trim()
      ? normalizeDropSyncTimestampToIso(lastCursorRaw)
      : '';

    const forceFull = options?.fullReconcile === true || !lastCursor;

    // 2. Recupero paginato prodotti (`GET /api/v1/products?page=1&limit=200[&updated_since=...]`)
    // Nota: NON filtriamo mai per `is_orderable=true` così intercettiamo subito gli articoli passati a false.
    const allNormalized: NormalizedImportProduct[] = [];
    const limit = 200;
    let page = 1;
    let totalFetched = 0;
    let maxCursor = lastCursor || '';

    while (true) {
      const pageData = await getDropSyncProducts(env, {
        page,
        limit,
        updated_since: !forceFull && lastCursor ? lastCursor : null,
      });
      const total = Number(pageData.total ?? 0);
      const items: DropSyncProduct[] = pageData.items || [];

      for (const item of items) {
        if (!item || (!item.sku && !item.id) || !item.title) continue;
        const supMeta = supplierById.get(item.supplier_id);
        const rawImg = item.primary_image || item.images?.[0] || null;
        const updatedIso = normalizeDropSyncTimestampToIso(item.updated_at, now);

        if (!maxCursor || updatedIso > maxCursor) {
          maxCursor = updatedIso;
        }

        const supName = (
          supMeta?.trade_name ||
          supMeta?.business_name ||
          item.supplier_name ||
          item.brand ||
          'Fornitore DropSync'
        ).trim();
        const supDomain =
          [supMeta?.sku_prefix, supMeta?.region || item.region].filter(Boolean).join(' · ') ||
          supMeta?.code ||
          item.supplier_code ||
          '';

        const priceGross =
          typeof item.price_gross === 'number' && Number.isFinite(item.price_gross)
            ? item.price_gross
            : null;
        const priceNet =
          typeof item.price_net === 'number' && Number.isFinite(item.price_net)
            ? item.price_net
            : null;
        const vatRate =
          typeof item.vat_rate === 'number' && Number.isFinite(item.vat_rate)
            ? item.vat_rate
            : null;
        const isOrderable = item.is_orderable !== false;
        const availability = !isOrderable
          ? 'out_of_stock'
          : (item.availability_status || 'in_stock').trim() || 'in_stock';

        allNormalized.push({
          external_id: (item.sku || item.id).trim(),
          supplier_id: item.supplier_id || 'sup_unknown',
          supplier_name: supName,
          supplier_domain: supDomain,
          product_url: null,
          sku: item.sku ? item.sku.trim() : null,
          title: item.title.trim(),
          category: formatDropSyncCategory(item.category),
          description: formatDropSyncDescription(
            item.long_description,
            item.short_description,
            item.format,
            item.region
          ),
          supplier_price: priceGross,
          price_net: priceNet,
          vat_rate: vatRate,
          availability,
          is_orderable: isOrderable,
          image_url: rawImg,
          images: Array.isArray(item.images) ? item.images : rawImg ? [rawImg] : [],
          brand: item.brand ?? null,
          ean_gtin: item.ean_gtin ?? null,
          unit_measure: item.unit_measure ?? null,
          pack_quantity: item.pack_quantity ?? null,
          format: item.format ?? null,
          category_slug: item.category_slug ?? null,
          region: item.region ?? null,
          is_new: Boolean(item.is_new),
          short_description: item.short_description ?? null,
          long_description: item.long_description ?? null,
          attributes: item.attributes ?? null,
          updated_at: updatedIso,
          variants: [],
        });
      }

      totalFetched += items.length;
      if (items.length === 0 || items.length < limit || (total > 0 && totalFetched >= total)) {
        break;
      }
      page += 1;
      if (page > 100) break;
    }

    const existingSupRows = await db.all<BottegaSupplierRow>('SELECT * FROM ds_suppliers');
    const existingSupMap = new Map(existingSupRows.map((s) => [s.id, s]));
    const activeReconcileIds = forceFull
      ? remoteSuppliers
          .filter((s) => existingSupMap.get(s.id)?.is_active !== 0)
          .map((s) => s.id)
      : undefined;

    const mappedSources = remoteSuppliers.map((s) => {
      const domainLabel =
        [s.sku_prefix, s.region].filter(Boolean).join(' · ') || s.code || 'dropsync';
      return {
        id: s.id,
        name: (s.trade_name || s.business_name || s.code || 'Fornitore DropSync').trim(),
        domain: domainLabel,
        base_url: s.code || '',
        strategy: 'dropsync_api',
        is_active: 1,
        product_count: Number(s.products_count ?? 0),
        last_synced_at: s.last_synced_at ? normalizeDropSyncTimestampToIso(s.last_synced_at, now) : null,
      };
    });

    const nextCursor = maxCursor || now;

    return upsertNormalizedBottegaCatalog(db, allNormalized, mappedSources, {
      triggerType,
      reconcileSourceIds: activeReconcileIds,
      baseUrl: cfg.baseUrl,
      cursor: nextCursor,
      categories: remoteCategories,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const logRow: BottegaSyncLogRow = {
      id: `dssync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ran_at: now,
      trigger_type: triggerType,
      sources_count: 0,
      added_count: 0,
      updated_count: 0,
      deactivated_count: 0,
      missing_price_count: 0,
      status: 'error',
      error_message: errMsg.slice(0, 500),
      details_json: '{}',
    };
    await db.run(
      `INSERT INTO ds_sync_logs (id, ran_at, trigger_type, sources_count, added_count, updated_count, deactivated_count, missing_price_count, status, error_message, details_json)
       VALUES (?, ?, ?, 0, 0, 0, 0, 0, 'error', ?, '{}')`,
      [logRow.id, logRow.ran_at, logRow.trigger_type, logRow.error_message]
    ).catch(() => {});

    if (err instanceof AppError) throw err;
    throw new AppError(`Errore sincronizzazione DropSync: ${errMsg}`, 502);
  }
}

export async function importBottegaManualFallback(
  db: DbClient,
  actor: AdminSessionUser,
  input: {
    format: 'json' | 'csv';
    payload: unknown;
    supplier_name?: string;
  }
): Promise<BottegaSyncLogRow> {
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può importare listini Bottega.',
      403
    );
  }

  const defaultSupName = (input.supplier_name || '').trim() || 'Bottega DropSync';
  const defaultSupId = `manual_${slugifyStr(defaultSupName)}`;
  const now = nowIso();
  const normalized: NormalizedImportProduct[] = [];

  if (input.format === 'csv') {
    const csvText = typeof input.payload === 'string' ? input.payload : '';
    if (!csvText.trim()) {
      throw new AppError('Contenuto CSV vuoto.', 400);
    }
    if (csvText.length > 2_000_000) {
      throw new AppError('File CSV troppo grande (massimo 2 MB).', 413);
    }
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      throw new AppError('Il CSV deve contenere intestazione e almeno una riga.', 400);
    }

    const splitCsvLine = (line: string): string[] => {
      const sep = line.includes(';') && !line.includes(',') ? ';' : ',';
      const cells: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === sep && !inQuotes) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    };

    const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
    const idxOf = (...names: string[]) => headers.findIndex((h) => names.includes(h));

    const colId = idxOf('id', 'external_id', 'sku');
    const colTitle = idxOf('title', 'name', 'nome', 'prodotto');
    const colCat = idxOf('category', 'categoria');
    const colPrice = idxOf('supplier_price', 'price', 'prezzo', 'prezzo_fornitore');
    const colAvail = idxOf('availability', 'disponibilita');
    const colImg = idxOf('image_url', 'image', 'immagine');
    const colDesc = idxOf('description', 'descrizione');
    const colSup = idxOf('supplier_name', 'fornitore');

    if (colTitle === -1 || colPrice === -1) {
      throw new AppError('Intestazioni CSV richieste: title/nome e supplier_price/prezzo.', 400);
    }

    for (let r = 1; r < lines.length; r += 1) {
      const cells = splitCsvLine(lines[r]);
      const title = (cells[colTitle] || '').trim();
      if (!title) continue;
      const rawPriceStr = (cells[colPrice] || '').replace('€', '').replace(',', '.').trim();
      const supPrice = rawPriceStr === '' ? null : Number(rawPriceStr);
      if (supPrice !== null && (!Number.isFinite(supPrice) || supPrice < 0)) {
        throw new AppError(`Prezzo non valido alla riga CSV ${r + 1}: "${rawPriceStr}".`, 400);
      }
      const supName = (colSup >= 0 && cells[colSup]) || defaultSupName;
      const supId = `manual_${slugifyStr(supName)}`;
      const extId =
        (colId >= 0 && cells[colId]) || `${supId}__${slugifyStr(title)}`;

      normalized.push({
        external_id: extId,
        supplier_id: supId,
        supplier_name: supName,
        supplier_domain: '',
        product_url: null,
        sku: colId >= 0 ? cells[colId] || null : null,
        title,
        category: (colCat >= 0 && cells[colCat]) || 'Bottega Tipica',
        description: (colDesc >= 0 && cells[colDesc]) || '',
        supplier_price: supPrice,
        availability: (colAvail >= 0 && cells[colAvail]) || 'in_stock',
        image_url: colImg >= 0 ? cells[colImg] || null : null,
        updated_at: now,
        variants: [],
      });
    }
  } else {
    let rawArray: unknown[] = [];
    if (typeof input.payload === 'string') {
      if (input.payload.length > 2_000_000) {
        throw new AppError('Payload JSON troppo grande (massimo 2 MB).', 413);
      }
      try {
        const parsed = JSON.parse(input.payload) as { items?: unknown[] } | unknown[];
        rawArray = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      } catch {
        throw new AppError('JSON non valido.', 400);
      }
    } else if (Array.isArray(input.payload)) {
      rawArray = input.payload;
    } else if (
      input.payload &&
      typeof input.payload === 'object' &&
      Array.isArray((input.payload as { items?: unknown[] }).items)
    ) {
      rawArray = (input.payload as { items: unknown[] }).items;
    }

    if (rawArray.length === 0) {
      throw new AppError('Nessun articolo trovato nel JSON fornito.', 400);
    }

    for (const raw of rawArray) {
      if (!raw || typeof raw !== 'object') {
        throw new AppError('Elemento JSON articolo non valido.', 400);
      }
      const obj = raw as Record<string, unknown>;
      // Supporta sia formato legacy annidato (core) sia nuovo formato piatto DropSync v1 / semplice
      if (obj.core && typeof obj.core === 'object') {
        const core = obj.core as Record<string, unknown>;
        const source = (obj.source && typeof obj.source === 'object' ? obj.source : {}) as Record<string, unknown>;
        const descriptions = (obj.descriptions && typeof obj.descriptions === 'object' ? obj.descriptions : {}) as Record<string, unknown>;
        const pricing = (obj.pricing && typeof obj.pricing === 'object' ? obj.pricing : {}) as Record<string, unknown>;
        const media = Array.isArray(obj.media) ? (obj.media as Array<Record<string, unknown>>) : [];
        const primaryMedia = media.find((m) => Boolean(m?.is_primary)) || media[0];
        const primaryImg =
          (typeof primaryMedia?.webp_url === 'string' && primaryMedia.webp_url) ||
          (typeof primaryMedia?.original_url === 'string' && primaryMedia.original_url) ||
          null;
        const supName = String(core.brand || source.domain || defaultSupName);
        const supId = String(source.id || `manual_${slugifyStr(supName)}`);
        const title = String(core.title || '').trim();
        if (!title) throw new AppError('Campo core.title mancante su un articolo JSON.', 400);
        const cats = Array.isArray(core.categories) ? core.categories : [];
        const rawVariants = Array.isArray(obj.variants) ? (obj.variants as Array<Record<string, unknown>>) : [];
        normalized.push({
          external_id: String(obj.id || `${supId}__${slugifyStr(title)}`),
          supplier_id: supId,
          supplier_name: supName,
          supplier_domain: String(source.domain || ''),
          product_url: typeof source.product_url === 'string' ? source.product_url : null,
          sku: typeof core.sku === 'string' ? core.sku : null,
          title,
          category: String(cats[0] || 'Bottega Tipica'),
          description: String(
            descriptions.ai_enriched_text ||
              descriptions.short_description ||
              descriptions.clean_text ||
              ''
          ),
          supplier_price:
            pricing.price === null || pricing.price === undefined ? null : Number(pricing.price),
          availability: String(core.availability || 'in_stock'),
          image_url: primaryImg,
          updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : now,
          variants: rawVariants.map((v, vi) => ({
            external_variant_id: String(v.variant_id || v.id || `var_${vi + 1}`),
            sku: typeof v.sku === 'string' ? v.sku : null,
            title: String(v.title || `Variante ${vi + 1}`),
            options: (v.options as Record<string, string>) || {},
            supplier_price: v.price === null || v.price === undefined ? null : Number(v.price),
            availability: String(v.availability || core.availability || 'in_stock'),
            supplier_stock_qty: typeof v.stock_quantity === 'number' ? v.stock_quantity : null,
            image_url: typeof v.image_webp_url === 'string' ? v.image_webp_url : null,
          })),
        });
      } else {
        const title = String(obj.title || obj.name || '').trim();
        if (!title) throw new AppError('Campo title/name mancante su un articolo JSON.', 400);
        const rawPrice = obj.price_gross ?? obj.supplier_price ?? obj.price ?? obj.price_net;
        const supPrice =
          rawPrice === null || rawPrice === undefined || rawPrice === ''
            ? null
            : Number(rawPrice);
        if (supPrice !== null && (!Number.isFinite(supPrice) || supPrice < 0)) {
          throw new AppError(`Prezzo non valido su "${title}".`, 400);
        }
        const supName = String(obj.supplier_name || obj.brand || defaultSupName).trim();
        const supId = String(obj.supplier_id || `manual_${slugifyStr(supName)}`);
        const extId = String(obj.id || obj.external_id || `${supId}__${slugifyStr(title)}`);
        const rawVariants = Array.isArray(obj.variants) ? obj.variants : [];
        const isOrderable = obj.is_orderable === false ? false : true;
        const availability = !isOrderable
          ? 'out_of_stock'
          : String(obj.availability_status || obj.availability || 'in_stock');
        const imgRaw =
          (typeof obj.primary_image === 'string' && obj.primary_image) ||
          (typeof obj.image_url === 'string' && obj.image_url) ||
          null;
        normalized.push({
          external_id: extId,
          supplier_id: supId,
          supplier_name: supName,
          supplier_domain: String(obj.domain || ''),
          product_url: typeof obj.product_url === 'string' ? obj.product_url : null,
          sku: typeof obj.sku === 'string' ? obj.sku : null,
          title,
          category: String(obj.category || 'Bottega Tipica'),
          description: String(obj.description || ''),
          supplier_price: supPrice,
          availability,
          image_url: imgRaw,
          updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : now,
          variants: rawVariants.map((rv: unknown, vi: number) => {
            const v = rv as Record<string, unknown>;
            const vp = v.price_gross ?? v.supplier_price ?? v.price;
            return {
              external_variant_id: String(v.variant_id || v.id || `var_${vi + 1}`),
              sku: typeof v.sku === 'string' ? v.sku : null,
              title: String(v.title || `Variante ${vi + 1}`),
              options: (v.options as Record<string, string>) || {},
              supplier_price: vp === null || vp === undefined || vp === '' ? null : Number(vp),
              availability: String(v.availability || 'in_stock'),
              supplier_stock_qty: typeof v.stock_quantity === 'number' ? v.stock_quantity : null,
              image_url: typeof v.image_url === 'string' ? v.image_url : null,
            };
          }),
        });
      }
    }
  }

  const distinctSourcesMap = new Map<string, { id: string; name: string; domain: string; base_url: string; strategy: string; is_active: number }>();
  for (const item of normalized) {
    if (!distinctSourcesMap.has(item.supplier_id)) {
      distinctSourcesMap.set(item.supplier_id, {
        id: item.supplier_id || defaultSupId,
        name: item.supplier_name || defaultSupName,
        domain: item.supplier_domain || '',
        base_url: '',
        strategy: 'manual_import',
        is_active: 1,
      });
    }
  }

  return upsertNormalizedBottegaCatalog(
    db,
    normalized,
    Array.from(distinctSourcesMap.values()),
    { triggerType: 'manual_import' }
  );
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
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: il listino unico Bottega Tipica è gestito esclusivamente dal Super Admin.',
      403
    );
  }

  const item = await db.first<MenuItem>(
    "SELECT * FROM menu_items WHERE id = ? AND COALESCE(channel, 'point_forno') = ?",
    [input.menu_item_id, BOTTEGA_CHANNEL]
  );
  if (!item) {
    throw new AppError('Articolo Bottega non trovato.', 404);
  }

  const now = nowIso();
  const settings = await getBottegaSettings(db);
  const sup = item.supplier_id
    ? await db.first<BottegaSupplierRow>('SELECT * FROM ds_suppliers WHERE id = ?', [item.supplier_id])
    : null;
  const markupPct = sup?.default_markup_pct ?? settings.markup_pct ?? 50;

  if (input.variant_id) {
    const variant = await db.first<BottegaVariantRow>(
      'SELECT * FROM ds_variants WHERE menu_item_id = ? AND external_variant_id = ?',
      [item.id, input.variant_id]
    );
    if (!variant) throw new AppError('Variante non trovata.', 404);

    if (input.pricing_mode === 'manual') {
      const parsed = Number(input.manual_price);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10000) {
        throw new AppError('Inserisci un prezzo manuale valido (> 0 €).', 400);
      }
      const rounded = Math.round(parsed * 100) / 100;
      await db.run(
        `UPDATE ds_variants SET pricing_mode = 'manual', manual_price = ?, price = ?, is_active = 1, updated_at = ? WHERE id = ?`,
        [rounded, rounded, now, variant.id]
      );
    } else if (input.pricing_mode === 'markup_pct') {
      if (variant.supplier_price === null || variant.supplier_price === undefined) {
        throw new AppError('Impossibile riallineare: prezzo fornitore mancante su DropSync.', 400);
      }
      const autoPrice = calculateBottegaSellingPrice(variant.supplier_price, markupPct);
      await db.run(
        `UPDATE ds_variants SET pricing_mode = 'markup_pct', manual_price = NULL, price = ?, updated_at = ? WHERE id = ?`,
        [autoPrice, now, variant.id]
      );
    }

    if (typeof input.is_active === 'boolean') {
      await db.run('UPDATE ds_variants SET is_active = ?, updated_at = ? WHERE id = ?', [
        input.is_active ? 1 : 0,
        now,
        variant.id,
      ]);
    }

    const activeVariants = await db.all<BottegaVariantRow>(
      'SELECT * FROM ds_variants WHERE menu_item_id = ? AND is_active = 1 AND price > 0',
      [item.id]
    );
    const minPrice =
      activeVariants.length > 0 ? Math.min(...activeVariants.map((v) => v.price)) : item.price;
    await db.run(
      `UPDATE menu_items SET price = ?, official_price = ?, missing_price = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      [
        minPrice,
        minPrice,
        activeVariants.length > 0 ? 0 : 1,
        activeVariants.length > 0 ? 1 : 0,
        now,
        item.id,
      ]
    );
  } else {
    if (input.pricing_mode === 'manual') {
      const parsed = Number(input.manual_price);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10000) {
        throw new AppError('Inserisci un prezzo manuale valido (> 0 €).', 400);
      }
      const rounded = Math.round(parsed * 100) / 100;
      if (
        item.source === 'dropsync' &&
        item.supplier_price !== null &&
        item.supplier_price !== undefined &&
        rounded < item.supplier_price
      ) {
        throw new AppError(
          `Il prezzo di vendita (${rounded.toFixed(2)} €) non può essere inferiore al costo DropSync (${Number(item.supplier_price).toFixed(2)} €).`,
          400
        );
      }
      await db.run(
        `UPDATE menu_items
         SET pricing_mode = 'manual', price = ?, official_price = ?, missing_price = 0, is_active = COALESCE(?, 1), manual_override = 1, updated_at = ?
         WHERE id = ?`,
        [rounded, rounded, typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : null, now, item.id]
      );
    } else if (input.pricing_mode === 'markup_pct') {
      if (item.supplier_price === null || item.supplier_price === undefined) {
        throw new AppError('Impossibile riallineare al +50%: prezzo fornitore mancante su DropSync.', 400);
      }
      const autoPrice = calculateBottegaSellingPrice(item.supplier_price, markupPct);
      await db.run(
        `UPDATE menu_items
         SET pricing_mode = 'markup_pct', price = ?, official_price = ?, missing_price = 0, manual_override = 0, updated_at = ?
         WHERE id = ?`,
        [autoPrice, autoPrice, now, item.id]
      );
    }

    if (typeof input.is_active === 'boolean') {
      await db.run(
        `UPDATE menu_items SET is_active = ?, manual_override = 1, updated_at = ? WHERE id = ?`,
        [input.is_active ? 1 : 0, now, item.id]
      );
    }
  }

  const all = await getBottegaMenuItems(db, { publicOnly: false });
  const updated = all.find((x) => x.id === item.id);
  if (!updated) throw new AppError('Articolo non trovato.', 404);
  return updated;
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
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può modificare costi consegna e parametri globali Bottega.',
      403
    );
  }
  const now = nowIso();
  const updates: Array<[string, string]> = [];

  if (input.delivery_fee !== undefined) {
    const fee = Number(input.delivery_fee);
    if (!Number.isFinite(fee) || fee < 0 || fee > 200) {
      throw new AppError('Tariffa consegna non valida (0–200 €).', 400);
    }
    updates.push(['ds_delivery_fee', fee.toFixed(2)]);
  }

  if (input.free_delivery_threshold !== undefined) {
    const thr = Number(input.free_delivery_threshold);
    if (!Number.isFinite(thr) || thr < 0 || thr > 5000) {
      throw new AppError('Soglia spedizione gratuita non valida (0–5000 €).', 400);
    }
    updates.push(['ds_free_delivery_threshold', thr.toFixed(2)]);
  }

  if (input.cutoff_dow !== undefined) {
    const dow = Number(input.cutoff_dow);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      throw new AppError('Giorno cut-off non valido (0–6).', 400);
    }
    updates.push(['ds_cutoff_dow', String(dow)]);
  }

  if (input.cutoff_time !== undefined) {
    const t = String(input.cutoff_time || '').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      throw new AppError('Orario cut-off non valido (atteso HH:MM).', 400);
    }
    updates.push(['ds_cutoff_time', t]);
  }

  if (input.markup_pct !== undefined) {
    const mk = Number(input.markup_pct);
    if (!Number.isFinite(mk) || mk < 0 || mk > 500) {
      throw new AppError('Ricarico % non valido (0–500%).', 400);
    }
    updates.push(['ds_markup_pct', String(mk)]);
  }

  if (updates.length > 0) {
    await db.run(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ${updates
        .map(() => '(?, ?, ?)')
        .join(', ')}`,
      updates.flatMap(([k, v]) => [k, v, now])
    );
  }

  return getBottegaSettings(db);
}

async function getUnreservedStockForKey(
  db: DbClient,
  warehouseId: LocationId,
  menuItemId: string,
  variantId: string
): Promise<{ quantity: number; reserved_quantity: number; available: number }> {
  const row = await db.first<{ quantity: number; reserved_quantity: number }>(
    'SELECT quantity, reserved_quantity FROM ds_warehouse_stock WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ?',
    [warehouseId, menuItemId, variantId]
  );
  const qty = Number(row?.quantity ?? 0);
  const res = Number(row?.reserved_quantity ?? 0);
  return {
    quantity: qty,
    reserved_quantity: res,
    available: Math.max(0, qty - res),
  };
}

async function recordStockMovement(
  db: DbClient,
  entry: {
    warehouse_id: LocationId;
    menu_item_id: string;
    variant_id: string;
    movement_type: string;
    quantity_delta: number;
    batch_week?: string | null;
    reference_id?: string | null;
    actor_id?: string | null;
    note?: string;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO ds_stock_movements
      (id, warehouse_id, menu_item_id, variant_id, movement_type, quantity_delta, batch_week, reference_id, actor_id, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `dsm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      entry.warehouse_id,
      entry.menu_item_id,
      entry.variant_id || '',
      entry.movement_type,
      entry.quantity_delta,
      entry.batch_week || null,
      entry.reference_id || null,
      entry.actor_id || null,
      (entry.note || '').slice(0, 300),
      nowIso(),
    ]
  );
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
  if (actor.role !== 'super_admin' && actor.role !== 'manager' && actor.role !== 'warehouse') {
    throw new AppError('Permesso negato.', 403);
  }
  if (!isValidLoc(input.warehouse_id)) {
    throw new AppError('Magazzino non valido.', 400);
  }
  if (actor.role === 'warehouse' && input.warehouse_id !== 'garbagnate') {
    throw new AppError(
      'Permesso negato: il ruolo Magazzino Hub può rettificare solo la giacenza di Garbagnate.',
      403
    );
  }
  if (actor.role === 'manager' && actor.location_id && actor.location_id !== input.warehouse_id) {
    throw new AppError('Permesso negato: puoi movimentare solo il magazzino della tua sede.', 403);
  }
  const delta = Number(input.quantity_delta);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 5000) {
    throw new AppError('Quantità movimento non valida.', 400);
  }
  const varId = (input.variant_id || '').trim();
  const current = await getUnreservedStockForKey(db, input.warehouse_id, input.menu_item_id, varId);
  const nextQty = current.quantity + delta;
  if (nextQty < current.reserved_quantity || nextQty < 0) {
    throw new AppError(
      `Operazione negata: giacenza insufficiente su ${input.warehouse_id} (attuale: ${current.quantity}, impegnata: ${current.reserved_quantity}).`,
      400
    );
  }

  const now = nowIso();
  await db.run(
    `INSERT INTO ds_warehouse_stock (warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(warehouse_id, menu_item_id, variant_id) DO UPDATE SET
       quantity = quantity + ?, updated_at = ?`,
    [input.warehouse_id, input.menu_item_id, varId, delta, now, delta, now]
  );

  await recordStockMovement(db, {
    warehouse_id: input.warehouse_id,
    menu_item_id: input.menu_item_id,
    variant_id: varId,
    movement_type: input.movement_type || (delta > 0 ? 'load_from_supplier' : 'manual_adjust'),
    quantity_delta: delta,
    batch_week: input.batch_week || null,
    actor_id: actor.id,
    note: input.note || '',
  });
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
  const canTransfer =
    actor.role === 'super_admin' ||
    actor.role === 'warehouse' ||
    (actor.role === 'manager' && actor.location_id === 'garbagnate');
  if (!canTransfer) {
    throw new AppError(
      'Permesso negato: i trasferimenti tra hub sono riservati a Super Admin, Magazzino Hub o Manager Garbagnate.',
      403
    );
  }
  if (!isValidLoc(input.from_warehouse_id) || !isValidLoc(input.to_warehouse_id)) {
    throw new AppError('Magazzino origine o destinazione non valido.', 400);
  }
  if (actor.role === 'warehouse' && input.from_warehouse_id !== 'garbagnate') {
    throw new AppError(
      'Permesso negato: il ruolo Magazzino Hub può smistare stock solo in partenza da Garbagnate.',
      403
    );
  }
  if (input.from_warehouse_id === input.to_warehouse_id) {
    throw new AppError('Origine e destinazione devono essere diverse.', 400);
  }
  const qty = Number(input.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
    throw new AppError('Quantità trasferimento non valida.', 400);
  }
  const varId = (input.variant_id || '').trim();
  const srcStock = await getUnreservedStockForKey(db, input.from_warehouse_id, input.menu_item_id, varId);
  if (srcStock.available < qty) {
    throw new AppError(
      `Stock disponibile insufficiente su ${input.from_warehouse_id} (disponibile: ${srcStock.available}, richiesto: ${qty}).`,
      400
    );
  }

  const now = nowIso();
  const dec = await db.run(
    `UPDATE ds_warehouse_stock
     SET quantity = quantity - ?, updated_at = ?
     WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ? AND (quantity - reserved_quantity) >= ?`,
    [qty, now, input.from_warehouse_id, input.menu_item_id, varId, qty]
  );
  if (dec.changes === 0) {
    throw new AppError('Stock insufficiente per completare il trasferimento.', 400);
  }

  await db.run(
    `INSERT INTO ds_warehouse_stock (warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(warehouse_id, menu_item_id, variant_id) DO UPDATE SET
       quantity = quantity + ?, updated_at = ?`,
    [input.to_warehouse_id, input.menu_item_id, varId, qty, now, qty, now]
  );

  await Promise.all([
    recordStockMovement(db, {
      warehouse_id: input.from_warehouse_id,
      menu_item_id: input.menu_item_id,
      variant_id: varId,
      movement_type: 'transfer_out',
      quantity_delta: -qty,
      batch_week: input.batch_week || null,
      actor_id: actor.id,
      note: input.note || `Trasferimento verso ${input.to_warehouse_id}`,
    }),
    recordStockMovement(db, {
      warehouse_id: input.to_warehouse_id,
      menu_item_id: input.menu_item_id,
      variant_id: varId,
      movement_type: 'transfer_in',
      quantity_delta: qty,
      batch_week: input.batch_week || null,
      actor_id: actor.id,
      note: input.note || `Trasferimento da ${input.from_warehouse_id}`,
    }),
  ]);
}

export async function createBottegaOrder(
  db: DbClient,
  input: {
    fulfillment_method?: BottegaFulfillmentMethod;
    delivery_address?: string;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    notes?: string;
    items: Array<{ menu_item_id: string; variant_id?: string | null; quantity: number }>;
  },
  customerIdResolved: string | null,
  isRegisteredCustomer: boolean,
  locations: LocationRow[],
  referenceDate?: Date
): Promise<{
  order: OrderRow;
  initialNotifications: OrderNotificationEntry[];
}> {
  const method: BottegaFulfillmentMethod =
    input.fulfillment_method === 'pickup_cesate' ||
    input.fulfillment_method === 'pickup_garbagnate' ||
    input.fulfillment_method === 'pickup_arese' ||
    input.fulfillment_method === 'home_delivery'
      ? input.fulfillment_method
      : 'pickup_cesate';

  const targetHub: LocationId =
    method === 'pickup_cesate'
      ? 'cesate'
      : method === 'pickup_arese'
      ? 'arese'
      : 'garbagnate'; // pickup_garbagnate & home_delivery partono da Garbagnate

  const location = locations.find((l) => l.id === targetHub) || locations[0];
  const deliveryAddress = (input.delivery_address || '').trim();
  if (method === 'home_delivery') {
    if (
      deliveryAddress.length < 8 ||
      deliveryAddress.length > 300 ||
      hasDisallowedControlChars(deliveryAddress)
    ) {
      throw new AppError(
        'Inserisci l’indirizzo completo di consegna (Via, Civico, CAP e Città, 8–300 caratteri).',
        400
      );
    }
  }

  const bottegaItems = await getBottegaMenuItems(db, { publicOnly: true });
  const itemById = new Map(bottegaItems.map((m) => [m.id, m]));
  const settings = await getBottegaSettings(db);
  const schedule = getBottegaBatchSchedule(
    settings.cutoff_dow,
    settings.cutoff_time,
    referenceDate || new Date()
  );
  const rome = getRomeFullParts(referenceDate || new Date());

  const resolvedLines: OrderItemRow[] = [];
  let subtotalAmount = 0;

  for (const reqItem of input.items) {
    const qty = Number(reqItem.quantity);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1 || qty > 200) {
      throw new AppError('Quantità prodotto non valida (1–200).', 400);
    }
    const product = itemById.get(reqItem.menu_item_id.trim());
    if (!product || product.is_active !== 1 || Number(product.is_orderable ?? 1) === 0 || product.missing_price === 1) {
      throw new AppError(
        product ? `"${product.name}" non è attualmente ordinabile.` : 'Prodotto Bottega non disponibile o privo di prezzo.',
        400
      );
    }
    const allowedLocations = product.enabled_locations ?? LOCATION_LIST;
    if (allowedLocations.length === 0) {
      throw new AppError(`"${product.name}" non è abilitato in nessuna sede.`, 400);
    }
    if (
      (method === 'pickup_cesate' || method === 'pickup_garbagnate' || method === 'pickup_arese') &&
      !allowedLocations.includes(targetHub)
    ) {
      throw new AppError(
        `"${product.name}" non è abilitato per il ritiro presso ${location.short_name}.`,
        400
      );
    }

    const reqVarId = (reqItem.variant_id || '').trim();
    let unitPrice = product.price;
    let variantLabel: string | null = null;
    let supplierAvail = product.supplier_availability || 'in_stock';
    let stockKeyVarId = '';

    if (product.variants && product.variants.length > 0) {
      const selectedVar =
        (reqVarId
          ? product.variants.find((v) => v.external_variant_id === reqVarId || v.id === reqVarId)
          : product.variants[0]) || null;
      if (!selectedVar || selectedVar.is_active !== 1 || selectedVar.price <= 0) {
        throw new AppError(`Formato non valido o non disponibile per "${product.name}".`, 400);
      }
      unitPrice = selectedVar.price;
      variantLabel = selectedVar.title;
      supplierAvail = selectedVar.availability || supplierAvail;
      stockKeyVarId = selectedVar.external_variant_id;
    }

    const stockInfo = await getUnreservedStockForKey(db, targetHub, product.id, stockKeyVarId);
    const supplierStopped =
      supplierAvail === 'out_of_stock' ||
      supplierAvail === 'removed_from_source' ||
      product.sync_status === 'removed_from_source';

    if (supplierStopped && qty > stockInfo.available) {
      throw new AppError(
        stockInfo.available > 0
          ? `Per "${product.name}"${variantLabel ? ` (${variantLabel})` : ''} restano solo ${stockInfo.available} pz in pronta consegna presso ${location.short_name}.`
          : `"${product.name}" non è attualmente ordinabile presso il fornitore né disponibile a magazzino.`,
        400
      );
    }

    const localQty = Math.min(qty, stockInfo.available);
    const batchQty = qty - localQty;

    if (localQty > 0) {
      const lineTotal = Math.round(unitPrice * localQty * 100) / 100;
      subtotalAmount = Math.round((subtotalAmount + lineTotal) * 100) / 100;
      resolvedLines.push({
        id: `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        order_id: '',
        menu_item_id: product.id,
        item_name: variantLabel ? `${product.name} (${variantLabel})` : product.name,
        category: product.category,
        source: product.source,
        quantity: localQty,
        unit_price: unitPrice,
        line_total: lineTotal,
        variant_id: stockKeyVarId || null,
        variant_label: variantLabel,
        fulfillment_type: 'local_stock',
        batch_week: null,
        logistics_status: 'received_at_point',
      });
    }

    if (batchQty > 0) {
      const lineTotal = Math.round(unitPrice * batchQty * 100) / 100;
      subtotalAmount = Math.round((subtotalAmount + lineTotal) * 100) / 100;
      resolvedLines.push({
        id: `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        order_id: '',
        menu_item_id: product.id,
        item_name: variantLabel ? `${product.name} (${variantLabel})` : product.name,
        category: product.category,
        source: product.source,
        quantity: batchQty,
        unit_price: unitPrice,
        line_total: lineTotal,
        variant_id: stockKeyVarId || null,
        variant_label: variantLabel,
        fulfillment_type: 'weekly_batch',
        batch_week: schedule.batch_week,
        logistics_status: 'pending',
      });
    }
  }

  if (resolvedLines.length === 0) {
    throw new AppError('Carrello Bottega vuoto.', 400);
  }

  // Server-side delivery fee: < threshold => fee (5 €), >= threshold (50 € tondi inclusi) => 0 €
  const deliveryFee =
    method === 'home_delivery' && subtotalAmount < settings.free_delivery_threshold
      ? Math.round(settings.delivery_fee * 100) / 100
      : 0;
  const totalAmount = Math.round((subtotalAmount + deliveryFee) * 100) / 100;

  if (totalAmount > 5000) {
    throw new AppError('Importo totale ordine oltre il limite consentito online (5.000 €).', 400);
  }

  const prefix = method === 'home_delivery' ? 'B-DOM' : `B-${location.order_prefix}`;
  const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let orderCode = '';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const rnd = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${prefix}-${rnd}`;
    const clash = await db.first<{ id: string }>('SELECT id FROM orders WHERE order_code = ?', [candidate]);
    if (!clash) {
      orderCode = candidate;
      break;
    }
  }
  if (!orderCode) {
    orderCode = `${prefix}-${Date.now().toString().slice(-4)}`;
  }

  const now = nowIso();
  const hasBatchItems = resolvedLines.some((l) => l.fulfillment_type === 'weekly_batch');
  const orderBatchWeek = hasBatchItems ? schedule.batch_week : null;
  const slotLabel =
    method === 'home_delivery'
      ? 'Spedizione da Hub Garbagnate'
      : `Ritiro Point ${location.short_name}`;

  const initialNotifications: OrderNotificationEntry[] = [
    {
      at: now,
      channel: 'none',
      recipient: input.customer_email || input.customer_phone || null,
      message: `Ordine Bottega Tipica ${orderCode} registrato (${slotLabel}) in attesa di pre-pagamento online obbligatorio.`,
      status: 'queued',
    },
  ];

  const customerName = input.customer_name.trim();
  const phone = (input.customer_phone || '').trim() || null;
  const email = (input.customer_email || '').trim().toLowerCase() || null;
  const notes = (input.notes || '').trim();
  const marketingOptIn = input.marketing_opt_in ? 1 : 0;

  await db.run(
    `INSERT INTO orders
      (id, order_code, location_id, customer_id, customer_name, customer_phone, customer_email, is_guest, marketing_opt_in,
       pickup_date, pickup_slot, notes, total_amount, payment_required, payment_status, payment_provider, payment_reference,
       payment_checkout_url, paid_at, ready_notified_at, status, notification_log, created_at, updated_at,
       channel, fulfillment_method, delivery_address, delivery_fee, subtotal_amount, batch_week)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'awaiting_payment', NULL, NULL, NULL, NULL, NULL, 'pending', ?, ?, ?,
             ?, ?, ?, ?, ?, ?)`,
    [
      orderId,
      orderCode,
      targetHub,
      customerIdResolved,
      customerName,
      phone,
      email,
      isRegisteredCustomer ? 0 : 1,
      marketingOptIn,
      rome.dateStr,
      slotLabel,
      notes,
      totalAmount,
      JSON.stringify(initialNotifications),
      now,
      now,
      BOTTEGA_CHANNEL,
      method,
      method === 'home_delivery' ? deliveryAddress : null,
      deliveryFee,
      subtotalAmount,
      orderBatchWeek,
    ]
  );

  for (const line of resolvedLines) {
    line.order_id = orderId;
    await db.run(
      `INSERT INTO order_items
        (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total,
         variant_id, variant_label, fulfillment_type, batch_week, logistics_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        line.id,
        orderId,
        line.menu_item_id,
        line.item_name,
        line.category,
        line.source,
        line.quantity,
        line.unit_price,
        line.line_total,
        line.variant_id || null,
        line.variant_label || null,
        line.fulfillment_type || 'weekly_batch',
        line.batch_week || null,
        line.logistics_status || 'pending',
      ]
    );
  }

  return {
    order: {
      id: orderId,
      order_code: orderCode,
      location_id: targetHub,
      location_name: location.name,
      location_address: location.address,
      location_phone: location.phone,
      customer_id: customerIdResolved,
      customer_name: customerName,
      customer_phone: phone,
      customer_email: email,
      is_guest: isRegisteredCustomer ? 0 : 1,
      marketing_opt_in: marketingOptIn,
      pickup_date: rome.dateStr,
      pickup_slot: slotLabel,
      notes,
      total_amount: totalAmount,
      payment_required: 1,
      payment_status: 'awaiting_payment',
      payment_provider: null,
      payment_reference: null,
      payment_checkout_url: null,
      paid_at: null,
      ready_notified_at: null,
      status: 'pending',
      notification_log: JSON.stringify(initialNotifications),
      created_at: now,
      updated_at: now,
      items: resolvedLines,
      channel: BOTTEGA_CHANNEL,
      fulfillment_method: method,
      delivery_address: method === 'home_delivery' ? deliveryAddress : null,
      delivery_fee: deliveryFee,
      subtotal_amount: subtotalAmount,
      batch_week: orderBatchWeek,
    },
    initialNotifications,
  };
}

/**
 * Alla conferma pagamento di un ordine Bottega:
 * - Calcola la batch_week al timestamp effettivo del pagamento (prima vs dopo Lunedì 13:00).
 * - Riserva atomicamente la quota locale disponibile (local_stock -> received_at_point)
 *   e sposta eventuale eccedenza in weekly_batch.
 */
export async function finalizeBottegaOrderOnPaid(
  db: DbClient,
  order: OrderRow,
  referenceDate: Date = new Date()
): Promise<void> {
  if (order.channel !== BOTTEGA_CHANNEL) return;
  const settings = await getBottegaSettings(db);
  const schedule = getBottegaBatchSchedule(
    settings.cutoff_dow,
    settings.cutoff_time,
    referenceDate
  );
  const targetHub: LocationId = isValidLoc(order.location_id) ? order.location_id : 'garbagnate';
  const items = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
  if (items.length === 0) return;

  // Raggruppa per (menu_item_id, variant_id) per riallocare sul pagamento reale
  const grouped = new Map<
    string,
    {
      menu_item_id: string;
      variant_id: string | null;
      variant_label: string | null;
      item_name: string;
      category: string;
      source: OrderItemRow['source'];
      unit_price: number;
      total_qty: number;
    }
  >();

  for (const it of items) {
    const key = `${it.menu_item_id}::${it.variant_id || ''}`;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        menu_item_id: it.menu_item_id,
        variant_id: it.variant_id || null,
        variant_label: it.variant_label || null,
        item_name: it.item_name,
        category: it.category,
        source: it.source,
        unit_price: it.unit_price,
        total_qty: it.quantity,
      });
    } else {
      existing.total_qty += it.quantity;
    }
  }

  await db.run('DELETE FROM order_items WHERE order_id = ?', [order.id]);

  const now = nowIso();
  let anyLocalReady = false;
  let anyBatch = false;

  for (const g of grouped.values()) {
    const varKey = g.variant_id || '';
    const stock = await getUnreservedStockForKey(db, targetHub, g.menu_item_id, varKey);
    const localQty = Math.min(g.total_qty, stock.available);
    const batchQty = g.total_qty - localQty;

    if (localQty > 0) {
      const res = await db.run(
        `UPDATE ds_warehouse_stock
         SET reserved_quantity = reserved_quantity + ?, updated_at = ?
         WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ? AND (quantity - reserved_quantity) >= ?`,
        [localQty, now, targetHub, g.menu_item_id, varKey, localQty]
      );
      if (res.changes > 0) {
        anyLocalReady = true;
        await recordStockMovement(db, {
          warehouse_id: targetHub,
          menu_item_id: g.menu_item_id,
          variant_id: varKey,
          movement_type: 'reserve_local',
          quantity_delta: -localQty,
          reference_id: order.order_code,
          note: `Impegno pronta consegna per ${order.order_code}`,
        });

        await db.run(
          `INSERT INTO order_items
            (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total,
             variant_id, variant_label, fulfillment_type, batch_week, logistics_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local_stock', NULL, 'received_at_point')`,
          [
            `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            order.id,
            g.menu_item_id,
            g.item_name,
            g.category,
            g.source,
            localQty,
            g.unit_price,
            Math.round(g.unit_price * localQty * 100) / 100,
            g.variant_id,
            g.variant_label,
          ]
        );
      } else {
        // Race fallback -> passa tutto a lotto
        anyBatch = true;
        await db.run(
          `INSERT INTO order_items
            (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total,
             variant_id, variant_label, fulfillment_type, batch_week, logistics_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'weekly_batch', ?, 'pending')`,
          [
            `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            order.id,
            g.menu_item_id,
            g.item_name,
            g.category,
            g.source,
            g.total_qty,
            g.unit_price,
            Math.round(g.unit_price * g.total_qty * 100) / 100,
            g.variant_id,
            g.variant_label,
            schedule.batch_week,
          ]
        );
        continue;
      }
    }

    if (batchQty > 0) {
      anyBatch = true;
      await db.run(
        `INSERT INTO order_items
          (id, order_id, menu_item_id, item_name, category, source, quantity, unit_price, line_total,
           variant_id, variant_label, fulfillment_type, batch_week, logistics_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'weekly_batch', ?, 'pending')`,
        [
          `oi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          order.id,
          g.menu_item_id,
          g.item_name,
          g.category,
          g.source,
          batchQty,
          g.unit_price,
          Math.round(g.unit_price * batchQty * 100) / 100,
          g.variant_id,
          g.variant_label,
          schedule.batch_week,
        ]
      );
    }
  }

  const nextOrderStatus: OrderStatus =
    anyLocalReady && !anyBatch ? 'ready_for_pickup' : anyLocalReady ? 'ready_for_pickup' : 'pending';

  await db.run(
    `UPDATE orders SET batch_week = ?, status = ?, updated_at = ? WHERE id = ?`,
    [anyBatch ? schedule.batch_week : null, nextOrderStatus, now, order.id]
  );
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
  if (actor.role !== 'super_admin' && actor.role !== 'manager') {
    throw new AppError(
      'Permesso negato: solo Super Admin e Manager di sede possono inserire richieste scorta Point.',
      403
    );
  }
  const targetLoc: LocationId =
    actor.role === 'manager' && actor.location_id
      ? actor.location_id
      : isValidLoc(input.location_id)
      ? input.location_id
      : 'cesate';

  if (actor.role === 'manager' && input.location_id && actor.location_id && input.location_id !== actor.location_id) {
    throw new AppError('Permesso negato: puoi inserire richieste scorta solo per la tua sede.', 403);
  }

  const qty = Number(input.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
    throw new AppError('Quantità richiesta non valida (1–5000).', 400);
  }

  const product = await db.first<MenuItem>(
    "SELECT * FROM menu_items WHERE id = ? AND COALESCE(channel, 'point_forno') = ?",
    [input.menu_item_id, BOTTEGA_CHANNEL]
  );
  if (!product) throw new AppError('Articolo Bottega non trovato.', 404);

  const varId = (input.variant_id || '').trim();
  if (varId) {
    const v = await db.first<BottegaVariantRow>(
      'SELECT * FROM ds_variants WHERE menu_item_id = ? AND external_variant_id = ?',
      [product.id, varId]
    );
    if (!v) throw new AppError('Variante non trovata.', 404);
  }

  const settings = await getBottegaSettings(db);
  const batchWeek = (input.batch_week || '').trim() || settings.next_batch_week;
  if (!/^\d{4}-W\d{2}$/.test(batchWeek)) {
    throw new AppError('Formato settimana lotto non valido (atteso YYYY-Wxx).', 400);
  }
  const note = (input.note || '').trim().slice(0, 250);
  if (hasDisallowedControlChars(note)) {
    throw new AppError('Nota non valida.', 400);
  }

  const now = nowIso();
  const row: BottegaPointRequestRow = {
    id: `dpr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    batch_week: batchWeek,
    location_id: targetLoc,
    menu_item_id: product.id,
    variant_id: varId,
    quantity: qty,
    logistics_status: 'requested',
    requested_by: actor.name,
    note,
    created_at: now,
    updated_at: now,
    item_name: product.name,
    category: product.category,
    supplier_name: product.supplier_name || null,
    supplier_sku: product.supplier_sku || null,
  };

  await db.run(
    `INSERT INTO ds_point_requests
      (id, batch_week, location_id, menu_item_id, variant_id, quantity, logistics_status, requested_by, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)`,
    [
      row.id,
      row.batch_week,
      row.location_id,
      row.menu_item_id,
      row.variant_id,
      row.quantity,
      row.requested_by,
      row.note,
      row.created_at,
      row.updated_at,
    ]
  );

  return row;
}

async function sendBottegaReadyNotice(
  db: DbClient,
  notifEnv: NotificationEnv | undefined,
  order: OrderRow,
  locations: LocationRow[],
  readyItemsDesc: string
): Promise<void> {
  if (order.ready_notified_at) return; // idempotente anti-duplicazione
  const loc = locations.find((l) => l.id === order.location_id);
  const pointName = loc?.name || "Pizz'Orto Point";
  const pointAddress = loc?.address || '';
  const isHome = order.fulfillment_method === 'home_delivery';
  const now = nowIso();

  let logs: OrderNotificationEntry[] = [];
  try {
    logs = JSON.parse(order.notification_log || '[]') as OrderNotificationEntry[];
  } catch {
    logs = [];
  }

  if (order.customer_email) {
    const subject = isHome
      ? `Ordine Bottega ${order.order_code} spedito da Garbagnate`
      : `Ordine Bottega ${order.order_code} pronto per il ritiro · ${pointName}`;
    const text = [
      `Ciao ${order.customer_name},`,
      '',
      isHome
        ? `Il tuo ordine Bottega Tipica ${order.order_code} è in partenza dal Centro Logistico Garbagnate verso ${order.delivery_address}!`
        : `I tuoi articoli Bottega Tipica dell'ordine ${order.order_code} sono pronti per il ritiro presso ${pointName}!`,
      !isHome && pointAddress ? `Indirizzo ritiro: ${pointAddress}` : '',
      `Articoli pronti: ${readyItemsDesc}`,
      `Mostra il codice ${order.order_code} al ritiro.`,
      "Grazie da Pizz'Orto Bottega Tipica!",
    ]
      .filter(Boolean)
      .join('\n');

    const res = await sendRealEmail(notifEnv || {}, {
      to: order.customer_email,
      subject,
      text,
    });
    await db.run(
      `INSERT INTO notification_deliveries
        (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
       VALUES (?, ?, 'ready_for_pickup', 'email', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        order.id,
        res.provider,
        order.customer_email,
        subject,
        text.slice(0, 400),
        res.status,
        res.message_id,
        res.error,
        now,
      ]
    );
    logs.push({
      at: now,
      channel: 'email',
      recipient: order.customer_email,
      message: `Avviso Bottega "${isHome ? 'In consegna' : 'Pronto al ritiro'}" (${res.status})`,
      status: res.status,
      provider: res.provider,
    });
  }

  if (order.customer_phone) {
    const smsText = isHome
      ? `Pizz'Orto Bottega: il tuo ordine ${order.order_code} è in consegna dal Centro di Garbagnate verso ${order.delivery_address}.`
      : `Pizz'Orto ${loc?.short_name || ''}: ordine Bottega ${order.order_code} pronto al ritiro in ${pointAddress}! Mostra il codice ${order.order_code}.`;

    const msgResults = await sendRealSmsOrWhatsapp(notifEnv || {}, {
      phone: order.customer_phone,
      text: smsText,
      orderCode: order.order_code,
      pointName,
    });
    for (const m of msgResults) {
      await db.run(
        `INSERT INTO notification_deliveries
          (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
         VALUES (?, ?, 'ready_for_pickup', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
        [
          `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          order.id,
          m.channel,
          m.provider,
          m.recipient,
          smsText,
          m.status,
          m.message_id,
          m.error,
          now,
        ]
      );
      logs.push({
        at: now,
        channel: m.channel === 'whatsapp' ? 'whatsapp' : 'sms',
        recipient: m.recipient,
        message: `${m.channel.toUpperCase()} Bottega pronto (${m.status})`,
        status: m.status,
        provider: m.provider,
      });
    }
  }

  await db.run(
    `UPDATE orders SET ready_notified_at = COALESCE(ready_notified_at, ?), notification_log = ?, updated_at = ? WHERE id = ?`,
    [now, JSON.stringify(logs), now, order.id]
  );
}

/**
 * Meccanismo unificato di stato logistica Bottega Tipica con i 4 pulsanti esatti:
 * - received_at_hub    ("Ricevuto a magazzino" — arrivo a Garbagnate dal fornitore)
 * - received_at_point  ("Ricevuto in punto vendita" — arrivo/smistamento in Point o spedizione, carico scorta Point / notifica cliente)
 * - picked_up          ("Ritira" — consegna al cliente con scarico stock o chiusura carico scorta Point)
 * - cancelled          ("Annullato" — annullamento e svincolo eventuale riserva locale)
 */
export async function updateBottegaLogisticsStatus(
  db: DbClient,
  actor: AdminSessionUser,
  notifEnv: NotificationEnv | undefined,
  input: {
    target_type: 'order_item' | 'order' | 'point_request' | 'batch_hub_arrival';
    target_id: string; // order_item.id | order.id | point_request.id | batch_week
    action: 'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled';
  },
  locations: LocationRow[]
): Promise<{ updated_count: number; message: string }> {
  if (actor.role === 'lab') {
    throw new AppError('Permesso negato: il ruolo Laboratorio non gestisce la Bottega Tipica.', 403);
  }

  const validActions = ['received_at_hub', 'received_at_point', 'picked_up', 'cancelled'];
  if (!validActions.includes(input.action)) {
    throw new AppError('Azione stato Bottega non valida.', 400);
  }

  if (input.action === 'cancelled' && (actor.role === 'staff' || actor.role === 'warehouse')) {
    throw new AppError(
      'Permesso negato: annullamento ordini o richieste riservato a Super Admin o Manager di sede.',
      403
    );
  }

  const canHubReceive =
    actor.role === 'super_admin' ||
    actor.role === 'warehouse' ||
    (actor.role === 'manager' && actor.location_id === 'garbagnate');

  const now = nowIso();

  if (input.target_type === 'batch_hub_arrival') {
    if (!canHubReceive) {
      throw new AppError(
        'Solo Super Admin, Magazzino Hub o Manager Garbagnate possono confermare la ricezione lotto al magazzino centrale.',
        403
      );
    }
    if (input.action !== 'received_at_hub') {
      throw new AppError('Azione massiva consentita su lotto: Ricevuto a magazzino.', 400);
    }
    const batchWeek = input.target_id.trim();
    const resItems = await db.run(
      `UPDATE order_items
       SET logistics_status = 'received_at_hub'
       WHERE fulfillment_type = 'weekly_batch'
         AND batch_week = ?
         AND COALESCE(logistics_status, 'pending') = 'pending'
         AND order_id IN (SELECT id FROM orders WHERE channel = ? AND payment_status IN ('paid', 'partially_refunded') AND status != 'cancelled')`,
      [batchWeek, BOTTEGA_CHANNEL]
    );
    const resReqs = await db.run(
      `UPDATE ds_point_requests
       SET logistics_status = 'received_at_hub', updated_at = ?
       WHERE batch_week = ? AND logistics_status = 'requested'`,
      [now, batchWeek]
    );
    return {
      updated_count: resItems.changes + resReqs.changes,
      message: `Lotto ${batchWeek} segnato come "Ricevuto a magazzino" a Garbagnate (${resItems.changes} righe clienti, ${resReqs.changes} richieste Point).`,
    };
  }

  if (input.target_type === 'point_request') {
    const reqRow = await db.first<BottegaPointRequestRow>(
      'SELECT * FROM ds_point_requests WHERE id = ?',
      [input.target_id]
    );
    if (!reqRow) throw new AppError('Richiesta scorta Point non trovata.', 404);

    const reqLoc = isValidLoc(reqRow.location_id) ? reqRow.location_id : 'cesate';
    if (input.action === 'received_at_hub') {
      if (!canHubReceive) {
        throw new AppError(
          'Solo Super Admin, Magazzino Hub o Manager Garbagnate possono segnare "Ricevuto a magazzino".',
          403
        );
      }
      await db.run(
        `UPDATE ds_point_requests SET logistics_status = 'received_at_hub', updated_at = ? WHERE id = ?`,
        [now, reqRow.id]
      );
      return { updated_count: 1, message: 'Richiesta segnata come "Ricevuto a magazzino" (Garbagnate).' };
    }

    if (actor.role === 'warehouse' && reqLoc !== 'garbagnate') {
      throw new AppError(
        'Permesso negato: su altri Point il ruolo Magazzino Hub può confermare solo la ricezione a Garbagnate.',
        403
      );
    }
    if ((actor.role === 'manager' || actor.role === 'staff') && actor.location_id && actor.location_id !== reqLoc) {
      throw new AppError('Permesso negato: puoi gestire solo le consegne della tua sede.', 403);
    }

    if (input.action === 'received_at_point') {
      const alreadyLoaded =
        reqRow.logistics_status === 'received_at_point' || reqRow.logistics_status === 'picked_up';
      if (reqRow.logistics_status === 'cancelled') {
        throw new AppError('Richiesta già annullata.', 400);
      }
      if (!alreadyLoaded) {
        await db.run(
          `INSERT INTO ds_warehouse_stock (warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at)
           VALUES (?, ?, ?, ?, 0, ?)
           ON CONFLICT(warehouse_id, menu_item_id, variant_id) DO UPDATE SET
             quantity = quantity + ?, updated_at = ?`,
          [reqLoc, reqRow.menu_item_id, reqRow.variant_id || '', reqRow.quantity, now, reqRow.quantity, now]
        );
        await recordStockMovement(db, {
          warehouse_id: reqLoc,
          menu_item_id: reqRow.menu_item_id,
          variant_id: reqRow.variant_id || '',
          movement_type: 'point_request_load',
          quantity_delta: reqRow.quantity,
          batch_week: reqRow.batch_week,
          reference_id: reqRow.id,
          actor_id: actor.id,
          note: `Ricevuto in punto vendita (${reqLoc}) da lotto ${reqRow.batch_week}`,
        });
      }
      await db.run(
        `UPDATE ds_point_requests SET logistics_status = 'received_at_point', updated_at = ? WHERE id = ?`,
        [now, reqRow.id]
      );
      return {
        updated_count: 1,
        message: `Scorta caricata su magazzino ${reqLoc} (+${reqRow.quantity} pz): "Ricevuto in punto vendita".`,
      };
    }

    if (input.action === 'picked_up') {
      if (reqRow.logistics_status === 'cancelled') {
        throw new AppError('Richiesta annullata.', 400);
      }
      // Se non ancora caricata al Point, carica contestualmente evitando doppio carico
      if (reqRow.logistics_status !== 'received_at_point' && reqRow.logistics_status !== 'picked_up') {
        await db.run(
          `INSERT INTO ds_warehouse_stock (warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at)
           VALUES (?, ?, ?, ?, 0, ?)
           ON CONFLICT(warehouse_id, menu_item_id, variant_id) DO UPDATE SET
             quantity = quantity + ?, updated_at = ?`,
          [reqLoc, reqRow.menu_item_id, reqRow.variant_id || '', reqRow.quantity, now, reqRow.quantity, now]
        );
        await recordStockMovement(db, {
          warehouse_id: reqLoc,
          menu_item_id: reqRow.menu_item_id,
          variant_id: reqRow.variant_id || '',
          movement_type: 'point_request_load',
          quantity_delta: reqRow.quantity,
          batch_week: reqRow.batch_week,
          reference_id: reqRow.id,
          actor_id: actor.id,
          note: `Presa in carico Point (${reqLoc})`,
        });
      }
      await db.run(
        `UPDATE ds_point_requests SET logistics_status = 'picked_up', updated_at = ? WHERE id = ?`,
        [now, reqRow.id]
      );
      return { updated_count: 1, message: 'Richiesta scorta Point archiviata (Ritirato in sede).' };
    }

    // cancelled
    if (reqRow.logistics_status === 'received_at_point' || reqRow.logistics_status === 'picked_up') {
      throw new AppError('Richiesta già caricata a magazzino Point: usa rettifica manuale magazzino.', 400);
    }
    await db.run(
      `UPDATE ds_point_requests SET logistics_status = 'cancelled', updated_at = ? WHERE id = ?`,
      [now, reqRow.id]
    );
    return { updated_count: 1, message: 'Richiesta scorta Point annullata.' };
  }

  // Order or OrderItem
  let targetItems: OrderItemRow[] = [];
  let parentOrder: OrderRow | null = null;

  if (input.target_type === 'order_item') {
    const line = await db.first<OrderItemRow>('SELECT * FROM order_items WHERE id = ?', [input.target_id]);
    if (!line) throw new AppError('Riga ordine Bottega non trovata.', 404);
    parentOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [line.order_id]);
    targetItems = [line];
  } else {
    parentOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.target_id]);
    if (!parentOrder) throw new AppError('Ordine Bottega non trovato.', 404);
    targetItems = await db.all<OrderItemRow>('SELECT * FROM order_items WHERE order_id = ?', [
      parentOrder.id,
    ]);
  }

  if (!parentOrder || parentOrder.channel !== BOTTEGA_CHANNEL) {
    throw new AppError('Ordine non appartenente alla Bottega Tipica.', 404);
  }

  const orderHub = isValidLoc(parentOrder.location_id) ? parentOrder.location_id : 'garbagnate';
  if (input.action === 'received_at_hub') {
    if (!canHubReceive) {
      throw new AppError(
        'Solo Super Admin, Magazzino Hub o Manager Garbagnate possono segnare "Ricevuto a magazzino".',
        403
      );
    }
  } else {
    if (actor.role === 'warehouse' && orderHub !== 'garbagnate') {
      throw new AppError(
        'Permesso negato: su ordini di altri Point il ruolo Magazzino Hub può eseguire solo "Ricevuto a magazzino".',
        403
      );
    }
    if ((actor.role === 'manager' || actor.role === 'staff') && actor.location_id && actor.location_id !== orderHub) {
      throw new AppError('Permesso negato: puoi gestire solo ordini della tua sede.', 403);
    }
  }

  if (
    input.action !== 'cancelled' &&
    parentOrder.payment_status !== 'paid' &&
    parentOrder.payment_status !== 'partially_refunded'
  ) {
    throw new AppError(
      `Ordine ${parentOrder.order_code} non ancora saldato online: attendere conferma pagamento.`,
      400
    );
  }

  let changedCount = 0;
  const readyItemNames: string[] = [];

  for (const item of targetItems) {
    const currentStatus = (item.logistics_status || 'pending') as BottegaLogisticsStatus;
    if (currentStatus === input.action) continue;

    if (input.action === 'received_at_hub') {
      if (currentStatus === 'picked_up' || currentStatus === 'cancelled') continue;
      await db.run('UPDATE order_items SET logistics_status = ? WHERE id = ?', [
        'received_at_hub',
        item.id,
      ]);
      changedCount += 1;
    } else if (input.action === 'received_at_point') {
      if (currentStatus === 'picked_up' || currentStatus === 'cancelled') continue;
      await db.run('UPDATE order_items SET logistics_status = ? WHERE id = ?', [
        'received_at_point',
        item.id,
      ]);
      readyItemNames.push(`${item.quantity}× ${item.item_name}`);
      changedCount += 1;
    } else if (input.action === 'picked_up') {
      if (currentStatus === 'cancelled') continue;
      // Se era una quota local_stock riservata sul magazzino del Point, esegue scarico fisico
      if (item.fulfillment_type === 'local_stock') {
        const varKey = item.variant_id || '';
        const st = await getUnreservedStockForKey(db, orderHub, item.menu_item_id, varKey);
        if (st.quantity < item.quantity) {
          throw new AppError(
            `Impossibile completare il ritiro: giacenza fisica insufficiente su ${orderHub} per ${item.item_name}.`,
            400
          );
        }
        await db.run(
          `UPDATE ds_warehouse_stock
           SET quantity = MAX(0, quantity - ?),
               reserved_quantity = MAX(0, reserved_quantity - ?),
               updated_at = ?
           WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ?`,
          [item.quantity, item.quantity, now, orderHub, item.menu_item_id, varKey]
        );
        await recordStockMovement(db, {
          warehouse_id: orderHub,
          menu_item_id: item.menu_item_id,
          variant_id: varKey,
          movement_type: 'order_fulfillment',
          quantity_delta: -item.quantity,
          reference_id: parentOrder.order_code,
          actor_id: actor.id,
          note: `Ritiro/consegna cliente ordine ${parentOrder.order_code}`,
        });
      }
      await db.run('UPDATE order_items SET logistics_status = ? WHERE id = ?', [
        'picked_up',
        item.id,
      ]);
      changedCount += 1;
    } else if (input.action === 'cancelled') {
      if (currentStatus === 'picked_up') {
        throw new AppError('Articolo già ritirato/consegnato: impossibile annullare.', 400);
      }
      if (item.fulfillment_type === 'local_stock') {
        const varKey = item.variant_id || '';
        await db.run(
          `UPDATE ds_warehouse_stock
           SET reserved_quantity = MAX(0, reserved_quantity - ?), updated_at = ?
           WHERE warehouse_id = ? AND menu_item_id = ? AND variant_id = ?`,
          [item.quantity, now, orderHub, item.menu_item_id, varKey]
        );
        await recordStockMovement(db, {
          warehouse_id: orderHub,
          menu_item_id: item.menu_item_id,
          variant_id: varKey,
          movement_type: 'release_local',
          quantity_delta: item.quantity,
          reference_id: parentOrder.order_code,
          actor_id: actor.id,
          note: `Svincolo riserva per annullamento ${parentOrder.order_code}`,
        });
      }
      await db.run('UPDATE order_items SET logistics_status = ? WHERE id = ?', [
        'cancelled',
        item.id,
      ]);
      changedCount += 1;
    }
  }

  // Ricalcola stato ordine padre
  const refreshedItems = await db.all<OrderItemRow>(
    'SELECT * FROM order_items WHERE order_id = ?',
    [parentOrder.id]
  );
  const activeItems = refreshedItems.filter((i) => i.logistics_status !== 'cancelled');
  let nextStatus: OrderStatus = parentOrder.status;
  if (activeItems.length === 0) {
    nextStatus = 'cancelled';
  } else if (activeItems.every((i) => i.logistics_status === 'picked_up')) {
    nextStatus = 'picked_up';
  } else if (activeItems.some((i) => i.logistics_status === 'received_at_point')) {
    nextStatus = 'ready_for_pickup';
  } else if (activeItems.some((i) => i.logistics_status === 'received_at_hub')) {
    nextStatus = 'sent_to_lab';
  } else {
    nextStatus = 'pending';
  }

  await db.run('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [
    nextStatus,
    now,
    parentOrder.id,
  ]);

  if (input.action === 'received_at_point' && readyItemNames.length > 0) {
    const freshOrder = await db.first<OrderRow>('SELECT * FROM orders WHERE id = ?', [parentOrder.id]);
    if (freshOrder) {
      await sendBottegaReadyNotice(db, notifEnv, freshOrder, locations, readyItemNames.join(', '));
    }
  }

  const labelMap = {
    received_at_hub: 'Ricevuto a magazzino',
    received_at_point: 'Ricevuto in punto vendita',
    picked_up: 'Ritirato / Consegnato',
    cancelled: 'Annullato',
  };

  return {
    updated_count: changedCount,
    message: `Stato aggiornato a "${labelMap[input.action]}" per ${parentOrder.order_code}.`,
  };
}

export async function getBottegaAdminOverview(
  db: DbClient,
  actor: AdminSessionUser,
  options: {
    batchWeek?: string;
    locationId?: LocationId | 'all';
    locations: LocationRow[];
  }
): Promise<BottegaLogisticsOverview> {
  if (actor.role === 'lab') {
    throw new AppError(
      'Permesso negato: il Laboratorio Forno non ha accesso al modulo commerciale Bottega Tipica.',
      403
    );
  }

  const settings = await getBottegaSettings(db);
  const selectedWeek =
    options.batchWeek && /^\d{4}-W\d{2}$/.test(options.batchWeek)
      ? options.batchWeek
      : settings.next_batch_week;
  const schedule = getBottegaBatchSchedule(settings.cutoff_dow, settings.cutoff_time);

  const isSuperAdmin = actor.role === 'super_admin';
  const isWarehouse = actor.role === 'warehouse';
  const isStaff = actor.role === 'staff';
  const isManager = actor.role === 'manager';
  const hideFinancials = !isSuperAdmin;

  const enforcedLoc: LocationId | 'all' =
    (isStaff || isManager) && actor.location_id
      ? actor.location_id
      : options.locationId && options.locationId !== 'all' && isValidLoc(options.locationId)
      ? options.locationId
      : 'all';

  if ((isStaff || isManager) && actor.location_id && options.locationId && options.locationId !== 'all' && options.locationId !== actor.location_id) {
    throw new AppError('Permesso negato: non puoi visualizzare i dati Bottega di un’altra sede.', 403);
  }

  const locMap = new Map(options.locations.map((l) => [l.id, l]));

  const rawOrders =
    enforcedLoc === 'all'
      ? await db.all<OrderRow>(
          `SELECT * FROM orders WHERE channel = ? ORDER BY created_at DESC LIMIT 150`,
          [BOTTEGA_CHANNEL]
        )
      : await db.all<OrderRow>(
          `SELECT * FROM orders WHERE channel = ? AND location_id = ? ORDER BY created_at DESC LIMIT 150`,
          [BOTTEGA_CHANNEL, enforcedLoc]
        );

  const orderIds = rawOrders.map((o) => o.id);
  const orderItemsByOrder = new Map<string, OrderItemRow[]>();
  for (let i = 0; i < orderIds.length; i += 35) {
    const chunk = orderIds.slice(i, i + 35);
    const ph = chunk.map(() => '?').join(', ');
    const rows = await db.all<OrderItemRow>(
      `SELECT * FROM order_items WHERE order_id IN (${ph})`,
      chunk
    );
    for (const r of rows) {
      const arr = orderItemsByOrder.get(r.order_id) ?? [];
      arr.push(
        isWarehouse
          ? {
              ...r,
              unit_price: 0,
              line_total: 0,
            }
          : r
      );
      orderItemsByOrder.set(r.order_id, arr);
    }
  }

  const enrichedOrders: OrderRow[] = rawOrders.map((o) => {
    const lid = isValidLoc(o.location_id) ? o.location_id : 'garbagnate';
    const loc = locMap.get(lid);
    return {
      ...o,
      total_amount: isWarehouse ? 0 : o.total_amount,
      subtotal_amount: isWarehouse ? 0 : o.subtotal_amount,
      delivery_fee: isWarehouse ? 0 : o.delivery_fee,
      location_id: lid,
      location_name: loc?.name || 'Garbagnate',
      location_address: loc?.address || '',
      location_phone: loc?.phone || '',
      items: orderItemsByOrder.get(o.id) ?? [],
    };
  });

  const orders = enrichedOrders.filter(
    (o) =>
      o.payment_status === 'paid' ||
      o.payment_status === 'partially_refunded' ||
      o.payment_status === 'refunded' ||
      o.status === 'cancelled'
  );
  const unpaidPendingOrders = isWarehouse
    ? []
    : enrichedOrders.filter(
        (o) =>
          o.status !== 'cancelled' &&
          o.payment_status !== 'paid' &&
          o.payment_status !== 'partially_refunded' &&
          o.payment_status !== 'refunded'
      );

  // Richieste scorta Point
  const rawReqs =
    enforcedLoc === 'all'
      ? await db.all<BottegaPointRequestRow>(
          `SELECT * FROM ds_point_requests WHERE batch_week = ? ORDER BY created_at DESC`,
          [selectedWeek]
        )
      : await db.all<BottegaPointRequestRow>(
          `SELECT * FROM ds_point_requests WHERE batch_week = ? AND location_id = ? ORDER BY created_at DESC`,
          [selectedWeek, enforcedLoc]
        );

  const allBottegaItems = await getBottegaMenuItems(db, { publicOnly: false });
  const itemMap = new Map(allBottegaItems.map((m) => [m.id, m]));
  const variantMap = new Map<string, BottegaVariantRow>();
  for (const m of allBottegaItems) {
    for (const v of m.variants || []) {
      variantMap.set(`${m.id}::${v.external_variant_id}`, v);
    }
  }

  const pointRequests: BottegaPointRequestRow[] = rawReqs.map((r) => {
    const it = itemMap.get(r.menu_item_id);
    const vr = r.variant_id ? variantMap.get(`${r.menu_item_id}::${r.variant_id}`) : undefined;
    return {
      ...r,
      item_name: it?.name || r.menu_item_id,
      variant_title: vr?.title || null,
      category: it?.category || 'Bottega',
      supplier_name: isStaff ? null : it?.supplier_name || null,
      supplier_sku: vr?.sku || it?.supplier_sku || null,
    };
  });

  // Fabbisogno cumulativo settimanale al fornitore (consegna Garbagnate):
  // NON visibile a staff; per manager e warehouse vengono azzerati i prezzi fornitore (e vendita per warehouse)
  const batchAggregateLines: BottegaBatchLineSummary[] = [];
  let totalBatchRevenue = 0;
  let totalBatchSupplierCost = 0;

  if (!isStaff) {
    const [paidWeekItems, weekPointReqs, garbagnateStockRows] = await Promise.all([
      db.all<OrderItemRow & { order_location_id: LocationId }>(
        `SELECT oi.*, COALESCE(o.location_id, 'garbagnate') AS order_location_id
         FROM order_items oi
         INNER JOIN orders o ON o.id = oi.order_id
         WHERE o.channel = ?
           AND o.payment_status IN ('paid', 'partially_refunded')
           AND o.status != 'cancelled'
           AND oi.fulfillment_type = 'weekly_batch'
           AND oi.batch_week = ?
           AND COALESCE(oi.logistics_status, 'pending') != 'cancelled'`,
        [BOTTEGA_CHANNEL, selectedWeek]
      ),
      db.all<BottegaPointRequestRow>(
        `SELECT * FROM ds_point_requests
         WHERE batch_week = ? AND logistics_status != 'cancelled'`,
        [selectedWeek]
      ),
      db.all<{ menu_item_id: string; variant_id: string; quantity: number; reserved_quantity: number }>(
        `SELECT menu_item_id, variant_id, quantity, reserved_quantity
         FROM ds_warehouse_stock WHERE warehouse_id = 'garbagnate'`
      ),
    ]);

    const gbStockMap = new Map<string, number>();
    for (const s of garbagnateStockRows) {
      gbStockMap.set(
        `${s.menu_item_id}::${s.variant_id || ''}`,
        Math.max(0, Number(s.quantity || 0) - Number(s.reserved_quantity || 0))
      );
    }

    const aggMap = new Map<string, BottegaBatchLineSummary>();
    const ensureLine = (menuItemId: string, variantId: string, fallbackName?: string, fallbackPrice?: number) => {
      const key = `${menuItemId}::${variantId}`;
      let line = aggMap.get(key);
      if (!line) {
        const it = itemMap.get(menuItemId);
        const vr = variantId ? variantMap.get(`${menuItemId}::${variantId}`) : undefined;
        const rawSupplierPrice = vr ? vr.supplier_price : it?.supplier_price ?? null;
        const rawSellingPrice = vr ? vr.price : it?.price ?? fallbackPrice ?? 0;
        line = {
          key,
          menu_item_id: menuItemId,
          variant_id: variantId,
          item_name: it?.name || fallbackName || menuItemId,
          variant_title: vr?.title || null,
          category: it?.category || 'Bottega Tipica',
          supplier_id: it?.supplier_id || null,
          supplier_name: it?.supplier_name || null,
          supplier_sku: vr?.sku || it?.supplier_sku || null,
          supplier_price: isSuperAdmin ? rawSupplierPrice : null,
          selling_price: isWarehouse ? 0 : rawSellingPrice,
          customer_qty: 0,
          point_stock_qty: 0,
          total_to_order_qty: 0,
          garbagnate_available_stock: gbStockMap.get(key) ?? 0,
          by_location_customer: { cesate: 0, garbagnate: 0, arese: 0 },
          by_location_stock: { cesate: 0, garbagnate: 0, arese: 0 },
        };
        aggMap.set(key, line);
      }
      return line;
    };

    for (const oi of paidWeekItems) {
      const lid = isValidLoc(oi.order_location_id) ? oi.order_location_id : 'garbagnate';
      const line = ensureLine(oi.menu_item_id, oi.variant_id || '', oi.item_name, oi.unit_price);
      line.customer_qty += oi.quantity;
      line.by_location_customer[lid] += oi.quantity;
      if (isSuperAdmin) {
        totalBatchRevenue = Math.round((totalBatchRevenue + oi.line_total) * 100) / 100;
      }
    }

    for (const pr of weekPointReqs) {
      const lid = isValidLoc(pr.location_id) ? pr.location_id : 'cesate';
      const line = ensureLine(pr.menu_item_id, pr.variant_id || '');
      line.point_stock_qty += pr.quantity;
      line.by_location_stock[lid] += pr.quantity;
    }

    for (const line of aggMap.values()) {
      line.total_to_order_qty = line.customer_qty + line.point_stock_qty;
      if (isSuperAdmin && line.supplier_price !== null) {
        totalBatchSupplierCost =
          Math.round((totalBatchSupplierCost + line.supplier_price * line.total_to_order_qty) * 100) /
          100;
      }
      batchAggregateLines.push(line);
    }

    batchAggregateLines.sort((a, b) => a.item_name.localeCompare(b.item_name));
  }

  // Giacenze magazzini & movimenti (Manager vede anche le giacenze multi-hub in sola lettura)
  const rawStock =
    isSuperAdmin || isWarehouse || isManager
      ? await db.all<BottegaWarehouseStockRow>(
          `SELECT warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at
           FROM ds_warehouse_stock ORDER BY warehouse_id ASC, updated_at DESC`
        )
      : await db.all<BottegaWarehouseStockRow>(
          `SELECT warehouse_id, menu_item_id, variant_id, quantity, reserved_quantity, updated_at
           FROM ds_warehouse_stock WHERE warehouse_id = ? ORDER BY updated_at DESC`,
          [enforcedLoc]
        );

  const warehouseStock: BottegaWarehouseStockRow[] = rawStock.map((s) => {
    const it = itemMap.get(s.menu_item_id);
    const vr = s.variant_id ? variantMap.get(`${s.menu_item_id}::${s.variant_id}`) : undefined;
    const minStock = vr ? Number(vr.min_stock ?? 0) : Number(it?.min_stock ?? 0);
    return {
      ...s,
      available_quantity: Math.max(0, Number(s.quantity || 0) - Number(s.reserved_quantity || 0)),
      min_stock: minStock,
      item_name: it?.name || s.menu_item_id,
      variant_title: vr?.title || null,
      category: it?.category || 'Bottega',
      supplier_name: isStaff ? null : it?.supplier_name || null,
      supplier_sku: vr?.sku || it?.supplier_sku || null,
    };
  });

  // Calcola alert giacenza minima (sotto soglia impostata nel Listino, senza bloccare gli ordini)
  const stockByFullKey = new Map<string, number>();
  for (const s of rawStock) {
    const avail = Math.max(0, Number(s.quantity || 0) - Number(s.reserved_quantity || 0));
    stockByFullKey.set(`${s.warehouse_id}::${s.menu_item_id}::${s.variant_id || ''}`, avail);
  }
  const belowMinStockAlerts: BottegaMinStockAlert[] = [];
  if (!isStaff) {
    const targetWarehouses: LocationId[] = isManager
      ? [actor.location_id || 'cesate']
      : enforcedLoc === 'all'
      ? LOCATION_LIST
      : [enforcedLoc];
    for (const it of allBottegaItems) {
      if (it.is_active !== 1) continue;
      const itemLocs = it.enabled_locations && it.enabled_locations.length > 0 ? it.enabled_locations : LOCATION_LIST;
      if (it.variants && it.variants.length > 0) {
        for (const vr of it.variants) {
          if (vr.is_active !== 1) continue;
          const mStock = Number(vr.min_stock ?? 0);
          if (mStock <= 0) continue;
          for (const wh of targetWarehouses) {
            if (!itemLocs.includes(wh)) continue;
            const avail = stockByFullKey.get(`${wh}::${it.id}::${vr.external_variant_id}`) ?? 0;
            if (avail < mStock) {
              belowMinStockAlerts.push({
                warehouse_id: wh,
                menu_item_id: it.id,
                variant_id: vr.external_variant_id,
                item_name: it.name,
                variant_title: vr.title,
                category: it.category,
                supplier_name: it.supplier_name || null,
                available_quantity: avail,
                min_stock: mStock,
                deficit: mStock - avail,
              });
            }
          }
        }
      } else {
        const mStock = Number(it.min_stock ?? 0);
        if (mStock <= 0) continue;
        for (const wh of targetWarehouses) {
          if (!itemLocs.includes(wh)) continue;
          const avail = stockByFullKey.get(`${wh}::${it.id}::`) ?? 0;
          if (avail < mStock) {
            belowMinStockAlerts.push({
              warehouse_id: wh,
              menu_item_id: it.id,
              variant_id: '',
              item_name: it.name,
              variant_title: null,
              category: it.category,
              supplier_name: it.supplier_name || null,
              available_quantity: avail,
              min_stock: mStock,
              deficit: mStock - avail,
            });
          }
        }
      }
    }
    belowMinStockAlerts.sort((a, b) => b.deficit - a.deficit || a.item_name.localeCompare(b.item_name));
  }

  const rawMovements = isStaff
    ? []
    : enforcedLoc === 'all'
    ? await db.all<BottegaStockMovementRow>(
        'SELECT * FROM ds_stock_movements ORDER BY created_at DESC LIMIT 50'
      )
    : await db.all<BottegaStockMovementRow>(
        'SELECT * FROM ds_stock_movements WHERE warehouse_id = ? ORDER BY created_at DESC LIMIT 50',
        [enforcedLoc]
      );

  const recentMovements: BottegaStockMovementRow[] = rawMovements.map((m) => {
    const it = itemMap.get(m.menu_item_id);
    const vr = m.variant_id ? variantMap.get(`${m.menu_item_id}::${m.variant_id}`) : undefined;
    return {
      ...m,
      item_name: it?.name || m.menu_item_id,
      variant_title: vr?.title || null,
    };
  });

  const rawSuppliers = isStaff
    ? []
    : await db.all<BottegaSupplierRow>('SELECT * FROM ds_suppliers ORDER BY name ASC');
  const suppliers: BottegaSupplierRow[] = isSuperAdmin
    ? rawSuppliers
    : rawSuppliers.map((sup) => ({ ...sup, default_markup_pct: 0 }));

  const syncLogs =
    isStaff || isWarehouse
      ? []
      : await db.all<BottegaSyncLogRow>('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15');
  const missingPriceItems = isSuperAdmin
    ? allBottegaItems.filter((it) => it.missing_price === 1)
    : [];

  return {
    current_batch_week: schedule.batch_week,
    selected_batch_week: selectedWeek,
    cutoff_label: schedule.cutoff_label,
    next_cutoff_iso: `${schedule.cutoff_date}T${schedule.cutoff_time}:00`,
    hide_financials: hideFinancials,
    suppliers,
    sync_logs: syncLogs,
    missing_price_items: missingPriceItems,
    warehouse_stock: warehouseStock,
    below_min_stock_alerts: belowMinStockAlerts,
    recent_movements: recentMovements,
    batch_aggregate_lines: batchAggregateLines,
    point_requests: pointRequests,
    orders,
    unpaid_pending_orders: unpaidPendingOrders,
    total_batch_revenue: isSuperAdmin ? totalBatchRevenue : 0,
    total_batch_supplier_cost: isSuperAdmin ? totalBatchSupplierCost : 0,
  };
}

export async function exportBottegaBatchCsv(
  db: DbClient,
  actor: AdminSessionUser,
  batchWeek: string,
  locations: LocationRow[]
): Promise<{ filename: string; csv: string }> {
  const canExport =
    actor.role === 'super_admin' ||
    actor.role === 'warehouse' ||
    (actor.role === 'manager' && actor.location_id === 'garbagnate');
  if (!canExport) {
    throw new AppError(
      'Permesso negato: export CSV riservato a Super Admin, Magazzino Hub e Manager Garbagnate.',
      403
    );
  }
  const overview = await getBottegaAdminOverview(db, actor, {
    batchWeek,
    locationId: 'all',
    locations,
  });

  const includePrices = actor.role === 'super_admin';
  const headers = [
    'Lotto',
    'Fornitore',
    'SKU',
    'Prodotto',
    'Formato',
    'Totale_Da_Ordinare_A_Garbagnate',
    'Quota_Clienti_Totali',
    'Quota_Scorta_Point_Totali',
    'Cesate_Clienti',
    'Cesate_Scorta',
    'Garbagnate_Clienti',
    'Garbagnate_Scorta',
    'Arese_Clienti',
    'Arese_Scorta',
    ...(includePrices ? ['Prezzo_Fornitore_Ivato', 'Prezzo_Vendita_Pubblico'] : []),
  ];

  const rows: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(',')];
  for (const line of overview.batch_aggregate_lines) {
    const baseCols: Array<string | number> = [
      overview.selected_batch_week,
      line.supplier_name || '',
      line.supplier_sku || '',
      line.item_name,
      line.variant_title || 'Unico',
      line.total_to_order_qty,
      line.customer_qty,
      line.point_stock_qty,
      line.by_location_customer.cesate,
      line.by_location_stock.cesate,
      line.by_location_customer.garbagnate,
      line.by_location_stock.garbagnate,
      line.by_location_customer.arese,
      line.by_location_stock.arese,
    ];
    if (includePrices) {
      baseCols.push(
        line.supplier_price !== null ? line.supplier_price.toFixed(2) : '',
        line.selling_price.toFixed(2)
      );
    }
    rows.push(baseCols.map((c) => sanitizeCsvCell(c)).join(','));
  }

  return {
    filename: includePrices
      ? `ordine-fornitore-bottega-${overview.selected_batch_week}.csv`
      : `packing-list-bottega-${overview.selected_batch_week}.csv`,
    csv: rows.join('\n'),
  };
}

export interface DropSyncBatchSubmitResult {
  batch_week: string;
  external_order_ref: string;
  submitted_items_count: number;
  skipped_items: Array<{ item_name: string; reason: string }>;
  dropsync_order: DropSyncOrderResponse;
}

export interface DropSyncDailyDispatchSummary {
  configured: boolean;
  dispatched_orders: number;
  dispatched_point_requests: number;
  skipped_already_sent: number;
  errors: string[];
  details: Array<{
    ref: string;
    type: 'order' | 'point_request';
    dropsync_order_id: string | null;
    items_count: number;
    status: 'sent' | 'failed';
    error?: string;
  }>;
}

export interface BottegaDailyEmailDigest {
  paid_today_count: number;
  unpaid_pending_count: number;
  batch_week: string;
  batch_items_count: number;
  section_text: string;
}

export async function submitBottegaBatchToDropSync(
  db: DbClient,
  actor: AdminSessionUser,
  env: DropSyncEnv,
  batchWeek: string,
  locations: LocationRow[],
  options?: { notes?: string }
): Promise<DropSyncBatchSubmitResult> {
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: solo il Super Admin può inviare ordini cumulativi a DropSync.',
      403
    );
  }
  const overview = await getBottegaAdminOverview(db, actor, {
    batchWeek,
    locationId: 'all',
    locations,
  });

  const qtyBySku = new Map<string, number>();
  const skippedItems: Array<{ item_name: string; reason: string }> = [];
  for (const line of overview.batch_aggregate_lines) {
    const sku = (line.supplier_sku || '').trim();
    const qty = Number(line.total_to_order_qty || 0);
    if (qty <= 0) continue;
    if (!sku) {
      skippedItems.push({ item_name: line.item_name, reason: 'SKU fornitore mancante' });
      continue;
    }
    qtyBySku.set(sku, (qtyBySku.get(sku) || 0) + qty);
  }

  const orderItems = Array.from(qtyBySku.entries()).map(([sku, quantity]) => ({
    sku,
    quantity,
  }));
  if (orderItems.length === 0) {
    throw new AppError(
      `Nessun articolo DropSync con SKU valido da inviare nel lotto ${overview.selected_batch_week}.`,
      400
    );
  }

  const hubLoc = locations.find((l) => l.id === 'garbagnate');
  const externalRef = `PO-BATCH-${overview.selected_batch_week}`;
  const dropsyncOrder = await createDropSyncOrder(env, {
    external_order_ref: externalRef,
    customer_ref: "Pizz'Orto Multi-Point (Hub Garbagnate)",
    delivery_warehouse_code: 'HUB-GARBAGNATE',
    delivery_address: hubLoc?.address || 'Via Venezia 3, Garbagnate Milanese (MI)',
    notes:
      (options?.notes || '').trim() ||
      `Ordine cumulativo settimanale Bottega Tipica · Lotto ${overview.selected_batch_week}`,
    items: orderItems,
  });

  const now = nowIso();
  // Registra in notification_deliveries gli ordini inclusi nel lotto per evitare doppi invii dal cron serale
  const batchOrders = overview.orders.filter(
    (o) =>
      (o.payment_status === 'paid' || o.payment_status === 'partially_refunded') &&
      o.status !== 'cancelled' &&
      o.batch_week === overview.selected_batch_week &&
      !o.dropsync_order_id
  );
  for (const ord of batchOrders) {
    const already = await db.first<{ id: string }>(
      `SELECT id FROM notification_deliveries
       WHERE order_id = ? AND event_type = 'dropsync_order_dispatch' AND status = 'sent' LIMIT 1`,
      [ord.id]
    );
    if (!already) {
      await db.run(
        `INSERT INTO notification_deliveries
          (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
         VALUES (?, ?, 'dropsync_order_dispatch', 'dropsync', 'dropsync', 'DropSync Engine', ?, ?, 'sent', ?, NULL, ?)`,
        [
          `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          ord.id,
          `${ord.order_code} (${externalRef})`,
          `Incluso nel lotto cumulativo ${overview.selected_batch_week} inviato manualmente a DropSync.`,
          dropsyncOrder.id,
          now,
        ]
      );
    }
  }

  return {
    batch_week: overview.selected_batch_week,
    external_order_ref: externalRef,
    submitted_items_count: orderItems.length,
    skipped_items: skippedItems,
    dropsync_order: dropsyncOrder,
  };
}

/**
 * Trasmissione giornaliera idempotente verso DropSync (eseguita dal Cron alle 19:00 Europe/Rome):
 * invia ogni ordine Bottega pagato (con righe weekly_batch) e ogni richiesta scorta Point
 * non ancora trasmessi a DropSync. Usa `external_order_ref` univoco (codice ordine / PR-id)
 * e registra l'esito in `notification_deliveries` per impedire qualsiasi invio duplicato.
 */
export async function dispatchPendingBottegaOrdersToDropSync(
  db: DbClient,
  env: DropSyncEnv,
  locations: LocationRow[]
): Promise<DropSyncDailyDispatchSummary> {
  const cfg = getDropSyncConfig(env);
  if (!cfg.configured) {
    return {
      configured: false,
      dispatched_orders: 0,
      dispatched_point_requests: 0,
      skipped_already_sent: 0,
      errors: ['DropSync API non configurato (DROPSYNC_API_URL / DROPSYNC_API_TOKEN).'],
      details: [],
    };
  }

  const hubLoc = locations.find((l) => l.id === 'garbagnate');
  const hubAddress = hubLoc?.address || 'Via Venezia 3, Garbagnate Milanese (MI)';
  const locMap = new Map(locations.map((l) => [l.id, l]));

  const alreadySentRows = await db.all<{ order_id: string }>(
    `SELECT order_id FROM notification_deliveries
     WHERE event_type = 'dropsync_order_dispatch' AND status = 'sent' AND order_id IS NOT NULL`
  );
  const alreadySentIds = new Set(alreadySentRows.map((r) => r.order_id));

  const paidOrders = await db.all<OrderRow>(
    `SELECT * FROM orders
     WHERE channel = ? AND payment_status IN ('paid', 'partially_refunded') AND status != 'cancelled'
     ORDER BY created_at ASC LIMIT 200`,
    [BOTTEGA_CHANNEL]
  );

  const summary: DropSyncDailyDispatchSummary = {
    configured: true,
    dispatched_orders: 0,
    dispatched_point_requests: 0,
    skipped_already_sent: 0,
    errors: [],
    details: [],
  };

  const resolveSku = async (menuItemId: string, variantId: string | null): Promise<string | null> => {
    if (variantId) {
      const vRow = await db.first<{ sku: string | null }>(
        'SELECT sku FROM ds_variants WHERE menu_item_id = ? AND external_variant_id = ?',
        [menuItemId, variantId]
      );
      if (vRow?.sku && vRow.sku.trim()) return vRow.sku.trim();
    }
    const mRow = await db.first<{ supplier_sku: string | null; external_id: string | null; source: string }>(
      'SELECT supplier_sku, external_id, source FROM menu_items WHERE id = ?',
      [menuItemId]
    );
    if (!mRow || mRow.source !== 'dropsync') return null;
    const raw = (mRow.supplier_sku || mRow.external_id || '').trim();
    return raw || null;
  };

  for (const ord of paidOrders) {
    if (alreadySentIds.has(ord.id) || ord.dropsync_order_id) {
      summary.skipped_already_sent++;
      continue;
    }

    const batchLines = await db.all<OrderItemRow>(
      `SELECT * FROM order_items
       WHERE order_id = ? AND fulfillment_type = 'weekly_batch' AND COALESCE(logistics_status, 'pending') != 'cancelled'`,
      [ord.id]
    );
    if (batchLines.length === 0) continue;

    const qtyBySku = new Map<string, number>();
    for (const line of batchLines) {
      const sku = await resolveSku(line.menu_item_id, line.variant_id || null);
      if (!sku) continue;
      qtyBySku.set(sku, (qtyBySku.get(sku) || 0) + Number(line.quantity || 0));
    }
    const items = Array.from(qtyBySku.entries())
      .filter(([, q]) => q > 0)
      .map(([sku, quantity]) => ({ sku, quantity }));
    if (items.length === 0) continue;

    const pointName = locMap.get(ord.location_id as LocationId)?.short_name || ord.location_id;
    const externalRef = ord.order_code;
    const now = nowIso();
    try {
      const dsOrder = await createDropSyncOrder(env, {
        external_order_ref: externalRef,
        customer_ref: `${ord.customer_name} · Point ${pointName}`,
        delivery_warehouse_code: 'HUB-GARBAGNATE',
        delivery_address: hubAddress,
        notes: `Ordine cliente ${ord.order_code} (${ord.fulfillment_method === 'home_delivery' ? 'Domicilio da Garbagnate' : `Ritiro ${pointName}`}) · Lotto ${ord.batch_week || ''}`,
        items,
      });
      await db.run(
        `INSERT INTO notification_deliveries
          (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
         VALUES (?, ?, 'dropsync_order_dispatch', 'dropsync', 'dropsync', 'DropSync Engine', ?, ?, 'sent', ?, NULL, ?)`,
        [
          `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          ord.id,
          externalRef,
          `Ordine ${externalRef} trasmesso automaticamente a DropSync (${items.length} SKU).`,
          dsOrder.id,
          now,
        ]
      );
      alreadySentIds.add(ord.id);
      summary.dispatched_orders++;
      summary.details.push({
        ref: externalRef,
        type: 'order',
        dropsync_order_id: dsOrder.id,
        items_count: items.length,
        status: 'sent',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Se DropSync segnala external_order_ref già presente, lo marchiamo come già inviato (idempotenza)
      const isDuplicate = /already|duplicate|esiste|order_rejected/i.test(msg) && /external_order_ref|ref/i.test(msg);
      if (isDuplicate) {
        await db.run(
          `INSERT INTO notification_deliveries
            (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
           VALUES (?, ?, 'dropsync_order_dispatch', 'dropsync', 'dropsync', 'DropSync Engine', ?, ?, 'sent', NULL, NULL, ?)`,
          [
            `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            ord.id,
            externalRef,
            `Ordine ${externalRef} già presente su DropSync (idempotente).`,
            now,
          ]
        );
        summary.skipped_already_sent++;
      } else {
        await db.run(
          `INSERT INTO notification_deliveries
            (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
           VALUES (?, ?, 'dropsync_order_dispatch', 'dropsync', 'dropsync', 'DropSync Engine', ?, ?, 'failed', NULL, ?, ?)`,
          [
            `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            ord.id,
            externalRef,
            `Errore invio ordine ${externalRef} a DropSync.`,
            msg.slice(0, 400),
            now,
          ]
        );
        summary.errors.push(`${externalRef}: ${msg}`);
        summary.details.push({
          ref: externalRef,
          type: 'order',
          dropsync_order_id: null,
          items_count: items.length,
          status: 'failed',
          error: msg,
        });
      }
    }
  }

  // Anche le richieste scorta Point non ancora trasmesse a DropSync
  const pendingPointReqs = await db.all<BottegaPointRequestRow>(
    `SELECT * FROM ds_point_requests WHERE logistics_status = 'requested' ORDER BY created_at ASC LIMIT 200`
  );
  for (const pr of pendingPointReqs) {
    if (alreadySentIds.has(pr.id)) {
      summary.skipped_already_sent++;
      continue;
    }
    const sku = await resolveSku(pr.menu_item_id, pr.variant_id || null);
    if (!sku || pr.quantity <= 0) continue;

    const pointName = locMap.get(pr.location_id as LocationId)?.short_name || pr.location_id;
    const externalRef = `PR-${pr.id}`;
    const now = nowIso();
    try {
      const dsOrder = await createDropSyncOrder(env, {
        external_order_ref: externalRef,
        customer_ref: `Scorta Point ${pointName}`,
        delivery_warehouse_code: 'HUB-GARBAGNATE',
        delivery_address: hubAddress,
        notes: `Richiesta scorta Point ${pointName} · Lotto ${pr.batch_week}${pr.note ? ` · ${pr.note}` : ''}`,
        items: [{ sku, quantity: pr.quantity }],
      });
      await db.run(
        `INSERT INTO notification_deliveries
          (id, order_id, event_type, channel, provider, recipient, subject, body_preview, status, provider_message_id, error_message, created_at)
         VALUES (?, ?, 'dropsync_order_dispatch', 'dropsync', 'dropsync', 'DropSync Engine', ?, ?, 'sent', ?, NULL, ?)`,
        [
          `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          pr.id,
          externalRef,
          `Richiesta scorta Point ${pointName} (${pr.quantity}x ${sku}) trasmessa a DropSync.`,
          dsOrder.id,
          now,
        ]
      );
      alreadySentIds.add(pr.id);
      summary.dispatched_point_requests++;
      summary.details.push({
        ref: externalRef,
        type: 'point_request',
        dropsync_order_id: dsOrder.id,
        items_count: 1,
        status: 'sent',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      summary.errors.push(`${externalRef}: ${msg}`);
      summary.details.push({
        ref: externalRef,
        type: 'point_request',
        dropsync_order_id: null,
        items_count: 1,
        status: 'failed',
        error: msg,
      });
    }
  }

  return summary;
}

/**
 * Genera la sezione Bottega Tipica da includere nell'email giornaliera consolidata delle 19:00
 * (ordini Bottega pagati oggi, eventuali ordini in attesa di pagamento, riepilogo lotto DropSync
 * e stato trasmissione automatica verso DropSync).
 */
export async function buildBottegaDailyEmailSection(
  db: DbClient,
  romeDateStr: string,
  locations: LocationRow[],
  dropSyncSummary?: DropSyncDailyDispatchSummary
): Promise<BottegaDailyEmailDigest> {
  const settings = await getBottegaSettings(db);
  const locMap = new Map(locations.map((l) => [l.id, l]));

  const bottegaOrders = await db.all<OrderRow>(
    `SELECT * FROM orders
     WHERE channel = ? AND status != 'cancelled'
     ORDER BY created_at DESC LIMIT 200`,
    [BOTTEGA_CHANNEL]
  );

  const isSameRomeDay = (iso: string | null | undefined): boolean => {
    if (!iso) return false;
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Rome',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      return fmt.format(new Date(iso)) === romeDateStr;
    } catch {
      return iso.startsWith(romeDateStr);
    }
  };

  const paidToday = bottegaOrders.filter(
    (o) =>
      (o.payment_status === 'paid' || o.payment_status === 'partially_refunded') &&
      (isSameRomeDay(o.paid_at) || isSameRomeDay(o.created_at))
  );
  const unpaidPending = bottegaOrders.filter(
    (o) =>
      o.payment_status !== 'paid' &&
      o.payment_status !== 'partially_refunded' &&
      o.payment_status !== 'refunded'
  );

  const relevantIds = Array.from(new Set([...paidToday.map((o) => o.id), ...unpaidPending.map((o) => o.id)]));
  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (let i = 0; i < relevantIds.length; i += 35) {
    const chunk = relevantIds.slice(i, i + 35);
    const ph = chunk.map(() => '?').join(', ');
    const rows = await db.all<OrderItemRow>(
      `SELECT * FROM order_items WHERE order_id IN (${ph})`,
      chunk
    );
    for (const r of rows) {
      const arr = itemsByOrder.get(r.order_id) ?? [];
      arr.push(r);
      itemsByOrder.set(r.order_id, arr);
    }
  }

  const systemActor: AdminSessionUser = {
    id: 'system_daily_digest',
    name: 'Consuntivo 19:00',
    role: 'super_admin',
    location_id: null,
  };
  const overview = await getBottegaAdminOverview(db, systemActor, {
    batchWeek: settings.next_batch_week,
    locationId: 'all',
    locations,
  });

  const batchTotalQty = overview.batch_aggregate_lines.reduce(
    (s, l) => s + Number(l.total_to_order_qty || 0),
    0
  );

  const lines: string[] = [
    '============================================================',
    `BOTTEGA TIPICA — RIEPILOGO GIORNALIERO (${romeDateStr})`,
    '============================================================',
    '',
  ];

  if (paidToday.length === 0) {
    lines.push('Nessun nuovo ordine Bottega Tipica pagato/confermato nella giornata di oggi.');
  } else {
    lines.push(`ORDINI BOTTEGA CONFERMATI / PAGATI OGGI (${paidToday.length}):`);
    for (const ord of paidToday) {
      const pointName = locMap.get(ord.location_id as LocationId)?.short_name || ord.location_id;
      const mode =
        ord.fulfillment_method === 'home_delivery'
          ? `Domicilio da Garbagnate (${ord.delivery_address || 'indirizzo in scheda'})`
          : `Ritiro Point ${pointName}`;
      const payLabel = ord.payment_provider === 'in_store' ? 'Pagato in negozio' : 'Pagato online';
      lines.push(
        `- ${ord.order_code} · ${ord.customer_name} · ${mode} · ${payLabel} (${Number(ord.total_amount).toFixed(2)} €)`
      );
      for (const it of itemsByOrder.get(ord.id) ?? []) {
        const tag = it.fulfillment_type === 'local_stock' ? 'Pronta consegna' : `Lotto ${it.batch_week || settings.next_batch_week}`;
        lines.push(
          `    • ${it.quantity}× ${it.item_name}${it.variant_label ? ` (${it.variant_label})` : ''} [${tag}]`
        );
      }
    }
  }

  if (unpaidPending.length > 0) {
    lines.push('');
    lines.push(`ORDINI BOTTEGA IN ATTESA DI PAGAMENTO (${unpaidPending.length}):`);
    for (const ord of unpaidPending) {
      const pointName = locMap.get(ord.location_id as LocationId)?.short_name || ord.location_id;
      lines.push(
        `- ${ord.order_code} · ${ord.customer_name} · Point ${pointName} · ${Number(ord.total_amount).toFixed(2)} € (da confermare in cassa o online)`
      );
    }
  }

  lines.push('');
  lines.push(
    `LOTTO SETTIMANALE DROPSYNC CORRENTE (${overview.selected_batch_week} · chiusura ${settings.cutoff_label}):`
  );
  if (overview.batch_aggregate_lines.length === 0) {
    lines.push('- Nessun articolo da ordinare ai fornitori nel lotto corrente.');
  } else {
    lines.push(
      `- ${overview.batch_aggregate_lines.length} referenze aggregate (${batchTotalQty} pezzi totali da ordinare):`
    );
    for (const l of overview.batch_aggregate_lines) {
      lines.push(
        `    • ${l.total_to_order_qty}× ${l.item_name}${l.variant_title ? ` (${l.variant_title})` : ''} [SKU: ${l.supplier_sku || '—'} · Clienti: ${l.customer_qty}, Scorta Point: ${l.point_stock_qty}]`
      );
    }
  }

  if (dropSyncSummary) {
    lines.push('');
    lines.push('TRASMISSIONE AUTOMATICA VERSO DROPSYNC:');
    if (!dropSyncSummary.configured) {
      lines.push('- DropSync API non configurato sul Worker.');
    } else if (
      dropSyncSummary.dispatched_orders === 0 &&
      dropSyncSummary.dispatched_point_requests === 0 &&
      dropSyncSummary.errors.length === 0
    ) {
      lines.push(
        `- Nessun nuovo ordine Bottega pendente da trasmettere a DropSync oggi (${dropSyncSummary.skipped_already_sent} già trasmessi in precedenza).`
      );
    } else {
      lines.push(
        `- Trasmessi a DropSync oggi: ${dropSyncSummary.dispatched_orders} ordini clienti, ${dropSyncSummary.dispatched_point_requests} richieste scorta Point.`
      );
      for (const d of dropSyncSummary.details) {
        lines.push(
          d.status === 'sent'
            ? `    • OK ${d.ref} -> DropSync ID ${d.dropsync_order_id} (${d.items_count} SKU)`
            : `    • ERRORE ${d.ref}: ${d.error}`
        );
      }
    }
  }

  return {
    paid_today_count: paidToday.length,
    unpaid_pending_count: unpaidPending.length,
    batch_week: overview.selected_batch_week,
    batch_items_count: batchTotalQty,
    section_text: lines.join('\n'),
  };
}

export async function listDropSyncOrdersForAdmin(
  actor: AdminSessionUser,
  env: DropSyncEnv
): Promise<DropSyncOrderResponse[]> {
  if (actor.role !== 'super_admin') {
    throw new AppError(
      'Permesso negato: consultazione ordini DropSync riservata al Super Admin.',
      403
    );
  }
  return listDropSyncOrders(env);
}
