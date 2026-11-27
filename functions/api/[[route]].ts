import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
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
} from '../../shared/domain-service';
import type { DropSyncEnv } from '../../shared/dropsync-client';
import type { NotificationEnv } from '../../shared/notification-providers';
import {
  cleanPaymentEnvValue,
  verifyRevolutWebhookSignature,
  verifyStripeWebhookSignature,
  type PaymentEnv,
} from '../../shared/payment-providers';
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
} from '../../shared/security';
import type {
  AdminRole,
  AdminSessionUser,
  LocationId,
  OrderStatus,
  PaymentProvider,
  ProductChannel,
  StoreHoursRow,
} from '../../shared/types';

interface Env extends PaymentEnv, NotificationEnv, DropSyncEnv {
  DB: CloudflareD1Binding;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
}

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

function isHttpsRequest(request: Request, url: URL): boolean {
  return (
    url.protocol === 'https:' ||
    (request.headers.get('x-forwarded-proto') || '').toLowerCase() === 'https'
  );
}

function getClientIp(request: Request): string {
  const cf = request.headers.get('cf-connecting-ip');
  if (cf && cf.trim()) return cf.trim().slice(0, 64);
  const xff = request.headers.get('x-forwarded-for');
  if (xff && xff.trim()) return xff.split(',')[0].trim().slice(0, 64);
  return 'unknown';
}

function jsonResponse(
  data: unknown,
  status = 200,
  opts?: { isHttps?: boolean; extraHeaders?: Record<string, string>; cookies?: string[] }
): Response {
  const headers = new Headers({
    ...buildSecurityHeaders(Boolean(opts?.isHttps)),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(opts?.extraHeaders || {}),
  });
  for (const cookie of opts?.cookies || []) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function errorResponse(
  message: string,
  status = 400,
  opts?: { isHttps?: boolean; extraHeaders?: Record<string, string> }
): Response {
  return jsonResponse({ error: message }, status, opts);
}

async function parseJsonBody<T>(request: Request, allowEmpty = false, maxBytes = 100_000): Promise<T> {
  const raw = await request.text();
  if (raw.length > maxBytes) {
    throw new AppError('Payload troppo grande.', 413);
  }
  if (!raw.trim()) {
    if (allowEmpty) return {} as T;
    throw new AppError('Payload JSON non valido.', 400);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new AppError('Payload JSON non valido.', 400);
  }
}

async function resolveAdminSession(
  request: Request,
  env: Env,
  db: ReturnType<typeof createWorkerD1Client>
): Promise<{ actor: AdminSessionUser; jti: string; exp: number } | null> {
  const cookies = parseCookieHeader(request.headers.get('cookie'));
  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const token = cookies[ADMIN_COOKIE_NAME] || bearer;
  if (!token) return null;

  const secret = await resolveSessionSecret(db, env);
  const claims = await verifyAdminSessionToken(secret, token);
  if (!claims) return null;
  if (await isTokenRevoked(db, claims.jti)) return null;

  const actor = await validateActiveAdminSession(db, claims);
  if (!actor) return null;
  return { actor, jti: claims.jti, exp: claims.exp };
}

async function resolveCustomerSession(
  request: Request,
  env: Env,
  db: ReturnType<typeof createWorkerD1Client>
): Promise<{ customerId: string; jti: string; exp: number } | null> {
  const cookies = parseCookieHeader(request.headers.get('cookie'));
  const token = cookies[CUSTOMER_COOKIE_NAME];
  if (!token) return null;

  const secret = await resolveSessionSecret(db, env);
  const claims = await verifyCustomerSessionToken(secret, token);
  if (!claims) return null;
  if (await isTokenRevoked(db, claims.jti)) return null;

  return { customerId: claims.sub, jti: claims.jti, exp: claims.exp };
}

export const onRequest = async (context: {
  request: Request;
  env: Env;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const method = request.method.toUpperCase();
  const isHttps = isHttpsRequest(request, url);
  const clientIp = getClientIp(request);

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: buildSecurityHeaders(isHttps),
    });
  }

  try {
    const db = createWorkerD1Client(env.DB);

    // Public routes
    if (path === '/health' && method === 'GET') {
      return jsonResponse({ ok: true, runtime: 'cloudflare-pages-d1-multisede' }, 200, { isHttps });
    }

    if (path === '/bootstrap' && method === 'GET') {
      const locParam = url.searchParams.get('location');
      const activeLocationId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      return jsonResponse(await getBootstrapPayload(db, activeLocationId, env), 200, { isHttps });
    }

    if (path === '/availability' && method === 'GET') {
      const locParam = url.searchParams.get('location');
      const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
      const availability = await getAvailableDates(db, locId, 21);
      return jsonResponse(availability, 200, { isHttps });
    }

    if (path === '/menu' && method === 'GET') {
      const includeInactive = url.searchParams.get('includeInactive') !== 'false';
      const locParam = url.searchParams.get('location');
      const locId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      const chParam = url.searchParams.get('channel');
      const channelFilter: ProductChannel | 'all' =
        chParam === 'bottega_dropship' || chParam === 'all' ? chParam : 'point_forno';
      const menu = await getMenuItems(db, includeInactive, locId, channelFilter);
      return jsonResponse({ items: menu }, 200, { isHttps });
    }

    if (path === '/bottega/menu' && method === 'GET') {
      const [items, settings] = await Promise.all([
        getBottegaMenuItems(db, { publicOnly: true }),
        getBottegaSettings(db, env),
      ]);
      return jsonResponse({ items, settings }, 200, { isHttps });
    }

    if (path === '/orders' && method === 'POST') {
      const body = await parseJsonBody<Parameters<typeof createOrder>[1]>(request);
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const order = await createOrder(db, body, env, {
        authenticatedCustomerId: custSession?.customerId ?? null,
        sessionSecret,
      });
      return jsonResponse({ order }, 201, { isHttps });
    }

    if (path === '/orders/lookup' && method === 'GET') {
      await consumeRateLimit(db, ORDER_LOOKUP_IP_POLICY, clientIp);
      const code = url.searchParams.get('code') || '';
      if (!code.trim()) return errorResponse('Inserisci il codice ordine.', 400, { isHttps });
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const orderToken =
        url.searchParams.get('token') || request.headers.get('x-order-token') || null;
      const verify = url.searchParams.get('verify') || null;
      const order = await authorizeAndLookupOrder(db, code, {
        order_token: orderToken,
        verify,
        authenticatedCustomerId: custSession?.customerId ?? null,
        sessionSecret,
      });
      if (!order) return errorResponse('Ordine non trovato.', 404, { isHttps });
      return jsonResponse({ order }, 200, { isHttps });
    }

    // Online Payments routes
    if (path === '/payments/checkout' && method === 'POST') {
      await consumeRateLimit(db, PAYMENT_CHECKOUT_IP_POLICY, clientIp);
      const body = await parseJsonBody<{
        order_code: string;
        provider: PaymentProvider;
        order_token?: string;
        verify?: string;
      }>(request);
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const origin = (cleanPaymentEnvValue(env.APP_URL) || url.origin).replace(/\/+$/, '');
      const result = await initiateOrderPayment(db, env, {
        order_code: body.order_code,
        provider: body.provider,
        origin,
        auth: {
          order_token: body.order_token || request.headers.get('x-order-token') || null,
          verify: body.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      return jsonResponse(result, 200, { isHttps });
    }

    if (path === '/payments/verify' && method === 'POST') {
      const body = await parseJsonBody<{
        order_code: string;
        provider?: PaymentProvider;
        session_id?: string;
        order_token?: string;
        verify?: string;
      }>(request);
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const result = await verifyOrderPayment(db, env, env, {
        order_code: body.order_code,
        provider: body.provider,
        session_id: body.session_id,
        auth: {
          order_token: body.order_token || request.headers.get('x-order-token') || null,
          verify: body.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      return jsonResponse(result, 200, { isHttps });
    }

    if (path === '/payments/switch-to-pickup' && method === 'POST') {
      const body = await parseJsonBody<{
        order_code: string;
        order_token?: string;
        verify?: string;
      }>(request);
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const order = await switchUnderThresholdOrderToPickup(
        db,
        env,
        body.order_code,
        {
          order_token: body.order_token || request.headers.get('x-order-token') || null,
          verify: body.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        }
      );
      return jsonResponse({ order }, 200, { isHttps });
    }

    if (path === '/payments/demo-complete' && method === 'POST') {
      const body = await parseJsonBody<{
        order_code: string;
        session_id: string;
        order_token?: string;
        verify?: string;
      }>(request);
      const custSession = await resolveCustomerSession(request, env, db);
      const sessionSecret = await resolveSessionSecret(db, env);
      const order = await completeDemoPayment(db, env, env, {
        order_code: body.order_code,
        session_id: body.session_id,
        auth: {
          order_token: body.order_token || request.headers.get('x-order-token') || null,
          verify: body.verify || null,
          authenticatedCustomerId: custSession?.customerId ?? null,
          sessionSecret,
        },
      });
      return jsonResponse({ order }, 200, { isHttps });
    }

    // Payment Webhooks (signature/API verified + persistent anti-replay)
    if (path === '/webhooks/stripe' && method === 'POST') {
      const rawBody = await request.text();
      if (rawBody.length > 200_000) {
        return errorResponse('Payload webhook troppo grande.', 413, { isHttps });
      }
      const valid = await verifyStripeWebhookSignature(
        rawBody,
        request.headers.get('stripe-signature'),
        env.STRIPE_WEBHOOK_SECRET
      );
      if (!valid) {
        await recordSecurityAudit(db, 'webhook_invalid_sig', { provider: 'stripe' }, null, clientIp);
        return errorResponse('Firma webhook Stripe non valida.', 400, { isHttps });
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
        return errorResponse('Payload webhook JSON non valido.', 400, { isHttps });
      }
      const obj = event.data?.object;
      if (event.id) {
        const claimed = await claimWebhookEvent(db, 'stripe', event.id, obj?.id || null);
        if (!claimed) {
          return jsonResponse({ received: true, deduplicated: true }, 200, { isHttps });
        }
      }
      if (
        (event.type === 'checkout.session.completed' ||
          event.type === 'checkout.session.async_payment_succeeded') &&
        obj?.id &&
        obj.payment_status === 'paid'
      ) {
        await markOrderPaid(db, env, {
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
      return jsonResponse({ received: true }, 200, { isHttps });
    }

    if (path === '/webhooks/revolut' && method === 'POST') {
      const rawBody = await request.text();
      if (rawBody.length > 200_000) {
        return errorResponse('Payload webhook troppo grande.', 413, { isHttps });
      }
      const tsHeader = request.headers.get('revolut-request-timestamp');
      const valid = await verifyRevolutWebhookSignature(
        rawBody,
        request.headers.get('revolut-signature'),
        tsHeader,
        env.REVOLUT_WEBHOOK_SECRET
      );
      if (!valid) {
        await recordSecurityAudit(db, 'webhook_invalid_sig', { provider: 'revolut' }, null, clientIp);
        return errorResponse('Firma webhook Revolut non valida.', 400, { isHttps });
      }
      let payload: {
        event?: string;
        order_id?: string;
        merchant_order_ext_ref?: string;
      };
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return errorResponse('Payload webhook JSON non valido.', 400, { isHttps });
      }
      const eventKey = `${payload.event || 'unknown'}:${payload.order_id || ''}:${tsHeader || ''}`;
      if (payload.order_id) {
        const claimed = await claimWebhookEvent(db, 'revolut', eventKey, payload.order_id);
        if (!claimed) {
          return jsonResponse({ received: true, deduplicated: true }, 200, { isHttps });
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
          await verifyOrderPayment(db, env, env, {
            order_code: orderCode,
            provider: 'revolut',
            session_id: payload.order_id,
            auth: { trustedWebhook: true },
          });
        }
      }
      return jsonResponse({ received: true }, 200, { isHttps });
    }

    if (path === '/webhooks/satispay' && method === 'POST') {
      await consumeRateLimit(db, SATISPAY_WEBHOOK_IP_POLICY, clientIp);
      const parsedBody = await parseJsonBody<{
        payment_id?: string;
        id?: string;
        order_code?: string;
        external_code?: string;
      }>(request, true);
      const paymentId = (
        url.searchParams.get('payment_id') ||
        parsedBody.payment_id ||
        parsedBody.id ||
        ''
      ).trim();
      if (!paymentId || paymentId.length > 128) {
        return errorResponse('Identificativo pagamento Satispay mancante.', 400, { isHttps });
      }

      const tx = await db.first<{ order_id: string; status: string }>(
        "SELECT order_id, status FROM payment_transactions WHERE provider = 'satispay' AND provider_session_id = ?",
        [paymentId]
      );
      if (!tx) {
        return errorResponse('Transazione Satispay non riconosciuta.', 400, { isHttps });
      }

      const ord = await db.first<{ order_code: string; payment_status: string }>(
        'SELECT order_code, payment_status FROM orders WHERE id = ?',
        [tx.order_id]
      );
      if (!ord) {
        return errorResponse('Ordine associato non trovato.', 400, { isHttps });
      }

      const requestedCode = (
        url.searchParams.get('order_code') ||
        parsedBody.order_code ||
        parsedBody.external_code ||
        ''
      )
        .trim()
        .toUpperCase();
      if (requestedCode && requestedCode !== ord.order_code.toUpperCase()) {
        return errorResponse('Codice ordine non corrispondente alla transazione.', 400, { isHttps });
      }

      if (
        ord.payment_status === 'paid' ||
        tx.status === 'paid' ||
        tx.status === 'expired' ||
        tx.status === 'failed' ||
        tx.status === 'refunded'
      ) {
        return jsonResponse({ received: true, ignored: true }, 200, { isHttps });
      }

      await verifyOrderPayment(db, env, env, {
        order_code: ord.order_code,
        provider: 'satispay',
        session_id: paymentId,
        auth: { trustedWebhook: true },
      });
      return jsonResponse({ received: true }, 200, { isHttps });
    }

    if (path === '/webhooks/dropsync' && method === 'POST') {
      const rawBody = await request.text();
      if (rawBody.length > 200_000) {
        return errorResponse('Payload webhook troppo grande.', 413, { isHttps });
      }
      const result = await processDropSyncWebhookEvent(db, env, {
        rawBody,
        signatureHeader: request.headers.get('x-dropsync-signature'),
        eventHeader: request.headers.get('x-dropsync-event'),
        deliveryHeader: request.headers.get('x-dropsync-delivery'),
        clientIp,
        scheduleBackground:
          typeof context.waitUntil === 'function'
            ? (promise) => context.waitUntil!(promise)
            : undefined,
      });
      return jsonResponse(result.body, result.status, { isHttps });
    }

    // Customer Auth
    if (path === '/customers/register' && method === 'POST') {
      await consumeRateLimit(db, CUSTOMER_REG_IP_POLICY, clientIp);
      const body = await parseJsonBody<Parameters<typeof registerCustomer>[1]>(request);
      const res = await registerCustomer(db, body);
      const secret = await resolveSessionSecret(db, env);
      const { token } = await signCustomerSessionToken(secret, res.customer.id);
      const cookie = serializeSetCookie({
        name: CUSTOMER_COOKIE_NAME,
        value: token,
        path: '/api',
        maxAgeSeconds: CUSTOMER_SESSION_TTL_SECONDS,
        secure: isHttps,
        sameSite: 'Lax',
      });
      return jsonResponse(res, 201, { isHttps, cookies: [cookie] });
    }

    if (path === '/customers/login' && method === 'POST') {
      const ipStatus = await checkRateLimitStatus(db, CUSTOMER_LOGIN_IP_POLICY, clientIp);
      if (!ipStatus.allowed) {
        throw new AppError(
          `Troppi tentativi di accesso. Riprova tra ${ipStatus.retryAfterSeconds} secondi.`,
          429,
          ipStatus.retryAfterSeconds
        );
      }

      const body = await parseJsonBody<{ identifier?: string; password?: string }>(request);
      const identifier = String(body.identifier || '').trim().toLowerCase();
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

      const secret = await resolveSessionSecret(db, env);
      try {
        const res = await loginCustomer(db, {
          identifier: String(body.identifier || ''),
          password: String(body.password || ''),
          sessionSecret: secret,
        });
        await clearRateLimit(db, CUSTOMER_LOGIN_IP_POLICY.scope, clientIp);
        if (identifier) {
          await clearRateLimit(db, CUSTOMER_LOGIN_ID_POLICY.scope, identifier);
        }
        const { token } = await signCustomerSessionToken(secret, res.customer.id);
        const cookie = serializeSetCookie({
          name: CUSTOMER_COOKIE_NAME,
          value: token,
          path: '/api',
          maxAgeSeconds: CUSTOMER_SESSION_TTL_SECONDS,
          secure: isHttps,
          sameSite: 'Lax',
        });
        return jsonResponse(res, 200, { isHttps, cookies: [cookie] });
      } catch (err) {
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
        throw err;
      }
    }

    if (path === '/customers/me' && method === 'GET') {
      const session = await resolveCustomerSession(request, env, db);
      if (!session) {
        return jsonResponse({ authenticated: false, customer: null, orders: [] }, 200, { isHttps });
      }
      const secret = await resolveSessionSecret(db, env);
      const profile = await getCustomerSessionProfile(db, session.customerId, secret);
      if (!profile) {
        const clearCookie = serializeSetCookie({
          name: CUSTOMER_COOKIE_NAME,
          value: '',
          path: '/api',
          maxAgeSeconds: 0,
          secure: isHttps,
          sameSite: 'Lax',
        });
        return jsonResponse(
          { authenticated: false, customer: null, orders: [] },
          200,
          { isHttps, cookies: [clearCookie] }
        );
      }
      return jsonResponse({ authenticated: true, ...profile }, 200, { isHttps });
    }

    if (path === '/customers/logout' && method === 'POST') {
      const session = await resolveCustomerSession(request, env, db);
      if (session) {
        await revokeToken(db, session.jti, session.exp);
      }
      const clearCookie = serializeSetCookie({
        name: CUSTOMER_COOKIE_NAME,
        value: '',
        path: '/api',
        maxAgeSeconds: 0,
        secure: isHttps,
        sameSite: 'Lax',
      });
      return jsonResponse({ ok: true }, 200, { isHttps, cookies: [clearCookie] });
    }

    // Admin auth verification & session management
    if (path === '/admin/verify' && method === 'POST') {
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

      const body = await parseJsonBody<{ pin?: string }>(request);
      const user = await verifyAdminUser(
        db,
        String(body?.pin || ''),
        cleanPaymentEnvValue(env.ADMIN_PASSCODE)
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
        return errorResponse('PIN non valido.', 401, { isHttps });
      }

      await clearRateLimit(db, ADMIN_VERIFY_IP_POLICY.scope, clientIp);
      const secret = await resolveSessionSecret(db, env);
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

      const cookie = serializeSetCookie({
        name: ADMIN_COOKIE_NAME,
        value: token,
        path: '/api/admin',
        maxAgeSeconds: ADMIN_SESSION_TTL_SECONDS,
        secure: isHttps,
        sameSite: 'Lax',
      });
      return jsonResponse({ authenticated: true, user: sessionUser }, 200, {
        isHttps,
        cookies: [cookie],
      });
    }

    if (path === '/admin/session' && method === 'GET') {
      const session = await resolveAdminSession(request, env, db);
      if (!session) {
        return jsonResponse({ authenticated: false, user: null }, 200, { isHttps });
      }
      return jsonResponse({ authenticated: true, user: session.actor }, 200, { isHttps });
    }

    if (path === '/admin/logout' && method === 'POST') {
      const session = await resolveAdminSession(request, env, db);
      if (session) {
        await revokeToken(db, session.jti, session.exp);
        await recordSecurityAudit(db, 'admin_logout', {}, session.actor.id, clientIp);
      }
      const clearCookie = serializeSetCookie({
        name: ADMIN_COOKIE_NAME,
        value: '',
        path: '/api/admin',
        maxAgeSeconds: 0,
        secure: isHttps,
        sameSite: 'Lax',
      });
      return jsonResponse({ ok: true }, 200, { isHttps, cookies: [clearCookie] });
    }

    // Protected Admin routes
    if (path.startsWith('/admin/')) {
      const session = await resolveAdminSession(request, env, db);
      if (!session) {
        return errorResponse('Accesso Admin richiesto.', 401, { isHttps });
      }
      const actor = session.actor;

      if (path === '/admin/report' && method === 'GET') {
        const locQuery = url.searchParams.get('location');
        const requestedLocation: LocationId | 'all' =
          locQuery === 'all' ? 'all' : isValidLocationId(locQuery) ? locQuery : 'all';
        const availLoc: LocationId =
          actor.location_id ?? (requestedLocation !== 'all' ? requestedLocation : 'cesate');
        const availability = await getAvailableDates(db, availLoc, 14);
        const date = url.searchParams.get('date') || availability.earliest_candidate_date;
        const report = await getLabReport(db, date, actor, requestedLocation);
        return jsonResponse(report, 200, { isHttps });
      }

      if (path === '/admin/orders/batch-status' && method === 'POST') {
        const body = await parseJsonBody<{
          pickup_date: string;
          status: OrderStatus;
          order_id?: string;
          location_id?: LocationId | 'all';
        }>(request);
        const result = await updateOrdersBatchStatus(db, body, actor, env);
        return jsonResponse(result, 200, { isHttps });
      }

      if (path === '/admin/notifications/config' && method === 'GET') {
        const overview = await getAdminNotificationOverview(db, actor, env, env);
        return jsonResponse(overview, 200, { isHttps });
      }

      if (path === '/admin/notifications/settings' && method === 'PUT') {
        const body = await parseJsonBody<{ lab_report_email: string }>(request);
        const saved = await updateNotificationSettings(db, actor, body);
        const overview = await getAdminNotificationOverview(db, actor, env, env);
        return jsonResponse({ ...saved, ...overview }, 200, { isHttps });
      }

      if (path === '/admin/lab-report/send' && method === 'POST') {
        const body = await parseJsonBody<{
          pickup_date?: string;
          override_recipient?: string;
        }>(request, true);
        const dispatched = await sendLabConsolidatedReport(db, env, {
          pickupDate: body.pickup_date,
          dispatchType: 'manual',
          overrideRecipient: body.override_recipient,
          actor,
        });
        return jsonResponse(dispatched, 200, { isHttps });
      }

      if (path === '/admin/sync' && method === 'POST') {
        if (actor.role !== 'super_admin') {
          return errorResponse(
            'Permesso negato: la sincronizzazione catalogo è riservata al Super Admin.',
            403,
            { isHttps }
          );
        }
        const body = await parseJsonBody<{ target?: string; full_reconcile?: boolean }>(request, true);
        const targetRaw = String(body.target || 'forno');
        const target: 'forno' | 'dropsync' | 'all' =
          targetRaw === 'all' || targetRaw === 'dropsync' ? targetRaw : 'forno';

        const syncLog =
          target === 'forno' || target === 'all' ? await syncMenuFromPizzorto(db, 'manual') : undefined;
        const bottegaSyncLog =
          target === 'dropsync' || target === 'all'
            ? await syncBottegaFromDropSync(db, env, {
                triggerType: 'manual',
                fullReconcile: Boolean(body.full_reconcile),
              })
            : undefined;

        const [menu, logs, bottegaLogs, sources, settings] = await Promise.all([
          getMenuItems(db, true, null),
          getSyncLogs(db, 15),
          db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15'),
          getCatalogSources(db, actor),
          getPublicSettings(db, env, env),
        ]);
        return jsonResponse(
          {
            sync_log: syncLog,
            bottega_sync_log: bottegaSyncLog,
            menu,
            logs,
            bottega_logs: bottegaLogs,
            sources,
            settings,
          },
          200,
          { isHttps }
        );
      }

      if (path === '/admin/sync/logs' && method === 'GET') {
        if (actor.role !== 'super_admin' && actor.role !== 'manager') {
          return errorResponse('Permesso negato.', 403, { isHttps });
        }
        const [logs, bottegaLogs] = await Promise.all([
          getSyncLogs(db, 15),
          db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15'),
        ]);
        return jsonResponse({ logs, bottega_logs: bottegaLogs }, 200, { isHttps });
      }

      if (path === '/admin/sync/sources' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateSyncSources>[1]>(request);
        const result = await updateSyncSources(db, body, actor);
        const [menu, logs, sources] = await Promise.all([
          getMenuItems(db, true, null),
          getSyncLogs(db, 15),
          getCatalogSources(db, actor),
        ]);
        return jsonResponse({ ...result, menu, logs, sources }, 200, { isHttps });
      }

      if (path === '/admin/catalog/sources' && method === 'GET') {
        const sources = await getCatalogSources(db, actor);
        const bottegaLogs = await db.all('SELECT * FROM ds_sync_logs ORDER BY ran_at DESC LIMIT 15');
        return jsonResponse({ sources, bottega_logs: bottegaLogs }, 200, { isHttps });
      }

      if (path === '/admin/catalog/sources' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateCatalogSource>[2]>(request);
        const source = await updateCatalogSource(db, actor, body);
        const [sources, settings, menu] = await Promise.all([
          getCatalogSources(db, actor),
          getPublicSettings(db, env, env),
          getMenuItems(db, true, null),
        ]);
        return jsonResponse({ source, sources, settings, menu }, 200, { isHttps });
      }

      if (path === '/admin/listino' && method === 'GET') {
        const items = await getUnifiedListino(db, actor);
        return jsonResponse({ items }, 200, { isHttps });
      }

      if (path === '/admin/listino/item' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateUnifiedListinoItem>[2]>(request);
        const item = await updateUnifiedListinoItem(db, actor, body);
        return jsonResponse({ item }, 200, { isHttps });
      }

      if (path === '/admin/menu/location-config' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateLocationMenuItem>[1]>(request);
        const item = await updateLocationMenuItem(db, body, actor);
        return jsonResponse({ item }, 200, { isHttps });
      }

      if (path === '/admin/menu/local' && method === 'POST') {
        const body = await parseJsonBody<Parameters<typeof upsertLocalProduct>[1]>(request);
        const item = await upsertLocalProduct(db, body, actor);
        return jsonResponse({ item }, 200, { isHttps });
      }

      if (path === '/admin/menu/toggle' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof toggleMenuItemAdmin>[1]>(request);
        const item = await toggleMenuItemAdmin(db, body, actor);
        return jsonResponse({ item }, 200, { isHttps });
      }

      if (path === '/admin/hours' && method === 'PUT') {
        const body = await parseJsonBody<{ location_id?: LocationId; hours: StoreHoursRow[] }>(request);
        const locId: LocationId = isValidLocationId(body.location_id) ? body.location_id : 'cesate';
        const hours = await updateStoreHours(db, body.hours, locId, actor);
        return jsonResponse({ hours }, 200, { isHttps });
      }

      if (path === '/admin/calendar-override' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof upsertCalendarOverride>[1]>(request);
        const overrides = await upsertCalendarOverride(db, body, actor);
        return jsonResponse({ overrides }, 200, { isHttps });
      }

      if (path === '/admin/calendar-override' && method === 'DELETE') {
        const date = url.searchParams.get('date') || '';
        const locParam = url.searchParams.get('location');
        const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
        if (!date) return errorResponse('Data mancante.', 400, { isHttps });
        const overrides = await deleteCalendarOverride(db, date, locId, actor);
        return jsonResponse({ overrides }, 200, { isHttps });
      }

      if (path === '/admin/customers' && method === 'GET') {
        const customers = await getCustomersAdmin(db, actor);
        return jsonResponse({ customers }, 200, { isHttps });
      }

      if (path === '/admin/users' && method === 'GET') {
        const users = await getAdminUsers(db, actor);
        return jsonResponse({ users }, 200, { isHttps });
      }

      if (path === '/admin/users' && method === 'POST') {
        const body = await parseJsonBody<{
          id?: string;
          name: string;
          pin?: string;
          role: AdminRole;
          location_id?: LocationId | null;
          is_active?: boolean;
        }>(request);
        const users = await upsertAdminUser(db, actor, body);
        return jsonResponse({ users }, 200, { isHttps });
      }

      if (path === '/admin/users' && method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        if (!id) return errorResponse('ID utenza mancante.', 400, { isHttps });
        const users = await deleteAdminUser(db, actor, id);
        return jsonResponse({ users }, 200, { isHttps });
      }

      // Fase 3: Bottega Tipica & DropSync Engine Admin Routes
      if (path === '/admin/bottega/overview' && method === 'GET') {
        const batchWeek = url.searchParams.get('batch_week') || undefined;
        const locQuery = url.searchParams.get('location');
        const locationId: LocationId | 'all' | undefined =
          locQuery === 'all' ? 'all' : isValidLocationId(locQuery) ? locQuery : undefined;
        const canLoadFornoCatalog = actor.role === 'super_admin' || actor.role === 'manager';
        const [overview, rawCatalog, fornoCatalog, settings] = await Promise.all([
          getBottegaAdminOverview(db, actor, { batchWeek, locationId }),
          actor.role === 'staff' ? Promise.resolve([]) : getBottegaMenuItems(db, { publicOnly: false }),
          canLoadFornoCatalog ? getMenuItems(db, false, null, 'point_forno') : Promise.resolve([]),
          getBottegaSettings(db, env),
        ]);
        const catalog = sanitizeBottegaCatalogForViewer(rawCatalog, actor);
        return jsonResponse({ overview, catalog, forno_catalog: fornoCatalog, settings }, 200, { isHttps });
      }

      if (path === '/admin/bottega/sync' && method === 'POST') {
        if (actor.role !== 'super_admin') {
          return errorResponse(
            'Permesso negato: sync DropSync riservato esclusivamente al Super Admin.',
            403,
            { isHttps }
          );
        }
        const body = await parseJsonBody<{ full_reconcile?: boolean }>(request, true);
        const syncLog = await syncBottegaFromDropSync(db, env, {
          triggerType: 'manual',
          fullReconcile: Boolean(body.full_reconcile),
        });
        const [overview, catalog, settings] = await Promise.all([
          getBottegaAdminOverview(db, actor),
          getBottegaMenuItems(db, { publicOnly: false }),
          getBottegaSettings(db, env),
        ]);
        return jsonResponse({ sync_log: syncLog, overview, catalog, settings }, 200, { isHttps });
      }

      if (path === '/admin/bottega/import' && method === 'POST') {
        const body = await parseJsonBody<{
          format: 'json' | 'csv';
          payload: unknown;
          supplier_name?: string;
        }>(request, false, 2_500_000);
        const syncLog = await importBottegaManualFallback(db, actor, body);
        const [overview, catalog, settings] = await Promise.all([
          getBottegaAdminOverview(db, actor),
          getBottegaMenuItems(db, { publicOnly: false }),
          getBottegaSettings(db, env),
        ]);
        return jsonResponse({ sync_log: syncLog, overview, catalog, settings }, 200, { isHttps });
      }

      if (path === '/admin/bottega/pricing' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateBottegaProductPricing>[2]>(request);
        const item = await updateBottegaProductPricing(db, actor, body);
        return jsonResponse({ item }, 200, { isHttps });
      }

      if (path === '/admin/bottega/settings' && method === 'PUT') {
        const body = await parseJsonBody<Parameters<typeof updateBottegaSettings>[2]>(request);
        const settings = await updateBottegaSettings(db, actor, body);
        return jsonResponse({ settings }, 200, { isHttps });
      }

      if (path === '/admin/bottega/point-requests' && method === 'POST') {
        const body = await parseJsonBody<Parameters<typeof createPointStockRequest>[2]>(request);
        const result = await createPointStockRequest(db, actor, body);
        return jsonResponse(result, 201, { isHttps });
      }

      if (path === '/admin/bottega/logistics' && method === 'POST') {
        const body = await parseJsonBody<Parameters<typeof updateBottegaLogisticsStatus>[3]>(request);
        const result = await updateBottegaLogisticsStatus(db, actor, env, body);
        return jsonResponse(result, 200, { isHttps });
      }

      if (path === '/admin/bottega/mark-paid' && method === 'POST') {
        const body = await parseJsonBody<{ order_id?: string }>(request);
        const result = await markBottegaOrderPaidInStore(db, actor, env, body);
        return jsonResponse(result, 200, { isHttps });
      }

      if (path === '/admin/bottega/stock/adjust' && method === 'POST') {
        const body = await parseJsonBody<Parameters<typeof adjustBottegaWarehouseStock>[2]>(request);
        await adjustBottegaWarehouseStock(db, actor, body);
        return jsonResponse({ ok: true }, 200, { isHttps });
      }

      if (path === '/admin/bottega/stock/transfer' && method === 'POST') {
        const body = await parseJsonBody<Parameters<typeof transferBottegaWarehouseStock>[2]>(request);
        await transferBottegaWarehouseStock(db, actor, body);
        return jsonResponse({ ok: true }, 200, { isHttps });
      }

      if (path === '/admin/bottega/batch/csv' && method === 'GET') {
        const batchWeek = url.searchParams.get('batch_week') || '';
        const exported = await exportBottegaBatchCsv(db, actor, batchWeek);
        return new Response(exported.csv, {
          status: 200,
          headers: {
            ...buildSecurityHeaders(isHttps),
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${exported.filename}"`,
            'Cache-Control': 'no-store',
          },
        });
      }

      if (path === '/admin/bottega/dropsync-order' && method === 'POST') {
        const body = await parseJsonBody<{ batch_week?: string; notes?: string }>(request, true);
        const result = await submitBottegaBatchToDropSync(
          db,
          actor,
          env,
          body.batch_week || '',
          { notes: body.notes }
        );
        return jsonResponse(result, 201, { isHttps });
      }

      if (path === '/admin/bottega/dropsync-orders' && method === 'GET') {
        const orders = await listDropSyncOrdersAdmin(actor, env);
        return jsonResponse({ orders }, 200, { isHttps });
      }
    }

    return errorResponse(`Endpoint non trovato: ${method} ${path}`, 404, { isHttps });
  } catch (err) {
    if (err instanceof AppError) {
      return errorResponse(err.message, err.status, {
        isHttps,
        extraHeaders: err.retryAfterSeconds
          ? { 'Retry-After': String(err.retryAfterSeconds) }
          : undefined,
      });
    }
    console.error('[API Internal Error]', err);
    return errorResponse('Errore interno del server.', 500, { isHttps });
  }
};
