# Testbook Sicurezza & Campagna di Hardening — Pizz'Orto Multi-Point

**Versione:** Post-Hardening Verification (19 novembre 2026)  
**Target:** Superficie full-stack Cloudflare Pages (`functions/api/[[route]].ts`), Express (`server.ts`), Cron Worker (`workers/cron-sync/index.ts`), Domain Layer (`shared/*`), Database D1 (`pizzorto-cesate-db`) e Frontend SPA (`src/*`).  
**Regola di esecuzione:** Tutti i test offensivi/brute-force/abuse sono stati eseguiti **esclusivamente** in ambiente locale isolato (`USE_LOCAL_SQLITE=true`, DB temporaneo dedicato, `NODE_ENV=production`). Nessun test invasivo è stato eseguito sul database remoto né sul dominio live.

---

## A. Perimetro di Rischio Hardened

| Area | Stato Implementato Post-Hardening |
| :--- | :--- |
| **Auth Admin & PIN** | Salted **PBKDF2 (`100_000` iterazioni SHA-256)** per `admin_users` (`pin_hash` + `pin_salt` + rimozione `settings.admin_pin`); cookie `HttpOnly; SameSite=Lax` firmato HMAC SHA-256 (`pizzorto_admin_session`, `Path=/api/admin`, scadenza 8h); revoca immediata via `revoked_tokens` (`/api/admin/logout`) e `token_version`; rate-limit persistente `5/15min` (`429` + `Retry-After`) + `security_audit_logs` |
| **Auth Clienti & PII** | **PBKDF2 (`100_000` iterazioni SHA-256)** alla registrazione con auto-upgrade trasparente degli account `SHA-256` legacy al login; cookie `HttpOnly` (`pizzorto_customer_session`); messaggi errore unificati (`401 Credenziali non valide.`); rate-limit login/registrazione; validazione server-side anti-impersonificazione `customer_id` su `POST /api/orders` (`401`) |
| **Lookup & Azioni Ordine** | Token firmato HMAC **`order_token`** emesso alla creazione/autenticazione (`?token=` su redirect ritorno/recupero); mascheramento PII su `/api/orders/lookup` non verificato; sblocco tramite `order_token`, sessione cliente proprietaria o secondo fattore `verify` (email completa o ultime 4 cifre telefono); rate-limit anti-enumerazione (`15/5min`); gate `403` su `checkout`, `switch-to-pickup`, `verify`, `demo-complete` |
| **Pagamenti & Webhook** | Finestra anti-replay `300s` su **Stripe** e **Revolut**; idempotenza persistente pre-elaborazione su `webhook_events (provider, event_id)`; pre-lookup locale su `payment_transactions` prima di chiamate outbound **Satispay** + rate-limit webhook; riuso sessione `created` aperta `< 10 min` + cap anti-flood checkout |
| **Cron Worker Pubblico** | `/health` ridotto al minimo (`{ ok: true, worker }`), `/` → `404`, metodi non-GET → `405`, `/status` protetto da **`CRON_ACCESS_TOKEN`** (`Authorization: Bearer` / `x-cron-token` + `timingSafeEqualString` → `403`) |
| **HTTP Headers, Input & Export** | `/public/_headers` + middleware Express con `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; sanitizzazione **CSV Formula Injection** (`sanitizeCsvCell`); validazione rigorosa date, email anti-CRLF, quantità (`1..200`), payload JSON `<= 100 KB`; errori `400`/`500` opachi senza stack trace |
| **Segreti & Ops Cloudflare** | Documentati `SESSION_SECRET` e `CRON_ACCESS_TOKEN` in `.env.example`; zero segreti in `src/` o `dist/`; checklist operativa di rotazione token Cloudflare/R2 e cambio PIN default post-deploy |

---

## B. Matrice Test Case di Sicurezza (`SEC-01` .. `SEC-22`)

### 1. Autenticazione Admin, PIN Hashing, Sessioni & Anti-Brute-Force
| ID | Vettore / Scenario | Passi di Test Verificati | Risultato Atteso Post-Hardening | Stato Verifica Locale (`19/11`) |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | Brute-force PIN Admin su `/api/admin/verify` | Invio >5 tentativi errati dallo stesso IP | Blocco HTTP `429 Too Many Requests` + `Retry-After` + record in `security_audit_logs` | **PASS** |
| **SEC-02** | Storage PIN in DB (`admin_users`) | Lettura diretta tabella `admin_users` e `settings` su SQLite isolato | Tutti gli 8 PIN salvati come `pbkdf2_sha256$100000$...` con salt univoco; `settings.admin_pin` rimosso | **PASS** |
| **SEC-03** | Esposizione PIN in `GET /api/admin/users` | Chiamata `GET /api/admin/users` con cookie `super_admin` | Risposta JSON priva di PIN/hash; espone solo `pin_configured: true` | **PASS** |
| **SEC-04** | Furto PIN browser / Replay & Revoca | Rimozione `sessionStorage`/`x-admin-pin`, uso `HttpOnly` cookie, bump `token_version` e `/api/admin/logout` | Header `x-admin-pin` respinto (`401`), sessioni invalidate su update/logout | **PASS** |
| **SEC-05** | Privilege Escalation tra sedi & `lab` | Test cross-sede `staff` Cesate → Garbagnate (`report`, `users`, `notifications`, `lab-report/send`) + vista `lab` | Tutte le chiamate cross-sede o fuori ruolo → `403`; `lab` riceve `hide_prices: true` e `total_revenue: 0` | **PASS** |

### 2. Autenticazione Clienti, PII & Anti-Impersonificazione
| ID | Vettore / Scenario | Passi di Test Verificati | Risultato Atteso Post-Hardening | Stato Verifica Locale (`19/11`) |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-06** | Password Hashing `customers` | Registrazione PBKDF2 + login su account legacy `SHA-256` | Nuovo account PBKDF2 `100_000`; account legacy aggiornato automaticamente a PBKDF2 al login | **PASS** |
| **SEC-07** | Brute-force Login Clienti (`/api/customers/login`) | Email inesistente vs password errata + >8/10 tentativi falliti | Messaggio unificato `401 Credenziali non valide.` + rate-limit `429` | **PASS** |
| **SEC-08** | Impersonificazione `customer_id` in `POST /api/orders` | Invio `customer_id` altrui senza cookie cliente vs con cookie valido | `401` senza sessione; `201` con sessione cliente autenticata | **PASS** |

### 3. Protezione IDOR su Ordini, Lookup & Checkout Recovery
| ID | Vettore / Scenario | Passi di Test Verificati | Risultato Atteso Post-Hardening | Stato Verifica Locale (`19/11`) |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-09** | Enumerazione codici su `/api/orders/lookup` | Lookup anonimo, `verify` errato/corretto, `?token=` e scan >15 codici | PII mascherati senza verifica, `403` su `verify` errato, sblocco su match/token, `429` anti-scan | **PASS** |
| **SEC-10** | Abuso non autorizzato azioni pagamento | `switch-to-pickup`, `checkout`, `demo-complete` con solo `order_code` vs con `order_token` | `403` senza `order_token`/verifica/sessione; `200` con `order_token` firmato | **PASS** |
| **SEC-11** | Manomissione prezzi / soglia `20,00 €` lato client | Invio `unit_price: 0.01`, `pay_on_pickup` su totale `> 20,00 €` + `switch-to-pickup` | Server ricalcola prezzi da DB, forza `awaiting_payment`, blocca `switch-to-pickup` (`400`) | **PASS** |

### 4. Integrità Gateway Pagamenti & Sicurezza Webhook
| ID | Vettore / Scenario | Passi di Test Verificati | Risultato Atteso Post-Hardening | Stato Verifica Locale (`19/11`) |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-12** | Webhook Stripe — Firma falsa, Timestamp & Replay | Firma errata, `t > 300s`, doppio invio stesso `event.id` | Firma/timestamp errati → `400`; secondo `event.id` → `{ received: true, deduplicated: true }` | **PASS** |
| **SEC-13** | Webhook Revolut — Timestamp Age & Firma | Firma valida HMAC ma `Revolut-Request-Timestamp` vecchio (`> 300s`) | Rifiutato con `400` per controllo finestra temporale anti-replay `300s` | **PASS** |
| **SEC-14** | Callback Satispay — Abuso chiamate API outbound | 25 POST falsi verso `/api/webhooks/satispay` con `payment_id` inventati | Blocco locale immediato (`400`, poi `429`) senza alcuna chiamata API outbound | **PASS** |
| **SEC-15** | Flood creazione sessioni `payment_transactions` | Chiamate ravvicinate a `/api/payments/checkout` sullo stesso ordine e flood | Riuso sessione aperta `< 10 min` (stesso `session_id`) + `429` sul flood | **PASS** |
| **SEC-16** | Chiavi placeholder `"xxxxxxx"` & Demo Mode | Verifica `onRequest` Pages con tutte le env a `"xxxxxxx"` | `demo-complete` → `400`; webhook HMAC → `400`; `0` chiamate API esterne | **PASS** |

### 5. Worker Cron, Input Validation, Injection & Security Headers
| ID | Vettore / Scenario | Passi di Test Verificati | Risultato Atteso Post-Hardening | Stato Verifica Locale (`19/11`) |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-17** | Endpoint HTTP pubblico Cron Worker (`pizzorto-cesate-cron`) | Chiamate dirette `worker.fetch` su `/`, `POST`, `/health`, `/status` (con/senza token) | `/` → `404`, non-GET → `405`, `/health` minimale `200`, `/status` protetto da `CRON_ACCESS_TOKEN` (`403`/`200`) | **PASS** |
| **SEC-18** | CSV Formula Injection su Export Laboratorio | Unit test `sanitizeCsvCell` con payload `=CMD(...)`, `+SUM(...)`, `-`, `@`, `\t` | Celle prefissate (`'=...`) e quotate RFC 4180 | **PASS** |
| **SEC-19** | Payload / Quantità estreme e Input Fuzzing | `quantity: 9999999`, `pickup_date: '2026-99-99'`, `notes` 2 KB, email con `\r\nBcc:` | Rifiutati con HTTP `400` | **PASS** |
| **SEC-20** | Security Headers HTTP (`public/_headers` + Express + Pages) | Verifica header su `/`, `/api/health`, `public/_headers` e `dist/_headers` | Presenti tutti i 6 header (`CSP`, `HSTS`, `nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`) | **PASS** |
| **SEC-21** | Error Disclosure & Stack Trace Leak | JSON malformato `{invalid-json` + eccezione DB forzata in `onRequest` | Risposte generiche (`400 Payload JSON non valido.` / `500 Errore interno del server.`) senza SQL/stack | **PASS** |
| **SEC-22** | Igiene Segreti, Token Rotation & PIN Default | Audit `.env.example`, `dist/assets/*.js`, git ignore & checklist operativa | Zero segreti o PIN nel bundle client; procedura rotazione documentata sotto | **PASS (Locale) / Checklist Operativa** |

---

## C. Checklist Operativa Post-Deploy (Rotazione Segreti & Cambio PIN Produzione)

Dopo il deploy su Cloudflare (da eseguire solo su esplicito comando `deploy`):
1. **Impostare i nuovi segreti applicativi su Cloudflare Pages (`pizzorto-point-cesate`) e Cron Worker (`pizzorto-cesate-cron`)**:
   - `SESSION_SECRET`: generare 32+ byte casuali (`openssl rand -hex 32`) su **Cloudflare Pages** per la firma dei cookie HMAC admin/clienti e degli `order_token`.
   - `CRON_ACCESS_TOKEN`: generare 32 byte casuali (`openssl rand -hex 32`) su **Cron Worker** (`wrangler secret put CRON_ACCESS_TOKEN --config workers/cron-sync/wrangler.toml`) per proteggere `/status`.
2. **Rotazione Token Cloudflare & R2 (post-campagna sviluppo)**:
   - Dal pannello Cloudflare → *My Profile → API Tokens*: creare un nuovo token scoped (`D1 Edit`, `Cloudflare Pages Edit`, `Workers Scripts Edit`, `Workers R2 Storage Edit`), aggiornare il secret `CLOUDFLARE_API_TOKEN` in locale (`.env`) e su GitHub Actions (`Repository Secrets`), quindi revocare il token precedente.
   - Se usate chiavi S3 R2 dedicate per backup esterni, ruotare anche la coppia R2 Access Key ID / Secret.
3. **Cambio PIN operativi iniziali su produzione**:
   - Accedere a `/admin` con l'utenza `super_admin` → tab **Utenze & Sedi** e sostituire i PIN iniziali di bootstrap (`121212`, `011180`, `021724`, `081278`, `111111`, `222222`, `333333`, `191919`) con codici operativi riservati (la modifica salva l'hash PBKDF2 e incrementa `token_version` revocando le vecchie sessioni).

---

## D. Registro Avanzamento Campagna di Hardening
- **19 novembre 2026 (Audit Baseline)**: Completata mappatura superficie di attacco (`SEC-01`..`SEC-22`).
- **19 novembre 2026 (Implementazione & Verifica Locale Isolata)**: Applicato hardening completo backend/frontend/worker, migrazione `migrations/0004_security_hardening.sql`, test suite automatica **22/22 PASS** su `USE_LOCAL_SQLITE=true` (`tsc --noEmit` & `vite build` verdi).
- **19 novembre 2026 (Deploy Produzione Cloudflare)**: Eseguito `npm run deploy` con backup D1 su R2, migrazione `0004_security_hardening.sql` applicata su `pizzorto-cesate-db`, pubblicazione Cloudflare Pages (`https://pizzortocesate.phoenixonline.it`) e Worker Cron (`pizzorto-cesate-cron`). Verifiche live post-deploy verdi: `/api/bootstrap` `200`, tutti gli 8 account `admin_users` migrati a `pbkdf2_sha256`, security header e `401`/`404`/`405` confermati. Da completare manualmente la **Sezione C** (impostazione `SESSION_SECRET`/`CRON_ACCESS_TOKEN`, rotazione token Cloudflare e cambio PIN operativi).
