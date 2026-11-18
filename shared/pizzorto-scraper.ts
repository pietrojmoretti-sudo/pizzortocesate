import type { LocationId, MenuSource } from './types';

export interface ScrapedMenuItem {
  id: string;
  canonical_slug: string;
  name: string;
  category: string;
  description: string;
  price: number;
  source: MenuSource;
  location_key: LocationId;
  source_url: string;
  image_url: string | null;
  sort_order: number;
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&apos;': "'",
  '&#39;': "'",
  '&#x27;': "'",
  '&quot;': '"',
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&agrave;': 'à',
  '&egrave;': 'è',
  '&eacute;': 'é',
  '&igrave;': 'ì',
  '&ograve;': 'ò',
  '&ugrave;': 'ù',
  '&Agrave;': 'À',
  '&Egrave;': 'È',
  '&euro;': '€',
  '&middot;': '·',
  '&ndash;': '–',
  '&mdash;': '—',
};

export function decodeHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&[a-zA-Z0-9#]+;/g, (entity) => ENTITY_MAP[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeImageUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('/')) return `https://pizzorto.it${trimmed}`;
  return `https://pizzorto.it/${trimmed}`;
}

function parseEuroPrice(raw: string): number | null {
  const match = raw.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!match) return null;
  const parsed = Number.parseFloat(match[1].replace(',', '.'));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

interface CrastoOption {
  name: string;
  price: number;
}

interface CrastoItem {
  slug?: string;
  name: string;
  description?: string;
  short_description?: string;
  price: number;
  image?: string;
  image_thumb?: string;
  available?: boolean;
  variants?: {
    options?: CrastoOption[];
  };
}

interface CrastoCategory {
  slug?: string;
  name: string;
  items?: CrastoItem[];
}

interface CrastoMenuResponse {
  success?: boolean;
  data?: {
    categories?: CrastoCategory[];
  };
}

interface BestSellerEntry {
  name?: string;
  slug?: string;
  image?: string;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 7000): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function fetchBestSellerImageMap(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const endpoints = [
    'https://pizzorto.it/best-selling.json',
    'https://pizzorto.it/best-selling-cesate.json',
  ];
  await Promise.all(
    endpoints.map(async (url) => {
      try {
        const res = await fetchWithTimeout(url, {
          headers: { 'User-Agent': 'PizzOrtoMultiPoint-DailySync/1.0' },
        });
        if (!res.ok) return;
        const rows = (await res.json()) as BestSellerEntry[];
        if (!Array.isArray(rows)) return;
        for (const r of rows) {
          const img = normalizeImageUrl(r.image);
          if (!img) continue;
          if (r.name) map.set(slugify(r.name), img);
          if (r.slug) map.set(slugify(r.slug), img);
        }
      } catch {
        // optional enrichment
      }
    })
  );
  return map;
}

export function parsePizzortoMenuHtml(
  html: string,
  source: 'pizzorto_cesate' | 'pizzorto_arese' | 'pizzorto_garbagnate',
  sourceUrl: string
): ScrapedMenuItem[] {
  const locationKey: LocationId =
    source === 'pizzorto_cesate'
      ? 'cesate'
      : source === 'pizzorto_garbagnate'
      ? 'garbagnate'
      : 'arese';
  const items: ScrapedMenuItem[] = [];
  const seenSlugs = new Set<string>();
  let orderCounter = 0;

  const sectionRegex = /<section[^>]*class="[^"]*listino__sezione[^"]*"[^>]*>([\s\S]*?)<\/section>/g;
  let sectionMatch: RegExpExecArray | null;

  while ((sectionMatch = sectionRegex.exec(html)) !== null) {
    const sectionHtml = sectionMatch[1];
    const catMatch = sectionHtml.match(/<h3[^>]*class="[^"]*listino__categoria[^"]*"[^>]*>([\s\S]*?)<\/h3>/);
    const category = catMatch ? decodeHtml(catMatch[1]) : 'Menu';

    const voceBlocks = sectionHtml.split(/<div class="listino__voce">/).slice(1);

    for (const block of voceBlocks) {
      const nomeMatch = block.match(/<span class="listino__nome">([\s\S]*?)<\/span>/);
      if (!nomeMatch) continue;
      const baseName = decodeHtml(nomeMatch[1]);
      if (!baseName) continue;

      const descMatch = block.match(/<dd class="listino__desc">([\s\S]*?)<\/dd>/);
      const description = descMatch ? decodeHtml(descMatch[1]) : '';

      const formatsMatch = block.match(/<span class="listino__prezzo listino__prezzo--formati">([\s\S]*?)<\/span>\s*<\/dt>/);
      if (formatsMatch) {
        const innerSpans = [...formatsMatch[1].matchAll(/<span>([\s\S]*?)<\/span>/g)];
        for (const span of innerSpans) {
          const text = decodeHtml(span[1]);
          const price = parseEuroPrice(text);
          if (price === null) continue;
          const label = text.replace(/€\s*\d+(?:[.,]\d{1,2})?/, '').trim();
          const fullName = label ? `${baseName} (${label})` : baseName;
          const cSlug = slugify(fullName);
          if (seenSlugs.has(cSlug)) continue;
          seenSlugs.add(cSlug);
          orderCounter += 1;
          items.push({
            id: `${locationKey}__${cSlug}`,
            canonical_slug: cSlug,
            name: fullName,
            category,
            description,
            price,
            source,
            location_key: locationKey,
            source_url: sourceUrl,
            image_url: null,
            sort_order: orderCounter,
          });
        }
        continue;
      }

      const singlePriceMatch = block.match(/<span class="listino__prezzo[^"]*">([\s\S]*?)<\/span>/);
      const price = singlePriceMatch ? parseEuroPrice(decodeHtml(singlePriceMatch[1])) : null;
      if (price === null) continue;

      const cSlug = slugify(baseName);
      if (seenSlugs.has(cSlug)) continue;
      seenSlugs.add(cSlug);
      orderCounter += 1;
      items.push({
        id: `${locationKey}__${cSlug}`,
        canonical_slug: cSlug,
        name: baseName,
        category,
        description,
        price,
        source,
        location_key: locationKey,
        source_url: sourceUrl,
        image_url: null,
        sort_order: orderCounter,
      });
    }
  }

  return items;
}

async function fetchCrastoMenu(
  tenant: 'pizzorto-cesate' | 'pizzorto-garbagnate' | 'pizzorto',
  source: 'pizzorto_cesate' | 'pizzorto_arese' | 'pizzorto_garbagnate',
  sourceUrl: string,
  extraImagesBySlug: Map<string, string>
): Promise<ScrapedMenuItem[]> {
  const apiUrl = `https://api.crasto.it/wp-json/miobrand/v1/menu?tenant=${tenant}`;
  const res = await fetchWithTimeout(apiUrl, {
    headers: {
      'User-Agent': 'PizzOrtoMultiPoint-DailySync/1.0',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Crasto API HTTP ${res.status} per ${tenant}`);
  }
  const payload = (await res.json()) as CrastoMenuResponse;
  const categories = payload.data?.categories;
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new Error(`Nessuna categoria restituita da Crasto per ${tenant}`);
  }

  const locationKey: LocationId =
    source === 'pizzorto_cesate'
      ? 'cesate'
      : source === 'pizzorto_garbagnate'
      ? 'garbagnate'
      : 'arese';
  const items: ScrapedMenuItem[] = [];
  const seenSlugs = new Set<string>();
  let orderCounter = 0;

  for (const cat of categories) {
    const categoryName = decodeHtml(cat.name || 'Menu');
    for (const rawItem of cat.items || []) {
      if (rawItem.available === false) continue;
      const baseName = decodeHtml(rawItem.name || '');
      if (!baseName) continue;

      const description = decodeHtml(rawItem.description || rawItem.short_description || '');
      const baseSlug = slugify(baseName);
      const imageUrl =
        normalizeImageUrl(rawItem.image) ||
        normalizeImageUrl(rawItem.image_thumb) ||
        extraImagesBySlug.get(baseSlug) ||
        (rawItem.slug ? extraImagesBySlug.get(slugify(rawItem.slug)) : undefined) ||
        null;

      if (imageUrl && !extraImagesBySlug.has(baseSlug)) {
        extraImagesBySlug.set(baseSlug, imageUrl);
      }

      const options = rawItem.variants?.options;
      if (Array.isArray(options) && options.length > 1) {
        for (const opt of options) {
          const label = decodeHtml(opt.name || '');
          const fullName = label ? `${baseName} (${label})` : baseName;
          const cSlug = slugify(fullName);
          if (seenSlugs.has(cSlug)) continue;
          seenSlugs.add(cSlug);
          orderCounter += 1;
          items.push({
            id: `${locationKey}__${cSlug}`,
            canonical_slug: cSlug,
            name: fullName,
            category: categoryName,
            description,
            price: Math.round((Number(opt.price || 0) / 100) * 100) / 100,
            source,
            location_key: locationKey,
            source_url: sourceUrl,
            image_url: imageUrl,
            sort_order: orderCounter,
          });
        }
      } else {
        const priceCents = Array.isArray(options) && options.length === 1 ? options[0].price : rawItem.price;
        const cSlug = slugify(baseName);
        if (seenSlugs.has(cSlug)) continue;
        seenSlugs.add(cSlug);
        orderCounter += 1;
        items.push({
          id: `${locationKey}__${cSlug}`,
          canonical_slug: cSlug,
          name: baseName,
          category: categoryName,
          description,
          price: Math.round((Number(priceCents || 0) / 100) * 100) / 100,
          source,
          location_key: locationKey,
          source_url: sourceUrl,
          image_url: imageUrl,
          sort_order: orderCounter,
        });
      }
    }
  }

  return items;
}

export async function fetchPizzortoSource(
  source: 'pizzorto_cesate' | 'pizzorto_arese' | 'pizzorto_garbagnate',
  sharedImagesBySlug?: Map<string, string>
): Promise<{ items: ScrapedMenuItem[]; sourceUrl: string; notPublishedYet?: boolean }> {
  const sourceUrl =
    source === 'pizzorto_cesate'
      ? 'https://pizzorto.it/cesate/menu'
      : source === 'pizzorto_garbagnate'
      ? 'https://pizzorto.it/garbagnate/menu'
      : 'https://pizzorto.it/arese/menu';

  const tenant =
    source === 'pizzorto_cesate'
      ? 'pizzorto-cesate'
      : source === 'pizzorto_garbagnate'
      ? 'pizzorto-garbagnate'
      : 'pizzorto';
  const imageMap = sharedImagesBySlug ?? (await fetchBestSellerImageMap());

  // Primary: structured Crasto JSON API
  try {
    const items = await fetchCrastoMenu(tenant, source, sourceUrl, imageMap);
    if (items.length > 0) {
      return { items, sourceUrl };
    }
  } catch (err) {
    if (source !== 'pizzorto_garbagnate') {
      console.warn(`Crasto API fallback to HTML for ${source}:`, err);
    }
  }

  // Fallback: static HTML listino on pizzorto.it
  const response = await fetchWithTimeout(sourceUrl, {
    headers: {
      'User-Agent': 'PizzOrtoMultiPoint-DailySync/1.0 (+https://pizzorto.it)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });

  if (!response.ok) {
    if (source === 'pizzorto_garbagnate' && (response.status === 404 || response.status === 410)) {
      return { items: [], sourceUrl, notPublishedYet: true };
    }
    throw new Error(`Impossibile scaricare ${sourceUrl} (HTTP ${response.status})`);
  }

  const html = await response.text();
  const items = parsePizzortoMenuHtml(html, source, sourceUrl).map((item) => ({
    ...item,
    image_url: imageMap.get(slugify(item.name)) ?? null,
  }));

  if (items.length === 0) {
    if (source === 'pizzorto_garbagnate') {
      return { items: [], sourceUrl, notPublishedYet: true };
    }
    throw new Error(`Nessun prodotto rilevato nel listino di ${sourceUrl}`);
  }

  return { items, sourceUrl };
}

export async function buildSharedImageMap(): Promise<Map<string, string>> {
  const map = await fetchBestSellerImageMap();
  try {
    const res = await fetchWithTimeout('https://api.crasto.it/wp-json/miobrand/v1/menu?tenant=pizzorto');
    if (res.ok) {
      const payload = (await res.json()) as CrastoMenuResponse;
      for (const cat of payload.data?.categories || []) {
        for (const item of cat.items || []) {
          const img = normalizeImageUrl(item.image) || normalizeImageUrl(item.image_thumb);
          if (!img) continue;
          if (item.name) map.set(slugify(item.name), img);
          if (item.slug) map.set(slugify(item.slug), img);
        }
      }
      if (map.has('crocchette-di-patata') && !map.has('crocchette-di-patate')) {
        map.set('crocchette-di-patate', map.get('crocchette-di-patata')!);
      }
    }
  } catch {
    // ignore
  }
  return map;
}
