# Testbook Completo — Pizz'Orto Multi-Point (Fase 2: Pagamenti Online & Notifiche Reali)

**Versione:** Fase 2 (19 novembre 2026 — aggiornato 20 novembre 2026 post-Hardening `0004`)  
**Ambienti di verifica:**
- Compilazione & Type-check (`npm run lint` + `npm run build`) — **Superata al 100%**
- Suite automatica isolata SQLite su DB temporaneo (`/tmp/test-pizzorto-fase2.sqlite`) — **Superata al 100%**
- Test HTTP E2E locale su Express + Vite (`USE_LOCAL_SQLITE=true PAYMENT_DEMO_MODE=true`) — **Superata al 100%**
- Deploy automatico su Cloudflare & verifica live read-only (`https://pizzortocesate.phoenixonline.it` + Worker `pizzorto-cesate-cron`) — **Superata al 100%**
- **Campagna Hardening Sicurezza (`0004_security_hardening.sql`)**: completata, verificata **22/22 PASS** e rilasciata su Cloudflare (`/docs/TESTBOOK_SICUREZZA_HARDENING.md`).
- **Prossimo step (Fase 3 — Dropshipping nel listino articoli)**: matrice test case di progetto in `/docs/TESTBOOK_FASE3_DROPSHIPPING.md`.

> **Regola isolamento test**: tutte le verifiche distruttive o con ordini di prova si eseguono esclusivamente su SQLite isolato (`USE_LOCAL_SQLITE=true`); sul database D1 remoto di produzione (`pizzorto-cesate-db`) vengono eseguiti solo controlli read-only e backup preventivi su R2 (`pizzortopointcesate`).

---

## A. Credenziali & Configurazione di Riferimento

| Elemento | Valore | Note Fase 2 |
| :--- | :--- | :--- |
| **Soglia Pagamento Online** | `20,00 €` (`settings.payment_threshold_eur`) | `<= 20,00 €` pickup predefinito (+ online opzionale); `> 20,00 €` online obbligatorio |
| **Gateway Supportati** | `stripe`, `revolut`, `satispay`, `demo` | Attivati dinamicamente dalle env var server; valori `"xxxxxxx"` o placeholder trattati come *non configurato* |
| **Provider Notifiche** | `resend` / `brevo` (Email), `twilio` / `whatsapp_cloud` | In assenza di chiavi configurate (o valore `"xxxxxxx"`), i tentativi sono tracciati come `skipped` senza bloccare l'operatività |
| **PIN Admin (`super_admin`)** | `121212` | Accesso completo incl. config `lab_report_email` e invio manuale consuntivo |
| **PIN Manager (`cesate` / `garbagnate` / `arese`)** | `011180` / `021724` / `081278` | Configurazione `lab_report_email`, invio consuntivo, gestione ordini non pagati propria sede |
| **PIN Staff (`cesate` / `garbagnate` / `arese`)** | `111111` / `222222` / `333333` | Solo ordini lavorabili propria sede (`ready_for_pickup` invia notifiche reali); `403` su config notifiche |
| **PIN Laboratorio (`lab`)** | `191919` | Vista zero prezzi, zero ordini non pagati, `403` su cambio stato, config notifiche e invio email manuale |

---

## B. Matrice Casistiche Fase 2

### 1. Soglia `20,00 €` & Scelta Modalità di Pagamento
| ID | Scenario | Passi | Risultato Atteso | Esito |
| :--- | :--- | :--- | :--- | :--- |
| **PG-01** | Ordine `<= 20,00 €` · Pagamento al ritiro (default) | Carrello `<= 20,00 €` su Cesate, scelta `Paga al ritiro al Point`, invio ordine | Ordine `CS-XXXX` creato con `payment_required = 0`, `payment_status = 'pay_on_pickup'`; entra subito in report Point/Lab e consuntivo `19:00`; invia `order_confirmed` se email presente | **PASS (SQLite + HTTP)** |
| **PG-02** | Ordine `<= 20,00 €` · Paga subito online (facoltativo) | Carrello `<= 20,00 €` su Cesate/Garbagnate, scelta `Paga subito online`, invio ordine + `checkout` | Ordine creato con `payment_required = 0`, `payment_status = 'awaiting_payment'`; **escluso** da produzione/consuntivo `19:00` finché non pagato | **PASS (SQLite + HTTP)** |
| **PG-03** | Ordine `<= 20,00 €` abbandonato/annullato → **"Riprova pagamento online"** | Annullare checkout su ordine `PG-02` e cliccare `Riprova pagamento online` da `/ordini` o drawer | Viene creata una nuova sessione `payment_transactions` e avviato un nuovo `checkout_url`; al completamento l'ordine passa a `payment_status = 'paid'` | **PASS (SQLite + HTTP)** |
| **PG-04** | Ordine `<= 20,00 €` abbandonato/annullato → **"Passa a pagamento al ritiro"** | Su ordine `PG-02` con `payment_required = 0` in `awaiting_payment`, cliccare `Passa a pagamento al ritiro` (`POST /api/payments/switch-to-pickup`) | L'ordine passa a `payment_status = 'pay_on_pickup'`, entra subito in produzione/`19:00` ed emette notifica `order_confirmed` | **PASS (SQLite + HTTP)** |
| **PG-05** | Ordine `> 20,00 €` · Tentativo forzato `pay_on_pickup` | Inviare carrello `> 20,00 €` (anche forzando `payment_choice: 'pay_on_pickup'` via API) | Il backend forza `payment_required = 1`, `payment_status = 'awaiting_payment'`; `POST /api/payments/switch-to-pickup` restituisce `400` | **PASS (SQLite)** |
| **PG-06** | Isolamento totale ordini non pagati da Produzione, Lab & `19:00` | Creare ordine `> 20,00 €` in `awaiting_payment` | `getLabReport` esclude l'ordine da totali e corpo `19:00`; in `/admin` appare separato in `unpaid_pending_orders`; in vista `lab` (`191919`) `unpaid_pending_count = 0` | **PASS (SQLite + Live)** |
| **PG-07** | Blocco avanzamento stato su ordine non pagato | Tentare `POST /api/admin/orders/batch-status` (`sent_to_lab` o `ready_for_pickup`) su `order_id` in `awaiting_payment` | Bloccato con errore HTTP `400`; in batch per data viene ignorato | **PASS (SQLite)** |
| **PG-08** | Completamento pagamento online (`demo` / Stripe / Revolut / Satispay) | Completare checkout (`demo-complete`, `verify` o webhook) su ordine `PG-05` | `payment_status = 'paid'`, `paid_at` salvato, `payment_transactions.status = 'paid'`, ammissione immediata in report/produzione ed evento `payment_paid` | **PASS (SQLite + HTTP)** |

### 2. Webhook, Sicurezza Crittografica & Placeholder Env
| ID | Scenario | Passi | Risultato Atteso | Esito |
| :--- | :--- | :--- | :--- | :--- |
| **WH-01** | Verifica firma HMAC SHA-256 Stripe & Revolut | Validare `verifyStripeWebhookSignature` e `verifyRevolutWebhookSignature` con segreto valido, segreto errato e segreto `"xxxxxxx"` | Firma valida → `true`; firma alterata o segreto `"xxxxxxx"` → `false` | **PASS (SQLite)** |
| **WH-02** | Idempotenza webhook Stripe (`last_event_id`) | Inviare due volte lo stesso `event.id` al completamento pagamento | Nessuna duplicazione di transazioni o email `payment_paid` | **PASS (Codice + Schema)** |
| **WH-03** | Ritorno utente con `?payment=success` / `?payment=cancel` / `?payment=demo_checkout` | Gestione parametri URL in `App.tsx` | Banner con CTA `Gestisci ordine` verso `/ordini?code=...`, modale controllato demo (zero `window.alert`/`window.open`), verifica sessione e pulizia URL | **PASS (Build + Codice)** |
| **WH-04** | Protezione `demo-complete` & chiavi `"xxxxxxx"` | Passare tutte le 22 env var con valore `"xxxxxxx"` | `active_providers = []`, `email_provider = 'none'`, `sms_provider = 'none'`, `whatsapp_provider = 'none'`, `lab_report_email = ''`, `demo-complete` bloccato (`400`) | **PASS (SQLite + HTTP + Live)** |

### 3. Notifiche Reali (`ready_for_pickup` & Conferme) & Anti-Duplicazione
| ID | Scenario | Passi | Risultato Atteso | Esito |
| :--- | :--- | :--- | :--- | :--- |
| **NT-01** | Cambio stato `ready_for_pickup` su ordine con email & telefono | Operatore `staff` (`111111`) clicca `Merce Arrivata: Pronti al Ritiro` | Normalizza telefono `+39...`, invia Email (`Resend`) + SMS/WhatsApp (`Twilio`), salva `notification_deliveries` e imposta `orders.ready_notified_at` | **PASS (SQLite + Mock Fetch)** |
| **NT-02** | Ordine senza recapiti (Guest anonimo) | Ordine con solo Nome segnato `ready_for_pickup` | Nessun errore; `no_contact_customers` incrementato senza chiamate esterne | **PASS (SQLite)** |
| **NT-03** | Idempotenza `ready_notified_at` | Rieseguire batch `ready_for_pickup` sulla stessa data/sede | Seconda chiamata invia `0` email e `0` SMS/WhatsApp (`0` chiamate HTTP ai provider) | **PASS (SQLite)** |
| **NT-04** | Visibilità log notifiche & stato provider su `/admin` | `GET /api/admin/notifications/config` da `super_admin`/`manager` | Ritorna `notification_capabilities`, `payment_capabilities`, `lab_dispatch_logs` e `recent_deliveries` senza esporre segreti | **PASS (HTTP + Live)** |

### 4. Consuntivo Automatico `19:00` (`Europe/Rome`), Configurazione Admin & Caso `0 Ordini`
| ID | Scenario | Passi | Risultato Atteso | Esito |
| :--- | :--- | :--- | :--- | :--- |
| **LB-01** | Configurazione `lab_report_email` da Admin | Da `super_admin` (`121212`) o `manager` (`011180`) salvare `lab@pizzorto.it` via `PUT /api/admin/notifications/settings` | Persistenza immediata in `settings.lab_report_email` | **PASS (SQLite + HTTP)** |
| **LB-02** | Validazione email errata in `lab_report_email` | Inviare stringa non valida | Errore `400 Indirizzo email non valido` | **PASS (Codice + Regex)** |
| **LB-03** | Consuntivo `19:00` con **`0 ordini previsti per domani`** | Eseguire `sendLabConsolidatedReport` su data senza ordini | Registra `lab_dispatch_logs` (`total_orders = 0`) con oggetto/corpo **`"0 ordini previsti per domani"`** (`sent` con Resend attivo, `skipped` se `"xxxxxxx"`) | **PASS (SQLite + HTTP)** |
| **LB-04** | Consuntivo `19:00` su più sedi (Zero Prezzi) | Eseguire `sendLabConsolidatedReport` su data con ordini | Usa `role: 'lab'` (`hide_prices: true`, zero `€` nell'email) | **PASS (SQLite + Live)** |
| **LB-05** | Idempotenza invio automatico `auto_19` | Richiamare `sendLabConsolidatedReport(..., { dispatchType: 'auto_19' })` due volte per la stessa `pickup_date` | Seconda esecuzione ritorna `skipped_already_sent: true` | **PASS (SQLite)** |
| **LB-06** | RBAC su endpoint notifiche & invio consuntivo | Chiamare `/api/admin/notifications/config` con PIN `staff` (`111111`) e `lab` (`191919`) | Tutte le chiamate respinte con HTTP `403` | **PASS (SQLite + HTTP + Live)** |

---

## C. Registro Esecuzione Verifiche & Rilascio (19 novembre 2026)

1. **Suite Automatica Isolata SQLite (`/tmp/test-pizzorto-fase2.sqlite`)**:
   - **Esito**: `ALL FASE 2 DOMAIN & CRYPTO & NOTIFICATION ASSERTIONS PASSED` (Steps 1–7).
   - Verificati: pulizia placeholder `"xxxxxxx"` su tutte le 22 variabili, soglia `20,00 €`, riapertura/switch al ritiro (`switch-to-pickup`), blocco avanzamento non pagati, verifica firme HMAC Stripe/Revolut, invio `Resend`/`Twilio` (via stub HTTP), normalizzazione `+39`, idempotenza `ready_notified_at`, caso `0 ordini previsti per domani`, idempotenza `auto_19` e RBAC `403`.
2. **Test HTTP E2E Express + Vite (`PORT=3199`, `USE_LOCAL_SQLITE=true`, `PAYMENT_DEMO_MODE=true`)**:
   - **Esito**: `ALL HTTP E2E ISOLATED EXPRESS TESTS PASSED`.
   - Verificate tutte le 6 rotte SPA (`200 OK`), `/api/bootstrap`, `/api/orders`, `/api/payments/checkout`, `/api/payments/demo-complete`, `/api/payments/switch-to-pickup`, `/api/admin/notifications/config`, `/api/admin/notifications/settings`, `/api/admin/lab-report/send` e `403` per `staff`/`lab`.
3. **Compilazione & Deploy Automatico su Cloudflare (`npm run deploy`)**:
   - **Backup D1 → R2**: eseguito dump remoto `pizzorto-cesate-db` caricato su R2 `pizzortopointcesate/backups/2026-11-19T11-01-36-452Z.sql`.
   - **Migrazioni D1 (`--remote`)**: `0001_init.sql`, `0002_fase1_multisede.sql`, `0003_fase2_pagamenti_notifiche.sql` applicate e registrate in `d1_migrations`.
   - **TypeScript & Vite Build**: `tsc --noEmit` (`0` errori) + `vite build` (`dist/` in `948ms`).
   - **Cloudflare Pages (`pizzorto-point-cesate`)**: rilasciato su `https://pizzortocesate.phoenixonline.it`.
   - **Cloudflare Cron Worker (`pizzorto-cesate-cron`)**: rilasciato su `https://pizzorto-cesate-cron.pietroj-moretti.workers.dev` con trigger `0 4 * * *`, `0 17 * * *`, `0 18 * * *`.
4. **Smoke Check Live Read-Only Post-Deploy (`https://pizzortocesate.phoenixonline.it`)**:
   - `GET /api/health` → `{"ok": true, "runtime": "cloudflare-pages-d1-multisede"}`
   - `GET https://pizzorto-cesate-cron.pietroj-moretti.workers.dev/health` → `{"ok": true, "worker": "pizzorto-cesate-cron"}`
   - Tutte le 6 rotte SPA (`/`, `/cesate`, `/garbagnate`, `/arese`, `/ordini`, `/admin`) → `200 OK`
   - `GET /api/bootstrap` → `3` sedi, `189` articoli catalogo, `payment_threshold_eur: 20`, `active_providers: []` (sicuro con chiavi ancora non inserite)
   - `GET /api/admin/report` (`191919` lab) → `hide_prices: true`, `total_revenue: 0`, `unpaid_pending_count: 0`
   - `GET /api/admin/notifications/config` → `403` per `111111` (`staff`) e `191919` (`lab`); `200` per `121212` (`super_admin`)

