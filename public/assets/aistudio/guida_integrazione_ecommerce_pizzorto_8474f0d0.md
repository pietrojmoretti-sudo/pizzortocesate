# Guida Tecnica di Integrazione API — DropSync per E-Commerce PizzOrto

**Versione API:** `v1` (OpenAPI 3.0.3)  
**Base URL Produzione:** `https://dropsync-engine.pietroj-moretti.workers.dev`  
**Specifica OpenAPI JSON:** `https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/openapi.json`  
**Formato Dati:** JSON (`application/json`, UTF-8) su HTTPS

---

## 1. Panoramica dell'Integrazione

Questa guida contiene tutto il necessario per collegare l'e-commerce **PizzOrto** all'hub **DropSync** al fine di:

1. **Importare e mantenere aggiornato il catalogo prodotti** dei fornitori abilitati per PizzOrto (titoli, descrizioni, SKU univoci, categorie uniformi, regione di provenienza, unità di misura, formati, immagini WebP pronte su CDN).
2. **Ricevere i prezzi già calcolati per PizzOrto** (prezzo netto imponibile, aliquota IVA, prezzo ivato e percentuale di ricarico applicata) e lo stato di ordinabilità in tempo reale.
3. **Ricevere notifiche push (Webhook)** ogni volta che cambia un prezzo, cambia la disponibilità di un prodotto, viene creato un nuovo articolo o si conclude una sincronizzazione fornitore.
4. **Trasmettere gli ordini dei clienti PizzOrto** a DropSync tramite API REST per l'aggregazione e l'evasione verso i fornitori.

---

## 2. Credenziali e Autenticazione

Prima del collaudo vi verranno consegnati in modo riservato:
* **`<PIZZORTO_API_KEY>`**: chiave API dedicata al tenant PizzOrto (formato `ds_live_...`).
* **`<PIZZORTO_WEBHOOK_SECRET>`**: segreto condiviso per verificare l'autenticità dei webhook inviati da DropSync verso il vostro endpoint HTTPS.

Ogni chiamata agli endpoint `/api/v1/*` deve includere la chiave API in **uno** dei due header seguenti:

```http
Authorization: Bearer <PIZZORTO_API_KEY>
```
oppure:
```http
X-API-Key: <PIZZORTO_API_KEY>
```

> **Sicurezza:** La chiave API deve essere utilizzata **solo lato server** (backend e-commerce / job di sincronizzazione), mai esposta nel codice JavaScript del browser. In caso di chiave mancante, errata o revocata l'API risponde con HTTP `401 Unauthorized`.

---

## 3. Recupero del Catalogo (Sincronizzazione Pull)

### 3.1 Recupero Albero Categorie Master
Restituisce la tassonomia uniforme di DropSync da mappare (una tantum o giornalmente) sulle categorie di PizzOrto.

* **Endpoint:** `GET /api/v1/categories`
* **Esempio cURL:**
```bash
curl -s "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/categories" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>"
```
* **Risposta `200 OK`:**
```json
{
  "items": [
    {
      "id": "cat_latticini_freschi",
      "slug": "latticini-e-formaggi-freschi",
      "name": "Latticini e Formaggi Freschi",
      "parent_id": null,
      "full_path": "Freschi / Latticini e Formaggi Freschi",
      "sort_order": 10,
      "is_active": true
    }
  ]
}
```

---

### 3.2 Recupero Fornitori Abilitati per PizzOrto
Restituisce esclusivamente i fornitori attivi e autorizzati per il vostro e-commerce, completi di regione, tempi di consegna (`lead_time_days`) e ricarico applicato.

* **Endpoint:** `GET /api/v1/suppliers`
* **Esempio cURL:**
```bash
curl -s "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/suppliers" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>"
```
* **Risposta `200 OK`:**
```json
{
  "tenant": "pizzorto",
  "items": [
    {
      "id": "sup_e2db0175-d7bd-481a-8709-760081ca6a1b",
      "code": "DOLCENATURA",
      "sku_prefix": "DLN",
      "business_name": "Dolcenatura di Ciro Sorrentino",
      "trade_name": "Dolcenatura",
      "region": "Campania",
      "lead_time_days": 2,
      "currency": "EUR",
      "applied_markup_percent": 15,
      "products_count": 27,
      "last_synced_at": "2026-11-24 17:37:17"
    }
  ]
}
```

---

### 3.3 Recupero Catalogo Prodotti (Full Sync e Delta Sync)

Restituisce tutti i prodotti **pubblicati** dei soli fornitori abilitati per PizzOrto, con prezzi già calcolati secondo il listino PizzOrto.

* **Endpoint:** `GET /api/v1/products`
* **Parametri Query Supportati:**

| Parametro | Tipo | Default | Descrizione |
| :--- | :--- | :--- | :--- |
| `page` | integer | `1` | Numero di pagina (1-based) |
| `limit` | integer | `50` | Elementi per pagina (massimo **`200`**) |
| `updated_since` | string (ISO-8601) | — | **Consigliato per sync incrementale:** restituisce solo i prodotti modificati da quella data/ora UTC in poi (es. `2026-11-24T00:00:00Z`) |
| `supplier_id` | string | — | Filtra per ID fornitore |
| `category` | string | — | Filtra per `category_slug` oppure `master_category_id` |
| `region` | string | — | Filtra per regione italiana (es. `Puglia`, `Campania`) |
| `is_orderable` | `true` / `false` | tutti | Filtra solo prodotti ordinabili o non ordinabili |
| `is_new` | `true` | tutti | Restituisce solo le novità attive |
| `q` | string | — | Ricerca testuale su titolo, SKU e descrizione breve |

* **Esempio cURL (Sync Iniziale Paginato):**
```bash
curl -s "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/products?page=1&limit=200" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>"
```
* **Esempio cURL (Sync Incrementale Delta):**
```bash
curl -s "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/products?updated_since=2026-11-24T12:00:00Z&limit=200" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>"
```

* **Risposta `200 OK`:**
```json
{
  "tenant": "pizzorto",
  "total": 308,
  "page": 1,
  "limit": 200,
  "items": [
    {
      "id": "prd_01928374...",
      "sku": "MDB-6020",
      "supplier_id": "sup_11aeeb6f-0ca0-4a9c-97a1-cac40c120878",
      "supplier_code": "MACCHIADELBARONE",
      "supplier_name": "Oleificio Cooperativo Melendugno Rinascita Agricola Societa Cooperativa",
      "ean_gtin": "8012345678901",
      "brand": "Macchia del Barone",
      "title": "Olio Extravergine Fruttato Gusto Intenso 0,75L",
      "short_description": "Olio EVO 100% italiano estratto a freddo...",
      "long_description": "Descrizione estesa del prodotto...",
      "unit_measure": "pz",
      "pack_quantity": 1,
      "format": "0,75L",
      "category": "Dispensa / Oli e Condimenti",
      "category_slug": "oli-e-condimenti",
      "region": "Puglia",
      "currency": "EUR",
      "price_net": 11.45,
      "vat_rate": 4,
      "price_gross": 11.91,
      "applied_markup_percent": 15,
      "is_orderable": true,
      "availability_status": "in_stock",
      "is_new": true,
      "primary_image": "/media/a1b2c3d4e5f60718293a4b5c.webp",
      "images": [
        "/media/a1b2c3d4e5f60718293a4b5c.webp",
        "/media/9f8e7d6c5b4a3210fedcba98.webp"
      ],
      "attributes": {
        "Formato": "0,75L",
        "Origine": "Salento"
      },
      "updated_at": "2026-11-24 17:46:40"
    }
  ]
}
```

### 3.4 Regole Chiave di Mappatura Dati su PizzOrto

| Campo DropSync | Uso Consigliato su PizzOrto | Note Importanti |
| :--- | :--- | :--- |
| **`sku`** | **Chiave univoca di riconciliazione (Upsert)** | Univoco globalmente grazie al prefisso fornitore (es. `DLN-...`, `MDB-...`). Usare sempre `sku` (o `id`) per aggiornare senza creare duplicati. |
| **`price_net`**, **`vat_rate`**, **`price_gross`** | Prezzo di vendita B2B/B2C | Sono già comprensivi del ricarico configurato per PizzOrto. `price_net` può avere fino a 4 decimali; `price_gross` è arrotondato a 2 decimali. Se un prodotto è a listino senza prezzo può arrivare `null` (in tal caso non renderlo acquistabile). |
| **`is_orderable`**, **`availability_status`** | Stato stock (`in_stock`, `limited`, `out_of_stock`) | Se `is_orderable === false`, **disabilitare subito il tasto Acquista / mettere Out of Stock** su PizzOrto (mantenendo eventualmente la scheda visibile per SEO). **Non usare `is_orderable=true` durante la delta sync**, altrimenti non intercetterete i prodotti appena passati a `false`! |
| **`primary_image`**, **`images`** | Galleria prodotto | Gli URL sono percorsi relativi in formato **WebP** su Cloudflare R2. **Prefissarli sempre** con `https://dropsync-engine.pietroj-moretti.workers.dev` (es. `https://dropsync-engine.pietroj-moretti.workers.dev/media/a1b2...webp`). Non richiedono autenticazione e hanno caching HTTP immutabile. |
| **`is_new`** | Badge "Novità" | Booleano calcolato lato server rispetto alla data di scadenza novità. |
| **`region`**, **`category_slug`** | Filtri vetrina / Facets | Permettono di esporre filtri per Regione Italiana e Categoria Master uniforme su tutti i fornitori. |

---

## 4. Strategia di Sincronizzazione Consigliata

1. **Sync Iniziale (Bootstrap):** iterare `GET /api/v1/products?page=1&limit=200` incrementando `page` fino a quando `page * limit >= total` (o `items.length === 0`). Salvare il timestamp UTC di inizio sync (`last_sync_at`).
2. **Sync Incrementale Schedulata (es. ogni 30–60 minuti):** chiamare `GET /api/v1/products?updated_since=<last_sync_at>&limit=200` (senza filtrare `is_orderable`) per aggiornare rapidamente prezzi, disponibilità e nuovi articoli.
3. **Riconciliazione Completa Notturna (1 volta al giorno):** eseguire un giro completo paginato per verificare eventuali prodotti archiviati o rimossi dalla pubblicazione.
4. **Aggiornamento Real-Time via Webhook (Sezione 5):** consigliato per reagire in pochi secondi a cambi prezzo e fine scorte.

---

## 5. Configurazione Webhook Real-Time (Push da DropSync)

Per attivare le notifiche push, forniteci l'**URL HTTPS pubblico** del vostro endpoint ricevente (es. `https://www.pizzorto.it/api/webhooks/dropsync`). DropSync invierà richieste `POST` con timeout di **5 secondi** (rispondere rapidamente con HTTP `200` o `202` e accodare l'elaborazione pesante in background).

### 5.1 Eventi Emessi

| Evento (`X-DropSync-Event`) | Quando scatta | Azione Consigliata su PizzOrto |
| :--- | :--- | :--- |
| `product.created` | Nuovo prodotto inserito per un fornitore abilitato | Eseguire fetch delta (`updated_since`) o importare il nuovo SKU |
| `product.price_changed` | Prezzo netto/lordo o IVA modificati | Aggiornare subito il prezzo sul catalogo PizzOrto |
| `product.availability_changed` | Prodotto passato a non ordinabile o tornato disponibile | Aggiornare subito stato stock/ordinabilità |
| `catalog.synced` | Completata una sincronizzazione fornitore | Avviare un sync delta `GET /api/v1/products?supplier_id=...&updated_since=...` |

### 5.2 Header e Struttura Payload Webhook

```http
POST /vostro-endpoint-webhook HTTP/1.1
Content-Type: application/json
X-DropSync-Event: product.price_changed
X-DropSync-Delivery: whd_91a2b3c4...
X-DropSync-Signature: sha256=e3b0c44298fc1c149afbf4c8996fb924...
```

```json
{
  "id": "whd_91a2b3c4...",
  "event": "product.price_changed",
  "timestamp": "2026-11-24T17:50:12.401Z",
  "supplier_id": "sup_11aeeb6f-0ca0-4a9c-97a1-cac40c120878",
  "data": {
    "product_id": "prd_01928374...",
    "sku": "MDB-6020",
    "old_price_net": 9.80,
    "new_price_net": 9.95
  }
}
```

> **Nota sui prezzi nei webhook:** il payload del webhook contiene il prezzo base fornitore a scopo informativo; per ottenere il prezzo finale con il ricarico PizzOrto e tutti i campi aggiornati, interrogare sempre `GET /api/v1/products?q=<SKU>` o `updated_since`.

### 5.3 Verifica Firma HMAC-SHA256

**Esempio Node.js / TypeScript:**
```ts
import crypto from 'node:crypto';

export function verifyDropSyncSignature(rawBody: string, signatureHeader: string, webhookSecret: string): boolean {
  const expected = 'sha256=' + crypto.createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader || '', 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

**Esempio PHP (WooCommerce / PrestaShop / Magento / Custom):**
```php
<?php
$rawBody = file_get_contents('php://input');
$receivedSig = $_SERVER['HTTP_X_DROPSYNC_SIGNATURE'] ?? '';
$expectedSig = 'sha256=' . hash_hmac('sha256', $rawBody, $webhookSecret);

if (!hash_equals($expectedSig, $receivedSig)) {
    http_response_code(401);
    exit('Firma non valida');
}

$event = json_decode($rawBody, true);
// Accoda aggiornamento catalogo e rispondi subito 200 OK
http_response_code(200);
echo json_encode(['received' => true]);
```

---

## 6. Invio Ordini da PizzOrto a DropSync

Quando un cliente conclude un ordine su PizzOrto contenente prodotti DropSync, il backend PizzOrto trasmette l'ordine tramite `POST /api/v1/orders`.

### 6.1 Creazione Ordine (`POST /api/v1/orders`)

* **Regole di Validazione:**
  * `external_order_ref` (es. numero ordine PizzOrto) è **obbligatorio e idempotente**: inviare due volte lo stesso `external_order_ref` restituisce `400 order_rejected` evitando doppi ordini ai fornitori.
  * Ogni riga accetta `sku` (consigliato) oppure `product_id`, più `quantity > 0`.
  * Tutti i prodotti richiesti devono appartenere a fornitori abilitati per PizzOrto e avere `is_orderable === true`.
  * Se `delivery_warehouse_code` o `delivery_address` vengono omessi, DropSync usa quelli predefiniti sull'anagrafica del tenant PizzOrto.

* **Esempio Richiesta cURL:**
```bash
curl -s -X POST "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/orders" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "external_order_ref": "PO-2026-00451",
    "customer_ref": "Pizzeria Da Mario - Milano",
    "delivery_warehouse_code": "MAG-MI-01",
    "delivery_address": "Via Roma 12, 20121 Milano (MI)",
    "notes": "Consegna tassativa fascia 08:00-12:00",
    "items": [
      { "sku": "MDB-6020", "quantity": 12 },
      { "sku": "DLN-CASTAGNO", "quantity": 6 }
    ]
  }'
```

* **Risposta `201 Created`:**
```json
{
  "id": "ord_7f8a9b0c...",
  "tenant_id": "ten_...",
  "external_order_ref": "PO-2026-00451",
  "status": "received",
  "total_items_count": 2,
  "total_tenant_net": 184.50,
  "items": [
    {
      "id": "oi_...",
      "sku": "MDB-6020",
      "product_title": "Olio Extravergine Fruttato Gusto Intenso 0,75L",
      "quantity": 12,
      "vat_rate": 4,
      "tenant_price_net": 11.45,
      "tenant_price_gross": 11.91,
      "status": "pending_aggregation"
    }
  ]
}
```

### 6.2 Consultazione Stato Ordini (`GET /api/v1/orders`)
Restituisce gli ultimi 100 ordini inviati da PizzOrto con il relativo stato (`received`, `partially_aggregated`, `aggregated`, `forwarded`, `cancelled`) e dettaglio righe:
```bash
curl -s "https://dropsync-engine.pietroj-moretti.workers.dev/api/v1/orders" \
  -H "Authorization: Bearer <PIZZORTO_API_KEY>"
```

---

## 7. Esempio Script Completo di Sincronizzazione Catalogo (Node.js)

```ts
const BASE_URL = 'https://dropsync-engine.pietroj-moretti.workers.dev';
const API_KEY = process.env.DROPSYNC_API_KEY!;

async function syncCatalogFromDropSync(updatedSinceIso?: string) {
  let page = 1;
  const limit = 200;
  let totalFetched = 0;

  while (true) {
    const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (updatedSinceIso) qs.set('updated_since', updatedSinceIso);

    const res = await fetch(`${BASE_URL}/api/v1/products?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${API_KEY}` },
    });
    if (!res.ok) throw new Error(`DropSync HTTP ${res.status}: ${await res.text()}`);

    const data = await res.json();
    const items = data.items || [];

    for (const p of items) {
      const absoluteImages = (p.images || []).map((img: string) =>
        img.startsWith('http') ? img : `${BASE_URL}${img}`
      );
      // Upsert su database PizzOrto usando p.sku come chiave univoca
      await upsertProductOnPizzOrto({
        sku: p.sku,
        title: p.title,
        shortDescription: p.short_description,
        longDescription: p.long_description,
        priceNet: p.price_net,
        vatRate: p.vat_rate,
        priceGross: p.price_gross,
        isOrderable: p.is_orderable,
        availabilityStatus: p.availability_status,
        isNew: p.is_new,
        categorySlug: p.category_slug,
        region: p.region,
        unitMeasure: p.unit_measure,
        format: p.format,
        ean: p.ean_gtin,
        images: absoluteImages,
      });
    }

    totalFetched += items.length;
    if (items.length < limit || totalFetched >= data.total) break;
    page += 1;
  }

  console.log(`Sincronizzati ${totalFetched} prodotti da DropSync.`);
}
```

---

## 8. Checklist Operativa di Attivazione per PizzOrto

- [ ] **Step 1:** Comunicare a DropSync il dominio PizzOrto, il codice/indirizzo magazzino di default e l'URL HTTPS per ricevere i webhook.
- [ ] **Step 2:** Ricevere `<PIZZORTO_API_KEY>` e `<PIZZORTO_WEBHOOK_SECRET>` e salvarli nelle variabili d'ambiente del server PizzOrto.
- [ ] **Step 3:** Testare `GET /api/v1/suppliers` e `GET /api/v1/categories` e mappare gli `slug` categoria.
- [ ] **Step 4:** Eseguire il primo import completo paginato su `GET /api/v1/products?limit=200` verificando prefisso `https://dropsync-engine.pietroj-moretti.workers.dev` sulle immagini WebP.
- [ ] **Step 5:** Attivare il cron di sync incrementale con `updated_since` (senza filtro `is_orderable`) e l'endpoint webhook con verifica `X-DropSync-Signature`.
- [ ] **Step 6:** Eseguire un ordine di test su `POST /api/v1/orders` con un riferimento di prova (es. `TEST-PO-001`) e verificarne la ricezione su `GET /api/v1/orders`.
