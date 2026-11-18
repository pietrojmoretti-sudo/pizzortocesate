import { createWorkerD1Client, type CloudflareD1Binding } from '../../shared/db-adapter';
import {
  createOrder,
  deleteAdminUser,
  deleteCalendarOverride,
  getAdminUsers,
  getAllLocationsHours,
  getAllLocationsOverrides,
  getAvailableDates,
  getBootstrapPayload,
  getCustomersAdmin,
  getLabReport,
  getLocations,
  getMenuItems,
  getPublicSettings,
  getSyncLogs,
  isValidLocationId,
  loginCustomer,
  lookupOrderByCode,
  registerCustomer,
  syncMenuFromPizzorto,
  toggleMenuItemAdmin,
  updateLocationMenuItem,
  updateOrdersBatchStatus,
  updateStoreHours,
  updateSyncSources,
  upsertAdminUser,
  upsertCalendarOverride,
  upsertLocalProduct,
  verifyAdminUser,
} from '../../shared/domain-service';
import type {
  AdminRole,
  AdminSessionUser,
  LocationId,
  OrderStatus,
  StoreHoursRow,
} from '../../shared/types';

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
      return jsonResponse(await getBootstrapPayload(db, activeLocationId));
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
      const user = await verifyAdminUser(db, body.pin || '', env.ADMIN_PASSCODE);
      if (!user) return errorResponse('PIN non valido.', 401);
      return jsonResponse({ authenticated: true, user });
    }

    // Protected Admin routes (RBAC)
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
        const result = await updateOrdersBatchStatus(db, body, actor);
        return jsonResponse(result);
      }

      if (path === '/admin/sync' && method === 'POST') {
        if (actor.role !== 'super_admin' && actor.role !== 'manager') {
          return errorResponse('Permesso negato.', 403);
        }
        const syncLog = await syncMenuFromPizzorto(db, 'manual');
        const [menu, logs, settings] = await Promise.all([
          getMenuItems(db, true, null),
          getSyncLogs(db, 15),
          getPublicSettings(db),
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
        const body = (await request.json()) as {
          sync_source_cesate: boolean;
          sync_source_arese: boolean;
          sync_source_garbagnate?: boolean;
          run_sync_now?: boolean;
        };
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
        const body = (await request.json()) as {
          id: string;
          is_active: boolean;
          price?: number;
          location_id?: LocationId;
        };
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
    const lower = message.toLowerCase();
    const status =
      lower.includes('permesso') || lower.includes('solo il super admin') || lower.includes('non puoi')
        ? 403
        : 400;
    return errorResponse(message, status);
  }
};
