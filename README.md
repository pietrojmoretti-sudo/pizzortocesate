# Pizz'Orto Point Cesate

Web App di prenotazione ritiro e gestione laboratorio per **Pizz'Orto Point Cesate** (Via dei Mille 8, Cesate), sviluppata su **Cloudflare Pages + Cloudflare Pages Functions + Cloudflare D1 + Cloudflare Worker Cron**.

## Funzionalità principali

- **Sincronizzazione giornaliera da `https://pizzorto.it/`**:
  - Legge il listino ufficiale da `/cesate/menu` e `/arese/menu` (ogni fonte è attivabile/disattivabile singolarmente dal pannello Admin).
  - I nuovi prodotti pubblicati sul sito vengono aggiunti automaticamente al menu come ordinabili.
  - I prodotti rimossi dal sito vengono disattivati automaticamente come *non ordinabili* (preservando lo storico ordini).
  - I prodotti esclusivi del Point (es. *Pane alle Noci*, *Pane ai Semi di Sesamo*) hanno `source = 'local'` e non vengono mai disattivati dal sync.
- **Regola Cut-off ore 18:00 & Calendario Admin**:
  - Nessun ordine "oggi per oggi": ordini entro le 18:00 ritirabili dal giorno aperto successivo; dopo le 18:00 dal secondo giorno utile.
  - Orari settimanali e calendario eccezioni/ferie configurabili dall'Admin filtrano automaticamente le date prenotabili lato cliente.
- **Checkout Guest o Account Registrato**:
  - **Nome obbligatorio**; **Telefono** ed **Email** facoltativi (con avviso che senza recapiti non vengono inviate le notifiche di ordine pronto).
  - Ogni ordine genera un codice univoco (`PZ-XXXX`) per la verifica stato e il ritiro al banco.
- **Report Aggregato Laboratorio & QR Code**:
  - Somma automatica delle quantità per prodotto per data di ritiro (nessun singolo scontrino).
  - Cambio stato lotto con un clic (*Inviato al laboratorio* / *Pronto per il ritiro*).
  - Generatore QR Code integrato per esporre il menu digitale in negozio.

## Struttura Cloudflare & Backup GitHub

- `migrations/0001_init.sql` — Schema D1 SQLite.
- `functions/api/[[route]].ts` — API backend su Cloudflare Pages Functions (`env.DB`).
- `workers/cron-sync/` — Cloudflare Worker Cron giornaliero (`0 4 * * *` UTC).
- `.github/workflows/deploy-cloudflare.yml` — Workflow GitHub Actions per backup sorgenti e deploy automatico su Cloudflare ad ogni push su `main`.

### Segreti da configurare su GitHub (Settings -> Secrets and variables -> Actions)

Per attivare il deploy automatico da GitHub verso Cloudflare:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
