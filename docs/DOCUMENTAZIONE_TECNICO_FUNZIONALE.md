# Documentazione Tecnico-Funzionale — Pizz'Orto Multi-Point (Cesate · Garbagnate · Arese)

**Ultimo aggiornamento:** 21 novembre 2026  
**Stato piattaforma:** **Fase 1 (Multi-Sede) + Fase 2 (Pagamenti & Notifiche) + Hardening Sicurezza (`SEC-01`–`SEC-22`, migrazione `0004`) LIVE su Cloudflare (`https://pizzortocesate.phoenixonline.it`) + Fase 3 (Bottega Tipica / DropSync Engine, migrazione `0005`) + Catalogo Fonti & Listino Unico Multi-Sede (`0006_unified_listino_sources.sql`) implementata e verificata in ambiente locale SQLite isolato (`USE_LOCAL_SQLITE=true`)**  
**Dominio live:** `https://pizzortocesate.phoenixonline.it`  
**Sedi attive:**
- **Punto Pizz'Orto Cesate (`cesate`):** Via dei Mille 8, Cesate (MI) · Tel. `+39 392 079 7630` · Ordini Forno `CS-XXXX` / Bottega `B-CS-XXXX`
- **Pizz'Orto Garbagnate (`garbagnate`):** Via Venezia 3, Garbagnate Milanese (MI) · Tel. `+39 393 530 9716` · Ordini Forno `GB-XXXX` / Bottega `B-GB-XXXX` (Hub Logistico Centrale Bottega)
- **Pizz'Orto Arese (`arese`):** Via Mazzini 2/A, Arese (MI) · Tel. `+39 347 199 1123` · Ordini Forno `AR-XXXX` / Bottega `B-AR-XXXX`
- **Bottega Tipica a Domicilio (`home_delivery`):** Spedizioni da Hub Garbagnate · Ordini `B-DOM-XXXX`

---

## 1. Architettura e Stack Tecnologico

L'applicazione è una Web App full-stack serverless progettata per girare interamente su infrastruttura **Cloudflare**, con ambiente di sviluppo locale Express + Vite collegabile a SQLite locale isolato (`USE_LOCAL_SQLITE=true`, `.local-preview/dev.sqlite`) oppure al database D1 remoto.

| Componente | Tecnologia | Percorso / Identificativo | Ruolo |
| :--- | :--- | :--- | :--- |
| **Frontend SPA** | React 19 + TypeScript + Tailwind CSS v4 + Vite 8 | `/src/App.tsx`, `/src/components/CartDrawer.tsx`, `/src/components/OrdersLookupView.tsx`, `/src/components/AdminPanel.tsx`, `/src/components/BottegaAdminSection.tsx` | Storefront multi-sede (`/` `/cesate` `/garbagnate` `/arese`) + **Bottega Tipica (`/bottega`)**, carrelli separati (`Forno` vs `Bottega`), varianti espandibili, **Catalogo & Sync Unificato**, **Listino Unico Globale**, checkout e pannello RBAC (`/admin`) |
| **Backend Produzione** | Cloudflare Pages Functions | `/functions/api/[[route]].ts` | Espone le API REST `/api/*`, `/api/bottega/*`, `/api/admin/catalog/sources`, `/api/admin/listino*`, `/api/admin/bottega/*`, webhook Stripe/Revolut/Satispay, sessioni HMAC cookie `HttpOnly` e notifiche |
| **Backend Sviluppo Locale** | Express + `tsx` + Vite Middleware | `/server.ts`, `/vite.config.ts` | Specchia le route `/api/*` (inclusi webhook raw-body prima di `express.json()`) su porta `3000` con `USE_LOCAL_SQLITE=true` o `cloudflare-d1-rest`; consente iframe/cookie `SameSite=None` solo su preview AI Studio (`.run.app`) |
| **Motore Dropshipping & DropSync** | Client Worker-safe + Logistica Hub | `/shared/dropsync-client.ts`, `/shared/bottega-service.ts` | Integrazione API v1 **DropSync Engine** (`ETag`/`304`, `/sources`, `/products/changes`, `/products` paginato, `/media/*`), fallback JSON/CSV, listino unico `+50%` arrotondato per difetto ai `0,10 €`, pronta consegna intelligente, alert `min_stock`, Opzione B split e logistica 4 pulsanti |
| **Sicurezza & Crittografia** | Web Crypto (Worker/Node safe) | `/shared/security.ts`, `/public/_headers` | PBKDF2 `100_000` SHA-256 salted, cookie/token HMAC-SHA256 (`admin`, `customer`, `order_token`), revoca JWT/JTI, rate-limit persistente, sanitizzazione CSV (`sanitizeCsvCell`), validazione input e Security Headers |
| **Provider Pagamenti** | Web Crypto + `fetch` (Worker-safe) | `/shared/payment-providers.ts` | Gateway **Stripe** (primary), **Revolut Business**, **Satispay** e `PAYMENT_DEMO_MODE=true`; verifica firme HMAC + finestra anti-replay `300s` Stripe/Revolut |
| **Provider Notifiche** | `fetch` REST (Worker-safe) | `/shared/notification-providers.ts` | Email reale (**Resend** primario, **Brevo** secondario), SMS/WhatsApp (**Twilio** + **Meta WhatsApp Cloud API** opzionale), normalizzazione telefoni italiani `+39` |
| **DB Adapter & Domain** | TypeScript puro (browser/worker-safe) | `/shared/db-adapter.ts`, `/shared/domain-service.ts` | Client unificato Worker D1 (con split statement `execRaw`), REST D1 e SQLite; seeding idempotente (`seeded_fase2_v1`, `seeded_hardening_v1`, `seeded_fase3_v1`, `seeded_fase3_v2`), gestione unificata `catalog_sources` & `Listino`, cut-off `18:00` Forno & Lunedì `13:00` Bottega, RBAC |
| **Database** | Cloudflare D1 (SQLite distribuito) | `pizzorto-cesate-db` (`249d03ef-6762-4a0e-b169-7eec573a9d15`) | Persistenza condivisa tra produzione, cron e preview (`0001`–`0006` tracciate in `d1_migrations`); isolabile in locale con `USE_LOCAL_SQLITE=true` |
| **Cron Giornaliero** | Cloudflare Worker Scheduled | `pizzorto-cesate-cron` (`/workers/cron-sync/`) | Trigger `0 4 * * *` (sync mattutino Pizz'Orto + DropSync Bottega) e `0 17 * * *`, `0 18 * * *` (`19:00 Europe/Rome` DST-safe per solo consuntivo Forno). Endpoint `/health`, `/status` con `CRON_ACCESS_TOKEN` |
| **Storage Asset Statici** | `public/` + `src/assets/images/` | Copiati in `dist/` in fase di `vite build` | Logo ufficiale, locandina QR Cesate, `_headers` Cloudflare Pages, immagini prodotto + banner Bottega Tipica (`bottega_tipica_hero_1795176267179.jpg`) |

### Note importanti sull'ambiente
- **Isolamento DB in sviluppo/test (`USE_LOCAL_SQLITE=true`)**: impostando `USE_LOCAL_SQLITE=true` (o `DB_MODE=local`), `server.ts` utilizza esclusivamente `.local-preview/dev.sqlite` senza scrivere sul D1 remoto condiviso.
- **Asset immagini**: il plugin Vite `copy-unbundled-src-assets` in `vite.config.ts` copia automaticamente `src/assets/` in `dist/src/assets/`. *(Non importare mai `.jpg` via `import` dentro `/shared/*` o `/server.ts`.)*
- **Testbook operativi**:
  - `/docs/TESTBOOK_FASE1.md` — Verifica architettura multi-sede, RBAC, catalogo e QR.
  - `/docs/TESTBOOK_FASE2.md` — Verifica pagamenti online soglia `20,00 €`, webhook, fallback/riprova, notifiche reali e consuntivo `19:00` (incluso caso `0 ordini`).
  - `/docs/TESTBOOK_SICUREZZA_HARDENING.md` — Matrice test case di sicurezza & penetration/abuse testing (`SEC-01`–`SEC-22`, 22/22 PASS).
  - `/docs/TESTBOOK_FASE3_DROPSHIPPING.md` — Matrice test case end-to-end del modulo Dropshipping / Bottega Tipica (`DS-01`–`DS-28`, 28/28 PASS).

---

## 2. Specifiche Funzionali — Fase 1 (Multi-Sede) & Fase 2 (Pagamenti Online & Notifiche Reali — Menu Forno)

### 2.1 Sedi (`locations`), Routing URL e QR Code
- **URL dedicati**:
  - `/` — Home generale con catalogo completo Menu Forno Pizz'Orto, barra di filtro/selezione sede e vetrina di ingresso **Bottega Tipica**.
  - `/cesate`, `/garbagnate`, `/arese` (o `?point=...`) — Storefront Menu Forno filtrato sulla sede selezionata (`CS-XXXX`, `GB-XXXX`, `AR-XXXX`).
  - `/bottega` — Storefront dedicato **Bottega Tipica** (accesso libero senza PIN, varianti espandibili, giacenze per sede, carrello dedicato).
  - `/ordini` — Ricerca stato ordine guest/account (`?code=...&token=...`) sia Forno che Bottega Tipica (`B-*`), verifica secondo fattore anti-IDOR, azioni di recupero pagamento e dettagli spedizione/ritiro parziale.
  - `/admin` — Area Gestionale protetta da PIN + sessione cookie `HttpOnly` per i 4 ruoli (`super_admin`, `manager`, `staff`, `lab`).
- **3 QR Code PNG trasparenti**: generazione client-side trasparente (`#00000000`) per le 3 sedi più locandina circolare Cesate.

### 2.2 Ruoli, Utenze e Permessi (`admin_users`)
Autenticazione via `POST /api/admin/verify` (rate-limited `5/15min` per IP), verifica **PBKDF2 (`100_000` iterazioni SHA-256)** e rilascio cookie `HttpOnly` firmato HMAC (`pizzorto_admin_session`, TTL 8h). Il browser non salva mai PIN in `sessionStorage` né invia `x-admin-pin`.

| Ruolo | PIN iniziali pre-caricati (da ruotare post-deploy) | Sede | Permessi Menu Forno (Fasi 1–2) & Bottega Tipica (Fase 3) |
| :--- | :--- | :--- | :--- |
| **`super_admin`** | `121212` (*Amministratore*) | Tutte (`NULL`) | Accesso globale completo Forno + **Bottega Tipica**: gestione unificata **Catalogo & Sync** (fonti `pizzorto.it` + DropSync, ricarico auto `%`, visibilità vetrine Point `Cesate/Garbagnate/Arese`, sync manuale/cron, import CSV/JSON, esclusivi), gestione **Listino Unico** (prezzi vendita uguali per tutti, `Custom`/`Ricalcola`, `min_stock`, `Ordinabile`/`Disattivo`), parametri `5 € / 50 €` & cut-off lunedì `13:00`, magazzini multi-hub, logistica 4 pulsanti e tab **Utenze & Sedi** |
| **`manager`** | `011180` (*Gabi* → Cesate)<br>`021724` (*Letizia* → Garbagnate)<br>`081278` (*Simone* → Arese) | Singola sede | Forno: propria sede + consuntivo `19:00`. **Catalogo & Sync** e **Listino**: **sola lettura** su fonti/prezzi/ricarichi (`403` su `PUT /api/admin/catalog/sources`, `PUT /api/admin/listino/item`, `PUT /api/admin/sync/sources`). **Bottega**: ordini e magazzino propria sede, alert sotto scorta minima, inserimento **Richieste Scorta Point** (`ds_point_requests`) e fabbisogno cumulativo; il manager di **Garbagnate** gestisce anche ricezione lotto fornitore (`Ricevuto a magazzino`) e trasferimenti in uscita verso Cesate/Arese |
| **`staff`** | `111111` (Cesate)<br>`222222` (Garbagnate)<br>`333333` (Arese) | Singola sede | Switcher **"Menu Forno"** / **"Bottega Tipica"** in intestazione. Nessun accesso a `Catalogo & Sync`, `Listino`, `Calendario`, `QR/Clienti`, `Utenze`. In Bottega vede esclusivamente ordini/righe della **propria sede** con i pulsanti operativi (`Ricevuto a magazzino` solo Garbagnate, `Ricevuto in punto vendita`, `Ritira`, `Annullato`). **Zero prezzi fornitore, zero margini, zero fabbisogno cumulativo** (`403` altrove) |
| **`lab`** | `191919` (*Laboratorio Centrale*) | Tutte (`NULL`) | Vista **"Produzione Laboratorio Forno & Smistamento"** a zero prezzi. **Completamente isolato da Catalogo/Listino e Bottega Tipica** (`403` su tutte le API relative e zero righe Bottega in `getLabReport` e nell'email delle `19:00`) |

#### Matrice Visibilità Tab `/admin` (Stato Attuale Pre-Audit Prossima Sessione)
| Area / Tab UI | `super_admin` | `manager` (Singola sede) | `staff` (Singola sede) | `lab` |
| :--- | :--- | :--- | :--- | :--- |
| **Report & Ordini (Forno)** | Tutte le sedi, importi, stati ordine, notifiche & consuntivo 19:00 | Propria sede + importi + consuntivo 19:00 / log notifiche | Vista operativa dedicata: solo propria sede (niente notifiche globali) | Vista dedicata tutte le sedi, prezzi nascosti, solo articoli Forno |
| **Bottega Tipica** | Tutti gli ordini, tutti gli hub, settings `5€/50€` & cut-off, CSV batch, fabbisogno, richieste Point | Ordini & stock propria sede (+ Hub & transfer se Garbagnate), alert `min_stock`, fabbisogno & CSV | Switcher Forno/Bottega: solo ordini & righe propria sede, zero costi/margini/fabbisogno | Nascosto (`403` su tutte le API `/api/admin/bottega/*`) |
| **Calendario & Orari** | Tutte le 3 sedi (`R/W`) | Solo propria sede (`R/W`) | Nascosto (`403`) | Nascosto (`403`) |
| **Catalogo & Sync** | Completo (`R/W` su fonti, ricarichi, flag vetrine, sync, import, esclusivi) | Fonti e regole in **sola lettura** (`403` su modifica fonti); esclusivi solo propria sede | Nascosto (`403`) | Nascosto (`403`) |
| **Listino** | Completo (`R/W` su prezzi `Custom`/`Ricalcola`, `min_stock`, `Ordinabile`/`Disattivo`) | **Sola lettura** (`200` GET, `403` PUT) | Nascosto (`403`) | Nascosto (`403`) |
| **QR Code & Clienti** | QR 3 sedi + lista completa clienti registrati | QR propria sede + lista clienti *(sotto audit per eventuale filtro per sede)* | Nascosto (`403`) | Nascosto (`403`) |
| **Utenze & Sedi** | Gestione completa di tutti gli utenti (`super_admin` inclusi) | Gestione utenti non-`super_admin` *(sotto audit per scoping sede / riserva Super Admin)* | Nascosto (`403`) | Nascosto (`403`) |

### 2.3 Catalogo Master Unico, Fonti Multi-Sede & Regole Forno (Fasi 1–2)
- **Catalogo & Fonti (`catalog_sources` + `ds_suppliers`)**: tutte le sorgenti (**`pizzorto.it/cesate/menu`**, **`pizzorto.it/arese/menu`**, **`pizzorto.it/garbagnate/menu`** e fornitori **DropSync** come *La macchia del barone*) sono gestite nel tab unificato **`Catalogo & Sync`** con toggle **Import attivo**, **Ricarico Auto `%`** e **3 checkbox Point (`Cesate`, `Garbagnate`, `Arese`)** che governano il popolamento delle vetrine di ciascun punto vendita.
- **Listino Unico Multi-Sede (`Listino`)**: i prezzi di vendita sono **identici per Cesate, Garbagnate, Arese e Domicilio**. Il tab dedicato mostra **1 riga per ogni formato/variante** con filtri per fornitore/fonte, categoria e stato, tooltip mouseover con descrizione completa, prezzo calcolato vs modificabile (**tag `Custom` + pulsante `Ricalcola`**), **Giacenza minima (`min_stock`, default `0`)** e stato **`Ordinabile` / `Disattivo`**.
- **Soglia Pagamento Forno (`payment_threshold_eur = '20.00'`)**:
  - `<= 20,00 €`: predefinito `pay_on_pickup` (`payment_required = 0`) con opzione facoltativa `pay_online` e recupero tramite `Riprova pagamento online` oppure `Passa a pagamento al ritiro`.
  - `> 20,00 €`: pagamento online obbligatorio (`payment_required = 1`), isolato dalla produzione fino a `paid`.
- **Notifiche Reali (`Resend`/`Brevo`, `Twilio`, Meta WhatsApp) & Consuntivo `19:00`**:
  - Eventi `order_confirmed`, `payment_paid`, `ready_for_pickup` con idempotenza su `orders.ready_notified_at` e log `notification_deliveries`.
  - Consuntivo automatico delle `19:00 Europe/Rome` (solo Menu Forno, inclusa email di conferma quando ci sono `0` ordini).

---

## 3. Schema Database (Cloudflare D1 — `0001` – `0006`)

### Tabelle Fase 2 (`migrations/0003_fase2_pagamenti_notifiche.sql`)
- `payment_transactions`, `notification_deliveries`, `lab_dispatch_logs`.
- Colonne aggiunte in modo idempotente tramite `ensureTableColumns`: `orders.payment_checkout_url`, `orders.ready_notified_at`; chiave `settings.lab_report_email` + marcatore `seeded_fase2_v1`.

### Tabelle & Colonne Hardening Sicurezza (`migrations/0004_security_hardening.sql`)
- `auth_rate_limits`, `revoked_tokens`, `webhook_events`, `security_audit_logs`.
- Colonne PBKDF2 PIN su `admin_users` (`pin_hash`, `pin_salt`, `pin_algo`, `pin_updated_at`, `token_version`); chiave `settings.session_hmac_secret` + `seeded_hardening_v1`.

### Tabelle & Colonne Fase 3 & Fonti Unificate (`0005_dropshipping.sql` + `0006_unified_listino_sources.sql` + `ensureTableColumns`)
- `catalog_sources` (`id`, `kind`, `name`, `description`, `url`, `is_active`, `markup_pct`, `enabled_cesate`, `enabled_garbagnate`, `enabled_arese`, `product_count`, `last_synced_at`, `updated_at`) — configurazione fonti `pizzorto_cesate`, `pizzorto_arese`, `pizzorto_garbagnate`.
- `ds_suppliers` (`id`, `name`, `domain`, `base_url`, `strategy`, `product_count`, `is_active`, `default_markup_pct`, **`enabled_cesate`**, **`enabled_garbagnate`**, **`enabled_arese`**, `delivery_hub`, `cutoff_dow`, `cutoff_time`, `last_synced_at`, `last_cursor`, `last_etag`, `updated_at`) — anagrafica fornitori DropSync o import manuale con visibilità granulare per Point.
- `ds_variants` (estesa con **`min_stock DEFAULT 0`**) — varianti formato espandibili nello stesso articolo, gestite singolarmente su `Listino`.
- `ds_warehouse_stock`, `ds_stock_movements`, `ds_point_requests`, `ds_sync_logs`.
- Estensioni idempotenti su `menu_items`: `channel` (`'point_forno' | 'bottega_dropship'`), `external_id`, `supplier_id`, `supplier_name`, `supplier_sku`, `supplier_price`, `pricing_mode`, `markup_pct`, `supplier_availability`, `has_variants`, `missing_price`, `dropsync_updated_at`, **`min_stock DEFAULT 0`**.
- Estensioni idempotenti su `orders` & `order_items`: `channel`, `fulfillment_method`, `delivery_address`, `delivery_fee`, `subtotal_amount`, `batch_week`, `variant_id`, `variant_label`, `fulfillment_type`, `logistics_status`.
- Chiavi `settings`: `ds_markup_pct` (`50`), `ds_delivery_fee` (`5.00`), `ds_free_delivery_threshold` (`50.00`), `ds_cutoff_dow` (`1`), `ds_cutoff_time` (`13:00`), `ds_last_sync_at`, `ds_last_cursor`, `ds_last_etag`, marcatori `seeded_fase3_v1` e `seeded_fase3_v2`.

---

## 4. API REST (`/api/*`)

Implementate con parità completa in `/functions/api/[[route]].ts` e `/server.ts`.

### Endpoint Pubblici, Bottega Storefront, Sessioni Cliente & Pagamenti
- `GET /api/health` — Stato runtime e modalità DB (`local-sqlite`, `cloudflare-d1-rest` o `cloudflare-pages-d1-multisede`).
- `GET /api/bootstrap?location=...` · `GET /api/availability?location=...` · `GET /api/menu` (default Menu Forno)
- `GET /api/bottega/menu` — Restituisce il catalogo pubblico **Bottega Tipica** (`items` filtrati `missing_price = 0`, completi di `variants` espandibili e `stock_by_warehouse`), `settings` pubblici (commissioni domicilio, soglia gratuita, prossimo lotto/cut-off) e `locations`. Accesso libero senza PIN.
- `GET /api/orders/lookup?code=...&token=...&verify=...` — Rate-limited (`15/5min`). Maschera PII e `delivery_address` (`requires_verification: true`) senza `order_token` HMAC, sessione cliente proprietaria o secondo fattore `verify`.
- `POST /api/customers/register` · `POST /api/customers/login` · `GET /api/customers/me` · `POST /api/customers/logout`.
- `POST /api/orders` — Rileva e impone l'**isolamento assoluto dei canali** (`400` su carrelli misti Forno + Bottega), ricalcola tutto server-side:
  - Per `bottega_dropship`: genera codice `B-CS-XXXX` / `B-GB-XXXX` / `B-AR-XXXX` / `B-DOM-XXXX`, forza `payment_required = 1`, applica `ds_delivery_fee` (`5,00 €` se `subtotal < 50,00 €` su `home_delivery`, `0,00 €` se `>= 50,00 €` o ritiro al Point), calcola anteprima pronta consegna / lotto e rilascia `order_token`.
- `POST /api/payments/checkout` · `POST /api/payments/verify` · `POST /api/payments/switch-to-pickup` (rifiuta `400` su ordini `bottega_dropship`) · `POST /api/payments/demo-complete`.
- `POST /api/webhooks/stripe` · `POST /api/webhooks/revolut` · `POST /api/webhooks/satispay` — Verifica firma HMAC, anti-replay `webhook_events` e attivazione `finalizeBottegaOrderOnPaid` alla conferma pagamento.

### Endpoint Admin Forno, Catalogo Unificato, Listino & Bottega (cookie `HttpOnly`, RBAC `401`/`403`)
- **Sessione & Forno**: `POST /api/admin/verify`, `GET /api/admin/session`, `POST /api/admin/logout`, `GET /api/admin/report` (solo Forno), `POST /api/admin/orders/batch-status`, `GET/PUT /api/admin/notifications/*`, `POST /api/admin/lab-report/send`, `POST /api/admin/sync` (supporta `target: 'forno' | 'dropsync' | 'all'`), `GET /api/admin/sync/logs` (Forno + Bottega), `PUT /api/admin/sync/sources`, `POST /api/admin/menu/local`, `PUT /api/admin/hours`, `PUT/DELETE /api/admin/calendar-override`, `GET /api/admin/customers`, `GET/POST/DELETE /api/admin/users`.
- **Catalogo Fonti & Listino Unico (`/api/admin/catalog/*`, `/api/admin/listino*`)**:
  - `GET /api/admin/catalog/sources` (`super_admin`, `manager` sola lettura) — Elenco unificato fonti `pizzorto.it` + DropSync con stato, ricarico `%` e flag vetrine `Cesate`/`Garbagnate`/`Arese`.
  - `PUT /api/admin/catalog/sources` (solo `super_admin`) — Aggiorna attivazione import, ricarico `%` (ricalcolando i prezzi non `Custom`) e visibilità sui 3 Point.
  - `GET /api/admin/listino` (`super_admin`, `manager` sola lettura) — Listino unico globale (Forno + Bottega, 1 riga per formato/variante).
  - `PUT /api/admin/listino/item` (solo `super_admin`) — Modifica prezzo vendita (`pricing_mode='manual'`), `action: 'recalculate'`, `min_stock` o `is_active`.
- **Modulo Bottega Tipica (`/api/admin/bottega/*`, `403` per ruolo `lab`)**:
  - `GET /api/admin/bottega/overview` — Ordini pagati, non pagati in attesa, richieste Point, **alert sotto scorta minima (`below_min_stock_alerts`)**, giacenze (`min_stock` incluso), movimenti, log sync e fabbisogno cumulativo settimanale (campi commerciali oscurati per `staff`).
  - `POST /api/admin/bottega/sync` / `POST /api/admin/bottega/import` (solo `super_admin` e `manager` legacy; il UI principale è in **Catalogo & Sync**).
  - `PUT /api/admin/bottega/settings` (solo `super_admin`) — Parametri globali `ds_markup_pct`, `ds_delivery_fee`, `ds_free_delivery_threshold`, `ds_cutoff_dow`, `ds_cutoff_time`.
  - `POST /api/admin/bottega/point-requests`, `POST /api/admin/bottega/logistics` (4 pulsanti), `POST /api/admin/bottega/stock/adjust`, `POST /api/admin/bottega/stock/transfer`, `GET /api/admin/bottega/batch/csv` (`sanitizeCsvCell`).

---

## 5. Build, Verifica e Deploy su Cloudflare

### Comandi locali (Ambiente isolato — Zero impatto su produzione)
```bash
USE_LOCAL_SQLITE=true npm run dev   # Server + Vite su porta 3000 con DB isolato .local-preview/dev.sqlite
npm run lint                        # TypeScript check completo (tsc --noEmit)
npm run build                       # Build produzione in dist/
```

### Deploy su Cloudflare
```bash
npm run backup:d1   # Solo snapshot SQL D1 -> R2 pizzortopointcesate/backups/<timestamp>.sql
npm run deploy      # Verifica token -> Backup D1->R2 -> D1 migrations -> lint & build -> Pages deploy -> Cron Worker deploy -> Live verify
```

### Variabili Ambiente (`.env.example` / Cloudflare Pages & Cron Worker)
- **Sicurezza & Cron**: `SESSION_SECRET`, `CRON_ACCESS_TOKEN`.
- **DropSync Engine (Bottega Tipica)**: `DROPSYNC_API_URL` (default `https://dropsync-engine.pietroj-moretti.workers.dev`), `DROPSYNC_API_TOKEN`.
- **Email & Messaggistica**: `RESEND_API_KEY` (o `BREVO_API_KEY`), `EMAIL_FROM`, `LAB_REPORT_EMAIL`, `TWILIO_*` / `WHATSAPP_CLOUD_*`.
- **Pagamenti Online**: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `REVOLUT_*`, `SATISPAY_*`, `PAYMENT_DEMO_MODE`.

---

## 6. Postura di Sicurezza & Campagna di Hardening (`SEC-01`–`SEC-22`)

Controlli verificati in produzione (`migrations/0004_security_hardening.sql`, `/shared/security.ts`, `/public/_headers`) ed estesi nativamente alla Fase 3:
- **Admin, PIN & Sessioni (`SEC-01`..`SEC-05`)**: PIN salvati come PBKDF2 `100_000` SHA-256 salted, cookie `HttpOnly` HMAC `pizzorto_admin_session`, blacklist `revoked_tokens`, `token_version`, lockout `429`.
- **Clienti & Anti-IDOR (`SEC-06`..`SEC-11`)**: PBKDF2 clienti, cookie `HttpOnly`, lookup mascherato inclusivo di `delivery_address` fino ad `order_token`/`verify`, enforcement prezzi/commissioni e `payment_required = 1` sempre lato server.
- **Webhook, Cron & Input (`SEC-12`..`SEC-22`)**: anti-replay `300s` + `webhook_events`, hardening Worker Cron (`/health`, `/status`), CSP/HSTS/XFO headers, sanitizzazione URL DropSync (blocco `javascript:`/`data:`), sanitizzazione CSV `sanitizeCsvCell` anche sull'export settimanale fornitore Bottega Tipica.

---

## 7. Fase 3 — Bottega Tipica / Dropshipping & DropSync Engine (Implementata)

Il modulo **Bottega Tipica** porta nel portale un catalogo e-commerce parallelo e completamente isolato dal Menu Forno fresco, alimentato dal servizio **DropSync Engine** gestito esternamente su Cloudflare (`https://dropsync-engine.pietroj-moretti.workers.dev`), riutilizzando il motore multi-sede (`cesate`, `garbagnate`, `arese`), i pagamenti online e le notifiche reali delle Fasi 1 e 2.

### 7.1 Specifiche Funzionali & Regole di Business Implementate

1. **Separazione Storefront, Carrelli e Zero Contaminazione Forno**:
   - Home (`/`) presenta un blocco dedicato con hero grafica (`bottega_tipica_hero_1795176267179.jpg`) e CTA **"Esplora la Bottega Tipica"**, oltre al link **"Bottega Tipica"** nella top bar verso `/bottega` (**accesso libero senza PIN**).
   - Carrello Bottega isolato in `localStorage` (`pizzorto_bottega_cart`) e drawer commutabile tra *"Menu Forno"* e *"Bottega Tipica"* con riepilogo incrociato. `POST /api/orders` blocca (`400`) qualsiasi tentativo di ordine misto.
   - Gli ordini Bottega hanno numerazione distinta con prefisso **`B-`**: **`B-CS-XXXX`**, **`B-GB-XXXX`**, **`B-AR-XXXX`** (ritiro nei Point) e **`B-DOM-XXXX`** (consegna a domicilio).
   - Il Report Produzione Laboratorio (`getLabReport`) ed il consuntivo email delle `19:00` filtrano rigorosamente `COALESCE(channel, 'point_forno') = 'point_forno'`: nessun articolo Bottega raggiunge mai il forno/laboratorio.

2. **Integrazione DropSync Engine & Sincronizzazione Automatica Globale**:
   - Autenticazione Bearer via `DROPSYNC_API_TOKEN` su `DROPSYNC_API_URL`. Il sistema non necessita di scraping locale o GitHub Actions/Playwright perché DropSync Engine già aggiorna ed espone i cataloghi normalizzati via API v1.
   - **Auto-registrazione globale fornitori**: ogni fonte attiva (`GET /api/v1/sources`) trovata su DropSync entra automaticamente in `ds_suppliers` e nello storefront Bottega con le impostazioni standard (`+50%`, lotto lunedì `13:00`, hub `garbagnate`).
   - **Sync incrementale & Riconciliazione**: i giri cron usano `ETag` / `If-None-Match` (`304 Not Modified` a costo zero) e `/api/v1/products/changes?since=...` per delta rapidi; le sincronizzazioni complete paginano `/api/v1/products` risolvendo le URL media relative (`/media/*`), gestendo `removed_from_source` e registrando l'esito in `ds_sync_logs`. Presente in Admin anche fallback importazione manuale **JSON/CSV**.

3. **Varianti Espandibili, Articoli Senza Prezzo & Listino Unico (`+50%` sull'ivato)**:
   - **Scheda unica con varianti espandibili**: prodotti multi-formato (es. *Olio EVO `0,50 L` / `5 L`*) sono rappresentati da una singola scheda prodotto con selettore interattivo variante (`ds_variants`) e giacenza/prezzo calcolati per singola variante.
   - **Articoli senza prezzo**: se sia il prodotto sia le varianti risultano privi di prezzo (`missing_price = 1`), l'articolo rimane automaticamente **nascosto dalla vetrina pubblica** e viene segnalato in Admin sotto *"Prezzo mancante su DropSync"*.
   - **Calcolo prezzi & arrotondamento**: DropSync fornisce prezzi già IVA inclusa (**ivati**). La formula applica il ricarico `+50%` sull'ivato e **arrotonda per difetto ai `0,10 €` inferiori** (`calculateBottegaSellingPrice`: es. `12,50 € × 1,5 = 18,75 € → 18,70 €`; `10,05 € × 1,5 = 15,075 € → 15,00 €`).
   - **Listino Unico Nazionale/Point**: esiste un **unico prezzo di vendita al pubblico** uguale per tutte le 3 sedi e per la consegna a domicilio. Solo il `super_admin` può impostare prezzi manuali (`pricing_mode = 'manual'`) o variare il markup: il sync automatico aggiorna comunque `supplier_price` (evidenziando il margine in Admin) senza mai sovrascrivere un prezzo manuale attivo.

4. **Solo Pre-pagato Online & Regole Consegna (`5,00 €` < `50,00 €`, Gratis `>= 50,00 €`)**:
   - Ogni ordine Bottega impone `payment_required = 1` indipendentemente dall'importo (`POST /api/payments/switch-to-pickup` è bloccato con `400`).
   - **Ritiro in un Point** (`pickup_cesate`, `pickup_garbagnate`, `pickup_arese`): **sempre gratuito (`0,00 €`)**.
   - **Consegna a domicilio** (`home_delivery`, spedita direttamente dal Centro Logistico Garbagnate): indirizzo obbligatorio; **tariffa `5,00 €`** se subtotale `< 50,00 €`, **gratuita (`0,00 €`)** se subtotale **`>= 50,00 €` (inclusi `50,00 €` tondi)**. Entrambe le variabili (`ds_delivery_fee`, `ds_free_delivery_threshold`) sono configurabili in Admin solo dal `super_admin`.

5. **Pronta Consegna Intelligente, Opzione B Split, Lotto Lunedì `13:00` & Richieste Scorta Point**:
   - Gli articoli sono ordinabili anche quando la giacenza nel Point selezionato è `0`.
   - Al pagamento confermato (`paid`), `finalizeBottegaOrderOnPaid`:
     - Impegna prioritariamente eventuale giacenza non riservata presente nella sede scelta (o a Garbagnate per spedizioni a domicilio) creando una riga `fulfillment_type = 'local_stock'` subito in stato `received_at_point` (**pronta subito**);
     - L'eventuale parte mancante entra nella riga `fulfillment_type = 'weekly_batch'` assegnata alla `batch_week` corrente o successiva rispetto al **cut-off di lunedì ore `13:00` (`Europe/Rome`)**.
   - **Opzione B (Ritiro/Invio separato immediato)**: negli ordini misti, ogni riga possiede il proprio `logistics_status`: il cliente può ritirare/ricevere immediatamente gli articoli già presenti in sede e ritirare in seguito quelli in arrivo con il lotto settimanale.
   - **Aggregazione Centrale a Garbagnate**: i Manager di Cesate, Garbagnate e Arese possono inserire **Richieste Scorta Point** (`ds_point_requests`) che si sommano alle sole righe `weekly_batch` di ordini effettivamente pagati (`paid`) generando il riepilogo ed export CSV cumulativo da ordinare al fornitore con spedizione unica a **Garbagnate** e spaccato smistamento per sede (ordini clienti + scorta sede).

6. **Flusso Unificato a 4 Pulsanti Logistica**:
   L'intero percorso merce — dal magazzino centrale Garbagnate → punto vendita → cliente finale (o carico scorta Point) — usa gli stessi **4 pulsanti esatti**:
   - **`Ricevuto a magazzino`** (`received_at_hub`): conferma arrivo lotto o righe presso l'Hub Garbagnate.
   - **`Ricevuto in punto vendita`** (`received_at_point`): per le righe clienti notifica in modo idempotente (`ready_notified_at`) il cliente via Email/SMS/WhatsApp; per le `ds_point_requests` carica atomicamente la quantità ricevuta nello stock del Point destinatario (idempotente anti-doppio carico).
   - **`Ritira`** (`picked_up`): consegna al cliente finale con scarico fisico definitivo dello stock locale riservato oppure archiviazione richiesta Point.
   - **`Annullato`** (`cancelled`): annulla riga/ordine/richiesta svincolando automaticamente eventuale riserva `reserved_quantity`.
