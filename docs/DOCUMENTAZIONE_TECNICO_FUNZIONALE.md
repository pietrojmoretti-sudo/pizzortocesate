# Documentazione Tecnico-Funzionale — Pizz'Orto Multi-Point (Cesate · Garbagnate · Arese)

**Ultimo aggiornamento:** 18 novembre 2026  
**Stato piattaforma:** **Fase 2 (Pagamenti Online & Notifiche Reali) implementata e verificata in ambiente locale isolato (in attesa di conferma per deploy su Cloudflare)**  
**Dominio live:** `https://pizzortocesate.phoenixonline.it`  
**Sedi attive:**
- **Punto Pizz'Orto Cesate (`cesate`):** Via dei Mille 8, Cesate (MI) · Tel. `+39 392 079 7630` · Ordini `CS-XXXX`
- **Pizz'Orto Garbagnate (`garbagnate`):** Via Venezia 3, Garbagnate Milanese (MI) · Tel. `+39 393 530 9716` · Ordini `GB-XXXX`
- **Pizz'Orto Arese (`arese`):** Via Mazzini 2/A, Arese (MI) · Tel. `+39 347 199 1123` · Ordini `AR-XXXX`

---

## 1. Architettura e Stack Tecnologico

L'applicazione è una Web App full-stack serverless progettata per girare interamente su infrastruttura **Cloudflare**, con ambiente di sviluppo locale Express + Vite collegabile a SQLite locale isolato (`USE_LOCAL_SQLITE=true`, `.local-preview/dev.sqlite`) oppure al database D1 remoto.

| Componente | Tecnologia | Percorso / Identificativo | Ruolo |
| :--- | :--- | :--- | :--- |
| **Frontend SPA** | React 19 + TypeScript + Tailwind CSS v4 + Vite 8 | `/src/App.tsx`, `/src/components/CartDrawer.tsx`, `/src/components/OrdersLookupView.tsx`, `/src/components/AdminPanel.tsx` | Storefront multi-sede (`/` `/cesate` `/garbagnate` `/arese`), checkout pagamenti online/al ritiro, ritorno gateway, ricerca/recupero ordini (`/ordini`) e pannello RBAC + notifiche/consuntivo (`/admin`) |
| **Backend Produzione** | Cloudflare Pages Functions | `/functions/api/[[route]].ts` | Espone le API REST `/api/*` multi-sede, pagamenti, webhook Stripe/Revolut/Satispay, RBAC `x-admin-pin` e gestione notifiche |
| **Backend Sviluppo Locale** | Express + `tsx` + Vite Middleware | `/server.ts` | Specchia le route `/api/*` (inclusi webhook raw-body prima di `express.json()`) su porta `3000` con `USE_LOCAL_SQLITE=true` o `cloudflare-d1-rest` |
| **Provider Pagamenti** | Web Crypto + `fetch` (Worker-safe) | `/shared/payment-providers.ts` | Gateway **Stripe** (primary), **Revolut Business**, **Satispay** e `PAYMENT_DEMO_MODE=true` per test locali; verifica firme HMAC webhook Stripe/Revolut |
| **Provider Notifiche** | `fetch` REST (Worker-safe) | `/shared/notification-providers.ts` | Email reale (**Resend** primario, **Brevo** secondario), SMS/WhatsApp (**Twilio** + **Meta WhatsApp Cloud API** opzionale), normalizzazione telefoni italiani `+39` |
| **Logica Condivisa (Domain)** | TypeScript puro (browser/worker-safe) | `/shared/domain-service.ts` | Seeding idempotente (`seeded_fase2_v1`), cut-off `18:00`, soglia `20,00 €`, isolamento ordini non pagati, anti-duplicazione `ready_notified_at`, consuntivo `19:00` (anche con `0` ordini), RBAC |
| **Database** | Cloudflare D1 (SQLite distribuito) | `pizzorto-cesate-db` (`249d03ef-6762-4a0e-b169-7eec573a9d15`) | Persistenza condivisa tra produzione, cron e preview; isolabile in locale con `USE_LOCAL_SQLITE=true` |
| **Cron Giornaliero** | Cloudflare Worker Scheduled | `pizzorto-cesate-cron` (`/workers/cron-sync/`) | Trigger `0 4 * * *` (sync mattutino) e `0 17 * * *`, `0 18 * * *` (consuntivo automatico alle `19:00 Europe/Rome` con gestione ora legale CEST/CET) |
| **Storage Asset Statici** | `public/` + `src/assets/images/` | Copiati in `dist/` in fase di `vite build` | Logo ufficiale, locandina QR Cesate, immagini prodotto + asset categoria/hero |

### Note importanti sull'ambiente
- **Isolamento DB in sviluppo/test (`USE_LOCAL_SQLITE=true`)**: impostando `USE_LOCAL_SQLITE=true` (o `DB_MODE=local`), `server.ts` utilizza esclusivamente `.local-preview/dev.sqlite` senza scrivere sul D1 remoto condiviso.
- **Asset immagini**: il plugin Vite `copy-unbundled-src-assets` in `vite.config.ts` copia automaticamente `src/assets/` in `dist/src/assets/`. *(Non importare mai `.jpg` via `import` dentro `/shared/*` o `/server.ts`.)*
- **Testbook operativi**:
  - `/docs/TESTBOOK_FASE1.md` — Verifica architettura multi-sede, RBAC, catalogo e QR.
  - `/docs/TESTBOOK_FASE2.md` — Verifica pagamenti online soglia `20,00 €`, webhook, fallback/riprova, notifiche reali e consuntivo `19:00` (incluso caso `0 ordini`).

---

## 2. Specifiche Funzionali — Fase 1 (Multi-Sede) & Fase 2 (Pagamenti Online & Notifiche Reali)

### 2.1 Sedi (`locations`), Routing URL e QR Code
- **URL dedicati**:
  - `/` — Home generale con catalogo completo Pizz'Orto e barra di filtro/selezione sede.
  - `/cesate`, `/garbagnate`, `/arese` (o `?point=...`) — Storefront filtrato sulla sede selezionata (`CS-XXXX`, `GB-XXXX`, `AR-XXXX`).
  - `/ordini` — Ricerca stato ordine guest/account (`?code=CS-XXXX` pre-compilato automaticamente), azioni di recupero pagamento online/al ritiro e riordino rapido.
  - `/admin` — Area Gestionale protetta da PIN per i 4 ruoli (`super_admin`, `manager`, `staff`, `lab`).
- **3 QR Code PNG trasparenti**: generazione client-side trasparente (`#00000000`) per le 3 sedi più locandina circolare Cesate.

### 2.2 Ruoli, Utenze e Permessi (`admin_users`)
Autenticazione via header `x-admin-pin` validata su `admin_users` (zero suggerimenti PIN o chiavi API esposte in UI).

| Ruolo | PIN iniziali pre-caricati | Sede | Permessi effettivi |
| :--- | :--- | :--- | :--- |
| **`super_admin`** | `121212` (*Amministratore*) | Tutte (`NULL`) | Accesso completo a tutte le 3 sedi, report aggregato/per sede, ordini in attesa di pagamento, configurazione `lab_report_email`, invio manuale consuntivo, stato provider, sync globale, listini, esclusivi, orari/ferie, 3 QR, clienti e tab **Utenze & Sedi** |
| **`manager`** | `011180` (*Gabi* → Cesate)<br>`021724` (*Letizia* → Garbagnate)<br>`081278` (*Simone* → Arese) | Singola sede | Gestione ordini lavorabili e annullamento non pagati della propria sede, configurazione `lab_report_email` e invio consuntivo, gestione orari/ferie, prezzi locali (`Riallinea`), disponibilità ed esclusivi della propria sede (`403` altrove), QR, clienti e tab **Utenze & Sedi** (no `super_admin`) |
| **`staff`** | `111111` (Cesate)<br>`222222` (Garbagnate)<br>`333333` (Arese) | Singola sede | Vista **"Ricezione Merce & Consegna al Banco"** sulla propria sede (`Merce Arrivata: Tutti Pronti al Ritiro` che invia notifiche reali, `Segna Ritirato`). Bloccato da ordini `awaiting_payment` e `403` su config notifiche, consuntivo email, listini, orari, QR, clienti o utenze |
| **`lab`** | `191919` (*Laboratorio Centrale*) | Tutte (`NULL`) | Vista **"Produzione Laboratorio & Smistamento"**: totale cumulativo lavorabile (esclusi non pagati), spaccato `Cesate · Garbagnate · Arese`, testo consuntivo `19:00` copiabile, CSV quantità. **Zero prezzi** (`hide_prices = true`, `total_revenue = 0`). `403` su cambio stato, config notifiche o invio email manuale |

### 2.3 Catalogo Master Unico Deduplicato & Configurazione per Sede
- **Catalogo master (`menu_items`)**: **175 articoli** deduplicati (`64` Cesate, `62` Garbagnate, `125` Arese), copertura immagini **175 / 175 (100%)**, configurazione `is_enabled` / `custom_price` / **Riallinea** e prodotti esclusivi (`owner_location_id`).

### 2.4 Cambio Sede, Cut-off `18:00` e Regole Soglia Pagamento `20,00 €` (Fase 2)

`settings.payment_threshold_eur = '20.00'`.

1. **Ordini entro soglia (`total_amount <= 20,00 €`)**:
   - **Predefinito**: `payment_choice = 'pay_on_pickup'` → `payment_required = 0`, `payment_status = 'pay_on_pickup'`. L'ordine è subito confermato, entra nelle code Point/Laboratorio, nel consuntivo delle `19:00` e invia la notifica di conferma ordine (se recapito fornito).
   - **Facoltativo online (`payment_choice = 'pay_online'`)**: `payment_required = 0`, `payment_status = 'awaiting_payment'`. Viene aperta una sessione sul gateway scelto (**Stripe**, **Revolut**, **Satispay** o `demo`).
   - **Recupero in caso di abbandono / annullamento checkout (`?payment=cancel` o da `/ordini` / ricevuta drawer)**: per gli ordini entro soglia (`payment_required = 0`) con `payment_status = 'awaiting_payment'`, il cliente dispone di **entrambe le azioni**:
     - **`Riprova pagamento online`** (`POST /api/payments/checkout`)
     - **`Passa a pagamento al ritiro`** (`POST /api/payments/switch-to-pickup`), che porta `payment_status = 'pay_on_pickup'`, ammette immediatamente l'ordine in produzione e invia l'email di conferma.
2. **Ordini oltre soglia (`total_amount > 20,00 €`)**:
   - **Pagamento online obbligatorio**: `payment_required = 1`, `payment_status = 'awaiting_payment'` (anche se in chiamata API venisse passato `pay_on_pickup`).
   - **Isolamento assoluto dalla produzione fino a pagamento completato**: gli ordini con `payment_status IN ('awaiting_payment', 'pending_phase2')` sono **esclusi** da `total_orders`, `total_items`, `total_revenue`, `aggregated_items`, `location_breakdowns` e consuntivo delle `19:00`. Non possono passare a `sent_to_lab`, `ready_for_pickup` o `picked_up` (`400` in `updateOrdersBatchStatus`, ed eventuale tentativo di `switch-to-pickup` è bloccato con `400`).
   - Compaiono comunque in un riquadro dedicato color ambra in `/admin` (*"In attesa di pagamento online"*) per `super_admin` e `manager` (con facoltà di annullamento), mentre spariscono del tutto dalla distinta del laboratorio (`lab`).
   - Al completamento tramite **Stripe Webhook** (verifica HMAC SHA-256 + anti-replay `last_event_id`), **Revolut Webhook** (`Revolut-Signature`), **Satispay Webhook/Verify**, `POST /api/payments/verify` al ritorno da URL `success`, oppure `POST /api/payments/demo-complete` (solo con `PAYMENT_DEMO_MODE=true`): `payment_status` diventa `'paid'`, `paid_at` viene valorizzato, l'ordine entra immediatamente in produzione e viene inviata la conferma al cliente.

### 2.5 Notifiche Reali & Consuntivo Automatico delle `19:00` (Fase 2)

| Canale | Provider Principale | Provider Alternativo / Fallback | Attivazione Server Env Vars |
| :--- | :--- | :--- | :--- |
| **Email** | **Resend** (`api.resend.com`) | **Brevo** (`api.brevo.com`) | `RESEND_API_KEY` (o `BREVO_API_KEY`), `EMAIL_FROM`, `LAB_REPORT_EMAIL` |
| **SMS** | **Twilio** (`api.twilio.com`) | — (`skipped` se assente) | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_SMS` (o `TWILIO_MESSAGING_SERVICE_SID`) |
| **WhatsApp** | **Twilio WhatsApp** (`whatsapp:...`) | **Meta WhatsApp Cloud API** | `TWILIO_WHATSAPP_FROM` oppure `WHATSAPP_CLOUD_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` |

- **Eventi notificati automaticamente**:
  1. `order_confirmed`: alla creazione di un ordine `pay_on_pickup` o al passaggio da `awaiting_payment` → `pay_on_pickup` (Email cliente se presente).
  2. `payment_paid`: alla conferma del pagamento online (`paid`, Email cliente se presente).
  3. `ready_for_pickup`: quando `staff`, `manager` o `super_admin` segna gli ordini come **Pronti al Ritiro**. Invia Email (se `customer_email`) e SMS + WhatsApp (se `customer_phone` normalizzato in formato E.164 `+39...`).
- **Idempotenza anti-duplicazione**: la colonna `orders.ready_notified_at` impedisce reinvii multipli dello stesso avviso "Pronto al ritiro" se l'operatore clicca nuovamente il tasto lotto.
- **Trasparenza**: ogni tentativo viene registrato in `notification_deliveries` (`sent`, `failed`, `skipped` con `provider_message_id` o dettaglio errore), senza mai bloccare il flusso operativo in caso di provider non configurato (es. Twilio non ancora confermato dal cliente → status `skipped`).
- **Consuntivo Laboratorio delle `19:00` (`Europe/Rome`)**:
  - **Destinatario configurabile**: letto da `settings.lab_report_email` (configurabile da Admin `super_admin`/`manager` nella sezione dedicata) con fallback alla variabile d'ambiente `LAB_REPORT_EMAIL`. Supporta indirizzi multipli separati da virgola.
  - **Contenuto sempre zero prezzi**: riutilizzo diretto di `getLabReport(..., 'lab')` → nessuna informazione economica nell'email.
  - **Caso 0 ordini**: anche se per la data di ritiro di domani ci sono **`0` ordini lavorabili**, il sistema invia comunque una breve email chiara (`[Pizz'Orto Lab] Consuntivo YYYY-MM-DD — 0 ordini previsti per domani` / corpo *"0 ordini previsti per domani. Nessuna produzione richiesta dai Point Cesate, Garbagnate e Arese."*).
  - **Cron DST-safe**: `workers/cron-sync/wrangler.toml` esegue alle `04:00 UTC` (sync catalogo mattutino), `17:00 UTC` (`19:00 CEST` ora legale) e `18:00 UTC` (`19:00 CET` ora solare). Il Worker verifica l'ora corrente `Europe/Rome`: esegue il sync solo se `hour < 12`, e invia `sendLabConsolidatedReport(..., { dispatchType: 'auto_19' })` solo se `hour === 19`, con idempotenza su `lab_dispatch_logs` (max 1 invio `auto_19` `sent` per `pickup_date`).

---

## 3. Schema Database (Cloudflare D1 — `0001` + `0002` + `0003`)

### Nuove Tabelle Fase 2 (`migrations/0003_fase2_pagamenti_notifiche.sql`)
- `payment_transactions` (`id`, `order_id`, `provider`, `provider_session_id`, `provider_payment_intent`, `amount_cents`, `currency`, `status`, `checkout_url`, `last_event_id`, `metadata_json`, `created_at`, `updated_at`).
- `notification_deliveries` (`id`, `order_id`, `event_type`, `channel`, `provider`, `recipient`, `subject`, `body_preview`, `status`, `provider_message_id`, `error_message`, `created_at`).
- `lab_dispatch_logs` (`id`, `pickup_date`, `dispatch_type`, `recipient_email`, `total_orders`, `total_items`, `status`, `provider_message_id`, `error_message`, `sent_at`).
- Colonne aggiunte in modo idempotente tramite `ensureTableColumns`: `orders.payment_checkout_url`, `orders.ready_notified_at`; chiave `settings.lab_report_email` + marcatore `seeded_fase2_v1`.

---

## 4. API REST (`/api/*`)

Implementate con parità completa in `/functions/api/[[route]].ts` e `/server.ts`.

### Endpoint Pubblici & Pagamenti
- `GET /api/health` — Stato runtime e modalità DB (`local-sqlite` con `USE_LOCAL_SQLITE=true`, `cloudflare-d1-rest` o `cloudflare-pages-d1-multisede`).
- `GET /api/bootstrap?location=...` — Include `settings.payment_capabilities` (`active_providers` rilevati dalle env var, zero segreti esposti).
- `GET /api/availability?location=...` · `GET /api/menu` · `GET /api/orders/lookup?code=...` · `POST /api/customers/register` · `POST /api/customers/login`.
- `POST /api/orders` — Accetta `payment_choice?: 'pay_on_pickup' | 'pay_online'`; applica regola soglia `20,00 €`; se `pay_on_pickup`, invia subito notifica di conferma ordine.
- `POST /api/payments/checkout` — Crea sessione checkout sul provider richiesto (`stripe`, `revolut`, `satispay`, `demo`), salva in `payment_transactions` e aggiorna `orders.payment_checkout_url`.
- `POST /api/payments/verify` — Verifica sessione presso il provider al ritorno del cliente su `?payment=success&...` (fallback affidabile se il webhook è in ritardo); marca `paid` e notifica.
- `POST /api/payments/switch-to-pickup` — Disponibile **solo** se `payment_required === 0` (`<= 20,00 €`) e ordine non pagato/non annullato: converte in `pay_on_pickup`, ammette in produzione e notifica. Rifiuta (`400`) se `> 20,00 €`.
- `POST /api/payments/demo-complete` — Disponibile solo con `PAYMENT_DEMO_MODE=true`.
- `POST /api/webhooks/stripe` — Verifica firma HMAC SHA-256 (`Stripe-Signature`, tolleranza `300s`, anti-replay `event.id`) su raw body.
- `POST /api/webhooks/revolut` — Verifica firma HMAC (`Revolut-Signature` + `Revolut-Request-Timestamp`) su raw body.
- `POST /api/webhooks/satispay` — Verifica stato pagamento via API Satispay prima di marcare `paid`.

### Endpoint Admin (richiedono header `x-admin-pin` con enforcement RBAC `401`/`403`)
- Tutti gli endpoint Fase 1 (`verify`, `report`, `orders/batch-status`, `sync`, `menu/*`, `hours`, `calendar-override`, `customers`, `users`).
- `GET /api/admin/notifications/config` (`super_admin`, `manager`; `403` per `staff`/`lab`) — Ritorna capability provider read-only, `lab_report_email`, ultimi `lab_dispatch_logs` e ultime `notification_deliveries`.
- `PUT /api/admin/notifications/settings` (`super_admin`, `manager`; `403` per `staff`/`lab`) — Aggiorna `settings.lab_report_email` (validazione formato email).
- `POST /api/admin/lab-report/send` (`super_admin`, `manager`; `403` per `staff`/`lab`) — Invio immediato/manuale del consuntivo senza prezzi per la data selezionata (incluso caso `0 ordini`).

---

## 5. Build, Verifica e Deploy su Cloudflare

### Comandi locali (Ambiente isolato — Zero impatto su produzione)
```bash
USE_LOCAL_SQLITE=true npm run dev   # Server + Vite su porta 3000 con DB isolato .local-preview/dev.sqlite
npm run lint                        # TypeScript check completo (tsc --noEmit)
npm run build                       # Build produzione in dist/
```

### Deploy verso produzione (SOLO su esplicita richiesta di rilascio)
```bash
set -a && . ./.env && set +a
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

# 1. Applica le migrazioni D1 idempotenti (incl. 0003_fase2_pagamenti_notifiche.sql)
npx --yes wrangler d1 migrations apply pizzorto-cesate-db --remote

# 2. Verifica TypeScript e build produzione in dist/
npm run lint && npm run build

# 3. Deploy Cloudflare Pages (Frontend + Functions -> pizzortocesate.phoenixonline.it)
npx --yes wrangler pages deploy dist --project-name pizzorto-point-cesate --commit-dirty=true

# 4. Deploy Worker Cron (sync mattina + consuntivo 19:00 Europe/Rome)
npx --yes wrangler deploy --config workers/cron-sync/wrangler.toml
```

### Variabili/Secrets Cloudflare da configurare prima dell'attivazione live dei provider
- **Pages & Cron Worker**: `RESEND_API_KEY` (o `BREVO_API_KEY`), `EMAIL_FROM`, `LAB_REPORT_EMAIL` (opzionale, sovrascrivibile da Admin).
- **Pages (Pagamenti)**: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, opzionali `REVOLUT_API_KEY` / `REVOLUT_WEBHOOK_SECRET` / `REVOLUT_ENV`, `SATISPAY_KEY_ID` / `SATISPAY_PRIVATE_KEY` / `SATISPAY_ENV`.
- **Pages (SMS/WhatsApp opzionali post-verifica costi)**: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_SMS`, `TWILIO_WHATSAPP_FROM`.

---

## 6. Roadmap Successiva (Fase 3)

### Fase 3 (Archiviata — Dropshipping `macchiadelbarone.it`)
- Sezione separata pre-pagata (`macchiadelbarone.it`), sync Playwright giornaliero via GitHub Actions, ricarico `+50%` con override manuale, chiusura settimanale lunedì pranzo, consegna cumulativa fornitore a Garbagnate, scelta ritiro su 3 sedi o consegna a domicilio (`+10,00 €` parametrizzabile), giacenze multi-magazzino su `Garbagnate`, `Cesate`, `Arese` (dettagli in `analisi_dropshipping_macchia_del_barone.md`).
