# Pizz'Orto Point Cesate

Web App di prenotazione ritiro e gestione laboratorio per **Pizz'Orto Point Cesate** (Via dei Mille 8, Cesate), sviluppata su **Cloudflare Pages + Cloudflare Pages Functions + Cloudflare D1 + Cloudflare Worker Cron**.

- **URL di Produzione**: `https://pizzortocesate.phoenixonline.it`
- **Progetto Cloudflare Pages**: `pizzorto-point-cesate`
- **Worker Cron Giornaliero**: `pizzorto-cesate-cron` (`0 4 * * *` UTC)
- **Database Cloudflare D1**: `pizzorto-cesate-db`

## Funzionalità principali

- **Sincronizzazione giornaliera da `https://pizzorto.it/`**:
  - Legge il listino ufficiale tramite API JSON Crasto (`miobrand/v1/menu`) con fallback HTML statico da `/cesate/menu` e `/arese/menu` (ogni fonte è attivabile/disattivabile singolarmente dal pannello Admin).
  - I nuovi prodotti pubblicati sul sito vengono aggiunti automaticamente al menu come ordinabili; quelli rimossi dal fornitore vengono marcati come non ordinabili preservando lo storico ordini.
  - I prodotti esclusivi del Point (es. *Pane alle Noci*, *Pane ai Semi di Sesamo*) hanno `source = 'local'` e non vengono mai disattivati dal sync.
  - Tutte le voci prive di foto ufficiale sul sito fornitore utilizzano immagini dedicate generate secondo la descrizione del piatto (`shared/generated-images.ts`), mentre eventuali nuove foto ufficiali da `pizzorto.it` hanno sempre priorità automatica.
- **Regola Cut-off ore 18:00 & Calendario Admin**:
  - Nessun ordine "oggi per oggi": ordini entro le 18:00 (ora di Roma) ritirabili dal primo giorno aperto successivo; dopo le 18:00 dal secondo giorno utile.
  - Orari settimanali e calendario eccezioni/ferie configurabili dall'Admin filtrano automaticamente le date prenotabili lato cliente.
- **Checkout Guest o Account Registrato**:
  - **Nome obbligatorio**; **Telefono** ed **Email** facoltativi (con avviso in assenza di recapiti).
  - Ogni ordine genera un codice univoco (`PZ-XXXX`) per la verifica stato e il ritiro al banco.
- **Report Aggregato Laboratorio, QR Code & Gestione**:
  - Somma automatica delle quantità per prodotto per data di ritiro e gestione stati lotto (`pending` -> `sent_to_lab` -> `ready_for_pickup` -> `picked_up`).
  - Generatore **Locandina QR circolare su sfondo trasparente PNG** con grafica personalizzata Pizz'Orto Point Cesate + QR PNG trasparente stand-alone.

## Documentazione completa

Vedi **[`docs/DOCUMENTAZIONE_TECNICO_FUNZIONALE.md`](docs/DOCUMENTAZIONE_TECNICO_FUNZIONALE.md)** per l'architettura dettagliata, lo schema D1, le API REST, i flussi funzionali, la procedura di deploy, la gestione PIN Admin e lo stato delle attività aperte per il proseguimento in una nuova chat.

## Sviluppo locale & Deploy

```bash
npm install
npm run dev       # Avvia server Express + Vite HMR su http://localhost:3000 (connesso a D1 REST)
npm run lint      # Verifica TypeScript (tsc --noEmit)
npm run build     # Compila frontend Vite in dist/ (copia anche src/assets/)
```

### Segreti GitHub Actions (`.github/workflows/deploy-cloudflare.yml`)

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
