import { AppError, cleanSecretEnvValue, hasDisallowedControlChars } from './security';

export const DEFAULT_DROPSYNC_BASE_URL = 'https://dropsync-engine.pietroj-moretti.workers.dev';

export interface DropSyncEnv {
  DROPSYNC_API_URL?: string;
  DROPSYNC_API_TOKEN?: string;
}

export interface DropSyncSourceItem {
  id: string;
  name: string;
  base_url: string;
  domain: string;
  strategy: string;
  status: string;
  product_count?: number;
  last_synced_at?: string | null;
  updated_at?: string;
}

export interface DropSyncVariant {
  variant_id: string;
  sku?: string | null;
  title: string;
  options?: Record<string, string>;
  price?: number | null;
  compare_at_price?: number | null;
  currency?: string;
  availability?: string;
  stock_quantity?: number | null;
  image_webp_url?: string | null;
}

export interface DropSyncMediaItem {
  position?: number;
  is_primary?: boolean;
  original_url?: string | null;
  webp_url?: string | null;
  thumb_webp_url?: string | null;
  alt_text?: string | null;
}

export interface DropSyncProduct {
  id: string;
  source: {
    id: string;
    domain?: string;
    product_url?: string;
    external_id?: string | null;
    last_synced_at?: string;
  };
  core: {
    title: string;
    sku?: string | null;
    gtin_ean?: string | null;
    brand?: string | null;
    categories?: string[];
    availability?: string;
    stock_quantity?: number | null;
  };
  pricing: {
    currency?: string;
    price?: number | null;
    compare_at_price?: number | null;
    vat_included?: boolean | null;
  };
  variants?: DropSyncVariant[];
  descriptions?: {
    short_description?: string | null;
    clean_text?: string | null;
    ai_enriched_text?: string | null;
  };
  media?: DropSyncMediaItem[];
  attributes?: Record<string, string | number | boolean | null>;
  created_at?: string;
  updated_at?: string;
}

export interface DropSyncChangeItem {
  id: string;
  source_id: string;
  domain?: string;
  product_url?: string;
  sku?: string | null;
  title?: string;
  pricing?: {
    price?: number | null;
    compare_at_price?: number | null;
    currency?: string;
  };
  availability?: string;
  updated_at?: string;
  last_synced_at?: string;
}

export function getDropSyncConfig(env?: DropSyncEnv): {
  baseUrl: string;
  token: string;
  configured: boolean;
} {
  const rawUrl = cleanSecretEnvValue(env?.DROPSYNC_API_URL) || DEFAULT_DROPSYNC_BASE_URL;
  const baseUrl = rawUrl.replace(/\/+$/, '');
  const token = cleanSecretEnvValue(env?.DROPSYNC_API_TOKEN);
  return {
    baseUrl,
    token,
    configured: Boolean(token),
  };
}

/**
 * Calcola il prezzo di vendita al pubblico per Bottega Tipica:
 * - Il prezzo DropSync è sempre IVA inclusa ("ivato").
 * - Ricarico standard +50% (o markupPct configurato) sull'ivato.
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
  if (trimmed.startsWith('/media/')) {
    return `${baseUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) {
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

export async function dropSyncFetch<T>(
  env: DropSyncEnv,
  path: string,
  etag?: string | null
): Promise<{ status: number; etag: string | null; data: T | null }> {
  const { baseUrl, token, configured } = getDropSyncConfig(env);
  if (!configured) {
    throw new AppError(
      'DROPSYNC_API_TOKEN non configurato sul server. Imposta il token API DropSync nelle variabili ambiente o usa l’importazione manuale JSON/CSV.',
      400
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (etag && etag.trim()) {
    headers['If-None-Match'] = etag.trim();
  }

  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method: 'GET',
    headers,
  });

  if (res.status === 304) {
    return {
      status: 304,
      etag: res.headers.get('etag') || etag || null,
      data: null,
    };
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new AppError(
      `Errore DropSync API (${res.status}): ${bodyText.slice(0, 180) || res.statusText}`,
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
