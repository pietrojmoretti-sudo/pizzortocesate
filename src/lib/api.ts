import type {
  AdminRole,
  AdminSessionUser,
  AdminUserRow,
  AvailabilityResponse,
  CalendarOverrideRow,
  CustomerRow,
  LabDispatchLogRow,
  LabReportResponse,
  LocationId,
  LocationRow,
  MenuItem,
  NotificationCapabilities,
  NotificationDeliveryRow,
  OrderRow,
  OrderStatus,
  PaymentCapabilities,
  PaymentChoice,
  PaymentProvider,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
} from '../../shared/types';

export interface BootstrapPayload {
  settings: PublicSettings;
  locations: LocationRow[];
  active_location_id: LocationId | null;
  availability_by_location: Record<LocationId, AvailabilityResponse>;
  availability: AvailabilityResponse;
  menu: MenuItem[];
  hours_by_location: Record<LocationId, StoreHoursRow[]>;
  overrides_by_location: Record<LocationId, CalendarOverrideRow[]>;
}

export interface AdminNotificationOverview {
  notification_capabilities: NotificationCapabilities;
  payment_capabilities: PaymentCapabilities;
  lab_dispatch_logs: LabDispatchLogRow[];
  recent_deliveries: NotificationDeliveryRow[];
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
  bootstrap: (location?: LocationId | null) =>
    requestJson<BootstrapPayload>(
      location ? `/api/bootstrap?location=${encodeURIComponent(location)}` : '/api/bootstrap'
    ),
  getAvailability: (location?: LocationId) =>
    requestJson<AvailabilityResponse>(
      location ? `/api/availability?location=${encodeURIComponent(location)}` : '/api/availability'
    ),
  getMenu: (location?: LocationId | null, includeInactive = true) =>
    requestJson<{ items: MenuItem[] }>(
      `/api/menu?includeInactive=${includeInactive ? 'true' : 'false'}${
        location ? `&location=${encodeURIComponent(location)}` : ''
      }`
    ),
  createOrder: (payload: {
    location_id: LocationId;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date: string;
    pickup_slot?: string;
    notes?: string;
    payment_choice?: PaymentChoice;
    items: Array<{ menu_item_id: string; quantity: number }>;
  }) => requestJson<{ order: OrderRow }>('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  lookupOrder: (code: string) =>
    requestJson<{ order: OrderRow }>(`/api/orders/lookup?code=${encodeURIComponent(code)}`),
  createCheckout: (payload: { order_code: string; provider: PaymentProvider }) =>
    requestJson<{
      order: OrderRow;
      provider: PaymentProvider;
      session_id: string;
      checkout_url: string;
    }>('/api/payments/checkout', { method: 'POST', body: JSON.stringify(payload) }),
  verifyPayment: (payload: {
    order_code: string;
    provider?: PaymentProvider;
    session_id?: string;
  }) =>
    requestJson<{
      order: OrderRow;
      verified: boolean;
      already_paid: boolean;
      status: string;
    }>('/api/payments/verify', { method: 'POST', body: JSON.stringify(payload) }),
  switchToPickup: (order_code: string) =>
    requestJson<{ order: OrderRow }>('/api/payments/switch-to-pickup', {
      method: 'POST',
      body: JSON.stringify({ order_code }),
    }),
  completeDemoPayment: (payload: { order_code: string; session_id: string }) =>
    requestJson<{ order: OrderRow }>('/api/payments/demo-complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  registerCustomer: (payload: {
    name: string;
    email?: string;
    phone?: string;
    password: string;
    marketing_opt_in?: boolean;
  }) =>
    requestJson<{ customer: CustomerRow; orders: OrderRow[] }>('/api/customers/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  loginCustomer: (payload: { identifier: string; password: string }) =>
    requestJson<{ customer: CustomerRow; orders: OrderRow[] }>('/api/customers/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  admin: {
    verify: (pin: string) =>
      requestJson<{ authenticated: boolean; user: AdminSessionUser }>('/api/admin/verify', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    getReport: (pin: string, date?: string, location?: LocationId | 'all') => {
      const qs = new URLSearchParams();
      if (date) qs.set('date', date);
      if (location) qs.set('location', location);
      const q = qs.toString();
      return requestJson<LabReportResponse>(`/api/admin/report${q ? `?${q}` : ''}`, {
        headers: { 'x-admin-pin': pin },
      });
    },
    updateBatchStatus: (
      pin: string,
      payload: {
        pickup_date: string;
        status: OrderStatus;
        order_id?: string;
        location_id?: LocationId | 'all';
      }
    ) =>
      requestJson<{
        updated_count: number;
        notified_customers: number;
        no_contact_customers: number;
        email_sent: number;
        sms_sent: number;
        whatsapp_sent: number;
        failed_count: number;
        skipped_no_provider_count: number;
      }>('/api/admin/orders/batch-status', {
        method: 'POST',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    getNotificationsConfig: (pin: string) =>
      requestJson<AdminNotificationOverview>('/api/admin/notifications/config', {
        headers: { 'x-admin-pin': pin },
      }),
    updateNotificationsSettings: (pin: string, payload: { lab_report_email: string }) =>
      requestJson<{ lab_report_email: string } & AdminNotificationOverview>(
        '/api/admin/notifications/settings',
        {
          method: 'PUT',
          headers: { 'x-admin-pin': pin },
          body: JSON.stringify(payload),
        }
      ),
    sendLabReportNow: (
      pin: string,
      payload?: { pickup_date?: string; override_recipient?: string }
    ) =>
      requestJson<{ skipped_already_sent: boolean; log: LabDispatchLogRow }>(
        '/api/admin/lab-report/send',
        {
          method: 'POST',
          headers: { 'x-admin-pin': pin },
          body: JSON.stringify(payload || {}),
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
      payload: {
        sync_source_cesate: boolean;
        sync_source_arese: boolean;
        sync_source_garbagnate?: boolean;
        run_sync_now?: boolean;
      }
    ) =>
      requestJson<{ settings: PublicSettings; sync_log?: SyncLogRow; menu: MenuItem[]; logs: SyncLogRow[] }>(
        '/api/admin/sync/sources',
        {
          method: 'PUT',
          headers: { 'x-admin-pin': pin },
          body: JSON.stringify(payload),
        }
      ),
    updateLocationMenuConfig: (
      pin: string,
      payload: {
        location_id: LocationId;
        menu_item_id: string;
        is_enabled?: boolean;
        custom_price?: number | null;
        realign_price?: boolean;
      }
    ) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/location-config', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    saveLocalProduct: (
      pin: string,
      payload: {
        id?: string;
        name: string;
        category: string;
        description: string;
        price: number;
        owner_location_id?: LocationId;
        image_url?: string;
        is_active?: boolean;
      }
    ) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/local', {
        method: 'POST',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    toggleMenuItem: (
      pin: string,
      payload: { id: string; is_active: boolean; price?: number; location_id?: LocationId }
    ) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/toggle', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    updateHours: (pin: string, location_id: LocationId, hours: StoreHoursRow[]) =>
      requestJson<{ hours: StoreHoursRow[] }>('/api/admin/hours', {
        method: 'PUT',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify({ location_id, hours }),
      }),
    saveCalendarOverride: (
      pin: string,
      payload: {
        location_id: LocationId;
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
    deleteCalendarOverride: (pin: string, location_id: LocationId, date: string) =>
      requestJson<{ overrides: CalendarOverrideRow[] }>(
        `/api/admin/calendar-override?location=${encodeURIComponent(location_id)}&date=${encodeURIComponent(date)}`,
        {
          method: 'DELETE',
          headers: { 'x-admin-pin': pin },
        }
      ),
    getCustomers: (pin: string) =>
      requestJson<{ customers: CustomerRow[] }>('/api/admin/customers', {
        headers: { 'x-admin-pin': pin },
      }),
    getUsers: (pin: string) =>
      requestJson<{ users: AdminUserRow[] }>('/api/admin/users', {
        headers: { 'x-admin-pin': pin },
      }),
    saveUser: (
      pin: string,
      payload: {
        id?: string;
        name: string;
        pin: string;
        role: AdminRole;
        location_id?: LocationId | null;
        is_active?: boolean;
      }
    ) =>
      requestJson<{ users: AdminUserRow[] }>('/api/admin/users', {
        method: 'POST',
        headers: { 'x-admin-pin': pin },
        body: JSON.stringify(payload),
      }),
    deleteUser: (pin: string, id: string) =>
      requestJson<{ users: AdminUserRow[] }>(`/api/admin/users?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'x-admin-pin': pin },
      }),
  },
};
