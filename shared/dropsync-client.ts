import {
  AppError,
  cleanSecretEnvValue,
  hasDisallowedControlChars,
  timingSafeEqualString,
} from './security';

export const DEFAULT_DROPSYNC_BASE_URL = 'https://dropsync.phoenixonline.it';

export interface DropSyncEnv {
  DROPSYNC_BASE_URL?: string;
  DROPSYNC_API_URL?: string;
  DROPSYNC_API_KEY?: string;
  DROPSYNC_API_TOKEN?: string;
  DROPSYNC_WEBHOOK_SECRET?: string;
  DROPSYNC_CHECKOUT_MODE?: string;
}

export interface DropSyncCategoryItem {
  id: string;
  slug: string;
  name: string;
  parent_id?: string | null;
  full_path?: string | null;
  sort_order?: number;
  is_active?: boolean;
  products_count?: number;
}

export interface DropSyncSupplierItem {
  id: string;
  code: string;
  sku_prefix?: string | null;
  business_name: string;
  trade_name?: string | null;
  region?: string | null;
  lead_time_days?: number | null;
  currency?: string;
  applied_markup_percent?: number | null;
  products_count?: number;
  last_synced_at?: string | null;
}

export interface DropSyncProduct {
  id: string;
  sku: string;
  supplier_id: string;
  supplier_code?: string | null;
  supplier_name?: string | null;
  ean_gtin?: string | null;
  brand?: string | null;
  title: string;
  short_description?: string | null;
  long_description?: string | null;
  unit_measure?: string | null;
  pack_quantity?: number | null;
  format?: string | null;
  category?: string | null;
  category_slug?: string | null;
  region?: string | null;
  currency?: string;
  price_net?: number | null;
  vat_rate?: number | null;
  price_gross?: number | null;
  applied_markup_percent?: number | null;
  is_orderable?: boolean;
  availability_status?: string | null;
  is_new?: boolean;
  primary_image?: string | null;
  images?: string[] | null;
  attributes?: Record<string, string | number | boolean | null> | null;
  updated_at?: string | null;
}

export interface DropSyncProductsPageResponse {
  tenant?: string;
  total: number;
  page: number;
  limit: number;
  items: DropSyncProduct[];
}

export interface DropSyncOrderCreatePayload {
  external_order_ref: string;
  customer_ref?: string;
  delivery_warehouse_code?: string;
  delivery_address?: string;
  notes?: string;
  items: Array<{
    sku?: string;
    product_id?: string;
    quantity: number;
  }>;
}

export interface DropSyncOrderItemResponse {
  id: string;
  sku: string;
  product_title: string;
  quantity: number;
  vat_rate?: number;
  tenant_price_net?: number;
  tenant_price_gross?: number;
  status: string;
}

export interface DropSyncOrderResponse {
  id: string;
  order_id?: string;
  tenant_id?: string;
  external_order_ref: string;
  status: string;
  payment_status?: string;
  checkout_session_id?: string | null;
  amount_total_cents?: number | null;
  application_fee_cents?: number | null;
  refunded_amount_cents?: number | null;
  amounts?: {
    total_cents?: number;
    refunded_amount_cents?: number;
  } | null;
  total_items_count?: number;
  total_tenant_net?: number;
  created_at?: string;
  items?: DropSyncOrderItemResponse[];
}

export interface DropSyncStripeCheckoutRequest {
  external_order_ref: string;
  mode: 'sandbox' | 'live';
  customer: {
    name: string;
    email: string;
  };
  delivery_warehouse_code?: string;
  delivery_address?: string;
  success_url: string;
  cancel_url: string;
  items: Array<{
    sku: string;
    quantity: number;
    prezzo_pubblico: number;
  }>;
}

export interface DropSyncStripeCheckoutResponse {
  order_id: string;
  checkout_session_id: string;
  checkout_url: string;
  amount_total_cents: number;
  application_fee_cents: number;
  payment_status: string;
}

export function getDropSyncConfig(env?: DropSyncEnv): {
  baseUrl: string;
  token: string;
  webhookSecret: string;
  checkoutMode: 'sandbox' | 'live';
  configured: boolean;
} {
  const rawUrl =
    cleanSecretEnvValue(env?.DROPSYNC_BASE_URL) ||
    cleanSecretEnvValue(env?.DROPSYNC_API_URL) ||
    DEFAULT_DROPSYNC_BASE_URL;
  const baseUrl = rawUrl.replace(/\/+$/, '');
  const token =
    cleanSecretEnvValue(env?.DROPSYNC_API_KEY) ||
    cleanSecretEnvValue(env?.DROPSYNC_API_TOKEN);
  const webhookSecret = cleanSecretEnvValue(env?.DROPSYNC_WEBHOOK_SECRET);
  const rawMode = cleanSecretEnvValue(env?.DROPSYNC_CHECKOUT_MODE).toLowerCase();
  const checkoutMode: 'sandbox' | 'live' = rawMode === 'live' ? 'live' : 'sandbox';
  return {
    baseUrl,
    token,
    webhookSecret,
    checkoutMode,
    configured: Boolean(token),
  };
}

/**
 * Converte timestamp SQLite/UTC DropSync ("2026-11-24 18:32:20") in ISO-8601 UTC ("2026-11-24T18:32:20Z")
 * compatibile con il parametro query `updated_since`.
 */
export function normalizeDropSyncTimestampToIso(
  raw: string | null | undefined,
  fallbackIso?: string
): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallbackIso || new Date().toISOString();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    return `${trimmed.replace(' ', 'T')}Z`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return fallbackIso || new Date().toISOString();
}

/**
 * Calcola il prezzo di vendita al pubblico per Bottega Tipica:
 * - Il prezzo DropSync (`price_gross`) è IVA inclusa ("ivato").
 * - Ricarico standard +50% (o markupPct configurato per fornitore) sull'ivato.
 * - Arrotondamento per difetto ai 0,10 € inferiori (es. 12.50 -> 18.75 -> 18.70; 9.90 -> 14.85 -> 14.80).
 */
export function calculateBottegaSellingPrice(
  supplierPrice: number,
  markupPct = 50
): number {
  if (!Number.isFinite(supplierPrice) || supplierPrice < 0) return 0;
  const rawWithMarkup = supplierPrice * (1 + markupPct / 100);
  const floored = Math.floor(rawWithMarkup * 10 + 1e-9) / 10;
  return Math.max(0, Math.round(floored * 100) / 100);
}

export function sanitizeDropSyncUrl(
  rawUrl: string | null | undefined,
  baseUrl = DEFAULT_DROPSYNC_BASE_URL
): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000 || hasDisallowedControlChars(trimmed)) {
    throw new AppError('URL DropSync non valido (caratteri non consentiti o troppo lungo).', 400);
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    throw new AppError('URL immagine o prodotto non consentito.', 400);
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (trimmed.startsWith('/assets/') || trimmed.startsWith('/src/')) {
      return trimmed;
    }
    return `${baseUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  throw new AppError(`URL non supportato: ${trimmed.slice(0, 60)}`, 400);
}

export function sanitizeOptionalUrl(
  rawUrl: string | null | undefined,
  baseUrl = DEFAULT_DROPSYNC_BASE_URL
): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  return sanitizeDropSyncUrl(rawUrl, baseUrl);
}

export async function verifyDropSyncWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string | undefined
): Promise<boolean> {
  const secret = cleanSecretEnvValue(webhookSecret);
  const provided = (signatureHeader || '').trim();
  if (!secret || !provided || !provided.startsWith('sha256=')) {
    return false;
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return timingSafeEqualString(`sha256=${expectedHex}`, provided.toLowerCase());
}

export async function dropSyncFetch<T>(
  env: DropSyncEnv,
  path: string,
  options?: {
    method?: 'GET' | 'POST';
    body?: unknown;
    etag?: string | null;
  } | string | null
): Promise<{ status: number; etag: string | null; data: T | null }> {
  const { baseUrl, token, configured } = getDropSyncConfig(env);
  if (!configured) {
    throw new AppError(
      'DROPSYNC_API_TOKEN non configurato sul server. Imposta la chiave API DropSync nelle variabili ambiente o usa l’importazione manuale JSON/CSV.',
      400
    );
  }

  const normalizedOpts =
    typeof options === 'string' || options === null
      ? { method: 'GET' as const, etag: options }
      : options || {};
  const method = normalizedOpts.method || 'GET';

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (normalizedOpts.etag && normalizedOpts.etag.trim()) {
    headers['If-None-Match'] = normalizedOpts.etag.trim();
  }
  let bodyStr: string | undefined;
  if (method === 'POST' && normalizedOpts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(normalizedOpts.body);
  }

  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    body: bodyStr,
  });

  if (res.status === 304) {
    return {
      status: 304,
      etag: res.headers.get('etag') || normalizedOpts.etag || null,
      data: null,
    };
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new AppError(
      `Errore DropSync API (${res.status}): ${bodyText.slice(0, 220) || res.statusText}`,
      res.status >= 400 && res.status < 500 ? 400 : 502
    );
  }

  const data = (await res.json()) as T;
  return {
    status: res.status,
    etag: res.headers.get('etag') || null,
    data,
  };
}

export async function getDropSyncCategories(
  env: DropSyncEnv
): Promise<DropSyncCategoryItem[]> {
  const resp = await dropSyncFetch<{ items: DropSyncCategoryItem[] }>(env, '/categories');
  return resp.data?.items || [];
}

export async function getDropSyncSuppliers(
  env: DropSyncEnv
): Promise<DropSyncSupplierItem[]> {
  const resp = await dropSyncFetch<{ tenant?: string; items: DropSyncSupplierItem[] }>(
    env,
    '/suppliers'
  );
  return resp.data?.items || [];
}

export async function getDropSyncProducts(
  env: DropSyncEnv,
  params: { page?: number; limit?: number; updated_since?: string | null }
): Promise<DropSyncProductsPageResponse> {
  const qs = new URLSearchParams({
    page: String(params.page ?? 1),
    limit: String(Math.min(200, Math.max(1, params.limit ?? 200))),
  });
  if (params.updated_since && params.updated_since.trim()) {
    qs.set('updated_since', params.updated_since.trim());
  }
  const resp = await dropSyncFetch<DropSyncProductsPageResponse>(
    env,
    `/products?${qs.toString()}`
  );
  return (
    resp.data || {
      total: 0,
      page: params.page ?? 1,
      limit: params.limit ?? 200,
      items: [],
    }
  );
}

export async function createDropSyncStripeCheckout(
  env: DropSyncEnv,
  payload: DropSyncStripeCheckoutRequest
): Promise<DropSyncStripeCheckoutResponse> {
  const resp = await dropSyncFetch<DropSyncStripeCheckoutResponse>(env, '/stripe/checkout', {
    method: 'POST',
    body: payload,
  });
  if (!resp.data || !resp.data.checkout_url || !resp.data.checkout_session_id) {
    throw new AppError('Risposta incompleta da DropSync Stripe Checkout.', 502);
  }
  return resp.data;
}

export async function getDropSyncOrder(
  env: DropSyncEnv,
  idOrExternalRef: string
): Promise<DropSyncOrderResponse> {
  const cleaned = idOrExternalRef.trim();
  if (!cleaned) {
    throw new AppError('Riferimento ordine DropSync mancante.', 400);
  }
  const resp = await dropSyncFetch<DropSyncOrderResponse>(
    env,
    `/orders/${encodeURIComponent(cleaned)}`
  );
  if (!resp.data) {
    throw new AppError('Ordine non trovato su DropSync.', 404);
  }
  return resp.data;
}

export async function createDropSyncOrder(
  env: DropSyncEnv,
  payload: DropSyncOrderCreatePayload
): Promise<DropSyncOrderResponse> {
  const resp = await dropSyncFetch<DropSyncOrderResponse>(env, '/orders', {
    method: 'POST',
    body: payload,
  });
  if (!resp.data) {
    throw new AppError('Risposta vuota da DropSync durante creazione ordine.', 502);
  }
  return resp.data;
}

export async function listDropSyncOrders(
  env: DropSyncEnv
): Promise<DropSyncOrderResponse[]> {
  const resp = await dropSyncFetch<{ items: DropSyncOrderResponse[] }>(env, '/orders');
  return resp.data?.items || [];
}
