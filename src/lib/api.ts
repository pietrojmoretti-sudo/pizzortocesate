import type {
  AvailabilityResponse,
  CalendarOverrideRow,
  CustomerRow,
  LabReportResponse,
  MenuItem,
  OrderRow,
  OrderStatus,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
} from '../../shared/types';

export interface BootstrapPayload {
  settings: PublicSettings;
  availability: AvailabilityResponse;
  menu: MenuItem[];
  hours: StoreHoursRow[];
  overrides: CalendarOverrideRow[];
}

export function formatEuro(value: number): string {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
  }).format(value);
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Errore richiesta (${res.status})`);
  }
  return data;
}

export const api = {
  bootstrap: () => requestJson<BootstrapPayload>('/api/bootstrap'),
  getAvailability: () => requestJson<AvailabilityResponse>('/api/availability'),
  createOrder: (payload: {
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date: string;
    pickup_slot?: string;
    notes?: string;
    items: Array<{ menu_item_id: string; quantity: number }>;
  }) => requestJson<{ order: OrderRow }>('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  lookupOrder: (code: string) =>
    requestJson<{ order: OrderRow }>(`/api/orders/lookup?code=${encodeURIComponent(code)}`),
  registerCustomer: (payload: {
    name: string;
    email?: string;
    phone?: string;
    password: string;
    marketing_opt_in?: boolean;
  }) => requestJson<{ customer: CustomerRow; orders: OrderRow[] }>('/api/customers/register', { method: 'POST', body: JSON.stringify(payload) }),
  loginCustomer: (payload: { identifier: string; password: string }) =>
    requestJson<{ customer: CustomerRow; orders: OrderRow[] }>('/api/customers/login', { method: 'POST', body: JSON.stringify(payload) }),

  admin: {
    verify: (pin: string) =>
      requestJson<{ authenticated: boolean }>('/api/admin/verify', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    getReport: (pin: string, date?: string) =>
      requestJson<LabReportResponse>(`/api/admin/report${date ? `?date=${encodeURIComponent(date)}` : ''}`, {
        headers: { 'x-admin-pin': pin },
      }),
    updateBatchStatus: (pin: string, payload: { pickup_date: string; status: OrderStatus; order_id?: string }) =>
      requestJson<{ updated_count: number; notified_customers: number; no_contact_customers: number }>(
        '/api/admin/orders/batch-status',
        {
          method: 'POST',
          headers: { 'x-admin-pin': pin },
          body: JSON.stringify(payload),
        }
      ),
    runSync: (pin: string) =>
      requestJson<{ sync_log: SyncLogRow; menu: MenuItem[]; logs: SyncLogRow[]; settings: PublicSettings }>(
        '/api/admin/sync',
        {
          method: 'POST',
          headers: { 'x-admin-pin': pin },
        }
      ),
    getSyncLogs: (pin: string) =>
      requestJson<{ logs: SyncLogRow[] }>('/api/admin/sync/logs', {
        headers: { 'x-admin-pin': pin },
      }),
    updateSyncSources: (
      pin: string,
      payload: { sync_source_cesate: boolean; sync_source_arese: boolean; run_sync_now?: boolean }
    ) =>
      requestJson<{ settings: PublicSettings; sync_log?: SyncLogRow; menu: MenuItem[]; logs: SyncLogRow[] }>(
        '/api/admin/sync/sources',
        {
          method: 'PUT',
          headers: { 'x-admin-pin': pin },
          body: JSON.stringify(payload),
        }
      ),
    saveLocalProduct: (
      pin: string,
      payload: {
        id?: string;
        name: string;
        category: string;
        description: string;
        price: number;
        image_url?: string;
        is_active?: boolean;
      }
    ) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/local', {
        method: 'POST',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    toggleMenuItem: (pin: string, payload: { id: string; is_active: boolean; price?: number }) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/toggle', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    updateHours: (pin: string, hours: StoreHoursRow[]) =>
      requestJson<{ hours: StoreHoursRow[] }>('/api/admin/hours', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify({ hours }),
      }),
    saveCalendarOverride: (
      pin: string,
      payload: {
        date: string;
        is_open: boolean;
        open_morning?: string;
        close_morning?: string;
        open_afternoon?: string;
        close_afternoon?: string;
        pickup_slots?: string[];
        note?: string;
      }
    ) =>
      requestJson<{ overrides: CalendarOverrideRow[] }>('/api/admin/calendar-override', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    deleteCalendarOverride: (pin: string, date: string) =>
      requestJson<{ overrides: CalendarOverrideRow[] }>(
        `/api/admin/calendar-override?date=${encodeURIComponent(date)}`,
        {
          method: 'DELETE',
          headers: { 'x-admin-pin': pin },
        }
      ),
    getCustomers: (pin: string) =>
      requestJson<{ customers: CustomerRow[] }>('/api/admin/customers', {
        headers: { 'x-admin-pin': pin },
      }),
  },
};
