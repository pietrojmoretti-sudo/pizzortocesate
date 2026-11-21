# Documento Tecnico-Funzionale — DropSync Engine

**Versione:** 1.0  
**Stato:** In produzione su Cloudflare (`https://dropsync-engine.pietroj-moretti.workers.dev`) e ambiente locale Node.js/Express (`http://0.0.0.0:3000`).  
**Scopo del sistema:** Aggregatore multi-fornitore *API-first* per cataloghi dropshipping ed e-commerce B2B/B2C. Acquisisce listini da siti web, pagine HTML salvate dal browser (con relative foto locali) e listini PDF; normalizza anagrafica, prezzi, categorie, varianti e attributi; ottimizza le immagini in formato leggero (WebP); arricchisce descrizioni e SEO tramite Gemini AI e rende tutto interrogabile tramite console web protetta ed API REST autenticate con sincronizzazione incrementale.

---

## 1. Architettura Generale e Dual-Runtime

L'applicazione adotta un'architettura **Frontend React SPA + Backend API-first** compilabile ed eseguibile in due ambienti compatibili:

### 1.1 Runtime Produzione — Cloudflare Edge (`wrangler.toml`)
| Componente | Servizio Cloudflare | Risorsa / Configurazione |
| --- | --- | --- |
| **Compute & API Router** | Cloudflare Workers | `dropsync-engine` (`worker/index.ts`, flag `nodejs_compat`) |
| **Frontend Statico** | Workers Static Assets | Bundle Vite `./dist` servito tramite binding `ASSETS` (SPA fallback, worker eseguito prima su `/api/*` e `/media/*`) |
| **Database Relazionale** | Cloudflare D1 (SQLite distribuito) | `dropsync-db` (`WEUR`), binding `DB` |
| **Storage Immagini** | Cloudflare R2 Object Storage | Bucket `dropsync-media`, binding `MEDIA_BUCKET`, servito su `/media/*` |
| **Scheduler Automatico** | Cloudflare Cron Trigger | `0 3 * * *` (esecuzione giornaliera alle **03:00 UTC**) |
| **Motore AI** | Google Gemini API (`@google/genai`) | Modello `gemini-4-hydrogen` (chiave in Worker Secret `GEMINI_API_KEY`) |

### 1.2 Runtime Locale / Sviluppo (`server.ts`)
| Componente | Tecnologia Locale | Note Funzionali |
| --- | --- | --- |
| **Server HTTP & API** | Node.js + Express (`server.ts`, porta `3000`) | Integra Vite middleware in dev o `dist/` statico in produzione |
| **Database** | SQLite nativo (`node:sqlite`, `data/dropsync.sqlite`) | Schema identico a Cloudflare D1 con `WAL` mode e foreign key attive |
| **Elaborazione Immagini** | `sharp` (filesystem locale `data/media/`) | Conversione server-side in WebP (`1400px` main + `420px` thumb) |
| **Rendering JS opzionale** | `playwright` (Chromium headless) | Fallback su URL protetti o SPA client-side in ambiente Node |
| **Scheduler Locale** | Timer periodico (`scheduler.ts`) | Controllo ogni 15 minuti delle fonti con intervallo scaduto |

---

## 2. Controllo Accessi, Sicurezza e Gestione Utenti

L'applicazione implementa un modello di sicurezza **a doppio livello** che separa l'accesso umano alla console web dall'accesso machine-to-machine per i gestionali esterni.

### 2.1 Livello 1 — Accesso Umano alla Console (`/api/auth/*`)
- **Login Gate obbligatorio:** nessun dato operativo (fonti, catalogo, log, token API, OpenAPI) è accessibile senza sessione autenticata valida.
- **Utenti autorizzati iniziali (Seed):** al bootstrap vengono creati (solo se assenti, con `INSERT OR IGNORE` idempotente) gli account amministratore autorizzati:
  - `pietrojmoretti@gmail.com` (`admin`)
  - `pietroj.moretti@phoenixonline.it` (`admin`)
  - Password iniziale configurabile via secret/env `ADMIN_INITIAL_PASSWORD`.
- **Hashing delle Password:**
  - Su Cloudflare Workers: **PBKDF2-HMAC-SHA256** (`100.000` iterazioni, salt casuale 16 byte, formato `pbkdf2$<salt>$<hash>`) con confronto constant-time.
  - Su Node.js: **`crypto.scrypt`** con salt casuale 16 byte e confronto `crypto.timingSafeEqual`.
- **Gestione Sessioni (`user_sessions`):**
  - Token casuale `ds_sess_...` salvato in DB come hash SHA-256, durata **7 giorni**.
  - Trasmesso sia tramite **cookie `HttpOnly` (`ds_session`)** con `SameSite=None; Secure` in HTTPS (compatibile anche con iframe), sia tramite header **`X-Session-Token`**.
- **Protezione Anti-Brute-Force:** massimo **8 tentativi falliti** per coppia IP + email in una finestra di **10 minuti** (risposta `HTTP 429` al superamento).
- **Funzionalità Account dalla Console:**
  - Cambio password personale (con invalidazione automatica delle altre sessioni aperte).
  - Creazione di nuovi utenti autorizzati con ruolo `admin` o `operator` (riservata agli `admin`).
  - Attivazione/disabilitazione (`is_active`) con revoca immediata delle sessioni attive e rimozione utenti.

### 2.2 Livello 2 — Autenticazione API Machine-to-Machine (`/api/v1/*`)
- Tutte le rotte operative `/api/v1/*` sono protette da **Bearer Token** (`Authorization: Bearer ds_live_...`) o header **`X-API-Key`**.
- **Generazione e Revoca Token (`api_tokens`):**
  - È possibile generare nuovi token solo da una **sessione utente autenticata** (`POST /api/auth/tokens`) o impostando un master token statico `API_ACCESS_TOKEN`.
  - In database viene salvato **solo l'hash SHA-256** del token e un prefisso mascherato (`ds_live_xxxxxx...`); il valore in chiaro viene mostrato **una sola volta** alla creazione.
  - Tracciamento `last_used_at` ad ogni chiamata e revoca istantanea (`revoked_at`) via `DELETE /api/auth/tokens/:id`.
- **Risorse Pubbliche Intenzionali:**
  - `GET /api/health` (stato minimo del servizio senza metriche o segreti).
  - `GET /media/<filename>` (immagini ottimizzate servite da R2 / disco locale con cache immutabile di 1 anno, per consentire ai gestionali ed e-commerce di incorporare o scaricare le foto senza esporre il Bearer Token).

---

## 3. Pipeline di Acquisizione Multi-Canale (Ingestion)

Il sistema supporta **tre canali principali di importazione**, tutti convergenti nello stesso schema normalizzato `NormalizedProduct` e raggruppati per fornitore (`sources`).

### 3.1 Canale 1 — Analisi ed Estrazione da URL Sito (`POST /api/v1/sources/analyze`, `POST /api/v1/ingest/url`)
Progettato per store e-commerce accessibili direttamente via HTTP/HTTPS:
1. **Verifica Conformità `robots.txt`:** controlla permessi di accesso, `Crawl-Delay` (minimo `450–600ms` tra richieste per dominio su Node) ed estrae eventuali URL di Sitemap.
2. **Rilevamento Automatico Piattaforma e Canali Disponibili:**
   - Identifica **WooCommerce**, **Shopify**, **PrestaShop** o siti **Custom**.
   - Sonda API pubbliche ufficiali: `/wp-json/wc/store/v1/products` (WooCommerce Store API) e `/products.json` (Shopify JSON).
   - Scansiona XML Sitemap (`sitemap_index.xml`, `product-sitemap.xml`, `wp-sitemap.xml`) e link prodotto nella pagina.
   - Rileva blocchi anti-bot / WAF (`HTTP 403/429/503`, header `cf-mitigated: challenge`, pagine Cloudflare Turnstile/reCAPTCHA) **senza tentare bypass illegittimi**, indirizzando l'utente al Canale 2 (HTML Browser).
3. **Estrazione Singola Pagina (`extractProductFromUrl`):**
   - Estrae dati da **JSON-LD (`@type: Product` / `ProductGroup`)**, meta tag OpenGraph/Product, tabelle attributi WooCommerce (`<dl>`, `shop_attributes`), varianti (`data-product_variations`), descrizioni HTML e gallery immagini.
   - Su Node.js, se la pagina è una SPA JS vuota al primo fetch, tenta il rendering tramite **Playwright headless**.

### 3.2 Canale 2 — Importazione da HTML Salvato dal Browser + Cartella Foto (`POST /api/v1/ingest/html` e `POST /api/v1/ingest/attach-images`)
Canale progettato per superare blocchi anti-bot (es. siti protetti da Cloudflare challenge) salvando la pagina catalogo direttamente dal browser dell'utente (*"Salva pagina con nome -> Pagina web, completa"*):
1. **Selezione Intelligente File lato Client:** caricando una cartella o file multipli (`.html` + immagini della cartella `_files`), il frontend scarta file helper di iframe (`anchor.html`, `saved_resource.html`, `sm.*.html`) scegliendo il file HTML principale più grande.
2. **Riconoscimento Automatico Modalità Catalogo vs Scheda Singola:**
   - Se vengono individuati **>= 2 prodotti**, attiva la modalità **Catalogo Multi-Prodotto (`html_catalog`)**.
   - Altrimenti estrae la pagina come **Prodotto Singolo**.
3. **Parser Multi-Struttura ad Alta Copertura (`extractCatalogFromHtml`):**
   - **Livello 1 — Tabelle Prodotti WooCommerce (`tr.wpt_row`):** estrae `data-product_id`, SKU (`data-sku`/`.wpt_sku`), titolo, URL prodotto, prezzi scontati/listino (`data-price`, `ins`, `del`), stato disponibilità (`outofstock`/`onbackorder`), regime IVA (`IVA Inclusa`/`IVA Esclusa`), formato estratto dal titolo (`0.50L`, `500gr`, ecc.), URL popup ad alta risoluzione (`.wpt_thumbnails_popup[data-url]`) e nomi file locali per il matching con `_files`.
   - **Livello 2 — Griglie Prodotti WooCommerce (`ul.products li.product`):** estrae schede prodotto standard e prodotti variabili con fascia di prezzo (`€ min - € max`), SKU, immagini `srcset` migliori.
   - **Arricchimento Metadati Embedded:** legge il blocco `window._googlesitekit.wcdata.products` (quando presente nella pagina) e i titoli di sezione/heading precedenti (`h1..h4`, `.elementor-heading-title`) per assegnare automaticamente **tutte le categorie corrette** e i prezzi fallback.
   - **Livello 3 — Selettori Generici E-commerce:** `.product-grid-item`, `.wc-block-grid__product`, `.product-card`, `.product-item`, `article.product`.
   - **Livello 4 — JSON-LD `ItemList` / `Product`:** estrazione strutturata di fallback se nessuno dei selettori DOM precedenti ha trovato elementi.
4. **Ottimizzazione Scalabile per Grandi Cataloghi su Cloudflare Workers:**
   - Precarica tutti i prodotti esistenti della fonte in una sola query SQL.
   - Esegue tutti gli `INSERT`/`UPDATE` su `products`, `price_history` e `media_assets` tramite **D1 Batch (`env.DB.batch` in blocchi da 40 istruzioni)** per evitare timeout o limiti di roundtrip (es. 184 prodotti salvati in ~2,7 secondi).
   - Per cataloghi > 15 articoli senza foto locali allegate, preserva gli URL immagine remoti ad alta risoluzione evitando il superamento del limite di subrequest HTTP dei Workers.
   - Preservazione intelligente: se un prodotto ha già foto convertite su R2 (`/media/...`), un successivo re-import del solo HTML senza foto locali **non sovrascrive** gli asset R2 esistenti.

### 3.3 Canale 3 — Importazione da Listino PDF Fornitore (`POST /api/v1/ingest/pdf`)
Progettato per listini B2B e cataloghi PDF multi-pagina:
1. **Validazione Documento:** accetta file PDF (in Base64, fino a **25 MB** su Express), verifica l'header `%PDF`.
2. **Estrazione Multimodale con Gemini AI (`gemini-4-hydrogen`):**
   - Invia il PDF nativo con **Structured Outputs (`responseSchema` JSON rigoroso)** estraendo tutte le righe prodotto da tutte le pagine senza inventare dati assenti.
   - Rileva automaticamente: nome fornitore (`detected_supplier_name`), valuta prevalente, SKU, titolo, descrizione breve/estesa, categoria/sezione, formato/confezione, prezzo decimale normalizzato, prezzo barrato, stato disponibilità, codice EAN/GTIN, attributi tecnici e metadati SEO in italiano.
   - Su Node.js include **retry automatico con backoff** su errori transitori (`429`, `503`, `ETIMEDOUT`).
3. **Regime IVA configurabile** (`vat_included`: IVA inclusa o esclusa selezionabile in upload) e possibilità di allegare un set di foto locali da associare per **SKU** o **token del titolo**.

---

## 4. Pipeline Media e Compressione Leggera (WebP -> R2 / Disco)

L'applicazione gestisce il ciclo completo di alleggerimento e hosting delle immagini prodotto:

1. **Compressione Browser-Side prima dell'Upload (`src/App.tsx`):**
   - Quando l'utente seleziona le immagini (dalla cartella `_files` del browser o allegate a un PDF), il client utilizza `<canvas>` HTML5 per ridimensionarle proporzionalmente entro **`1200px`** sul lato lungo e ricodificarle in **`image/webp` (qualità `0.82`)** prima ancora di inviarle in rete.
   - Suddivisione automatica in **lotti sicuri** (`max 2 MB` e `20 immagini` per richiesta tramite `/api/v1/ingest/attach-images`) per rispettare i limiti di memoria dei Workers edge.
2. **Matching Intelligente Immagini Locali -> Prodotti:**
   - Normalizza i nomi file rimuovendo suffissi dimensionali WordPress (`-100x100`, `-400x400`, `-scaled`) e hash di upload (`_[0-9a-f]{6,12}`), confrontandoli con gli URL originali, gli `local_image_hints`, lo **SKU** e i token significativi del titolo prodotto.
3. **Deduplicazione per Contenuto & Storage Immutabile:**
   - Calcola l'hash **SHA-256** dei byte immagine: file identici usati su più prodotti o re-importati vengono salvati **una sola volta** in `media_assets` e nello storage oggetti.
   - **Su Cloudflare Workers:** salvati su **Cloudflare R2 (`dropsync-media`)** con `Cache-Control: public, max-age=31536000, immutable` e serviti su `/media/<hash>.<ext>`.
   - **Su Node.js Locale:** elaborati con **`sharp`** generando sia la versione principale (`max 1400px`, WebP qualità 82) sia la miniatura (`max 420px`, WebP qualità 76, `*_thumb.webp`).
4. **Download Immagini Remote (`processRemoteImagesToR2` / `processAndOptimizeImages`):**
   - Per importazioni da URL singolo o piccoli cataloghi (`<= 15` articoli), il server scarica le immagini remote, gestisce eventuali blocchi hotlink/WAF memorizzando gli host bloccati nella sessione di lavoro e salva in locale/R2; in caso di blocco remoto preserva l'URL originale ad alta risoluzione.

---

## 5. Normalizzazione Dati e Arricchimento AI (Gemini)

### 5.1 Arricchimento AI (`gemini-4-hydrogen`)
Attivabile o disattivabile dall'utente in fase di importazione (`enrich_with_ai`):
- **Schede Singole (`enrichProductWithGemini`):** genera descrizione commerciale pulita (`ai_enriched_text`), `seo_title` (<= 60 caratteri), `meta_description` (<= 155 caratteri), `slug` kebab-case, fino a 8 `keywords`, `alt_texts` descrittivi per le foto ed estrae attributi tecnici strutturati (`origine`, `formato`, `peso`, `ingredienti`, `certificazione`, ecc.) senza allucinazioni.
- **Arricchimento Asincrono in Background per Cataloghi:**
  - Su Cloudflare Workers: eseguito tramite `ctx.waitUntil(...)` dopo aver restituito subito la risposta al client (primi 25 prodotti per invocazione).
  - Su Node.js: crea un `sync_job` dedicato (`mode: 'ai_enrichment'`) ed elabora l'intero catalogo in chunk da 12 prodotti aggiornando progressivamente D1/SQLite e invalidando la cache.
- **Fallback Deterministico:** in assenza di `GEMINI_API_KEY` o errore modello, genera automaticamente SEO title, meta description, slug e parole chiave deterministiche dai campi estratti.

### 5.2 Calcoli Automatici & Qualità Scheda
- Calcolo automatico **`discount_percent`** quando `compare_at_price > price`.
- Calcolo **`unit_measure`, `unit_quantity`, `unit_price`** (es. `€/kg` o `€/L` da titoli con `500gr`, `0.50L`, `250ml`, `cl`) nell'estrattore URL.
- **Punteggio di completezza (`completeness_score` da `0` a `1`)** ed elenco puntuale **`missing_fields`** e **`warnings`** in `extraction_meta`.
- **Deduplicazione e Change Detection (`content_hash`):** calcola l'hash SHA-1 del payload normalizzato; nei re-import successivi aggiorna solo i record realmente cambiati (tracciando ogni variazione di prezzo/disponibilità in `price_history`) e aggiorna solo `last_synced_at` per gli articoli invariati.

---

## 6. Modello Dati Persistente (SQLite / Cloudflare D1)

Il database relazionale comprende **9 tabelle principali**:

| Tabella | Scopo | Chiavi / Indici Principali |
| --- | --- | --- |
| `app_users` | Utenti abilitati alla console (`admin`, `operator`), stato attivo e hash password | `id` PK, `email` UNIQUE |
| `user_sessions` | Sessioni web attive (scadenza 7 giorni, `user_agent`, `last_seen_at`) | `id` PK, `token_hash` UNIQUE, FK `user_id` |
| `api_tokens` | Bearer Token API generati per integrazioni esterne (hash SHA-256 + prefisso + revoca) | `id` PK, `token_hash` UNIQUE |
| `sources` | Anagrafica fornitori multi-tenant (dominio, `strategy`, intervallo sync, stato) | `id` PK, `base_url` UNIQUE |
| `products` | Catalogo normalizzato completo (anagrafica, prezzi, testi, JSON di varianti/media/attributi/SEO, `content_hash`) | `id` PK, `product_url` UNIQUE, FK `source_id`, indici su `source_id`, `updated_at`, `price`, `availability` |
| `price_history` | Serie storica di tutte le variazioni prezzo, prezzo barrato e disponibilità | `id` PK, FK `product_id`, indice `(product_id, recorded_at)` |
| `media_assets` | Registro deduplicato dei file immagine WebP/R2 per hash SHA-256 | `id` PK, `hash` UNIQUE |
| `sync_jobs` | Storico esecuzioni di import/sync/AI (`total_discovered`, `created_count`, `updated_count`, `failed_count`) | `id` PK, FK `source_id` |
| `ingestion_logs` | Log strutturati per stage (`robots`, `discover`, `fetch`, `playwright`, `parse`, `webp`, `gemini_seo`, `db`, `sync`) | `id` PK, indici su `(level, created_at)` e `(source_id, created_at)` |
| `cache_entries` | Cache persistente delle risposte JSON API `/api/v1/*` con `etag` e `expires_at` | `cache_key` PK |

---

## 7. API REST v1, Caching e Sincronizzazione

### 7.1 Endpoints Disponibili (`/api/v1/*`)
- **Fornitori & Analisi:**
  - `POST /api/v1/sources/analyze` — Analisi URL, rilevamento piattaforma/API/sitemap/JSON-LD + preview primo prodotto.
  - `GET /api/v1/sources` — Lista fornitori con conteggio articoli (`product_count`).
  - `POST /api/v1/sources` — Registrazione/aggiornamento fornitore e strategia.
  - `DELETE /api/v1/sources/:id` — Eliminazione fornitore e relativi prodotti a cascata *(Node.js)*.
  - `POST /api/v1/sources/:id/sync` — Avvio job sync (`full` o `prices_only`).
  - `POST /api/v1/sources/run-due-syncs` — Esecuzione immediata sync pianificati scaduti *(Node.js)*.
- **Ingestion:**
  - `POST /api/v1/ingest/url` — Estrazione diretta singolo URL prodotto.
  - `POST /api/v1/ingest/html` — Estrazione catalogo completo o singolo prodotto da HTML + immagini locali opzionali.
  - `POST /api/v1/ingest/attach-images` — Associazione incrementale a lotti delle immagini locali compresse in WebP/R2.
  - `POST /api/v1/ingest/pdf` — Estrazione listini PDF multi-pagina via Gemini AI.
- **Lettura Catalogo & Delta Sync:**
  - `GET /api/v1/products` — Lista paginata (`limit` 1..500, `offset`) con filtri `source_id`, `updated_since`, `availability`, `category`, `q` (su Node anche `min_price`, `max_price`).
  - `GET /api/v1/products/changes` — Feed delta rapido (fino a 200 articoli modificati dopo `since`).
  - `GET /api/v1/products/:id` — Scheda completa di un prodotto incluse le ultime 5 voci di `price_history_last`.
  - `DELETE /api/v1/products/:id` — Rimozione singolo prodotto *(Node.js)*.
- **Osservabilità, Specifica & Cache:**
  - `GET /api/v1/jobs`, `GET /api/v1/jobs/:id` *(solo lista su Worker, lista+dettaglio su Node)*.
  - `GET /api/v1/logs` — Log di errore/avviso/info filtrabili per `level` (su Node anche `stage`, `source_id`).
  - `GET /api/v1/cache/stats`, `POST /api/v1/cache/purge` — Statistiche e svuotamento cache API.
  - `GET /api/v1/openapi.json` — Specifica OpenAPI 3.1 dinamica.

### 7.2 Strategia di Caching e Bandwidth Optimization
- Le chiamate `GET /api/v1/sources`, `GET /api/v1/products`, `GET /api/v1/products/changes` e `GET /api/v1/products/:id` utilizzano **ETag (`W/"..."`)** e `Cache-Control: private, max-age=30..120`.
- I client che inviano `If-None-Match` ricevono **`304 Not Modified`** senza ritrasferire il payload JSON.
- L'invalidazione della cache (`sources:`, `products:`) avviene automaticamente ad ogni creazione, aggiornamento o upload di immagini.
- Su Cloudflare Workers la scrittura in `cache_entries` è protetta da fallback non bloccante nel caso un payload superi il limite di dimensione riga D1.

---

## 8. Interfaccia Utente (Console Operativa SPA)

La web app React (`src/App.tsx`, Tailwind CSS, lingua italiana) è organizzata dietro il **Login Gate** in **4 sezioni operative**:

1. **Importazione Fornitori (`ingestion`):**
   - **Tab `Da URL Sito`:** analisi URL, diagnostica `robots.txt` / blocchi anti-bot / canali rilevati, lista URL scoperti con importazione selettiva.
   - **Tab `Da HTML Browser (+ Foto)`:** upload drag/selezione multipla `.html` + immagini `_files` con compressione automatica browser-side in WebP, opzione arricchimento Gemini AI e barra stato avanzamento lotti.
   - **Tab `Da Listino PDF`:** upload file `.pdf` fornitore, impostazione nome fornitore/regime IVA, upload opzionale cartella foto prodotto e anteprima risultato.
   - Pannello elenco **Fornitori Registrati** con strategia, conteggio prodotti e selettore rapido.
2. **Catalogo Prodotti (`products`):**
   - Filtri per fornitore (`source_id`), ricerca testuale (`title` / `SKU` / `brand`), categoria e disponibilità.
   - **3 modalità di visualizzazione** dell'intero catalogo normalizzato:
     - **Schede (`cards`)**: griglia visuale con immagine, prezzo, sconto, SKU, categorie e completezza.
     - **Tabella (`table`)**: vista tabellare compatta multi-articolo.
     - **Payload API JSON (`api_json`)**: ispettore del JSON reale esattamente come restituito da `GET /api/v1/products`.
   - **Drawer / Dettaglio Prodotto:** ispezione completa di varianti, storico prezzi, attributi, SEO, metadati estrazione e URL media WebP/R2.
3. **Job, Log & Cache (`logs`):**
   - Monitoraggio in tempo reale dei `sync_jobs` (creati, aggiornati, falliti, stato AI), consultazione `ingestion_logs` per livello e pulsanti per statistiche / svuotamento cache API.
4. **Accesso Utenti, Bearer Token & OpenAPI (`auth`):**
   - Generazione, copia e revoca dei Bearer Token `ds_live_...` con esempi cURL pronti all'uso per ciascun canale.
   - Cambio password account corrente, pannello gestione utenti autorizzati (aggiunta, disattivazione, eliminazione) e visualizzatore modale della specifica **OpenAPI 3.1 JSON**.
