import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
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
} from '../../shared/domain-service';
import type { NotificationEnv } from '../../shared/notification-providers';
import {
  verifyRevolutWebhookSignature,
  verifyStripeWebhookSignature,
  type PaymentEnv,
} from '../../shared/payment-providers';
import type {
  AdminRole,
  AdminSessionUser,
  LocationId,
  OrderStatus,
  PaymentProvider,
  StoreHoursRow,
} from '../../shared/types';

interface Env extends PaymentEnv, NotificationEnv {
  DB: CloudflareD1Binding;
  ADMIN_PASSCODE?: string;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

function errStatus(err: unknown): number {
  const msg = (err instanceof Error ? err.message : '').toLowerCase();
  return msg.includes('permesso') || msg.includes('solo il super admin') || msg.includes('non puoi')
    ? 403
    : 400;
}

async function resolveActor(
  request: Request,
  env: Env,
  db: ReturnType<typeof createWorkerD1Client>
): Promise<AdminSessionUser | null> {
  const pin = request.headers.get('x-admin-pin') || '';
  return verifyAdminUser(db, pin, env.ADMIN_PASSCODE);
}

export const onRequest = async (context: { request: Request; env: Env }): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  try {
    const db = createWorkerD1Client(env.DB);

    // Public routes
    if (path === '/health' && method === 'GET') {
      return jsonResponse({ ok: true, runtime: 'cloudflare-pages-d1-multisede' });
    }

    if (path === '/bootstrap' && method === 'GET') {
      const locParam = url.searchParams.get('location');
      const activeLocationId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      return jsonResponse(await getBootstrapPayload(db, activeLocationId, env));
    }

    if (path === '/availability' && method === 'GET') {
      const locParam = url.searchParams.get('location');
      const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
      const availability = await getAvailableDates(db, locId, 21);
      return jsonResponse(availability);
    }

    if (path === '/menu' && method === 'GET') {
      const includeInactive = url.searchParams.get('includeInactive') !== 'false';
      const locParam = url.searchParams.get('location');
      const locId: LocationId | null = isValidLocationId(locParam) ? locParam : null;
      const menu = await getMenuItems(db, includeInactive, locId);
      return jsonResponse({ items: menu });
    }

    if (path === '/orders' && method === 'POST') {
      const body = (await request.json()) as Parameters<typeof createOrder>[1];
      const order = await createOrder(db, body, env);
      return jsonResponse({ order }, 201);
    }

    if (path === '/orders/lookup' && method === 'GET') {
      const code = url.searchParams.get('code') || '';
      if (!code.trim()) return errorResponse('Inserisci il codice ordine.', 400);
      const order = await lookupOrderByCode(db, code);
      if (!order) return errorResponse('Ordine non trovato.', 404);
      return jsonResponse({ order });
    }

    // Online Payments routes
    if (path === '/payments/checkout' && method === 'POST') {
      const body = (await request.json()) as {
        order_code: string;
        provider: PaymentProvider;
      };
      const origin = (env.APP_URL || url.origin).replace(/\/+$/, '');
      const result = await initiateOrderPayment(db, env, {
        order_code: body.order_code,
        provider: body.provider,
        origin,
      });
      return jsonResponse(result);
    }

    if (path === '/payments/verify' && method === 'POST') {
      const body = (await request.json()) as {
        order_code: string;
        provider?: PaymentProvider;
        session_id?: string;
      };
      const result = await verifyOrderPayment(db, env, env, body);
      return jsonResponse(result);
    }

    if (path === '/payments/switch-to-pickup' && method === 'POST') {
      const body = (await request.json()) as { order_code: string };
      const order = await switchUnderThresholdOrderToPickup(db, env, body.order_code);
      return jsonResponse({ order });
    }

    if (path === '/payments/demo-complete' && method === 'POST') {
      const body = (await request.json()) as { order_code: string; session_id: string };
      const order = await completeDemoPayment(db, env, env, body);
      return jsonResponse({ order });
    }

    // Payment Webhooks (signature/API verified)
    if (path === '/webhooks/stripe' && method === 'POST') {
      const rawBody = await request.text();
      const valid = await verifyStripeWebhookSignature(
        rawBody,
        request.headers.get('stripe-signature'),
        env.STRIPE_WEBHOOK_SECRET
      );
      if (!valid) {
        return errorResponse('Firma webhook Stripe non valida.', 400);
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
      return jsonResponse({ received: true });
    }

    if (path === '/webhooks/revolut' && method === 'POST') {
      const rawBody = await request.text();
      const valid = await verifyRevolutWebhookSignature(
        rawBody,
        request.headers.get('revolut-signature'),
        request.headers.get('revolut-request-timestamp'),
        env.REVOLUT_WEBHOOK_SECRET
      );
      if (!valid) {
        return errorResponse('Firma webhook Revolut non valida.', 400);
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
          await verifyOrderPayment(db, env, env, {
            order_code: orderCode,
            provider: 'revolut',
            session_id: payload.order_id,
          });
        }
      }
      return jsonResponse({ received: true });
    }

    if (path === '/webhooks/satispay' && method === 'POST') {
      const rawBody = await request.text();
      let parsedBody: { payment_id?: string; id?: string; order_code?: string; external_code?: string } = {};
      if (rawBody.trim()) {
        try {
          parsedBody = JSON.parse(rawBody) as typeof parsedBody;
        } catch {
          parsedBody = {};
        }
      }
      const paymentId =
        url.searchParams.get('payment_id') || parsedBody.payment_id || parsedBody.id || '';
      let orderCode =
        url.searchParams.get('order_code') ||
        parsedBody.order_code ||
        parsedBody.external_code ||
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
        await verifyOrderPayment(db, env, env, {
          order_code: orderCode,
          provider: 'satispay',
          session_id: paymentId,
        });
      }
      return jsonResponse({ received: true });
    }

    if (path === '/customers/register' && method === 'POST') {
      const body = (await request.json()) as Parameters<typeof registerCustomer>[1];
      const res = await registerCustomer(db, body);
      return jsonResponse(res, 201);
    }

    if (path === '/customers/login' && method === 'POST') {
      const body = (await request.json()) as Parameters<typeof loginCustomer>[1];
      const res = await loginCustomer(db, body);
      return jsonResponse(res);
    }

    // Admin auth verification
    if (path === '/admin/verify' && method === 'POST') {
      const body = (await request.json()) as { pin?: string };
      const user = await verifyAdminUser(db, String(body?.pin || ''), env.ADMIN_PASSCODE);
      if (!user) return errorResponse('PIN non valido.', 401);
      return jsonResponse({ authenticated: true, user });
    }

    // Protected Admin routes
    if (path.startsWith('/admin/')) {
      const actor = await resolveActor(request, env, db);
      if (!actor) {
        return errorResponse('Accesso Admin richiesto.', 401);
      }

      if (path === '/admin/report' && method === 'GET') {
        const locQuery = url.searchParams.get('location');
        const requestedLocation: LocationId | 'all' =
          locQuery === 'all' ? 'all' : isValidLocationId(locQuery) ? locQuery : 'all';
        const availLoc: LocationId =
          actor.location_id ?? (requestedLocation !== 'all' ? requestedLocation : 'cesate');
        const availability = await getAvailableDates(db, availLoc, 14);
        const date = url.searchParams.get('date') || availability.earliest_candidate_date;
        const report = await getLabReport(db, date, actor, requestedLocation);
        return jsonResponse(report);
      }

      if (path === '/admin/orders/batch-status' && method === 'POST') {
        const body = (await request.json()) as {
          pickup_date: string;
          status: OrderStatus;
          order_id?: string;
          location_id?: LocationId | 'all';
        };
        const result = await updateOrdersBatchStatus(db, body, actor, env);
        return jsonResponse(result);
      }

      if (path === '/admin/notifications/config' && method === 'GET') {
        const overview = await getAdminNotificationOverview(db, actor, env, env);
        return jsonResponse(overview);
      }

      if (path === '/admin/notifications/settings' && method === 'PUT') {
        const body = (await request.json()) as { lab_report_email: string };
        const saved = await updateNotificationSettings(db, actor, body);
        const overview = await getAdminNotificationOverview(db, actor, env, env);
        return jsonResponse({ ...saved, ...overview });
      }

      if (path === '/admin/lab-report/send' && method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          pickup_date?: string;
          override_recipient?: string;
        };
        const dispatched = await sendLabConsolidatedReport(db, env, {
          pickupDate: body.pickup_date,
          dispatchType: 'manual',
          overrideRecipient: body.override_recipient,
          actor,
        });
        return jsonResponse(dispatched);
      }

      if (path === '/admin/sync' && method === 'POST') {
        if (actor.role !== 'super_admin' && actor.role !== 'manager') {
          return errorResponse('Permesso negato.', 403);
        }
        const syncLog = await syncMenuFromPizzorto(db, 'manual');
        const [menu, logs, settings] = await Promise.all([
          getMenuItems(db, true, null),
          getSyncLogs(db, 15),
          getPublicSettings(db, env),
        ]);
        return jsonResponse({ sync_log: syncLog, menu, logs, settings });
      }

      if (path === '/admin/sync/logs' && method === 'GET') {
        if (actor.role !== 'super_admin' && actor.role !== 'manager') {
          return errorResponse('Permesso negato.', 403);
        }
        const logs = await getSyncLogs(db, 15);
        return jsonResponse({ logs });
      }

      if (path === '/admin/sync/sources' && method === 'PUT') {
        const body = (await request.json()) as Parameters<typeof updateSyncSources>[1];
        const result = await updateSyncSources(db, body, actor);
        const [menu, logs] = await Promise.all([
          getMenuItems(db, true, null),
          getSyncLogs(db, 15),
        ]);
        return jsonResponse({ ...result, menu, logs });
      }

      if (path === '/admin/menu/location-config' && method === 'PUT') {
        const body = (await request.json()) as Parameters<typeof updateLocationMenuItem>[1];
        const item = await updateLocationMenuItem(db, body, actor);
        return jsonResponse({ item });
      }

      if (path === '/admin/menu/local' && method === 'POST') {
        const body = (await request.json()) as Parameters<typeof upsertLocalProduct>[1];
        const item = await upsertLocalProduct(db, body, actor);
        return jsonResponse({ item });
      }

      if (path === '/admin/menu/toggle' && method === 'PUT') {
        const body = (await request.json()) as Parameters<typeof toggleMenuItemAdmin>[1];
        const item = await toggleMenuItemAdmin(db, body, actor);
        return jsonResponse({ item });
      }

      if (path === '/admin/hours' && method === 'PUT') {
        const body = (await request.json()) as { location_id?: LocationId; hours: StoreHoursRow[] };
        const locId: LocationId = isValidLocationId(body.location_id) ? body.location_id : 'cesate';
        const hours = await updateStoreHours(db, body.hours, locId, actor);
        return jsonResponse({ hours });
      }

      if (path === '/admin/calendar-override' && method === 'PUT') {
        const body = (await request.json()) as Parameters<typeof upsertCalendarOverride>[1];
        const overrides = await upsertCalendarOverride(db, body, actor);
        return jsonResponse({ overrides });
      }

      if (path === '/admin/calendar-override' && method === 'DELETE') {
        const date = url.searchParams.get('date') || '';
        const locParam = url.searchParams.get('location');
        const locId: LocationId = isValidLocationId(locParam) ? locParam : 'cesate';
        if (!date) return errorResponse('Data mancante.', 400);
        const overrides = await deleteCalendarOverride(db, date, locId, actor);
        return jsonResponse({ overrides });
      }

      if (path === '/admin/customers' && method === 'GET') {
        const customers = await getCustomersAdmin(db, actor);
        return jsonResponse({ customers });
      }

      if (path === '/admin/users' && method === 'GET') {
        const users = await getAdminUsers(db, actor);
        return jsonResponse({ users });
      }

      if (path === '/admin/users' && method === 'POST') {
        const body = (await request.json()) as {
          id?: string;
          name: string;
          pin: string;
          role: AdminRole;
          location_id?: LocationId | null;
          is_active?: boolean;
        };
        const users = await upsertAdminUser(db, actor, body);
        return jsonResponse({ users });
      }

      if (path === '/admin/users' && method === 'DELETE') {
        const id = url.searchParams.get('id') || '';
        if (!id) return errorResponse('ID utenza mancante.', 400);
        const users = await deleteAdminUser(db, actor, id);
        return jsonResponse({ users });
      }
    }

    return errorResponse(`Endpoint non trovato: ${method} ${path}`, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore interno del server';
    return errorResponse(message, errStatus(err));
  }
};
