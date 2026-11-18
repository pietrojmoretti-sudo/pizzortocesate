# Testbook Completo — Pizz'Orto Multi-Point (Fase 2: Pagamenti Online & Notifiche Reali)

**Versione:** Fase 2 (18 novembre 2026)  
**Ambienti di verifica:**
- Compilazione & Type-check (`npm run build` + `npm run lint`)
- Suite automatica isolata SQLite su DB temporaneo (zero scritture sul D1 remoto condiviso)
- Test HTTP E2E locale su server Express + Vite (`USE_LOCAL_SQLITE=true PAYMENT_DEMO_MODE=true`, porta `3000`)

> **Regola isolamento test**: tutte le verifiche Fase 2 in sviluppo usano `USE_LOCAL_SQLITE=true` o DB SQLite temporaneo. Nessun deploy su Cloudflare né migrazione su D1 remoto viene eseguito senza comando esplicito di rilascio.

---

## A. Credenziali & Configurazione di Riferimento

| Elemento | Valore | Note Fase 2 |
| :--- | :--- | :--- |
| **Soglia Pagamento Online** | `20,00 €` (`settings.payment_threshold_eur`) | `<= 20,00 €` pickup predefinito (+ online opzionale); `> 20,00 €` online obbligatorio |
| **Gateway Supportati** | `stripe`, `revolut`, `satispay`, `demo` | Attivati dinamicamente dalle env var server (mai chiavi in UI) |
| **Provider Notifiche** | `resend` / `brevo` (Email), `twilio` / `whatsapp_cloud` | In assenza di chiavi configurate, i tentativi sono tracciati come `skipped` senza bloccare l'operatività |
| **PIN Admin (`super_admin`)** | `121212` | Accesso completo incl. config `lab_report_email` e invio manuale consuntivo |
| **PIN Manager (`cesate` / `garbagnate` / `arese`)** | `011180` / `021724` / `081278` | Configurazione `lab_report_email`, invio consuntivo, gestione ordini non pagati propria sede |
| **PIN Staff (`cesate` / `garbagnate` / `arese`)** | `111111` / `222222` / `333333` | Solo ordini lavorabili propria sede (`ready_for_pickup` invia notifiche reali); `403` su config notifiche |
| **PIN Laboratorio (`lab`)** | `191919` | Vista zero prezzi, zero ordini non pagati, `403` su cambio stato, config notifiche e invio email manuale |

---

## B. Matrice Casistiche Fase 2

### 1. Soglia `20,00 €` & Scelta Modalità di Pagamento
| ID | Scenario | Passi | Risultato Atteso |
| :--- | :--- | :--- | :--- |
| **PG-01** | Ordine `<= 20,00 €` · Pagamento al ritiro (default) | Carrello `13,00 €` su Cesate, scelta `Paga al ritiro al Point`, invio ordine | Ordine `CS-XXXX` creato con `payment_required = 0`, `payment_status = 'pay_on_pickup'`; entra subito in report Point/Lab e consuntivo `19:00`; tenta invio `order_confirmed` se email presente |
| **PG-02** | Ordine `<= 20,00 €` · Paga subito online (facoltativo) | Carrello `13,00 €` su Garbagnate, scelta `Paga subito online`, invio ordine + `checkout` | Ordine `GB-XXXX` creato con `payment_required = 0`, `payment_status = 'awaiting_payment'`; **escluso** da produzione/consuntivo `19:00` finché non pagato |
| **PG-03** | Ordine `<= 20,00 €` abbandonato/annullato → **"Riprova pagamento online"** | Annullare il checkout su ordine `PG-02` e cliccare `Riprova pagamento online` da `/ordini` o drawer | Viene creata una nuova sessione `payment_transactions` e avviato un nuovo `checkout_url`; al completamento l'ordine passa a `payment_status = 'paid'` |
| **PG-04** | Ordine `<= 20,00 €` abbandonato/annullato → **"Passa a pagamento al ritiro"** | Su ordine `PG-02` con `payment_required = 0` in `awaiting_payment`, cliccare `Passa a pagamento al ritiro` (`POST /api/payments/switch-to-pickup`) | L'ordine passa a `payment_status = 'pay_on_pickup'`, entra subito in produzione/`19:00` ed emette notifica `order_confirmed` |
| **PG-05** | Ordine `> 20,00 €` · Tentativo forzato `pay_on_pickup` | Inviare carrello `> 20,00 €` su Arese (anche forzando `payment_choice: 'pay_on_pickup'` via API) | Il backend forza `payment_required = 1`, `payment_status = 'awaiting_payment'`; tentare `POST /api/payments/switch-to-pickup` restituisce `400` |
| **PG-06** | Isolamento totale ordini non pagati da Produzione, Lab & `19:00` | Creare ordine `> 20,00 €` in `awaiting_payment` su Arese | `getLabReport` esclude l'ordine da `total_orders`, `total_items`, `total_revenue`, `aggregated_items`, `location_breakdowns` e corpo email `19:00`; in `/admin` (Super Admin/Manager) appare separatamente in `unpaid_pending_orders`; in vista `lab` (`191919`) è completamente assente |
| **PG-07** | Blocco avanzamento stato su ordine non pagato | Tentare `POST /api/admin/orders/batch-status` (`sent_to_lab` o `ready_for_pickup`) su `order_id` in `awaiting_payment` | Bloccato con errore HTTP `400` (*"non può entrare in produzione finché il pagamento online non è completato"*); in batch per data viene ignorato |
| **PG-08** | Completamento pagamento online (`demo` / Stripe / Revolut / Satispay) | Completare checkout (`demo-complete`, `verify` o webhook) su ordine `PG-05` | `payment_status` passa a `'paid'`, `paid_at` viene salvato, `payment_transactions.status = 'paid'`, l'ordine entra immediatamente in report/produzione ed emette evento `payment_paid` |

### 2. Webhook & Sicurezza Crittografica Gateway
| ID | Scenario | Passi | Risultato Atteso |
| :--- | :--- | :--- | :--- |
| **WH-01** | Verifica firma HMAC SHA-256 Stripe | Validare `verifyStripeWebhookSignature` con payload raw + header `Stripe-Signature` valido vs firmato con segreto errato o timestamp scaduto | Firma valida → `true`; firma alterata o timestamp fuori finestra `300s` → `false` (`400` su endpoint `/api/webhooks/stripe`) |
| **WH-02** | Idempotenza webhook Stripe (`last_event_id`) | Inviare due volte lo stesso `event.id` al completamento pagamento | La seconda chiamata riconosce `last_event_id` / stato già `paid` senza duplicare transazioni o email `payment_paid` |
| **WH-03** | Ritorno utente con `?payment=success` e `?payment=cancel` | Aprire SPA con `?payment=cancel&code=...` o `?payment=success&code=...&provider=demo&session_id=...` | Su `cancel`: banner con CTA `Gestisci ordine` verso `/ordini?code=...` (auto-lookup); su `success`: chiamata `POST /api/payments/verify`, apertura ricevuta aggiornata `Pagato online` e pulizia query URL |
| **WH-04** | Protezione `demo-complete` | Chiamare `POST /api/payments/demo-complete` quando `PAYMENT_DEMO_MODE` non è `'true'` | Richiesta bloccata (`400`) |

### 3. Notifiche Reali (`ready_for_pickup` & Conferme) & Anti-Duplicazione
| ID | Scenario | Passi | Risultato Atteso |
| :--- | :--- | :--- | :--- |
| **NT-01** | Cambio stato `ready_for_pickup` su ordine con email & telefono | Operatore `staff`/`manager`/`super_admin` clicca `Merce Arrivata: Pronti al Ritiro` | Normalizza telefono italiano (`333...` → `+39333...`), esegue invio reale (o registra `skipped` se provider non configurato) su Email + SMS + WhatsApp, salva in `notification_deliveries` e imposta `orders.ready_notified_at` |
| **NT-02** | Ordine senza recapiti (Guest anonimo) | Creare ordine con solo Nome e segnare `ready_for_pickup` | Nessun errore; `no_contact_customers = 1`, nessuna chiamata ai provider esterni |
| **NT-03** | Idempotenza `ready_notified_at` | Eseguire nuovamente il batch `ready_for_pickup` sulla stessa data/sede | L'ordine già notificato (`ready_notified_at IS NOT NULL`) **non** genera un secondo invio duplicato |
| **NT-04** | Visibilità log notifiche su `/admin` | Aprire scheda ordini e pannello `Consuntivo 19:00, Email Laboratorio & Stato Provider` | Mostra badge esito per ordine (`Inviata` / `Errore` / `Skip`) e tabella `Ultime Notifiche Clienti` senza esporre alcuna chiave API |

### 4. Consuntivo Automatico `19:00` (`Europe/Rome`), Configurazione Admin & Caso `0 Ordini`
| ID | Scenario | Passi | Risultato Atteso |
| :--- | :--- | :--- | :--- |
| **LB-01** | Configurazione `lab_report_email` da Admin | Da `super_admin` (`121212`) o `manager` (`011180`) salvare `lab@pizzorto.it` via `PUT /api/admin/notifications/settings` | Valore salvato in `settings.lab_report_email` (visibile in `GET /api/admin/notifications/config` anche al ricaricamento) |
| **LB-02** | Validazione email errata in `lab_report_email` | Inviare stringa non valida (`lab-sbagliata`) | Errore `400 Indirizzo email non valido` |
| **LB-03** | Consuntivo `19:00` con **`0 ordini previsti per domani`** | Eseguire `sendLabConsolidatedReport` su una data senza ordini lavorabili | Crea riga in `lab_dispatch_logs` (`total_orders = 0`, `total_items = 0`) con oggetto/testo **`"0 ordini previsti per domani"`** e invia l'email breve al destinatario configurato (o `skipped` se `RESEND_API_KEY`/`BREVO_API_KEY` assente in locale) |
| **LB-04** | Consuntivo `19:00` con N ordini su più sedi (Zero Prezzi) | Eseguire `sendLabConsolidatedReport` su data con ordini `Cesate` + `Garbagnate` + `Arese` | Corpo email contiene totali cumulativi e spaccato `Cesate · Garbagnate · Arese` **senza alcun prezzo `€` o totale economico** |
| **LB-05** | Idempotenza invio automatico `auto_19` | Richiamare `sendLabConsolidatedReport(..., { dispatchType: 'auto_19' })` due volte per la stessa `pickup_date` (quando la prima è `sent`) | La seconda esecuzione ritorna `skipped_already_sent: true` senza inviare email duplicate; `manual` può sempre inviare su richiesta operatore |
| **LB-06** | RBAC su endpoint notifiche & invio consuntivo | Chiamare `/api/admin/notifications/config`, `/api/admin/notifications/settings` e `/api/admin/lab-report/send` con PIN `staff` (`111111`) e `lab` (`191919`) | Tutte le chiamate vengono respinte con HTTP `403` |

---

## C. Registro Esecuzione Verifiche (18 novembre 2026)

*Sezione aggiornata al termine della suite automatica e dei test HTTP locali isolati (`USE_LOCAL_SQLITE=true`).*
