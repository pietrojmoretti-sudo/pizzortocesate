import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { createServer as createViteServer } from 'vite';
import { createRestD1Client, type DbClient } from './shared/db-adapter';
import {
  completeDemoPayment,
  createOrder,
  deleteAdminUser,
  deleteCalendarOverride,
  getAdminNotificationOverview,
  getAdminUsers,
  getAvailableDates,
  getBootstrapPayload,
  getCustomersAdmin,
  getLabReport,
  getMenuItems,
  getPublicSettings,
  getSyncLogs,
  initiateOrderPayment,
  isValidLocationId,
  loginCustomer,
  lookupOrderByCode,
  markOrderPaid,
  registerCustomer,
  sendLabConsolidatedReport,
  switchUnderThresholdOrderToPickup,
  syncMenuFromPizzorto,
  toggleMenuItemAdmin,
  updateLocationMenuItem,
  updateNotificationSettings,
  updateOrdersBatchStatus,
  updateStoreHours,
  updateSyncSources,
  upsertAdminUser,
  upsertCalendarOverride,
  upsertLocalProduct,
  verifyAdminUser,
  verifyOrderPayment,
} from './shared/domain-service';
import type { NotificationEnv } from './shared/notification-providers';
import {
  verifyRevolutWebhookSignature,
  verifyStripeWebhookSignature,
  type PaymentEnv,
} from './shared/payment-providers';
import type {
  AdminRole,
  AdminSessionUser,
  LocationId,
  OrderStatus,
  PaymentProvider,
  StoreHoursRow,
} from './shared/types';

const PORT = 3000;

function createLocalSqliteClient(): DbClient {
  const dir = path.resolve(process.cwd(), '.local-preview');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const dbPath = path.join(dir, 'dev.sqlite');
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');

  for (const migFile of [
    'migrations/0001_init.sql',
    'migrations/0002_fase1_multisede.sql',
    'migrations/0003_fase2_pagamenti_notifiche.sql',
  ]) {
    const migPath = path.resolve(process.cwd(), migFile);
    if (fs.existsSync(migPath)) {
      sqlite.exec(fs.readFileSync(migPath, 'utf-8'));
    }
  }

  return {
    async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = sqlite.prepare(sql);
      return stmt.all(...(params as never[])) as T[];
    },
    async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(params as never[])) as T | undefined;
      return row ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(params as never[]));
      return { changes: Number(info.changes ?? 0) };
    },
    async execRaw(sql: string): Promise<void> {
      sqlite.exec(sql);
    },
  };
}

function shouldUseLocalSqlite(): boolean {
  if (
    process.env.USE_LOCAL_SQLITE === 'true' ||
    process.env.DB_MODE === 'local'
  ) {
    return true;
  }
  return !(
    process.env.CLOUDFLARE_ACCOUNT_ID &&
    process.env.CLOUDFLARE_API_TOKEN &&
    process.env.CLOUDFLARE_D1_DATABASE_ID
  );
}

function createD1FromEnv(): DbClient {
  if (shouldUseLocalSqlite()) {
    console.warn(
      '[Dev DB] Avvio su SQLite locale isolato (.local-preview/dev.sqlite).'
    );
    return createLocalSqliteClient();
  }
  return createRestD1Client({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID!,
    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID!,
    apiToken: process.env.CLOUDFLARE_API_TOKEN!,
  });
}

async function startServer() {
  const app = express();
  const db = createD1FromEnv();
  const useLocalDb = shouldUseLocalSqlite();
  const runtimeEnv = process.env as unknown as PaymentEnv & NotificationEnv;

  // Webhooks requiring exact raw body bytes MUST precede express.json()
  app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body || {});
      const sigHeader = typeof req.headers['stripe-signature'] === 'string'
        ? req.headers['stripe-signature']
        : null;
      const valid = await verifyStripeWebhookSignature(
        rawBody,
        sigHeader,
        runtimeEnv.STRIPE_WEBHOOK_SECRET
      );
      if (!valid) {
        return res.status(400).json({ error: 'Firma webhook Stripe non valida.' });
      }
      const event = JSON.parse(rawBody) as {
        id?: string;
        type?: string;
        data?: {
          object?: {
            id?: string;
            payment_status?: string;
            payment_intent?: string;
            amount_total?: number;
            currency?: string;
            client_reference_id?: string;
            metadata?: Record<string, string>;
          };
        };
      };
      const obj = event.data?.object;
      if (
        (event.type === 'checkout.session.completed' ||
          event.type === 'checkout.session.async_payment_succeeded') &&
        obj?.id &&
        obj.payment_status === 'paid'
      ) {
        await markOrderPaid(db, runtimeEnv, {
          orderId: obj.metadata?.order_id || obj.client_reference_id,
          orderCode: obj.metadata?.order_code,
          provider: 'stripe',
          sessionId: obj.id,
          paymentIntent: typeof obj.payment_intent === 'string' ? obj.payment_intent : null,
          amountCents: obj.amount_total,
          currency: obj.currency,
          eventId: event.id || null,
        });
      } else if (event.type === 'checkout.session.expired' && obj?.id) {
        await db.run(
          "UPDATE payment_transactions SET status = 'expired', last_event_id = ?, updated_at = ? WHERE provider = 'stripe' AND provider_session_id = ?",
          [event.id || null, new Date().toISOString(), obj.id]
        );
      }
      return res.json({ received: true });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Errore webhook Stripe' });
    }
  });

  app.post('/api/webhooks/revolut', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body || {});
      const sigHeader = typeof req.headers['revolut-signature'] === 'string'
        ? req.headers['revolut-signature']
        : null;
      const tsHeader = typeof req.headers['revolut-request-timestamp'] === 'string'
        ? req.headers['revolut-request-timestamp']
        : null;
      const valid = await verifyRevolutWebhookSignature(
        rawBody,
        sigHeader,
        tsHeader,
        runtimeEnv.REVOLUT_WEBHOOK_SECRET
      );
      if (!valid) {
        return res.status(400).json({ error: 'Firma webhook Revolut non valida.' });
      }
      const payload = JSON.parse(rawBody) as {
        event?: string;
        order_id?: string;
        merchant_order_ext_ref?: string;
      };
      if (
        (payload.event === 'ORDER_COMPLETED' || payload.event === 'ORDER_AUTHORISED') &&
        payload.order_id
      ) {
        let orderCode = payload.merchant_order_ext_ref || '';
        if (!orderCode) {
          const tx = await db.first<{ order_id: string }>(
            "SELECT order_id FROM payment_transactions WHERE provider = 'revolut' AND provider_session_id = ?",
            [payload.order_id]
          );
          if (tx) {
            const ord = await db.first<{ order_code: string }>(
              'SELECT order_code FROM orders WHERE id = ?',
              [tx.order_id]
            );
            orderCode = ord?.order_code || '';
          }
        }
        if (orderCode) {
          await verifyOrderPayment(db, runtimeEnv, runtimeEnv, {
            order_code: orderCode,
            provider: 'revolut',
            session_id: payload.order_id,
          });
        }
      }
      return res.json({ received: true });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Errore webhook Revolut' });
    }
  });

  app.use(express.json());

  app.post('/api/webhooks/satispay', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        payment_id?: string;
        id?: string;
        order_code?: string;
        external_code?: string;
      };
      const paymentId =
        (typeof req.query.payment_id === 'string' ? req.query.payment_id : '') ||
        body.payment_id ||
        body.id ||
        '';
      let orderCode =
        (typeof req.query.order_code === 'string' ? req.query.order_code : '') ||
        body.order_code ||
        body.external_code ||
        '';
      if (!orderCode && paymentId) {
        const tx = await db.first<{ order_id: string }>(
          "SELECT order_id FROM payment_transactions WHERE provider = 'satispay' AND provider_session_id = ?",
          [paymentId]
        );
        if (tx) {
          const ord = await db.first<{ order_code: string }>(
            'SELECT order_code FROM orders WHERE id = ?',
            [tx.order_id]
          );
          orderCode = ord?.order_code || '';
        }
      }
      if (orderCode && paymentId) {
        await verifyOrderPayment(db, runtimeEnv, runtimeEnv, {
          order_code: orderCode,
          provider: 'satispay',
          session_id: paymentId,
        });
      }
      res.json({ received: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore webhook Satispay' });
    }
  });

  const resolveActor = async (req: express.Request): Promise<AdminSessionUser | null> => {
    const pin = String(req.headers['x-admin-pin'] || '');
    return verifyAdminUser(db, pin, process.env.ADMIN_PASSCODE);
  };

  const errStatus = (err: unknown): number => {
    const msg = (err instanceof Error ? err.message : '').toLowerCase();
    return msg.includes('permesso') || msg.includes('solo il super admin') || msg.includes('non puoi')
      ? 403
      : 400;
  };

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: 'node-express-multisede',
      db_mode: useLocalDb ? 'local-sqlite' : 'cloudflare-d1-rest',
    });
  });

  app.get('/api/bootstrap', async (req, res) => {
    try {
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const activeLocationId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      res.json(await getBootstrapPayload(db, activeLocationId, runtimeEnv));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Errore server' });
    }
  });

  app.get('/api/availability', async (req, res) => {
    try {
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
      res.json(await getAvailableDates(db, locId, 21));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.get('/api/menu', async (req, res) => {
    try {
      const includeInactive = req.query.includeInactive !== 'false';
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const locId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      res.json({ items: await getMenuItems(db, includeInactive, locId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.post('/api/orders', async (req, res) => {
    try {
      const order = await createOrder(db, req.body, runtimeEnv);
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

  app.post('/api/payments/checkout', async (req, res) => {
    try {
      const reqOrigin = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
      const origin = (runtimeEnv.APP_URL || reqOrigin).replace(/\/+$/, '');
      const result = await initiateOrderPayment(db, runtimeEnv, {
        order_code: req.body?.order_code,
        provider: req.body?.provider,
        origin,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore pagamento' });
    }
  });

  app.post('/api/payments/verify', async (req, res) => {
    try {
      const result = await verifyOrderPayment(db, runtimeEnv, runtimeEnv, req.body);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore verifica pagamento' });
    }
  });

  app.post('/api/payments/switch-to-pickup', async (req, res) => {
    try {
      const order = await switchUnderThresholdOrderToPickup(
        db,
        runtimeEnv,
        String(req.body?.order_code || '')
      );
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento pagamento' });
    }
  });

  app.post('/api/payments/demo-complete', async (req, res) => {
    try {
      const order = await completeDemoPayment(db, runtimeEnv, runtimeEnv, req.body);
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore pagamento demo' });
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
      const user = await verifyAdminUser(db, pin, process.env.ADMIN_PASSCODE);
      if (!user) return res.status(401).json({ error: 'PIN non valido.' });
      res.json({ authenticated: true, user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore' });
    }
  });

  app.use('/api/admin', async (req, res, next) => {
    try {
      const actor = await resolveActor(req);
      if (!actor) {
        return res.status(401).json({ error: 'Accesso Admin richiesto.' });
      }
      (req as express.Request & { adminActor?: AdminSessionUser }).adminActor = actor;
      next();
    } catch {
      res.status(401).json({ error: 'Accesso non autorizzato.' });
    }
  });

  const getActor = (req: express.Request): AdminSessionUser =>
    (req as express.Request & { adminActor: AdminSessionUser }).adminActor;

  app.get('/api/admin/report', async (req, res) => {
    try {
      const actor = getActor(req);
      const locQuery = typeof req.query.location === 'string' ? req.query.location : null;
      const requestedLocation: LocationId | 'all' =
        locQuery === 'all' ? 'all' : isValidLocationId(locQuery) ? locQuery : 'all';
      const availLoc: LocationId =
        actor.location_id ?? (requestedLocation !== 'all' ? requestedLocation : 'cesate');
      const availability = await getAvailableDates(db, availLoc, 14);
      const date = String(req.query.date || availability.earliest_candidate_date);
      res.json(await getLabReport(db, date, actor, requestedLocation));
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore report' });
    }
  });

  app.post('/api/admin/orders/batch-status', async (req, res) => {
    try {
      const actor = getActor(req);
      const body = req.body as {
        pickup_date: string;
        status: OrderStatus;
        order_id?: string;
        location_id?: LocationId | 'all';
      };
      res.json(await updateOrdersBatchStatus(db, body, actor, runtimeEnv));
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento' });
    }
  });

  app.get('/api/admin/notifications/config', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json(await getAdminNotificationOverview(db, actor, runtimeEnv, runtimeEnv));
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore configurazione notifiche' });
    }
  });

  app.put('/api/admin/notifications/settings', async (req, res) => {
    try {
      const actor = getActor(req);
      const saved = await updateNotificationSettings(db, actor, req.body);
      const overview = await getAdminNotificationOverview(db, actor, runtimeEnv, runtimeEnv);
      res.json({ ...saved, ...overview });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore salvataggio email laboratorio' });
    }
  });

  app.post('/api/admin/lab-report/send', async (req, res) => {
    try {
      const actor = getActor(req);
      const dispatched = await sendLabConsolidatedReport(db, runtimeEnv, {
        pickupDate: req.body?.pickup_date,
        dispatchType: 'manual',
        overrideRecipient: req.body?.override_recipient,
        actor,
      });
      res.json(dispatched);
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore invio consuntivo' });
    }
  });

  app.post('/api/admin/sync', async (req, res) => {
    try {
      const actor = getActor(req);
      if (actor.role !== 'super_admin' && actor.role !== 'manager') {
        return res.status(403).json({ error: 'Permesso negato.' });
      }
      const syncLog = await syncMenuFromPizzorto(db, 'manual');
      const [menu, logs, settings] = await Promise.all([
        getMenuItems(db, true, null),
        getSyncLogs(db, 15),
        getPublicSettings(db, runtimeEnv),
      ]);
      res.json({ sync_log: syncLog, menu, logs, settings });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore sincronizzazione' });
    }
  });

  app.get('/api/admin/sync/logs', async (req, res) => {
    try {
      const actor = getActor(req);
      if (actor.role !== 'super_admin' && actor.role !== 'manager') {
        return res.status(403).json({ error: 'Permesso negato.' });
      }
      res.json({ logs: await getSyncLogs(db, 15) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Errore log' });
    }
  });

  app.put('/api/admin/sync/sources', async (req, res) => {
    try {
      const actor = getActor(req);
      const result = await updateSyncSources(db, req.body, actor);
      const [menu, logs] = await Promise.all([
        getMenuItems(db, true, null),
        getSyncLogs(db, 15),
      ]);
      res.json({ ...result, menu, logs });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento fonti' });
    }
  });

  app.put('/api/admin/menu/location-config', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await updateLocationMenuItem(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore configurazione sede' });
    }
  });

  app.post('/api/admin/menu/local', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await upsertLocalProduct(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore salvataggio prodotto' });
    }
  });

  app.put('/api/admin/menu/toggle', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await toggleMenuItemAdmin(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore aggiornamento prodotto' });
    }
  });

  app.put('/api/admin/hours', async (req, res) => {
    try {
      const actor = getActor(req);
      const body = req.body as { location_id?: LocationId; hours: StoreHoursRow[] };
      const locId: LocationId = isValidLocationId(body.location_id) ? body.location_id : 'cesate';
      const hours = await updateStoreHours(db, body.hours, locId, actor);
      res.json({ hours });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore salvataggio orari' });
    }
  });

  app.put('/api/admin/calendar-override', async (req, res) => {
    try {
      const actor = getActor(req);
      const overrides = await upsertCalendarOverride(db, req.body, actor);
      res.json({ overrides });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore calendario' });
    }
  });

  app.delete('/api/admin/calendar-override', async (req, res) => {
    try {
      const actor = getActor(req);
      const date = String(req.query.date || '');
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
      if (!date) return res.status(400).json({ error: 'Data mancante.' });
      const overrides = await deleteCalendarOverride(db, date, locId, actor);
      res.json({ overrides });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore eliminazione eccezione' });
    }
  });

  app.get('/api/admin/customers', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json({ customers: await getCustomersAdmin(db, actor) });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore clienti' });
    }
  });

  app.get('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json({ users: await getAdminUsers(db, actor) });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore utenze' });
    }
  });

  app.post('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      const body = req.body as {
        id?: string;
        name: string;
        pin: string;
        role: AdminRole;
        location_id?: LocationId | null;
        is_active?: boolean;
      };
      res.json({ users: await upsertAdminUser(db, actor, body) });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore salvataggio utenza' });
    }
  });

  app.delete('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      const id = String(req.query.id || '');
      if (!id) return res.status(400).json({ error: 'ID utenza mancante.' });
      res.json({ users: await deleteAdminUser(db, actor, id) });
    } catch (err) {
      res.status(errStatus(err)).json({ error: err instanceof Error ? err.message : 'Errore eliminazione utenza' });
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
    console.log(`Pizz'Orto Multi-Point server listening on http://localhost:${PORT}`);
  });
}

startServer();
