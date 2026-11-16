import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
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
} from '../../shared/domain-service';
import type { OrderStatus, StoreHoursRow } from '../../shared/types';

interface Env {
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

async function checkAdminAuth(request: Request, env: Env, db: ReturnType<typeof createWorkerD1Client>): Promise<boolean> {
  const pin = request.headers.get('x-admin-pin') || '';
  if (env.ADMIN_PASSCODE && pin === env.ADMIN_PASSCODE) return true;
  return verifyAdminPin(db, pin);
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
      return jsonResponse({ ok: true, runtime: 'cloudflare-pages-d1' });
    }

    if (path === '/bootstrap' && method === 'GET') {
      const [settings, availability, menu, hours, overrides] = await Promise.all([
        getPublicSettings(db),
        getAvailableDates(db, 21),
        getMenuItems(db, true),
        getStoreHours(db),
        getCalendarOverrides(db),
      ]);
      return jsonResponse({ settings, availability, menu, hours, overrides });
    }

    if (path === '/availability' && method === 'GET') {
      const availability = await getAvailableDates(db, 21);
      return jsonResponse(availability);
    }

    if (path === '/menu' && method === 'GET') {
      const includeInactive = url.searchParams.get('includeInactive') !== 'false';
      const menu = await getMenuItems(db, includeInactive);
      return jsonResponse({ items: menu });
    }

    if (path === '/orders' && method === 'POST') {
      const body = (await request.json()) as Parameters<typeof createOrder>[1];
      const order = await createOrder(db, body);
      return jsonResponse({ order }, 201);
    }

    if (path === '/orders/lookup' && method === 'GET') {
      const code = url.searchParams.get('code') || '';
      if (!code.trim()) return errorResponse('Inserisci il codice ordine.', 400);
      const order = await lookupOrderByCode(db, code);
      if (!order) return errorResponse('Ordine non trovato.', 404);
      return jsonResponse({ order });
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
      const ok =
        (env.ADMIN_PASSCODE && body.pin === env.ADMIN_PASSCODE) ||
        (await verifyAdminPin(db, body.pin || ''));
      if (!ok) return errorResponse('PIN non valido.', 401);
      return jsonResponse({ authenticated: true });
    }

    // Protected Admin routes
    if (path.startsWith('/admin/')) {
      const authorized = await checkAdminAuth(request, env, db);
      if (!authorized) {
        return errorResponse('Accesso Admin richiesto.', 401);
      }

      if (path === '/admin/report' && method === 'GET') {
        const availability = await getAvailableDates(db, 14);
        const date = url.searchParams.get('date') || availability.earliest_candidate_date;
        const report = await getLabReport(db, date);
        return jsonResponse(report);
      }

      if (path === '/admin/orders/batch-status' && method === 'POST') {
        const body = (await request.json()) as {
          pickup_date: string;
          status: OrderStatus;
          order_id?: string;
        };
        const result = await updateOrdersBatchStatus(db, body);
        return jsonResponse(result);
      }

      if (path === '/admin/sync' && method === 'POST') {
        const syncLog = await syncMenuFromPizzorto(db, 'manual');
        const [menu, logs, settings] = await Promise.all([
          getMenuItems(db, true),
          getSyncLogs(db, 15),
          getPublicSettings(db),
        ]);
        return jsonResponse({ sync_log: syncLog, menu, logs, settings });
      }

      if (path === '/admin/sync/logs' && method === 'GET') {
        const logs = await getSyncLogs(db, 15);
        return jsonResponse({ logs });
      }

      if (path === '/admin/sync/sources' && method === 'PUT') {
        const body = (await request.json()) as {
          sync_source_cesate: boolean;
          sync_source_arese: boolean;
          run_sync_now?: boolean;
        };
        const result = await updateSyncSources(db, body);
        const [menu, logs] = await Promise.all([
          getMenuItems(db, true),
          getSyncLogs(db, 15),
        ]);
        return jsonResponse({ ...result, menu, logs });
      }

      if (path === '/admin/menu/local' && method === 'POST') {
        const body = (await request.json()) as Parameters<typeof upsertLocalProduct>[1];
        const item = await upsertLocalProduct(db, body);
        return jsonResponse({ item });
      }

      if (path === '/admin/menu/toggle' && method === 'PUT') {
        const body = (await request.json()) as { id: string; is_active: boolean; price?: number };
        const item = await toggleMenuItemAdmin(db, body);
        return jsonResponse({ item });
      }

      if (path === '/admin/hours' && method === 'PUT') {
        const body = (await request.json()) as { hours: StoreHoursRow[] };
        const hours = await updateStoreHours(db, body.hours);
        return jsonResponse({ hours });
      }

      if (path === '/admin/calendar-override' && method === 'PUT') {
        const body = (await request.json()) as Parameters<typeof upsertCalendarOverride>[1];
        const overrides = await upsertCalendarOverride(db, body);
        return jsonResponse({ overrides });
      }

      if (path === '/admin/calendar-override' && method === 'DELETE') {
        const date = url.searchParams.get('date') || '';
        if (!date) return errorResponse('Data mancante.', 400);
        const overrides = await deleteCalendarOverride(db, date);
        return jsonResponse({ overrides });
      }

      if (path === '/admin/customers' && method === 'GET') {
        const customers = await getCustomersAdmin(db);
        return jsonResponse({ customers });
      }
    }

    return errorResponse(`Endpoint non trovato: ${method} ${path}`, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore interno del server';
    return errorResponse(message, 400);
  }
};
