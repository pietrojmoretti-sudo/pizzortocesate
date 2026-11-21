# Specifica di Integrazione API — DropSync Engine (Cloudflare)

Documento tecnico per collegare un applicativo esterno (ERP, gestionale, PIM, e-commerce WooCommerce/Shopify/PrestaShop/custom) all'istanza **DropSync Engine** pubblicata su Cloudflare Workers, D1 e R2, al fine di importare l'intero catalogo normalizzato e mantenerlo sincronizzato nel tempo.

---

## 1. Architettura ed Endpoint Base

| Risorsa | URL / Valore | Autenticazione |
| --- | --- | --- |
| **Base URL Applicativo** | `https://dropsync-engine.pietroj-moretti.workers.dev` | Login utente (per UI web) |
| **Base URL API v1** | `https://dropsync-engine.pietroj-moretti.workers.dev/api/v1` | **Bearer Token** / `X-API-Key` |
| **Base URL Media R2** | `https://dropsync-engine.pietroj-moretti.workers.dev/media/<filename>` | Pubblico (cache immutabile 1 anno) |
| **Specifica OpenAPI 3.1** | `GET /api/v1/openapi.json` | Sessione utente o Bearer Token |
| **Healthcheck** | `GET /api/health` | Pubblico |

### Aggiornamenti automatici lato Cloudflare
Il Worker esegue automaticamente un **Cron Trigger giornaliero alle 03:00 UTC** (`0 3 * * *`) che aggiorna prezzi e disponibilità (`mode: "prices_only"`) per i fornitori attivi con scraping URL automatico (`strategy` diversa da `html_catalog` e `pdf_catalog`). Per i cataloghi caricati manualmente tramite file `.html` o listino `.pdf`, i dati si aggiornano ogni volta che viene eseguito un nuovo import.

---

## 2. Autenticazione e Sicurezza delle Chiamate

Tutte le rotte `/api/v1/*` sono protette e richiedono un **API Bearer Token** valido (`ds_live_...`).

### Header supportati
Inviare uno dei seguenti header in ogni richiesta HTTP:
```http
Authorization: Bearer <API_BEARER_TOKEN>
```
oppure:
```http
X-API-Key: <API_BEARER_TOKEN>
```

### Come generare il Bearer Token
**Opzione A — Da Console Web (consigliata):**
1. Accedere a `https://dropsync-engine.pietroj-moretti.workers.dev` con un account autorizzato.
2. Aprire la scheda **Token & Endpoint API**.
3. Inserire un nome identificativo (es. `ERP Produzione`) e generare il token (`ds_live_...`).

**Opzione B — Programmatica (via `/api/auth/login` + `/api/auth/tokens`):**
```http
POST https://dropsync-engine.pietroj-moretti.workers.dev/api/auth/login
Content-Type: application/json

{
  "email": "<EMAIL_AUTORIZZATA>",
  "password": "<PASSWORD>"
}
```
La risposta restituisce `session_token` da usare per generare un token API persistente:
```http
POST https://dropsync-engine.pietroj-moretti.workers.dev/api/auth/tokens
Content-Type: application/json
X-Session-Token: <SESSION_TOKEN>

{
  "name": "Connettore Gestionale Esterno"
}
```
Risposta `201 Created`:
```json
{
  "token": "ds_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "meta": {
    "id": "tok_xxxxxxxxxxxx",
    "name": "Connettore Gestionale Esterno",
    "token_prefix": "ds_live_xxxx...",
    "created_at": "2026-11-19T12:00:00.000Z",
    "last_used_at": null,
    "revoked_at": null
  }
}
```

### Codici di errore autenticazione
- `401 unauthorized`: header `Authorization` / `X-API-Key` mancante.
- `401 invalid_token`: token errato o revocato.

---

## 3. Dettaglio delle Chiamate API (Lettura Catalogo & Fornitori)

### 3.1 Elenco Fornitori (`GET /api/v1/sources`)
Restituisce tutti i fornitori configurati con il conteggio totale articoli, la strategia di importazione e la data dell'ultimo aggiornamento. Utile per mappare/raggruppare i prodotti per fornitore nell'applicativo destinatario.

- **Metodo & URL:** `GET /api/v1/sources`
- **Cache HTTP:** `ETag` + `Cache-Control: private, max-age=30` (supporta `If-None-Match` -> `304 Not Modified`).
- **Esempio risposta (`200 OK`):**
```json
{
  "items": [
    {
      "id": "src_5d3caafd1b18",
      "name": "Macchia del Barone",
      "base_url": "https://www.macchiadelbarone.it/",
      "domain": "www.macchiadelbarone.it",
      "strategy": "html_catalog",
      "status": "active",
      "robots_allowed": true,
      "sync_interval_minutes": 360,
      "last_analyzed_at": null,
      "last_synced_at": "2026-11-19T12:33:10.000Z",
      "metadata": {},
      "created_at": "2026-11-19T10:15:00.000Z",
      "updated_at": "2026-11-19T12:33:10.000Z",
      "product_count": 184
    }
  ]
}
```

---

### 3.2 Lista Articoli Completa e Paginata (`GET /api/v1/products`)
Endpoint principale per l'**importazione iniziale** del catalogo completo e per il **re-sync completo dei metadati** filtrato per data o fornitore.

- **Metodo & URL:** `GET /api/v1/products`
- **Cache HTTP:** `ETag` + `Cache-Control: private, max-age=60` (supporta `If-None-Match` -> `304 Not Modified`).
- **Query Parameters:**

| Parametro | Tipo | Default | Vincoli / Descrizione |
| --- | --- | --- | --- |
| `limit` | `number` | `25` | Numero massimo di articoli per pagina (`1` .. `500`) |
| `offset` | `number` | `0` | Offset di paginazione (`>= 0`) |
| `source_id` | `string` | — | Filtra per ID fornitore (es. `src_5d3caafd1b18`) |
| `updated_since` | `string` (ISO-8601) | — | Restituisce solo articoli con `updated_at >= updated_since` |
| `availability` | `string` | — | Uno tra: `in_stock`, `out_of_stock`, `preorder`, `backorder`, `unknown` |
| `category` | `string` | — | Ricerca parziale case-insensitive sulle categorie (`categories_json`) |
| `q` | `string` | — | Ricerca parziale case-insensitive su `title`, `sku` o `brand` |

- **Nota sulle prestazioni:** nella lista paginata il campo `pricing.price_history_last` è restituito vuoto (`[]`) per ridurre il payload. Per leggere lo storico prezzi di uno specifico articolo usare `GET /api/v1/products/:id`.
- **Ordinamento:** decrescente per `updated_at` (`ORDER BY p.updated_at DESC`).
- **Struttura Risposta (`200 OK`):**
```json
{
  "pagination": {
    "total": 184,
    "limit": 500,
    "offset": 0,
    "has_more": false
  },
  "items": [
    {
      "id": "prod_7a91c3e2b104",
      "source": { ... },
      "core": { ... },
      "pricing": { ... },
      "variants": [ ... ],
      "descriptions": { ... },
      "media": [ ... ],
      "attributes": { ... },
      "seo": { ... },
      "extraction_meta": { ... },
      "created_at": "2026-11-19T12:33:09.120Z",
      "updated_at": "2026-11-19T12:33:09.120Z"
    }
  ]
}
```

---

### 3.3 Dettaglio Singolo Articolo + Storico Prezzi (`GET /api/v1/products/:id`)
Restituisce la scheda completa di un singolo prodotto inclusi gli ultimi **5 punti di variazione prezzo/disponibilità** in `pricing.price_history_last`.

- **Metodo & URL:** `GET /api/v1/products/{id}` (es. `GET /api/v1/products/prod_7a91c3e2b104`)
- **Risposta `404 Not Found`:** `{ "error": "not_found", "message": "Product not found." }`

---

### 3.4 Feed Incrementale Variazioni Prezzi & Disponibilità (`GET /api/v1/products/changes`)
Endpoint leggero progettato per il **polling frequente** da gestionale/e-commerce per aggiornare rapidamente prezzi e giacenze senza riscaricare descrizioni, attributi e SEO.

- **Metodo & URL:** `GET /api/v1/products/changes`
- **Cache HTTP:** `ETag` + `Cache-Control: private, max-age=30`
- **Query Parameters:**
  - `since` (ISO-8601, opzionale): default ultime **24 ore**. Filtra `p.updated_at >= since`.
- **Limite fisso per chiamata:** restituisce fino a **200 record** ordinati per `updated_at DESC`.
- **Struttura Risposta (`200 OK`):**
```json
{
  "since": "2026-11-19T10:00:00.000Z",
  "count": 2,
  "items": [
    {
      "id": "prod_7a91c3e2b104",
      "source_id": "src_5d3caafd1b18",
      "domain": "www.macchiadelbarone.it",
      "product_url": "https://www.macchiadelbarone.it/negozio/olio-extravergine-affiorato-0-50/",
      "sku": "6028",
      "title": "Olio Extravergine Affiorato 0.50L",
      "pricing": {
        "price": 7,
        "compare_at_price": null,
        "currency": "EUR"
      },
      "availability": "in_stock",
      "updated_at": "2026-11-19T12:33:09.120Z",
      "last_synced_at": "2026-11-19T12:33:09.120Z"
    }
  ]
}
```

---

### 3.5 Endpoint Operativi Complementari

| Endpoint | Scopo | Note |
| --- | --- | --- |
| `POST /api/v1/sources/:id/sync` | Avvia sincronizzazione remota di una fonte (`{ "mode": "full" \| "prices_only", "limit": 15 }`) | Utile solo per siti accessibili senza blocco anti-bot |
| `GET /api/v1/jobs` | Elenco ultimi 50 job di importazione/sincronizzazione | Restituisce `created_count`, `updated_count`, `failed_count`, `status` |
| `GET /api/v1/logs?level=error&limit=80` | Log di ingestion/errori | Utile per monitoraggio |
| `POST /api/v1/cache/purge` | Svuota manualmente la cache D1 delle API | Da usare se serve bypassare i 30-60s di cache |

---

## 4. Schema Completo dei Dati Prodotto (`NormalizedProduct`)

Ogni oggetto restituito da `GET /api/v1/products` e `GET /api/v1/products/:id` rispetta esattamente questo contratto JSON:

### 4.1 Identificativi e Provenienza (`id`, `source`, timestamp)
| Campo | Tipo | Descrizione |
| --- | --- | --- |
| `id` | `string` | Chiave primaria stabile su DropSync (es. `prod_7a91c3e2b104`). Usarla come `external_id` univoco nel sistema destinatario. |
| `source.id` | `string` | ID del fornitore (es. `src_5d3caafd1b18`). |
| `source.domain` | `string` | Dominio fornitore (es. `www.macchiadelbarone.it`). |
| `source.product_url` | `string` | URL canonico del prodotto presso il fornitore (chiave naturale di deduplicazione). |
| `source.external_id` | `string \| null` | ID prodotto sul sito/listino originale (es. WooCommerce ID `12699`). |
| `source.extraction_method` | `string` | Metodo origine: `browser_html_catalog`, `browser_html_single`, `pdf_gemini_extract`, `http_cheerio`. |
| `source.last_synced_at` | `string` (ISO) | Timestamp ultima verifica/importazione (si aggiorna anche se i dati non sono cambiati). |
| `created_at` | `string` (ISO) | Data prima creazione nel DB Cloudflare D1. |
| `updated_at` | `string` (ISO) | Data ultima modifica effettiva di prezzo, disponibilità, media o testo (**usare questo campo come cursore per il sync incrementale**). |

### 4.2 Dati Anagrafici (`core`)
| Campo | Tipo | Descrizione |
| --- | --- | --- |
| `core.title` | `string` | Titolo normalizzato del prodotto (es. `Olio Extravergine Affiorato 0.50L`). |
| `core.sku` | `string \| null` | Codice articolo / SKU fornitore (es. `6028`, `CANDIDO`). |
| `core.gtin_ean` | `string \| null` | Codice a barre EAN/GTIN se presente nel listino. |
| `core.brand` | `string \| null` | Brand / produttore / nome fornitore (es. `Macchia del Barone`). |
| `core.categories` | `string[]` | Array ordinato di categorie assegnate (es. `["Olio Affiorato", "Olio extravergine"]`). |
| `core.availability` | `enum` | `in_stock` \| `out_of_stock` \| `preorder` \| `backorder` \| `unknown`. |
| `core.stock_quantity` | `number \| null` | Quantità numerica a magazzino se fornita dalla fonte. |

### 4.3 Prezzi e Valuta (`pricing`)
| Campo | Tipo | Descrizione |
| --- | --- | --- |
| `pricing.currency` | `string` | Codice valuta ISO-4217 (default `EUR`). |
| `pricing.price` | `number \| null` | Prezzo corrente di vendita/listino (numerico decimale, es. `7` o `4.7`). |
| `pricing.compare_at_price` | `number \| null` | Prezzo barrato / di listino originale in caso di sconto. |
| `pricing.discount_percent` | `number \| null` | Percentuale sconto calcolata automaticamente (`((compare - price)/compare)*100`). |
| `pricing.vat_included` | `boolean \| null` | `true` = IVA inclusa, `false` = IVA esclusa. |
| `pricing.unit_measure` | `string \| null` | Unità di misura normalizzata se disponibile. |
| `pricing.unit_quantity` | `number \| null` | Quantità unitaria. |
| `pricing.unit_price` | `number \| null` | Prezzo per unità di misura. |
| `pricing.price_history_last` | `PriceHistoryPoint[]` | Popolato su `GET /api/v1/products/:id` (ultime 5 variazioni: `price`, `compare_at_price`, `currency`, `availability`, `recorded_at`). |

### 4.4 Varianti (`variants[]`)
Array di `ProductVariant` (vuoto `[]` per prodotti semplici):
- `variant_id`, `sku`, `title`, `options` (`Record<string, string>`), `price`, `compare_at_price`, `currency`, `availability`, `stock_quantity`, `image_webp_url`.

### 4.5 Descrizioni (`descriptions`)
| Campo | Tipo | Descrizione |
| --- | --- | --- |
| `descriptions.short_description` | `string \| null` | Sottotitolo o descrizione sintetica estratta dal fornitore. |
| `descriptions.raw_html` | `string \| null` | HTML grezzo (null nei cataloghi massivi per leggerezza). |
| `descriptions.clean_text` | `string \| null` | Testo pulito combinato (descrizione + categoria + SKU). |
| `descriptions.ai_enriched_text` | `string \| null` | Descrizione commerciale ottimizzata in italiano (arricchita via Gemini AI se attivo, altrimenti sintesi strutturata pronta all'uso). |

### 4.6 Immagini e Gestione URL Media (`media[]`)
Ogni elemento in `media` ha la struttura:
```json
{
  "position": 1,
  "is_primary": true,
  "original_url": "https://www.macchiadelbarone.it/wp-content/uploads/2025/02/tria.jpg",
  "webp_url": "/media/dc02b6ecd5adbe65220f.webp",
  "thumb_webp_url": "/media/dc02b6ecd5adbe65220f.webp",
  "width": null,
  "height": null,
  "size_bytes": 4120,
  "alt_text": "Tria Senatore Cappelli 500gr"
}
```
**Regola fondamentale per l'applicativo client su `webp_url` e `thumb_webp_url`:**
- Se il valore **inizia con `/media/`**: l'immagine è ospitata su **Cloudflare R2** già ottimizzata/compressa; l'URL assoluto da scaricare o salvare è:
  `https://dropsync-engine.pietroj-moretti.workers.dev` + `webp_url`
  *(es. `https://dropsync-engine.pietroj-moretti.workers.dev/media/dc02b6ecd5adbe65220f.webp`)*.
- Se il valore **inizia con `http://` o `https://`**: è l'URL diretto ad alta risoluzione sul sito fornitore (usato quando non sono ancora state allegate le immagini locali o quando il catalogo è stato importato senza cartella `_files`).

### 4.7 Attributi Dinamici (`attributes`)
Dizionario chiave-valore (`Record<string, string | number | boolean | null>`). Esempi tipici estratti:
- `formato`: es. `"0.50L"`, `"500gr"`, `"250ml"`
- `produttore`: es. `"Macchia del Barone"`
- `categoria`: categoria primaria testuale
- `iva`: es. `"IVA Inclusa"`
- `certificazione`: es. `"Biologico"`
- `fascia_prezzo`: es. `"€ 4.70 - € 13.80"` (per schede raggruppate/variabili)

### 4.8 Dati SEO (`seo`)
| Campo | Tipo | Descrizione |
| --- | --- | --- |
| `seo.slug` | `string` | Slug URL-safe univoco (es. `olio-extravergine-affiorato-0-50l-6028`). |
| `seo.seo_title` | `string \| null` | Meta title (`<= 60` caratteri). |
| `seo.meta_description` | `string \| null` | Meta description (`<= 155` caratteri). |
| `seo.keywords` | `string[]` | Fino a 8 keyword principali. |
| `seo.og_title` | `string \| null` | Titolo OpenGraph. |
| `seo.og_description` | `string \| null` | Descrizione OpenGraph. |
| `seo.structured_json_ld` | `object \| null` | JSON-LD Schema.org se presente. |

### 4.9 Qualità Estrazione (`extraction_meta`)
- `completeness_score` (`0..1`): punteggio di completezza scheda.
- `missing_fields` (`string[]`): campi assenti alla fonte (es. `["core.sku"]`).
- `warnings` (`string[]`): eventuali avvisi di importazione.

---

## 5. Procedura Completa di Integrazione e Allineamento Continuo

Per mantenere l'applicativo esterno **sempre allineato senza duplicati e con consumo minimo di banda**, seguire questo protocollo in **3 fasi**.

### Fase 1 — Importazione Iniziale (Bootstrap Completo)
Eseguita alla prima configurazione o quando si aggiunge un nuovo fornitore:

1. **Leggere i fornitori** con `GET /api/v1/sources` e creare/associare i fornitori sul gestionale usando `source.id` come chiave esterna.
2. **Salvare il cursore temporale iniziale** (`sync_started_at` in UTC ISO-8601) prima di scaricare le pagine, oppure tracciare il massimo `updated_at` ricevuto.
3. **Paginare tutti gli articoli**:
   - Impostare `offset = 0`, `limit = 500`.
   - Chiamare `GET /api/v1/products?limit=500&offset={offset}` (opzionalmente filtrando `&source_id=...`).
   - Per ogni articolo in `items`:
     - Fare **UPSERT** nel database destinatario usando **`item.id`** (o `(source.id, source.product_url)`) come chiave univoca.
     - Usare `item.core.sku` come riferimento SKU fornitore (attenzione: alcuni prodotti raggruppati o senza SKU possono avere `sku: null`, quindi usare sempre `item.id` come chiave primaria di integrazione!).
     - Risolvere gli URL immagini anteponendo `https://dropsync-engine.pietroj-moretti.workers.dev` se `webp_url.startsWith('/media/')`.
   - Incrementare `offset += limit` finché `pagination.has_more === true`.
4. **Salvare `last_cursor`** (massimo `updated_at` tra i record importati, o `sync_started_at`).

---

### Fase 2 — Allineamento Incrementale Continuo (Scheduler / Cron)
Da eseguire periodicamente dal sistema destinatario (es. **ogni 15–30 minuti** per prezzi/stock, oppure **1 volta al giorno alle 03:30 UTC** dopo il cron Cloudflare delle 03:00 UTC):

#### Livello A — Sync rapido Prezzi & Disponibilità (`/products/changes`)
1. Chiamare:
   `GET /api/v1/products/changes?since={last_price_cursor}`
2. Se l'header `ETag` coincide con quello della chiamata precedente (usando `If-None-Match`), il server risponde `304 Not Modified` a costo zero.
3. Se ci sono record (`count > 0`):
   - Aggiornare sul proprio DB solo `price`, `compare_at_price`, `availability` e `updated_at` per ciascun `id`.
   - Aggiornare `last_price_cursor` con il valore massimo di `updated_at` ricevuto (meno 5 secondi di overlap per evitare race condition al millisecondo).
4. **Regola di fallback su `count === 200`:** siccome `/products/changes` restituisce al massimo 200 record, se `count === 200` passare automaticamente al **Livello B** per non perdere eventuali modifiche oltre i 200 articoli.

#### Livello B — Sync completo Metadati, Nuovi Articoli, Categorie e Foto (`/products?updated_since=...`)
Quando vengono caricati nuovi listini PDF/HTML, aggiunte foto su R2 (`attach-images`), arricchiti testi AI o quando `changes.count === 200`:
1. Chiamare con paginazione:
   `GET /api/v1/products?updated_since={last_full_cursor}&limit=500&offset=0`
2. Eseguire lo stesso UPSERT della Fase 1 sui soli record nuovi o modificati (`created` + `updated`).
3. Continuare con `offset += 500` finché `pagination.has_more === true`.
4. Aggiornare `last_full_cursor` con il massimo `updated_at` processato.

---

### Fase 3 — Gestione Riconciliazione ed Eventuali Rimozioni (Opzionale, Settimanale)
Poiché i feed incrementali segnalano creazioni e aggiornamenti (`updated_at >= since`), se un fornitore rimuove fisicamente un prodotto da DropSync (o se un intero fornitore viene ricreato):
- Eseguire periodicamente (es. una volta a settimana) un controllo degli ID attivi paginando `GET /api/v1/products?limit=500&offset=...` e confrontando l'insieme degli `id` restituiti con gli `id` salvati nel sistema destinatario per contrassegnare come disattivati/archiviati quelli non più presenti.

---

## 6. Esempio Pratico di Connettore (TypeScript / Node.js)

```ts
const BASE_URL = 'https://dropsync-engine.pietroj-moretti.workers.dev';
const API_TOKEN = process.env.DROPSYNC_API_TOKEN!; // Token generato nella console

function resolveMediaUrl(url: string): string {
  return url.startsWith('/media/') ? `${BASE_URL}${url}` : url;
}

async function apiGet<T>(path: string, etag?: string): Promise<{ status: number; etag?: string; data?: T }> {
  const res = await fetch(`${BASE_URL}/api/v1${path}`, {
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      ...(etag ? { 'If-None-Match': etag } : {}),
    },
  });
  if (res.status === 304) return { status: 304, etag };
  if (!res.ok) {
    throw new Error(`DropSync API error ${res.status}: ${await res.text()}`);
  }
  return {
    status: res.status,
    etag: res.headers.get('etag') ?? undefined,
    data: (await res.json()) as T,
  };
}

// 1. Bootstrap completo paginato o sync incrementale completo con updated_since
export async function syncFullOrDeltaCatalog(updatedSince?: string) {
  const limit = 500;
  let offset = 0;
  let maxUpdatedAt = updatedSince ?? '';
  let hasMore = true;

  while (hasMore) {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      ...(updatedSince ? { updated_since: updatedSince } : {}),
    });

    const { data } = await apiGet<{
      pagination: { total: number; has_more: boolean };
      items: Array<any>;
    }>(`/products?${qs.toString()}`);

    if (!data) break;

    for (const product of data.items) {
      const normalizedImages = (product.media ?? []).map((m: any) => ({
        ...m,
        absolute_webp_url: resolveMediaUrl(m.webp_url),
        absolute_thumb_url: resolveMediaUrl(m.thumb_webp_url),
      }));

      // TODO: upsertProductInExternalDb({ ...product, media: normalizedImages });
      void normalizedImages;

      if (product.updated_at > maxUpdatedAt) {
        maxUpdatedAt = product.updated_at;
      }
    }

    hasMore = data.pagination.has_more;
    offset += limit;
  }

  return maxUpdatedAt;
}

// 2. Polling rapido delta prezzi/disponibilità
export async function syncPriceChanges(sinceIso: string, lastEtag?: string) {
  const { status, etag, data } = await apiGet<{
    since: string;
    count: number;
    items: Array<any>;
  }>(`/products/changes?since=${encodeURIComponent(sinceIso)}`, lastEtag);

  if (status === 304 || !data) {
    return { updated: 0, etag, nextCursor: sinceIso, fallbackToFullDelta: false };
  }

  let maxUpdated = sinceIso;
  for (const ch of data.items) {
    // TODO: updatePriceAndStockInExternalDb(ch.id, ch.pricing, ch.availability);
    if (ch.updated_at > maxUpdated) maxUpdated = ch.updated_at;
  }

  return {
    updated: data.count,
    etag,
    nextCursor: maxUpdated,
    fallbackToFullDelta: data.count >= 200,
  };
}
```

---

## 7. Checklist Operativa per lo Sviluppatore Integratore

- [ ] Generare un Bearer Token dedicato (`ds_live_...`) dalla sezione **Token & Endpoint API** e salvarlo tra i secret dell'applicativo esterno (mai nel frontend client).
- [ ] Utilizzare `product.id` (`prod_...`) come chiave primaria esterna e `source.id` (`src_...`) per raggruppare i prodotti per fornitore.
- [ ] Gestire `media[].webp_url`: se inizia con `/media/`, anteporre `https://dropsync-engine.pietroj-moretti.workers.dev`.
- [ ] Impostare `limit=500` nella paginazione iniziale e iterare finché `pagination.has_more === true`.
- [ ] Schedulare il polling incrementale usando `If-None-Match` (`ETag`), gestendo il fallback su `/api/v1/products?updated_since=...` quando `changes.count === 200` o per sincronizzare nuove foto/descrizioni/categorie.
- [ ] Gestire sempre eventuali `null` su `core.sku`, `core.gtin_ean` e `pricing.price` (es. articoli da listino con campi opzionali).
