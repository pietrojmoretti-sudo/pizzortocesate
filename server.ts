import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { createServer as createViteServer } from 'vite';
import { createRestD1Client, type DbClient } from './shared/db-adapter';
import {
  adjustBottegaWarehouseStock,
  authorizeAndLookupOrder,
  completeDemoPayment,
  createOrder,
  createPointStockRequest,
  deleteAdminUser,
  deleteCalendarOverride,
  exportBottegaBatchCsv,
  getAdminNotificationOverview,
  getAdminUsers,
  getAvailableDates,
  getBootstrapPayload,
  getBottegaAdminOverview,
  getBottegaMenuItems,
  getBottegaSettings,
  getCatalogSources,
  getCustomerSessionProfile,
  getCustomersAdmin,
  getLabReport,
  getMenuItems,
  getPublicSettings,
  getSyncLogs,
  getUnifiedListino,
  importBottegaManualFallback,
  initiateOrderPayment,
  isValidLocationId,
  loginCustomer,
  markBottegaOrderPaidInStore,
  markOrderPaid,
  processDropSyncWebhookEvent,
  registerCustomer,
  sanitizeBottegaCatalogForViewer,
  sendLabConsolidatedReport,
  listDropSyncOrdersAdmin,
  submitBottegaBatchToDropSync,
  switchUnderThresholdOrderToPickup,
  syncBottegaFromDropSync,
  syncMenuFromPizzorto,
  toggleMenuItemAdmin,
  transferBottegaWarehouseStock,
  updateBottegaLogisticsStatus,
  updateBottegaProductPricing,
  updateBottegaSettings,
  updateCatalogSource,
  updateLocationMenuItem,
  updateNotificationSettings,
  updateOrdersBatchStatus,
  updateStoreHours,
  updateSyncSources,
  updateUnifiedListinoItem,
  upsertAdminUser,
  upsertCalendarOverride,
  upsertLocalProduct,
  validateActiveAdminSession,
  verifyAdminUser,
  verifyOrderPayment,
} from './shared/domain-service';
import type { DropSyncEnv } from './shared/dropsync-client';
import type { NotificationEnv } from './shared/notification-providers';
import {
  cleanPaymentEnvValue,
  verifyRevolutWebhookSignature,
  verifyStripeWebhookSignature,
  type PaymentEnv,
} from './shared/payment-providers';
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  AppError,
  buildSecurityHeaders,
  checkRateLimitStatus,
  claimWebhookEvent,
  clearRateLimit,
  consumeRateLimit,
  CUSTOMER_COOKIE_NAME,
  CUSTOMER_SESSION_TTL_SECONDS,
  incrementRateLimitCounter,
  isTokenRevoked,
  parseCookieHeader,
  recordSecurityAudit,
  resolveSessionSecret,
  revokeToken,
  serializeSetCookie,
  signAdminSessionToken,
  signCustomerSessionToken,
  verifyAdminSessionToken,
  verifyCustomerSessionToken,
  type RateLimitPolicy,
} from './shared/security';
import type {
  AdminRole,
  AdminSessionUser,
  LocationId,
  OrderStatus,
  PaymentProvider,
  ProductChannel,
  StoreHoursRow,
} from './shared/types';

const PORT = Number(process.env.PORT || 3000);

const ADMIN_VERIFY_IP_POLICY: RateLimitPolicy = {
  scope: 'admin_verify_ip',
  maxAttempts: 5,
  windowSeconds: 900,
  lockSeconds: 900,
};

const CUSTOMER_LOGIN_IP_POLICY: RateLimitPolicy = {
  scope: 'cust_login_ip',
  maxAttempts: 10,
  windowSeconds: 900,
  lockSeconds: 900,
};

const CUSTOMER_LOGIN_ID_POLICY: RateLimitPolicy = {
  scope: 'cust_login_id',
  maxAttempts: 8,
  windowSeconds: 900,
  lockSeconds: 900,
};

const CUSTOMER_REG_IP_POLICY: RateLimitPolicy = {
  scope: 'cust_reg_ip',
  maxAttempts: 8,
  windowSeconds: 900,
  lockSeconds: 900,
};

const ORDER_LOOKUP_IP_POLICY: RateLimitPolicy = {
  scope: 'order_lookup_ip',
  maxAttempts: 15,
  windowSeconds: 300,
  lockSeconds: 300,
};

const PAYMENT_CHECKOUT_IP_POLICY: RateLimitPolicy = {
  scope: 'pay_checkout_ip',
  maxAttempts: 15,
  windowSeconds: 300,
  lockSeconds: 300,
};

const SATISPAY_WEBHOOK_IP_POLICY: RateLimitPolicy = {
  scope: 'satispay_wh_ip',
  maxAttempts: 20,
  windowSeconds: 60,
  lockSeconds: 300,
};

function createLocalSqliteClient(): DbClient {
  const customDbPath = cleanPaymentEnvValue(process.env.LOCAL_SQLITE_PATH);
  const dir = path.resolve(process.cwd(), '.local-preview');
  const dbPath = customDbPath ? path.resolve(customDbPath) : path.join(dir, 'dev.sqlite');
  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');

  for (const migFile of [
    'migrations/0001_init.sql',
    'migrations/0002_fase1_multisede.sql',
    'migrations/0003_fase2_pagamenti_notifiche.sql',
    'migrations/0004_security_hardening.sql',
    'migrations/0005_dropshipping.sql',
    'migrations/0006_unified_listino_sources.sql',
    'migrations/0007_dropsync_connect_v2.sql',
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
    cleanPaymentEnvValue(process.env.USE_LOCAL_SQLITE).toLowerCase() === 'true' ||
    cleanPaymentEnvValue(process.env.DB_MODE).toLowerCase() === 'local'
  ) {
    return true;
  }
  return !(
    cleanPaymentEnvValue(process.env.CLOUDFLARE_ACCOUNT_ID) &&
    cleanPaymentEnvValue(process.env.CLOUDFLARE_API_TOKEN) &&
    cleanPaymentEnvValue(process.env.CLOUDFLARE_D1_DATABASE_ID)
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
    accountId: cleanPaymentEnvValue(process.env.CLOUDFLARE_ACCOUNT_ID),
    databaseId: cleanPaymentEnvValue(process.env.CLOUDFLARE_D1_DATABASE_ID),
    apiToken: cleanPaymentEnvValue(process.env.CLOUDFLARE_API_TOKEN),
  });
}

function isHttpsRequest(req: express.Request): boolean {
  const xfp = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.toLowerCase() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.toLowerCase() : '';
  return (
    req.secure ||
    xfp === 'https' ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

function getRequestHost(req: express.Request): string {
  const xfh =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : '';
  const host = (xfh.split(',')[0] || req.headers.host || req.hostname || '')
    .trim()
    .toLowerCase();
  if (host) return host.replace(/:\d+$/, '');
  const originOrRef =
    (typeof req.headers.origin === 'string' && req.headers.origin) ||
    (typeof req.headers.referer === 'string' && req.headers.referer) ||
    '';
  if (originOrRef) {
    try {
      return new URL(originOrRef).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  return '';
}

function isAiStudioHost(req: express.Request): boolean {
  const host = getRequestHost(req);
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.toLowerCase() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.toLowerCase() : '';
  return (
    host.endsWith('.run.app') ||
    host.endsWith('.web.app') ||
    origin.includes('aistudio.google.com') ||
    origin.includes('googleusercontent.com') ||
    origin.includes('.run.app') ||
    referer.includes('aistudio.google.com') ||
    referer.includes('googleusercontent.com') ||
    referer.includes('.run.app')
  );
}

function isCrossSiteIframeRequest(req: express.Request): boolean {
  const secSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const secDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  return isAiStudioHost(req) || secSite === 'cross-site' || secDest === 'iframe';
}

function getSessionCookieOptions(req: express.Request): {
  secure: boolean;
  sameSite: 'Lax' | 'None';
  partitioned: boolean;
} {
  const isHttps = isHttpsRequest(req);
  const crossSitePreviewIframe = isHttps && isCrossSiteIframeRequest(req);
  return {
    secure: isHttps,
    sameSite: crossSitePreviewIframe ? 'None' : 'Lax',
    partitioned: crossSitePreviewIframe,
  };
}

function getClientIp(req: express.Request): string {
  const cf = typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'] : '';
  if (cf.trim()) return cf.trim().slice(0, 64);
  const xff = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '';
  if (xff.trim()) return xff.split(',')[0].trim().slice(0, 64);
  return (req.ip || req.socket?.remoteAddress || 'unknown').trim().slice(0, 64);
}

function sendErrorResponse(res: express.Response, err: unknown): void {
  if (err instanceof AppError) {
    if (err.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error('[Express Internal Error]', err);
  res.status(500).json({ error: 'Errore interno del server.' });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  const db = createD1FromEnv();
  const useLocalDb = shouldUseLocalSqlite();
  const runtimeEnv = process.env as unknown as PaymentEnv &
    NotificationEnv &
    DropSyncEnv & { SESSION_SECRET?: string; ADMIN_PASSCODE?: string };

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  app.use((req, res, next) => {
    const isHttps = isHttpsRequest(req);
    const aiStudio = isAiStudioHost(req);
    const headers = buildSecurityHeaders(isHttps);

    if (!isProd || aiStudio) {
      // Allow AI Studio preview/dev iframe embedding without weakening Cloudflare Pages prod
      delete headers['X-Frame-Options'];
      headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(
        "frame-ancestors 'none'",
        "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com"
      );
    }

    if (!isProd && !req.path.startsWith('/api')) {
      // Allow Vite dev inline React preamble & dev sockets in local middleware mode
      headers['Content-Security-Policy'] = headers['Content-Security-Policy']
        .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
        .replace("connect-src 'self'", "connect-src 'self' ws: wss:");
    }

    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Webhooks requiring exact raw body bytes MUST precede express.json()
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '200kb' }),
    async (req, res) => {
      try {
        const clientIp = getClientIp(req);
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body.toString('utf8')
          : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
        const sigHeader =
          typeof req.headers['stripe-signature'] === 'string'
            ? req.headers['stripe-signature']
            : null;
        const valid = await verifyStripeWebhookSignature(
          rawBody,
          sigHeader,
          runtimeEnv.STRIPE_WEBHOOK_SECRET
        );
        if (!valid) {
          await recordSecurityAudit(db, 'webhook_invalid_sig', { provider: 'stripe' }, null, clientIp);
          return res.status(400).json({ error: 'Firma webhook Stripe non valida.' });
        }
        let event: {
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
        try {
          event = JSON.parse(rawBody);
        } catch {
          return res.status(400).json({ error: 'Payload webhook JSON non valido.' });
        }
        const obj = event.data?.object;
        if (event.id) {
          const claimed = await claimWebhookEvent(db, 'stripe', event.id, obj?.id || null);
          if (!claimed) {
            return res.json({ received: true, deduplicated: true });
          }
        }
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
        return sendErrorResponse(res, err);
      }
    }
  );

  app.post(
    '/api/webhooks/revolut',
    express.raw({ type: 'application/json', limit: '200kb' }),
    async (req, res) => {
      try {
        const clientIp = getClientIp(req);
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body.toString('utf8')
          : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
        const sigHeader =
          typeof req.headers['revolut-signature'] === 'string'
            ? req.headers['revolut-signature']
            : null;
        const tsHeader =
          typeof req.headers['revolut-request-timestamp'] === 'string'
            ? req.headers['revolut-request-timestamp']
            : null;
        const valid = await verifyRevolutWebhookSignature(
          rawBody,
          sigHeader,
          tsHeader,
          runtimeEnv.REVOLUT_WEBHOOK_SECRET
        );
        if (!valid) {
          await recordSecurityAudit(db, 'webhook_invalid_sig', { provider: 'revolut' }, null, clientIp);
          return res.status(400).json({ error: 'Firma webhook Revolut non valida.' });
        }
        let payload: {
          event?: string;
          order_id?: string;
          merchant_order_ext_ref?: string;
        };
        try {
          payload = JSON.parse(rawBody);
        } catch {
          return res.status(400).json({ error: 'Payload webhook JSON non valido.' });
        }
        const eventKey = `${payload.event || 'unknown'}:${payload.order_id || ''}:${tsHeader || ''}`;
        if (payload.order_id) {
          const claimed = await claimWebhookEvent(db, 'revolut', eventKey, payload.order_id);
          if (!claimed) {
            return res.json({ received: true, deduplicated: true });
          }
        }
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
              auth: { trustedWebhook: true },
            });
          }
        }
        return res.json({ received: true });
      } catch (err) {
        return sendErrorResponse(res, err);
      }
    }
  );

  app.post(
    '/api/webhooks/dropsync',
    express.raw({ type: '*/*', limit: '200kb' }),
    async (req, res) => {
      try {
        const clientIp = getClientIp(req);
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body.toString('utf8')
          : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
        const result = await processDropSyncWebhookEvent(db, runtimeEnv, {
          rawBody,
          signatureHeader:
            typeof req.headers['x-dropsync-signature'] === 'string'
              ? req.headers['x-dropsync-signature']
              : null,
          eventHeader:
            typeof req.headers['x-dropsync-event'] === 'string'
              ? req.headers['x-dropsync-event']
              : null,
          deliveryHeader:
            typeof req.headers['x-dropsync-delivery'] === 'string'
              ? req.headers['x-dropsync-delivery']
              : null,
          clientIp,
        });
        return res.status(result.status).json(result.body);
      } catch (err) {
        return sendErrorResponse(res, err);
      }
    }
  );

  app.use('/api/admin/bottega/import', express.json({ limit: '3mb' }));
  app.use(express.json({ limit: '100kb' }));

  // Sanitize malformed JSON or oversized payload errors immediately
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      const typed = err as { type?: string; status?: number };
      if (typed?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
        return res.status(400).json({ error: 'Payload JSON non valido.' });
      }
      if (typed?.type === 'entity.too.large' || typed?.status === 413) {
        return res.status(413).json({ error: 'Payload troppo grande.' });
      }
      if (err) {
        return sendErrorResponse(res, err);
      }
      next();
    }
  );

  app.post('/api/webhooks/satispay', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      await consumeRateLimit(db, SATISPAY_WEBHOOK_IP_POLICY, clientIp);

      const body = (req.body || {}) as {
        payment_id?: string;
        id?: string;
        order_code?: string;
        external_code?: string;
      };
      const paymentId = (
        (typeof req.query.payment_id === 'string' ? req.query.payment_id : '') ||
        body.payment_id ||
        body.id ||
        ''
      ).trim();

      if (!paymentId || paymentId.length > 128) {
        return res.status(400).json({ error: 'Identificativo pagamento Satispay mancante.' });
      }

      const tx = await db.first<{ order_id: string; status: string }>(
        "SELECT order_id, status FROM payment_transactions WHERE provider = 'satispay' AND provider_session_id = ?",
        [paymentId]
      );
      if (!tx) {
        return res.status(400).json({ error: 'Transazione Satispay non riconosciuta.' });
      }

      const ord = await db.first<{ order_code: string; payment_status: string }>(
        'SELECT order_code, payment_status FROM orders WHERE id = ?',
        [tx.order_id]
      );
      if (!ord) {
        return res.status(400).json({ error: 'Ordine associato non trovato.' });
      }

      const requestedCode = (
        (typeof req.query.order_code === 'string' ? req.query.order_code : '') ||
        body.order_code ||
        body.external_code ||
        ''
      )
        .trim()
        .toUpperCase();

      if (requestedCode && requestedCode !== ord.order_code.toUpperCase()) {
        return res.status(400).json({ error: 'Codice ordine non corrispondente alla transazione.' });
      }

      if (
        ord.payment_status === 'paid' ||
        tx.status === 'paid' ||
        tx.status === 'expired' ||
        tx.status === 'failed' ||
        tx.status === 'refunded'
      ) {
        return res.json({ received: true, ignored: true });
      }

      await verifyOrderPayment(db, runtimeEnv, runtimeEnv, {
        order_code: ord.order_code,
        provider: 'satispay',
        session_id: paymentId,
        auth: { trustedWebhook: true },
      });
      return res.json({ received: true });
    } catch (err) {
      return sendErrorResponse(res, err);
    }
  });

  const resolveAdminSession = async (
    req: express.Request
  ): Promise<{ actor: AdminSessionUser; jti: string; exp: number } | null> => {
    const cookies = parseCookieHeader(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
    );
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const token = cookies[ADMIN_COOKIE_NAME] || bearer;
    if (!token) return null;

    const secret = await resolveSessionSecret(db, runtimeEnv);
    const claims = await verifyAdminSessionToken(secret, token);
    if (!claims) return null;
    if (await isTokenRevoked(db, claims.jti)) return null;

    const actor = await validateActiveAdminSession(db, claims);
    if (!actor) return null;
    return { actor, jti: claims.jti, exp: claims.exp };
  };

  const resolveCustomerSession = async (
    req: express.Request
  ): Promise<{ customerId: string; jti: string; exp: number } | null> => {
    const cookies = parseCookieHeader(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
    );
    const token = cookies[CUSTOMER_COOKIE_NAME];
    if (!token) return null;

    const secret = await resolveSessionSecret(db, runtimeEnv);
    const claims = await verifyCustomerSessionToken(secret, token);
    if (!claims) return null;
    if (await isTokenRevoked(db, claims.jti)) return null;

    return { customerId: claims.sub, jti: claims.jti, exp: claims.exp };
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
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/availability', async (req, res) => {
    try {
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
      res.json(await getAvailableDates(db, locId, 21));
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/menu', async (req, res) => {
    try {
      const includeInactive = req.query.includeInactive !== 'false';
      const locParam = typeof req.query.location === 'string' ? req.query.location : null;
      const locId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      const chParam = typeof req.query.channel === 'string' ? req.query.channel : null;
      const channelFilter: ProductChannel | 'all' =
        chParam === 'bottega_dropship' || chParam === 'all' ? chParam : 'point_forno';
      res.json({ items: await getMenuItems(db, includeInactive, locId, channelFilter) });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/bottega/menu', async (_req, res) => {
    try {
      const [items, settings] = await Promise.all([
        getBottegaMenuItems(db, { publicOnly: true }),
        getBottegaSettings(db, runtimeEnv),
      ]);
      res.json({ items, settings });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/orders', async (req, res) => {
    try {
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const order = await createOrder(db, req.body, runtimeEnv, {
        authenticatedCustomerId: custSession?.customerId ?? null,
        sessionSecret,
      });
      res.status(201).json({ order });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/orders/lookup', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      await consumeRateLimit(db, ORDER_LOOKUP_IP_POLICY, clientIp);
      const code = String(req.query.code || '');
      if (!code.trim()) return res.status(400).json({ error: 'Inserisci il codice ordine.' });
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const orderToken =
        (typeof req.query.token === 'string' ? req.query.token : '') ||
        (typeof req.headers['x-order-token'] === 'string' ? req.headers['x-order-token'] : '') ||
        null;
      const verify = typeof req.query.verify === 'string' ? req.query.verify : null;

      const order = await authorizeAndLookupOrder(db, code, {
        order_token: orderToken,
        verify,
        authenticatedCustomerId: custSession?.customerId ?? null,
        sessionSecret,
      });
      if (!order) return res.status(404).json({ error: 'Ordine non trovato.' });
      res.json({ order });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/payments/checkout', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      await consumeRateLimit(db, PAYMENT_CHECKOUT_IP_POLICY, clientIp);
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const reqOrigin = `${isHttpsRequest(req) ? 'https' : req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
      const origin = (cleanPaymentEnvValue(runtimeEnv.APP_URL) || reqOrigin).replace(/\/+$/, '');
      const result = await initiateOrderPayment(db, runtimeEnv, {
        order_code: req.body?.order_code,
        provider: req.body?.provider,
        origin,
        auth: {
          order_token:
            req.body?.order_token ||
            (typeof req.headers['x-order-token'] === 'string' ? req.headers['x-order-token'] : null),
          verify: req.body?.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      res.json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/payments/verify', async (req, res) => {
    try {
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const result = await verifyOrderPayment(db, runtimeEnv, runtimeEnv, {
        order_code: req.body?.order_code,
        provider: req.body?.provider,
        session_id: req.body?.session_id,
        auth: {
          order_token:
            req.body?.order_token ||
            (typeof req.headers['x-order-token'] === 'string' ? req.headers['x-order-token'] : null),
          verify: req.body?.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      res.json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/payments/switch-to-pickup', async (req, res) => {
    try {
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const order = await switchUnderThresholdOrderToPickup(
        db,
        runtimeEnv,
        String(req.body?.order_code || ''),
        {
          order_token:
            req.body?.order_token ||
            (typeof req.headers['x-order-token'] === 'string' ? req.headers['x-order-token'] : null),
          verify: req.body?.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        }
      );
      res.json({ order });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/payments/demo-complete', async (req, res) => {
    try {
      const custSession = await resolveCustomerSession(req);
      const sessionSecret = await resolveSessionSecret(db, runtimeEnv);
      const order = await completeDemoPayment(db, runtimeEnv, runtimeEnv, {
        order_code: req.body?.order_code,
        session_id: req.body?.session_id,
        auth: {
          order_token:
            req.body?.order_token ||
            (typeof req.headers['x-order-token'] === 'string' ? req.headers['x-order-token'] : null),
          verify: req.body?.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      res.json({ order });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  // Customer Auth Routes
  app.post('/api/customers/register', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      await consumeRateLimit(db, CUSTOMER_REG_IP_POLICY, clientIp);
      const result = await registerCustomer(db, req.body);
      const secret = await resolveSessionSecret(db, runtimeEnv);
      const { token } = await signCustomerSessionToken(secret, result.customer.id);
      const cookieOpts = getSessionCookieOptions(req);
      const cookie = serializeSetCookie({
        name: CUSTOMER_COOKIE_NAME,
        value: token,
        path: '/api',
        maxAgeSeconds: CUSTOMER_SESSION_TTL_SECONDS,
        secure: cookieOpts.secure,
        sameSite: cookieOpts.sameSite,
        partitioned: cookieOpts.partitioned,
      });
      res.setHeader('Set-Cookie', cookie);
      res.status(201).json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/customers/login', async (req, res) => {
    const clientIp = getClientIp(req);
    const identifier = String(req.body?.identifier || '').trim().toLowerCase();
    try {
      const ipStatus = await checkRateLimitStatus(db, CUSTOMER_LOGIN_IP_POLICY, clientIp);
      if (!ipStatus.allowed) {
        throw new AppError(
          `Troppi tentativi di accesso. Riprova tra ${ipStatus.retryAfterSeconds} secondi.`,
          429,
          ipStatus.retryAfterSeconds
        );
      }
      const idStatus = identifier
        ? await checkRateLimitStatus(db, CUSTOMER_LOGIN_ID_POLICY, identifier)
        : { allowed: true, retryAfterSeconds: 0 };
      if (!idStatus.allowed) {
        throw new AppError(
          `Troppi tentativi di accesso per questo account. Riprova tra ${idStatus.retryAfterSeconds} secondi.`,
          429,
          idStatus.retryAfterSeconds
        );
      }

      const secret = await resolveSessionSecret(db, runtimeEnv);
      const result = await loginCustomer(db, {
        identifier: String(req.body?.identifier || ''),
        password: String(req.body?.password || ''),
        sessionSecret: secret,
      });

      await clearRateLimit(db, CUSTOMER_LOGIN_IP_POLICY.scope, clientIp);
      if (identifier) {
        await clearRateLimit(db, CUSTOMER_LOGIN_ID_POLICY.scope, identifier);
      }
      const { token } = await signCustomerSessionToken(secret, result.customer.id);
      const cookieOpts = getSessionCookieOptions(req);
      const cookie = serializeSetCookie({
        name: CUSTOMER_COOKIE_NAME,
        value: token,
        path: '/api',
        maxAgeSeconds: CUSTOMER_SESSION_TTL_SECONDS,
        secure: cookieOpts.secure,
        sameSite: cookieOpts.sameSite,
        partitioned: cookieOpts.partitioned,
      });
      res.setHeader('Set-Cookie', cookie);
      res.json(result);
    } catch (err) {
      if (!(err instanceof AppError && err.status === 429)) {
        await incrementRateLimitCounter(db, CUSTOMER_LOGIN_IP_POLICY, clientIp);
        if (identifier) {
          await incrementRateLimitCounter(db, CUSTOMER_LOGIN_ID_POLICY, identifier);
        }
        await recordSecurityAudit(
          db,
          'customer_login_failed',
          { identifier_len: identifier.length },
          null,
          clientIp
        );
      }
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/customers/me', async (req, res) => {
    try {
      const session = await resolveCustomerSession(req);
      if (!session) {
        return res.json({ authenticated: false, customer: null, orders: [] });
      }
      const secret = await resolveSessionSecret(db, runtimeEnv);
      const profile = await getCustomerSessionProfile(db, session.customerId, secret);
      if (!profile) {
        const cookieOpts = getSessionCookieOptions(req);
        res.setHeader(
          'Set-Cookie',
          serializeSetCookie({
            name: CUSTOMER_COOKIE_NAME,
            value: '',
            path: '/api',
            maxAgeSeconds: 0,
            secure: cookieOpts.secure,
            sameSite: cookieOpts.sameSite,
            partitioned: cookieOpts.partitioned,
          })
        );
        return res.json({ authenticated: false, customer: null, orders: [] });
      }
      return res.json({ authenticated: true, ...profile });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/customers/logout', async (req, res) => {
    try {
      const session = await resolveCustomerSession(req);
      if (session) {
        await revokeToken(db, session.jti, session.exp);
      }
      const cookieOpts = getSessionCookieOptions(req);
      res.setHeader(
        'Set-Cookie',
        serializeSetCookie({
          name: CUSTOMER_COOKIE_NAME,
          value: '',
          path: '/api',
          maxAgeSeconds: 0,
          secure: cookieOpts.secure,
          sameSite: cookieOpts.sameSite,
          partitioned: cookieOpts.partitioned,
        })
      );
      res.json({ ok: true });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  // Admin Auth Routes
  app.post('/api/admin/verify', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      const rate = await checkRateLimitStatus(db, ADMIN_VERIFY_IP_POLICY, clientIp);
      if (!rate.allowed) {
        await recordSecurityAudit(
          db,
          'admin_login_blocked',
          { retry_after: rate.retryAfterSeconds },
          null,
          clientIp
        );
        throw new AppError(
          `Troppi tentativi PIN errati. Riprova tra ${rate.retryAfterSeconds} secondi.`,
          429,
          rate.retryAfterSeconds
        );
      }

      const pin = String(req.body?.pin || '');
      const user = await verifyAdminUser(
        db,
        pin,
        cleanPaymentEnvValue(runtimeEnv.ADMIN_PASSCODE)
      );
      if (!user) {
        const counter = await incrementRateLimitCounter(db, ADMIN_VERIFY_IP_POLICY, clientIp);
        await recordSecurityAudit(
          db,
          'admin_login_failed',
          { attempts: counter.attempts, locked: counter.locked },
          null,
          clientIp
        );
        return res.status(401).json({ error: 'PIN non valido.' });
      }

      await clearRateLimit(db, ADMIN_VERIFY_IP_POLICY.scope, clientIp);
      const secret = await resolveSessionSecret(db, runtimeEnv);
      const sessionUser: AdminSessionUser = {
        id: user.id,
        name: user.name,
        role: user.role,
        location_id: user.location_id,
      };
      const { token } = await signAdminSessionToken(secret, sessionUser, user.token_version);
      await recordSecurityAudit(
        db,
        'admin_login_success',
        { role: user.role, location_id: user.location_id },
        user.id,
        clientIp
      );

      const cookieOpts = getSessionCookieOptions(req);
      res.setHeader(
        'Set-Cookie',
        serializeSetCookie({
          name: ADMIN_COOKIE_NAME,
          value: token,
          path: '/api/admin',
          maxAgeSeconds: ADMIN_SESSION_TTL_SECONDS,
          secure: cookieOpts.secure,
          sameSite: cookieOpts.sameSite,
          partitioned: cookieOpts.partitioned,
        })
      );
      const allowPreviewToken = !isProd || isCrossSiteIframeRequest(req);
      res.json({
        authenticated: true,
        user: sessionUser,
        ...(allowPreviewToken ? { preview_token: token } : {}),
      });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/session', async (req, res) => {
    try {
      const session = await resolveAdminSession(req);
      if (!session) {
        return res.json({ authenticated: false, user: null });
      }
      return res.json({ authenticated: true, user: session.actor });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/logout', async (req, res) => {
    try {
      const clientIp = getClientIp(req);
      const session = await resolveAdminSession(req);
      if (session) {
        await revokeToken(db, session.jti, session.exp);
        await recordSecurityAudit(db, 'admin_logout', {}, session.actor.id, clientIp);
      }
      const cookieOpts = getSessionCookieOptions(req);
      res.setHeader(
        'Set-Cookie',
        serializeSetCookie({
          name: ADMIN_COOKIE_NAME,
          value: '',
          path: '/api/admin',
          maxAgeSeconds: 0,
          secure: cookieOpts.secure,
          sameSite: cookieOpts.sameSite,
          partitioned: cookieOpts.partitioned,
        })
      );
      res.json({ ok: true });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.use('/api/admin', async (req, res, next) => {
    try {
      const session = await resolveAdminSession(req);
      if (!session) {
        return res.status(401).json({ error: 'Accesso Admin richiesto.' });
      }
      (req as express.Request & { adminActor?: AdminSessionUser }).adminActor = session.actor;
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
      sendErrorResponse(res, err);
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
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/notifications/config', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json(await getAdminNotificationOverview(db, actor, runtimeEnv, runtimeEnv));
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/notifications/settings', async (req, res) => {
    try {
      const actor = getActor(req);
      const saved = await updateNotificationSettings(db, actor, req.body);
      const overview = await getAdminNotificationOverview(db, actor, runtimeEnv, runtimeEnv);
      res.json({ ...saved, ...overview });
    } catch (err) {
      sendErrorResponse(res, err);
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
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/sync', async (req, res) => {
    try {
      const actor = getActor(req);
      if (actor.role !== 'super_admin') {
        return res.status(403).json({
          error: 'Permesso negato: la sincronizzazione catalogo è riservata al Super Admin.',
        });
      }
      const targetRaw = String(req.body?.target || 'forno');
      const target: 'forno' | 'dropsync' | 'all' =
        targetRaw === 'all' || targetRaw === 'dropsync' ? targetRaw : 'forno';

      const syncLog =
        target === 'forno' || target === 'all' ? await syncMenuFromPizzorto(db, 'manual') : undefined;
      const bottegaSyncLog =
        target === 'dropsync' || target === 'all'
          ? await syncBottegaFromDropSync(db, runtimeEnv, {
              triggerType: 'manual',
              fullReconcile: Boolean(req.body?.full_reconcile),
            })
          : undefined;

      const [menu, logs, bottegaLogs, sources, settings] = await Promise.all([
        getMenuItems(db, true, null),
        getSyncLogs(db, 15),
        db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15'),
        getCatalogSources(db, actor),
        getPublicSettings(db, runtimeEnv, runtimeEnv),
      ]);
      res.json({
        sync_log: syncLog,
        bottega_sync_log: bottegaSyncLog,
        menu,
        logs,
        bottega_logs: bottegaLogs,
        sources,
        settings,
      });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/sync/logs', async (req, res) => {
    try {
      const actor = getActor(req);
      if (actor.role !== 'super_admin' && actor.role !== 'manager') {
        return res.status(403).json({ error: 'Permesso negato.' });
      }
      const [logs, bottegaLogs] = await Promise.all([
        getSyncLogs(db, 15),
        db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15'),
      ]);
      res.json({ logs, bottega_logs: bottegaLogs });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/sync/sources', async (req, res) => {
    try {
      const actor = getActor(req);
      const result = await updateSyncSources(db, req.body, actor);
      const [menu, logs, sources] = await Promise.all([
        getMenuItems(db, true, null),
        getSyncLogs(db, 15),
        getCatalogSources(db, actor),
      ]);
      res.json({ ...result, menu, logs, sources });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/catalog/sources', async (req, res) => {
    try {
      const actor = getActor(req);
      const sources = await getCatalogSources(db, actor);
      const bottegaLogs = await db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15');
      res.json({ sources, bottega_logs: bottegaLogs });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/catalog/sources', async (req, res) => {
    try {
      const actor = getActor(req);
      const source = await updateCatalogSource(db, actor, req.body);
      const [sources, settings, menu] = await Promise.all([
        getCatalogSources(db, actor),
        getPublicSettings(db, runtimeEnv, runtimeEnv),
        getMenuItems(db, true, null),
      ]);
      res.json({ source, sources, settings, menu });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/listino', async (req, res) => {
    try {
      const actor = getActor(req);
      const items = await getUnifiedListino(db, actor);
      res.json({ items });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/listino/item', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await updateUnifiedListinoItem(db, actor, req.body);
      res.json({ item });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/menu/location-config', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await updateLocationMenuItem(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/menu/local', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await upsertLocalProduct(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/menu/toggle', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await toggleMenuItemAdmin(db, req.body, actor);
      res.json({ item });
    } catch (err) {
      sendErrorResponse(res, err);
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
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/calendar-override', async (req, res) => {
    try {
      const actor = getActor(req);
      const overrides = await upsertCalendarOverride(db, req.body, actor);
      res.json({ overrides });
    } catch (err) {
      sendErrorResponse(res, err);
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
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/customers', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json({ customers: await getCustomersAdmin(db, actor) });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      res.json({ users: await getAdminUsers(db, actor) });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      const body = req.body as {
        id?: string;
        name: string;
        pin?: string;
        role: AdminRole;
        location_id?: LocationId | null;
        is_active?: boolean;
      };
      res.json({ users: await upsertAdminUser(db, actor, body) });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.delete('/api/admin/users', async (req, res) => {
    try {
      const actor = getActor(req);
      const id = String(req.query.id || '');
      if (!id) return res.status(400).json({ error: 'ID utenza mancante.' });
      res.json({ users: await deleteAdminUser(db, actor, id) });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  // Fase 3: Bottega Tipica & DropSync Engine Admin Routes
  app.get('/api/admin/bottega/overview', async (req, res) => {
    try {
      const actor = getActor(req);
      const batchWeek = typeof req.query.batch_week === 'string' ? req.query.batch_week : undefined;
      const locQuery = typeof req.query.location === 'string' ? req.query.location : null;
      const locationId: LocationId | 'all' | undefined =
        locQuery === 'all' ? 'all' : isValidLocationId(locQuery) ? locQuery : undefined;
      const canLoadFornoCatalog = actor.role === 'super_admin' || actor.role === 'manager';
      const [overview, rawCatalog, fornoCatalog, settings] = await Promise.all([
        getBottegaAdminOverview(db, actor, { batchWeek, locationId }),
        actor.role === 'staff' ? Promise.resolve([]) : getBottegaMenuItems(db, { publicOnly: false }),
        canLoadFornoCatalog ? getMenuItems(db, false, null, 'point_forno') : Promise.resolve([]),
        getBottegaSettings(db, runtimeEnv),
      ]);
      const catalog = sanitizeBottegaCatalogForViewer(rawCatalog, actor);
      res.json({ overview, catalog, forno_catalog: fornoCatalog, settings });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/sync', async (req, res) => {
    try {
      const actor = getActor(req);
      if (actor.role !== 'super_admin') {
        return res.status(403).json({
          error: 'Permesso negato: sync DropSync riservato esclusivamente al Super Admin.',
        });
      }
      const syncLog = await syncBottegaFromDropSync(db, runtimeEnv, {
        triggerType: 'manual',
        fullReconcile: Boolean(req.body?.full_reconcile),
      });
      const [overview, catalog, settings] = await Promise.all([
        getBottegaAdminOverview(db, actor),
        getBottegaMenuItems(db, { publicOnly: false }),
        getBottegaSettings(db, runtimeEnv),
      ]);
      res.json({ sync_log: syncLog, overview, catalog, settings });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/import', async (req, res) => {
    try {
      const actor = getActor(req);
      const syncLog = await importBottegaManualFallback(db, actor, req.body);
      const [overview, catalog, settings] = await Promise.all([
        getBottegaAdminOverview(db, actor),
        getBottegaMenuItems(db, { publicOnly: false }),
        getBottegaSettings(db, runtimeEnv),
      ]);
      res.json({ sync_log: syncLog, overview, catalog, settings });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/bottega/pricing', async (req, res) => {
    try {
      const actor = getActor(req);
      const item = await updateBottegaProductPricing(db, actor, req.body);
      res.json({ item });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.put('/api/admin/bottega/settings', async (req, res) => {
    try {
      const actor = getActor(req);
      const settings = await updateBottegaSettings(db, actor, req.body);
      res.json({ settings });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/point-requests', async (req, res) => {
    try {
      const actor = getActor(req);
      const result = await createPointStockRequest(db, actor, req.body);
      res.status(201).json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/logistics', async (req, res) => {
    try {
      const actor = getActor(req);
      const result = await updateBottegaLogisticsStatus(db, actor, runtimeEnv, req.body);
      res.json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/mark-paid', async (req, res) => {
    try {
      const actor = getActor(req);
      const result = await markBottegaOrderPaidInStore(db, actor, runtimeEnv, req.body || {});
      res.json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/stock/adjust', async (req, res) => {
    try {
      const actor = getActor(req);
      await adjustBottegaWarehouseStock(db, actor, req.body);
      res.json({ ok: true });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/stock/transfer', async (req, res) => {
    try {
      const actor = getActor(req);
      await transferBottegaWarehouseStock(db, actor, req.body);
      res.json({ ok: true });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/bottega/batch/csv', async (req, res) => {
    try {
      const actor = getActor(req);
      const batchWeek = typeof req.query.batch_week === 'string' ? req.query.batch_week : '';
      const exported = await exportBottegaBatchCsv(db, actor, batchWeek);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(exported.csv);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.post('/api/admin/bottega/dropsync-order', async (req, res) => {
    try {
      const actor = getActor(req);
      const batchWeek = typeof req.body?.batch_week === 'string' ? req.body.batch_week : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
      const result = await submitBottegaBatchToDropSync(db, actor, runtimeEnv, batchWeek, { notes });
      res.status(201).json(result);
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.get('/api/admin/bottega/dropsync-orders', async (req, res) => {
    try {
      const actor = getActor(req);
      const orders = await listDropSyncOrdersAdmin(actor, runtimeEnv);
      res.json({ orders });
    } catch (err) {
      sendErrorResponse(res, err);
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint non trovato.' });
  });

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: ['.run.app', '.web.app', 'localhost', '127.0.0.1'],
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pizz'Orto Multi-Point server listening on http://localhost:${PORT}`);
  });
}

startServer();
