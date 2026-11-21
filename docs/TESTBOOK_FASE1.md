# Testbook Completo — Pizz'Orto Multi-Point (Fase 1: Multi-Sede)

**Versione:** Fase 1 (18 novembre 2026 — **Nota aggiornamento 20/11/2026**: autenticazione `SHA-256` clienti e header `x-admin-pin` sono stati sostituiti da **PBKDF2 `100_000` + cookie `HttpOnly` HMAC** in `TESTBOOK_SICUREZZA_HARDENING.md`; catalogo live aggiornato a `189` articoli)  
**Ambienti coperti:**
- Suite automatica isolata SQLite (`domain-service.ts` + migrazioni `0001` & `0002`) — **Superata al 100%**
- Verifiche live read-only su D1 remoto condiviso (`http://localhost:3000`) — **Superate al 100%**
- Checklist QA manuale / Browser E2E sui 3 Point (`Cesate`, `Garbagnate`, `Arese`) e 4 ruoli Admin (`super_admin`, `manager`, `staff`, `lab`)

> **Regola sicurezza test**: non creare ordini o utenze finte sull'ambiente collegato al D1 di produzione senza ripulirli subito dopo; usare l'utente/ordine identificabile o test su SQLite isolato per test distruttivi.

---

## A. Credenziali & Sedi di Riferimento per i Test

| Elemento | Cesate | Garbagnate | Arese | Centrale / Globale |
| :--- | :--- | :--- | :--- | :--- |
| **URL Storefront** | `/cesate` | `/garbagnate` | `/arese` | `/` (Generale), `/ordini`, `/admin` |
| **Prefisso Ordini** | `CS-XXXX` | `GB-XXXX` | `AR-XXXX` | — |
| **PIN Manager** | `011180` (*Gabi*) | `021724` (*Letizia*) | `081278` (*Simone*) | — |
| **PIN Dipendente (`staff`)** | `111111` | `222222` | `333333` | — |
| **PIN Super Admin** | — | — | — | `121212` |
| **PIN Laboratorio (`lab`)** | — | — | — | `191919` |

---

## B. Matrice Test Funzionali E2E

### 1. Storefront, Routing Multi-Sede & Immagini
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **ST-01** | Home generale `/` | Aprire `/` senza parametri | Mostra hero, selettore delle 3 sedi e tutte le 175 voci master con filtro categoria/ricerca | Verificato (`200 OK`, `menuCount: 175`) |
| **ST-02** | Accesso diretto da QR `/cesate`, `/garbagnate`, `/arese` | Aprire ciascun URL dedicato | La sede viene preselezionata automaticamente; il catalogo mostra solo i prodotti attivi su quella sede con il relativo prezzo locale (`64` Cesate, `62` Garbagnate, `125` Arese) | Verificato (`200 OK` su tutte le route e API) |
| **ST-03** | Copertura immagini 100% | Scorrere il catalogo completo | Ogni prodotto mostra immagine ufficiale `pizzorto.it` (`27`) o immagine locale `/src/assets/images/...` (`148`); `0` link rotti | Verificato (`0` file mancanti su disco) |
| **ST-04** | Prodotti esclusivi di sede | Creare prodotto esclusivo su Cesate e aprire `/garbagnate` o `/arese` | Il prodotto compare e si può ordinare solo su `/cesate`; è nascosto nelle altre sedi | Verificato in test automatico |

### 2. Carrello & Adattamento Automatico al Cambio Sede
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **CR-01** | Cambio sede con articoli compatibili e prezzo diverso | Impostare un `custom_price` su Cesate; aggiungere al carrello su `/cesate`; passare a `/arese` | Il carrello resta popolato, il prezzo unitario e il subtotale si aggiornano al listino di Arese; banner di notifica mostrato al cliente | Da verificare visivamente in browser |
| **CR-02** | Cambio sede con articolo non ordinabile nella nuova sede | Aggiungere un prodotto esclusivo di Cesate (o disattivato su Garbagnate) e cambiare sede verso Garbagnate | L'articolo incompatibile viene rimosso automaticamente dal carrello con messaggio esplicito di avviso nel drawer/storefront | Da verificare visivamente in browser |
| **CR-03** | Nessuna sede selezionata in Home `/` | Aggiungere prodotti da `/` e aprire il carrello | Il carrello invita a selezionare la sede di ritiro (`Cesate`, `Garbagnate` o `Arese`) prima dell'invio ordine | Verificato a codice (`CartDrawer.tsx`) |

### 3. Orari per Sede, Regola Cut-off `18:00` e Soglia Pagamento `20,00 €`
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **OR-01** | Blocco "oggi per oggi" e cut-off `18:00` | Verificare `available_dates` prima e dopo le `18:00` (`Europe/Rome`) | Prima delle `18:00`: prima data utile = domani (se aperto). Dalle `18:00`: domani bloccato, prima data utile = dopodomani (se aperto) | Verificato a codice (`getAvailableDates`) |
| **OR-02** | Chiusura/ferie indipendente per sede | Chiudere una data sul calendario di Cesate | La data sparisce per Cesate ma resta prenotabile per Garbagnate e Arese; un ordine API forzato su quella data per Cesate viene respinto | Verificato in test automatico |
| **OR-03** | Ordine `<= 20,00 €` | Inviare carrello totale `13,00 €` su Cesate | Creato ordine `CS-XXXX` con `payment_required = 0` e `payment_status = 'pay_on_pickup'` | Verificato in test automatico |
| **OR-04** | Ordine `> 20,00 €` | Inviare carrello totale `> 20,00 €` su Garbagnate | Creato ordine `GB-XXXX` con `payment_required = 1` e `payment_status = 'pending_phase2'` (predisposizione Fase 2) | Verificato in test automatico |
| **OR-05** | Validazione prodotto non vendibile nella sede | Inviare `POST /api/orders` su Garbagnate con `menu_item_id` esclusivo di Cesate | Richiesta rifiutata lato server con errore `400` | Verificato in test automatico |

### 4. Ricerca Ordine & Account Cliente (`/ordini`)
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **CL-01** | Lookup Guest multi-sede | Cercare un codice `CS-XXXX`, `GB-XXXX` o `AR-XXXX` su `/ordini` | Mostra stato corrente, sede esatta di ritiro, indirizzo Point, fascia oraria e dettaglio prodotti | Verificato in test automatico |
| **CL-02** | Registrazione & Login Cliente | Registrare email/telefono + password, poi fare login | Riconosce credenziali (`SHA-256`), precompila checkout e mostra storico ordini con tasto **Riordina prodotti** | Verificato in test automatico |

### 5. Sicurezza RBAC & 4 Ruoli Admin (`/admin`)
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **RB-01** | Login PIN pulito senza hint | Aprire `/admin` e inserire PIN errato `999999` | Nessun PIN suggerito in pagina; risposta `401 PIN non valido.` | Verificato in test live & automatico |
| **RB-02** | Ruolo **Laboratorio (`lab` — `191919`)** | Accedere con `191919` | Unica vista produzione: totale cumulativo per prodotto, spaccato `Cesate · Garbagnate · Arese`, testo consuntivo `19:00` copiabile, 3 distinte smistamento, CSV quantità. **Nessun `€` o importo visibile** (`hide_prices: true`, `total_revenue: 0`). Chiamate a `/api/admin/users`, cambio stato o listini → `403` | Verificato live & automatico |
| **RB-03** | Ruolo **Dipendente (`staff` — `111111`/`222222`/`333333`)** | Accedere con `111111` (Cesate) | Vede solo ordini Cesate, tasto batch `Merce Arrivata: Tutti Pronti al Ritiro` e `Segna Ritirato`. Tentativi su ordini di Arese/Garbagnate, clienti, listini o utenze → `403` | Verificato live & automatico |
| **RB-04** | Ruolo **Manager (`manager` — `011180`/`021724`/`081278`)** | Accedere con `011180` (Cesate) | Gestisce report, orari, calendario, listino, prezzi locali, prodotti esclusivi e QR **della propria sede** + tab **Utenze & Sedi** (`200 OK`). Non può modificare listini/orari di Arese/Garbagnate (`403`), né fonti sync globali (`403`), né creare/modificare `super_admin` (`403`) | Verificato live & automatico |
| **RB-05** | Ruolo **Super Admin (`super_admin` — `121212`)** | Accedere con `121212` | Accesso completo a tutte le 3 sedi, selettore sede su Report/Orari/Listino, sync manuale `pizzorto.it`, switch fonti globali, 3 QR trasparenti, clienti e CRUD completo **Utenze & Sedi** | Verificato live & automatico |

### 6. Gestione Catalogo, Prezzi, QR Trasparenti & Sync
| ID | Scenario | Passi | Risultato Atteso | Esito Verifica |
| :--- | :--- | :--- | :--- | :--- |
| **AD-01** | Modifica prezzo locale + tasto **Riallinea** | Modificare prezzo su Cesate -> salvare -> cliccare **Riallinea** | Cesate mostra prezzo custom senza alterare Arese; **Riallinea** ripristina il prezzo ufficiale `pizzorto.it` | Verificato in test automatico |
| **AD-02** | Download **3 QR Code PNG Trasparenti** | Aprire Tab `QR & Clienti` da `super_admin`, controllare l'anteprima su griglia a scacchi e cliccare `Scarica QR Trasparente PNG` per Cesate, Garbagnate e Arese | Genera 3 PNG distinti con canale alfa trasparente (`background: #00000000`) puntati a `/cesate`, `/garbagnate` e `/arese` | Da verificare download file in browser |
| **AD-03** | Utenze & Sedi CRUD | Creare un nuovo operatore `staff` dalla tab `Utenze & Sedi`, testarne il login, poi disattivarlo/eliminarlo | Il nuovo PIN accede correttamente finché attivo; dopo disattivazione/eliminazione viene respinto (`401`) | Verificato in test automatico |
| **AD-04** | Cron & Sync Idempotenza D1 | Eseguire `ensureSeeded()` ripetutamente e verificare `/api/bootstrap` | Migrazione `seeded_multisede_v2` non duplica voci master (`175` stabili) e mantiene intatti prodotti `local` e `manual_override` | Verificato live & automatico |

---

## C. Esito dell'Esecuzione Pre-Rilascio (18 novembre 2026)

- `npm run lint` (`tsc --noEmit`): **PASS (0 errori)**
- `npm run build` (`vite build` + copy `src/assets/`): **PASS**
- Suite di integrazione isolata SQLite (`8` macro-scenari RBAC, catalogo, calendario, ordini `<=20 €` / `>20 €`, report laboratorio zero-prezzi, staff workflow): **ALL ASSERTIONS PASSED**
- Verifica live read-only su D1 condiviso (`http://localhost:3000`):
  - `GET /api/health` → `200 OK` (`db_mode: cloudflare-d1-rest`)
  - `GET /api/bootstrap` → `200 OK` (`3` sedi, `175` voci catalogo, `0` asset mancanti)
  - `GET /api/menu?location=...` → Cesate `64`, Garbagnate `62`, Arese `125`
  - `GET /api/admin/report` (`lab` PIN `191919`) → `200 OK`, `hide_prices: true`, `total_revenue: 0`
  - `GET /api/admin/users` (`staff` `111111` vs `manager` `011180`) → `403` vs `200` (`8` utenze)
  - Tutte le 6 rotte SPA (`/`, `/cesate`, `/garbagnate`, `/arese`, `/admin`, `/ordini`) → `200 OK`
