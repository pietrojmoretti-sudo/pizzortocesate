import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createRestD1Client, type DbClient } from './shared/db-adapter';
import {
  createOrder,
  deleteCalendarOverride,
  getAvailableDates,
  getCalendarOverrides,
  getCustomersAdmin,
  getLabReport,
  getMenuItems,
  getPublicSettings,
  getStoreHours,
  getSyncLogs,
  loginCustomer,
  lookupOrderByCode,
  registerCustomer,
  syncMenuFromPizzorto,
  toggleMenuItemAdmin,
  updateOrdersBatchStatus,
  updateStoreHours,
  updateSyncSources,
  upsertCalendarOverride,
  upsertLocalProduct,
  verifyAdminPin,
} from './shared/domain-service';
import type { OrderStatus, StoreHoursRow } from './shared/types';

const PORT = 3000;

function createD1FromEnv(): DbClient {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const databaseId = process.env.CLOUDFLARE_D1_DATABASE_ID;

  if (!accountId || !apiToken || !databaseId) {
    throw new Error(
      'Missing CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, or CLOUDFLARE_D1_DATABASE_ID in environment.'
    );
  }
  return createRestD1Client({ accountId, databaseId, apiToken });
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const db = createD1FromEnv();

  const checkAdmin = async (req: express.Request): Promise<boolean> => {
    const pin = String(req.headers['x-admin-pin'] || '');
    if (process.env.ADMIN_PASSCODE && pin === process.env.ADMIN_PASSCODE) return true;
    return verifyAdminPin(db, pin);
  };

  // API Routes (mirrors /functions/api/[[route]].ts)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, runtime: 'node-express-d1-rest' });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      const [settings, availability, menu, hours, overrides] = await Promise.all([
        getPublicSettings(db),
        getAvailableDates(db, 21),
        getMenuItems(db, true),
        getStoreHours(db),
        getCalendarOverrides(db),
      ]);
      res.json({ settings, availability, menu, hours, overrides });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Errore server' });
    }
  });

  app.get('/api/availability', async (_req, res) => {
    try {
      res.json(await getAvailableDates(db, 21));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.get('/api/menu', async (req, res) => {
    try {
      const includeInactive = req.query.includeInactive !== 'false';
      res.json({ items: await getMenuItems(db, includeInactive) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.post('/api/orders', async (req, res) => {
    try {
      const order = await createOrder(db, req.body);
      res.status(201).json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore ordine' });
    }
  });

  app.get('/api/orders/lookup', async (req, res) => {
    try {
      const code = String(req.query.code || '');
      if (!code.trim()) return res.status(400).json({ error: 'Inserisci il codice ordine.' });
      const order = await lookupOrderByCode(db, code);
      if (!order) return res.status(404).json({ error: 'Ordine non trovato.' });
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore ricerca ordine' });
    }
  });

  app.post('/api/customers/register', async (req, res) => {
    try {
      const result = await registerCustomer(db, req.body);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore registrazione' });
    }
  });

  app.post('/api/customers/login', async (req, res) => {
    try {
      const result = await loginCustomer(db, req.body);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore accesso' });
    }
  });

  app.post('/api/admin/verify', async (req, res) => {
    try {
      const pin = String(req.body?.pin || '');
      const ok =
        (process.env.ADMIN_PASSCODE && pin === process.env.ADMIN_PASSCODE) ||
        (await verifyAdminPin(db, pin));
      if (!ok) return res.status(401).json({ error: 'PIN non valido.' });
      res.json({ authenticated: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.use('/api/admin', async (req, res, next) => {
    try {
      if (!(await checkAdmin(req))) {
        return res.status(401).json({ error: 'Accesso Admin richiesto.' });
      }
      next();
    } catch (err) {
      res.status(401).json({ error: 'Accesso non autorizzato.' });
    }
  });

  app.get('/api/admin/report', async (req, res) => {
    try {
      const availability = await getAvailableDates(db, 14);
      const date = String(req.query.date || availability.earliest_candidate_date);
      res.json(await getLabReport(db, date));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore report' });
    }
  });

  app.post('/api/admin/orders/batch-status', async (req, res) => {
    try {
      const body = req.body as { pickup_date: string; status: OrderStatus; order_id?: string };
      res.json(await updateOrdersBatchStatus(db, body));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento' });
    }
  });

  app.post('/api/admin/sync', async (_req, res) => {
    try {
      const syncLog = await syncMenuFromPizzorto(db, 'manual');
      const [menu, logs, settings] = await Promise.all([
        getMenuItems(db, true),
        getSyncLogs(db, 15),
        getPublicSettings(db),
      ]);
      res.json({ sync_log: syncLog, menu, logs, settings });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore sincronizzazione' });
    }
  });

  app.get('/api/admin/sync/logs', async (_req, res) => {
    try {
      res.json({ logs: await getSyncLogs(db, 15) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore log' });
    }
  });

  app.put('/api/admin/sync/sources', async (req, res) => {
    try {
      const result = await updateSyncSources(db, req.body);
      const [menu, logs] = await Promise.all([
        getMenuItems(db, true),
        getSyncLogs(db, 15),
      ]);
      res.json({ ...result, menu, logs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento fonti' });
    }
  });

  app.post('/api/admin/menu/local', async (req, res) => {
    try {
      const item = await upsertLocalProduct(db, req.body);
      res.json({ item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore salvataggio prodotto' });
    }
  });

  app.put('/api/admin/menu/toggle', async (req, res) => {
    try {
      const item = await toggleMenuItemAdmin(db, req.body);
      res.json({ item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento prodotto' });
    }
  });

  app.put('/api/admin/hours', async (req, res) => {
    try {
      const hours = await updateStoreHours(db, (req.body as { hours: StoreHoursRow[] }).hours);
      res.json({ hours });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore salvataggio orari' });
    }
  });

  app.put('/api/admin/calendar-override', async (req, res) => {
    try {
      const overrides = await upsertCalendarOverride(db, req.body);
      res.json({ overrides });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore calendario' });
    }
  });

  app.delete('/api/admin/calendar-override', async (req, res) => {
    try {
      const date = String(req.query.date || '');
      if (!date) return res.status(400).json({ error: 'Data mancante.' });
      const overrides = await deleteCalendarOverride(db, date);
      res.json({ overrides });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore eliminazione eccezione' });
    }
  });

  app.get('/api/admin/customers', async (_req, res) => {
    try {
      res.json({ customers: await getCustomersAdmin(db) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore clienti' });
    }
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pizz'Orto Point Cesate server listening on http://localhost:${PORT}`);
  });
}

startServer();
