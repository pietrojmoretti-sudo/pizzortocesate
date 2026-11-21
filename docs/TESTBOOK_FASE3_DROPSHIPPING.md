# Testbook di Progetto — Pizz'Orto Multi-Point (Fase 3: Bottega Tipica & DropSync Engine)

**Versione:** Implementata e Verificata (20 novembre 2026)  
**Stato:** **PASS (`28/28` scenari `DS-01`–`DS-28` + HTTP RBAC verificati in ambiente locale SQLite isolato `USE_LOCAL_SQLITE=true`)** — nessun dato modificato su Cloudflare D1 remoto (`pizzorto-cesate-db`).  
**Dipendenze già live in produzione:**
- Infrastruttura Multi-Sede (`cesate`, `garbagnate`, `arese`) e catalogo master unificato (`menu_items`, `catalog_sources`)
- Motore Pagamenti Online (`Stripe`, `Revolut`, `Satispay`, `demo`) & webhook anti-replay (`payment_transactions`, `webhook_events`)
- Notifiche Email/SMS/WhatsApp (`Resend`/`Brevo`, `Twilio`, `notification_deliveries`)
- Sicurezza Hardening (`PBKDF2`, cookie `HttpOnly`, `order_token`, anti-IDOR `lookup`, rate-limiting, `sanitizeCsvCell`, Security Headers)

> **Regola isolamento test:** tutti i test funzionali, DropSync API, Fonti & Listino, magazzino e pagamento `DS-01`–`DS-28` sono stati eseguiti esclusivamente su SQLite locale isolato (`USE_LOCAL_SQLITE=true`), senza alterare il D1 remoto `pizzorto-cesate-db`.

---

## A. Perimetro di Test Fase 3 (Implementato in Modulo Bottega Tipica)

| Area | Specifica Implementata & Verificata |
| :--- | :--- |
| **Listino Unificato & Separazione UX** | Articoli `channel = 'bottega_dropship'` presenti in `menu_items`, completamente isolati dal Menu Forno (`point_forno`) su storefront `/bottega`, accesso libero senza PIN, carrelli separati (`pizzorto_bottega_cart`) e numerazione ordini `B-CS-`/`B-GB-`/`B-AR-`/`B-DOM-` |
| **Integrazione DropSync Engine** | Client Worker-safe su `DROPSYNC_API_URL` con Bearer `DROPSYNC_API_TOKEN`, `ETag`/`If-None-Match` (`304`), delta `/products/changes`, paginazione `/products`, auto-registrazione globale di ogni fornitore attivo (`ds_suppliers`) + fallback manuale JSON/CSV in Admin |
| **Varianti, Senza Prezzo & Listino Unico (`+50%` floor `0,10 €`)** | Schede prodotto singole con varianti formato espandibili (`ds_variants`), articoli privi di prezzo nascosti dallo storefront e segnalati in Admin (*"Prezzo mancante su DropSync"*), ricarico `+50%` su prezzi fornitore ivati arrotondato per difetto ai `0,10 €` inferiori, **Listino Unico** modificabile solo da `super_admin` |
| **Pre-pagamento Obbligatorio & Consegna (`5 €` / Gratis `>= 50 €`)** | Tutti gli ordini Bottega forzano `payment_required = 1` (`switch-to-pickup` `400`). Ritiro nei Point gratuito (`0,00 €`); consegna a domicilio da Hub Garbagnate `5,00 €` sotto `50,00 €` e **gratuita dai `50,00 €` tondi in su** (variabili configurabili) |
| **Pronta Consegna Intelligente, Opzione B & Lotto Lunedì `13:00`** | Priorità allo stock libero della sede scelta (`local_stock` pronto subito) ed eccedenza su lotto settimanale `weekly_batch` (cut-off lunedì `13:00` `Europe/Rome`), consegna/ritiro separato parziale per singola riga + **Richieste Scorta Point** (`ds_point_requests`) aggregate a Garbagnate |
| **Magazzino Multi-Hub & 4 Pulsanti Logistica** | Giacenze separate (`garbagnate`, `cesate`, `arese`), trasferimenti atomici tra hub, scarico fisico, annullamento con svincolo riserve e flusso unificato sui **4 pulsanti esatti**: **`Ricevuto a magazzino`**, **`Ricevuto in punto vendita`**, **`Ritira`**, **`Annullato`** |
| **Sicurezza Fase 3 (`DS-SEC`)** | Zero manomissione prezzi/`delivery_fee` lato client, anti-IDOR `delivery_address` su `/ordini`, sanitizzazione CSV (`sanitizeCsvCell`) su export fornitore, RBAC `lab` → `403`, oscuramento prezzi/margini fornitore a `staff`, blocco URL `javascript:`/`data:` |

---

## B. Matrice Test Case Funzionali & Sicurezza (`DS-01`–`DS-24`)

### 1. Listino Unificato, Separazione Storefront & Carrelli
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-01** | Coesistenza listino `menu_items` senza contaminazione menu Forno | Popolare articoli `bottega_dropship` via DropSync e interrogare `GET /api/menu?location=cesate` vs `GET /api/bottega/menu` | Il Menu Forno non include alcun articolo Bottega; `/api/bottega/menu` restituisce solo articoli `bottega_dropship` attivi e prezzati | **PASS (SQLite locale isolato)** |
| **DS-02** | Accesso libero senza PIN alla sezione Bottega Tipica | Aprire `/bottega` e chiamare `GET /api/bottega/menu` in sessione anonima senza cookie Admin | Storefront, filtri categoria, varianti espandibili, giacenza per Point e aggiunta a carrello disponibili liberamente senza PIN | **PASS (SQLite locale isolato)** |
| **DS-03** | Carrelli separati (`Forno` vs `Bottega`) e blocco mix API | Tentare `POST /api/orders` con 1 articolo `point_forno` + 1 articolo `bottega_dropship` | Badge e `localStorage` indipendenti lato UI; backend rifiuta ordini misti con HTTP `400` | **PASS (SQLite locale isolato)** |

### 2. Sync DropSync Engine, Varianti, Fallback & Listino Unico (`+50%` floor `0,10 €`)
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-04** | Sync API v1 DropSync (`ETag`/`304`, auto-fornitori, Bearer auth) | Simulare DropSync Engine HTTP (`token`, `ETag`, aggiunta secondo fornitore attivo e delta `/products/changes`) | `304 Not Modified` senza riscritture superflue, auto-registrazione automatica di ogni fornitore attivo in `ds_suppliers`, log in `ds_sync_logs` | **PASS (SQLite locale isolato)** |
| **DS-05** | Calcolo `+50%` sull'ivato arrotondato per difetto `0,10 €`, varianti e senza prezzo | Ingerire prodotti `10,05 €`, `12,50 €`, varianti `0,50L`/`5L` (`36,66 €`) e prodotto con `price: null` | `10,05 -> 15,00 €`, `12,50 -> 18,70 €`, `36,66 -> 54,90 €`; scheda unica con varianti `ds_variants`; articolo senza prezzo nascosto in storefront ed esposto in Admin (`missing_price_items`) | **PASS (SQLite locale isolato)** |
| **DS-06** | Listino Unico (`super_admin` only) & protezione prezzo manuale al sync | Tentare modifica prezzo da `manager` (`403`), impostare manuale `17,90 €` da `super_admin` e rieseguire delta con prezzo fornitore `12,50 €` | `manager` bloccato `403`; `supplier_price` aggiornato a `12,50 €` per margine, `price` pubblico manuale preservato a `17,90 €` | **PASS (SQLite locale isolato)** |
| **DS-07** | Prodotto rimosso su DropSync (`removed_from_source`) + scorta residua | Caricare `2` pz a Cesate, poi omettere l'articolo dal sync successivo; ordinare `3` pz (`400`) vs `2` pz (`200`) | Articolo marcato `removed_from_source`: bloccato oltre giacenza residua (`400`), ordinabile fino a esaurimento scorta locale (`2` pz → `B-CS-XXXX`) | **PASS (SQLite locale isolato)** |
| **DS-08** | Importazione manuale fallback JSON/CSV da Admin | Eseguire import da `staff` (`403`) vs `manager`/`super_admin` con CSV validato | `staff`/`lab` → `403`; `manager`/`super_admin` importano correttamente con calcolo `+50%` floor `0,10 €` | **PASS (SQLite locale isolato)** |

### 3. Regola Pre-pagato, Consegna (`5 €` / Gratis `>= 50 €`) & Cut-off Lunedì `13:00`
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-09** | Obbligo pre-pagamento su qualsiasi importo Bottega | Creare ordine `B-AR-` da `15,00 €` (`<= 20 €`) anche inviando `payment_choice: 'pay_on_pickup'`; chiamare `switch-to-pickup` | Server forza `payment_required = 1`, `payment_status = 'awaiting_payment'`; `switch-to-pickup` rifiuta con `400` | **PASS (SQLite locale isolato)** |
| **DS-10** | Prefissi `B-` e ritiro gratuito in tutti i 3 Point | Inviare ordini Bottega `pickup_cesate`, `pickup_garbagnate`, `pickup_arese` e `home_delivery` | Codici generati `B-CS-`, `B-GB-`, `B-AR-` (con `delivery_fee = 0`) e `B-DOM-` per domicilio | **PASS (SQLite locale isolato)** |
| **DS-11** | Consegna a domicilio: `5 €` sotto `50 €`, **Gratis da `50,00 €` tondi**, parametri configurabili | Provare `home_delivery` senza indirizzo (`400`), subtotale `45,00 €` (`+5 €`), subtotale `50,00 €` tondi (`0 €`), poi variazione config da `super_admin` (`7,50 €` / `60 €`) | Senza indirizzo `400`; `45 € -> fee 5,00 €`; **`50,00 € -> fee 0,00 €`**; modifica parametri consentita solo a `super_admin` e applicata ai nuovi ordini | **PASS (SQLite locale isolato)** |
| **DS-12** | Assegnazione `batch_week` rispetto a Lunedì `13:00` (`Europe/Rome`) | Verificare `getBottegaBatchSchedule` su lunedì `12:45`, `13:00` esatte e `13:05` `Europe/Rome` | `12:45` → `2026-W48` (lotto corrente); da `13:00` e `13:05` → `2026-W49` (lotto successivo) | **PASS (SQLite locale isolato)** |
| **DS-13** | Isolamento ordini non pagati da lotto e riserve magazzino | Creare ordine split da `5` pz (con `3` pz in scorta locale Cesate) in stato `awaiting_payment` | Finché non è `paid`, non blocca `reserved_quantity` e non entra nel fabbisogno cumulativo di Garbagnate | **PASS (SQLite locale isolato)** |

### 4. Pronta Consegna Intelligente, Opzione B Split, Point Requests & Logistica 4 Pulsanti
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-14** | Pronta consegna + Opzione B split + Aggregato Garbagnate (`clienti + point_requests`) | Pagare ordine `5` pz su Cesate (`3` in stock) → split `3 local_stock` + `2 weekly_batch`; aggiungere richiesta scorta Cesate `6` pz sullo stesso lotto | Al pagamento: `3` impegnati in `local_stock` (`received_at_point`), `2` in `weekly_batch`; aggregato Garbagnate somma `2 + 6 = 8` pz con spaccato per sede | **PASS (SQLite locale isolato)** |
| **DS-15** | Carico richiesta scorta Point idempotente & consegna parziale cliente | Staff Cesate clicca `Ritira` su riga pronta (`3` pz); poi Garbagnate segna `Ricevuto a magazzino`; poi Cesate clicca `Ricevuto in punto vendita` 2 volte su `point_request` (`6` pz) | Ritiro parziale scarica i `3` pz (ordine padre torna `pending` in attesa del lotto); arrivo richiesta Point carica `+6` esattamente una sola volta (idempotente) | **PASS (SQLite locale isolato)** |
| **DS-16** | Trasferimenti tra hub (`Garbagnate → Arese/Cesate`) & divieto stock negativo | Trasferire `4` pz da Garbagnate ad Arese (`ok`), poi tentare trasferimento `999` pz (`400`) | Scarico `-4` / carico `+4` atomicamente con movimenti `transfer_out`/`transfer_in`; `999 > stock` rifiutato con `400` | **PASS (SQLite locale isolato)** |
| **DS-17** | Annullamento riga/ordine con svincolo riserva locale | Pagare ordine da `2` pz su scorta Cesate (`reserved_quantity = 2`), poi cliccare `Annullato` | Riserva svincolata (`reserved_quantity = 0`) con movimento `release_local` e stato ordine `cancelled` | **PASS (SQLite locale isolato)** |
| **DS-18** | Isolamento totale dal Report Laboratorio Forno (`getLabReport` / `19:00`) | Con ordini Bottega `paid` in data odierna, eseguire `getLabReport(db, today, labUser)` | `total_orders = 0`, `total_items = 0`, `aggregated_items = []`: nessuna contaminazione al Laboratorio Forno | **PASS (SQLite locale isolato)** |

### 5. Notifiche, Lookup Anti-IDOR & Sicurezza Specifica Bottega
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-19** | Notifiche pronto al ritiro / consegna + idempotenza `ready_notified_at` | Segnare riga batch `Ricevuto in punto vendita`, poi `Ritira` | Imposta `ready_notified_at` senza duplicare avvisi e porta ordine a `picked_up` solo quando tutte le righe attive sono ritirate | **PASS (SQLite locale isolato)** |
| **DS-20** | Lookup `/ordini` con `order_token` & oscuramento `delivery_address` | Eseguire `authorizeAndLookupOrder` su `B-DOM-` senza vs con `order_token` | Senza verifica: `requires_verification = true` e `delivery_address = null`; con `order_token`: indirizzo e righe visibili | **PASS (SQLite locale isolato)** |
| **DS-21** | Prevenzione manomissione prezzi, fee e `payment_required` | Verificare `delivery_fee`, `subtotal_amount`, `total_amount` e `payment_required` calcolati server-side da D1/SQLite | Server ricalcola tutto da catalogo e `settings` ignorando qualsiasi valore client | **PASS (SQLite locale isolato)** |
| **DS-22** | Sanitizzazione CSV export Ordine Cumulativo Fornitore | Ingerire articolo/fornitore contenente `=SUM(1+1)` e `=CMD("calc")` ed esportare `GET /api/admin/bottega/batch/csv` | `sanitizeCsvCell` prefissa tutte le celle pericolose (`'=...`) neutralizzando CSV formula injection | **PASS (SQLite locale isolato)** |
| **DS-23** | RBAC API & Admin Bottega (`lab` `403`, `staff` no prezzi, cross-sede `403`) | Accesso HTTP + domain con cookie/utenze `lab`, `staff Cesate`, `manager Cesate/Garbagnate`, `super_admin` | `lab` → HTTP `403`; `staff` bloccato su altre sedi (`403`) con `suppliers/batch_aggregate_lines/costi` vuoti/azzerati | **PASS (SQLite locale isolato)** |
| **DS-24** | Validazione payload import manuale (`< 0`, `javascript:`, `> 2 MB`) | Inviare CSV `> 2 MB` (`413`), `supplier_price: -5` (`400`), `image_url: 'javascript:alert(1)'` (`400`) | Input invalidi rifiutati con HTTP `400`/`413` preservando integrità del catalogo | **PASS (SQLite locale isolato)** |

### 6. Catalogo & Sync Unificato, Listino Unico Globale & Giacenza Minima (`DS-25`–`DS-28`)
| ID | Scenario | Passi di Test | Risultato Verificato | Stato |
| :--- | :--- | :--- | :--- | :--- |
| **DS-25** | Regola distribuzione vetrine da `Catalogo & Sync` (`enabled_cesate/garbagnate/arese`) | Impostare fornitore DropSync con `Cesate = true, Arese = true, Garbagnate = false`; interrogare vetrina Bottega e tentare ordine `pickup_garbagnate` | Vetrina pubblica mostra gli articoli solo su Cesate/Arese/Domicilio; checkout `pickup_garbagnate` rifiutato con errore di validazione | **PASS (SQLite locale isolato)** |
| **DS-26** | Listino Unico per variante, prezzo `Custom` e pulsante `Ricalcola` | Espandere prodotto multi-variante in `Listino`, modificare prezzo di una sola variante (`Custom`), variare ricarico `%` della fonte e poi premere `Ricalcola` | Tag `Custom` visibile solo sulla variante modificata; cambio `%` fonte preserva i `Custom` e aggiorna gli automatici; `Ricalcola` ripristina formula fonte | **PASS (SQLite locale isolato)** |
| **DS-27** | `min_stock` su `Listino` e Alert Sotto Scorta Minima non bloccante | Impostare `min_stock = 5` in `Listino` su articolo con `available = 2` a Cesate; verificare `below_min_stock_alerts` in Bottega e ordinabilità cliente | Cliente continua a ordinare regolarmente (`weekly_batch`); Admin Magazzino Bottega segnala deficit `+3` con 1-click **"Richiedi riassortimento"** | **PASS (SQLite locale isolato)** |
| **DS-28** | Permessi RBAC su `Catalogo & Sync` e `Listino` (`manager` vs `super_admin` vs `staff`) | Chiamare `GET/PUT /api/admin/catalog/sources` e `GET/PUT /api/admin/listino*` con sessioni `super_admin`, `manager` e `staff` | `super_admin` legge/modifica tutto (`200`); `manager` legge in sola lettura (`200` GET, `403` PUT); `staff`/`lab` bloccati (`403`) | **PASS (SQLite locale isolato)** |

---

## C. Decisioni Architetturali Finalizzate ed Implementate

Tutte le scelte operative concordate risultano implementate e verificate end-to-end:
1. **Nome e navigazione Storefront**: **"Bottega Tipica"** (`/bottega`, link top bar e vetrina su Home `/`, zero PIN).
2. **Catalogo & Sync + Listino Unico Globale**: fonti `pizzorto.it` e DropSync gestite in un'unica vista con `is_active`, `%` ricarico auto e flag di visibilità sui 3 Point; **Listino Unico** valido per Cesate, Garbagnate, Arese e Domicilio con 1 riga per formato/variante, tooltip descrittivo, tag `Custom` + `Ricalcola`, `min_stock` con alert operativi non bloccanti e vista in sola lettura per `manager`.
3. **Varianti & Prodotti senza prezzo**: varianti espandibili nello storefront pubblico (`ds_variants`); articoli privi di prezzo nascosti pubblicamente e segnalati in `Listino`.
4. **Consegna, Pronta Consegna & Logistica**: ordini `B-*` sempre pre-pagati online; consegna a domicilio da Garbagnate `5,00 €` sotto `50,00 €` e **gratuita da `50,00 €` tondi**; impegno prioritario stock locale della sede + Opzione B ritiro parziale separato; richieste scorta interne dei Point (`ds_point_requests`); flusso unificato a **4 pulsanti**: `Ricevuto a magazzino`, `Ricevuto in punto vendita`, `Ritira`, `Annullato`.

