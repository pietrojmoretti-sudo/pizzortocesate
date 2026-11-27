import type {
  AdminRole,
  AdminSessionUser,
  AdminUserRow,
  AvailabilityResponse,
  BottegaFulfillmentMethod,
  BottegaLogisticsOverview,
  BottegaLogisticsStatus,
  BottegaPointRequestRow,
  BottegaSettings,
  BottegaSyncLogRow,
  CalendarOverrideRow,
  CatalogSourceRow,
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
  ProductChannel,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
  UnifiedListinoRow,
} from '../../shared/types';

export interface BootstrapPayload {
  settings: PublicSettings;
  locations: LocationRow[];
  active_location_id: LocationId | null;
  availability_by_location: Record<LocationId, AvailabilityResponse>;
  availability: AvailabilityResponse;
  menu: MenuItem[];
  bottega_menu: MenuItem[];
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

let adminPreviewToken: string | null = null;
let onAdminUnauthorizedCallback: (() => void) | null = null;

export function setAdminUnauthorizedHandler(handler: (() => void) | null): void {
  onAdminUnauthorizedCallback = handler;
}

function getAdminAuthHeaders(): Record<string, string> {
  return adminPreviewToken ? { Authorization: `Bearer ${adminPreviewToken}` } : {};
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const isAdminRoute = url.startsWith('/api/admin');
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(isAdminRoute ? getAdminAuthHeaders() : {}),
      ...(options.headers || {}),
    },
  });
  if (
    res.status === 401 &&
    isAdminRoute &&
    !url.startsWith('/api/admin/verify') &&
    !url.startsWith('/api/admin/session')
  ) {
    adminPreviewToken = null;
    onAdminUnauthorizedCallback?.();
  }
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
  getMenu: (location?: LocationId | null, includeInactive = true, channel: ProductChannel = 'point_forno') =>
    requestJson<{ items: MenuItem[] }>(
      `/api/menu?includeInactive=${includeInactive ? 'true' : 'false'}&channel=${encodeURIComponent(
        channel
      )}${location ? `&location=${encodeURIComponent(location)}` : ''}`
    ),
  getBottegaMenu: (includeInactive = false) =>
    requestJson<{ items: MenuItem[] }>(
      `/api/bottega/menu?includeInactive=${includeInactive ? 'true' : 'false'}`
    ),
  createOrder: (payload: {
    location_id: LocationId;
    channel?: ProductChannel;
    fulfillment_method?: BottegaFulfillmentMethod;
    delivery_address?: string;
    customer_name: string;
    customer_phone?: string;
    customer_email?: string;
    customer_id?: string | null;
    is_guest: boolean;
    marketing_opt_in?: boolean;
    pickup_date?: string;
    pickup_slot?: string;
    notes?: string;
    payment_choice?: PaymentChoice;
    items: Array<{ menu_item_id: string; variant_id?: string | null; quantity: number }>;
  }) => requestJson<{ order: OrderRow }>('/api/orders', { method: 'POST', body: JSON.stringify(payload) }),
  lookupOrder: (code: string, opts?: { token?: string; verify?: string }) => {
    const qs = new URLSearchParams({ code });
    if (opts?.token) qs.set('token', opts.token);
    if (opts?.verify) qs.set('verify', opts.verify);
    return requestJson<{ order: OrderRow }>(`/api/orders/lookup?${qs.toString()}`);
  },
  createCheckout: (payload: {
    order_code: string;
    provider: PaymentProvider;
    order_token?: string;
    verify?: string;
  }) =>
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
    order_token?: string;
    verify?: string;
  }) =>
    requestJson<{
      order: OrderRow;
      verified: boolean;
      already_paid: boolean;
      status: string;
    }>('/api/payments/verify', { method: 'POST', body: JSON.stringify(payload) }),
  switchToPickup: (order_code: string, opts?: { order_token?: string; verify?: string }) =>
    requestJson<{ order: OrderRow }>('/api/payments/switch-to-pickup', {
      method: 'POST',
      body: JSON.stringify({ order_code, ...opts }),
    }),
  completeDemoPayment: (payload: {
    order_code: string;
    session_id: string;
    order_token?: string;
    verify?: string;
  }) =>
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
  getCustomerSession: () =>
    requestJson<{ authenticated: boolean; customer: CustomerRow | null; orders: OrderRow[] }>(
      '/api/customers/me'
    ),
  logoutCustomer: () =>
    requestJson<{ ok: boolean }>('/api/customers/logout', { method: 'POST' }),

  admin: {
    verify: async (pin: string) => {
      const data = await requestJson<{
        authenticated: boolean;
        user: AdminSessionUser;
        preview_token?: string;
      }>('/api/admin/verify', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      });
      adminPreviewToken =
        typeof data.preview_token === 'string' && data.preview_token ? data.preview_token : null;
      return { authenticated: data.authenticated, user: data.user };
    },
    getSession: () =>
      requestJson<{ authenticated: boolean; user: AdminSessionUser | null }>('/api/admin/session'),
    logout: async () => {
      try {
        return await requestJson<{ ok: boolean }>('/api/admin/logout', {
          method: 'POST',
        });
      } finally {
        adminPreviewToken = null;
      }
    },
    getReport: (date?: string, location?: LocationId | 'all') => {
      const qs = new URLSearchParams();
      if (date) qs.set('date', date);
      if (location) qs.set('location', location);
      const q = qs.toString();
      return requestJson<LabReportResponse>(`/api/admin/report${q ? `?${q}` : ''}`);
    },
    updateBatchStatus: (payload: {
      pickup_date: string;
      status: OrderStatus;
      order_id?: string;
      location_id?: LocationId | 'all';
    }) =>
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
        body: JSON.stringify(payload),
      }),
    getNotificationsConfig: () =>
      requestJson<AdminNotificationOverview>('/api/admin/notifications/config'),
    updateNotificationsSettings: (payload: { lab_report_email: string }) =>
      requestJson<{ lab_report_email: string } & AdminNotificationOverview>(
        '/api/admin/notifications/settings',
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      ),
    sendLabReportNow: (payload?: { pickup_date?: string; override_recipient?: string }) =>
      requestJson<{ skipped_already_sent: boolean; log: LabDispatchLogRow }>(
        '/api/admin/lab-report/send',
        {
          method: 'POST',
          body: JSON.stringify(payload || {}),
        }
      ),
    runSync: (target: 'forno' | 'dropsync' | 'all' = 'forno', fullReconcile = false) =>
      requestJson<{
        sync_log?: SyncLogRow;
        bottega_sync_log?: BottegaSyncLogRow;
        menu: MenuItem[];
        logs: SyncLogRow[];
        bottega_logs?: BottegaSyncLogRow[];
        sources?: CatalogSourceRow[];
        settings: PublicSettings;
      }>('/api/admin/sync', {
        method: 'POST',
        body: JSON.stringify({ target, full_reconcile: fullReconcile }),
      }),
    getSyncLogs: () =>
      requestJson<{ logs: SyncLogRow[]; bottega_logs?: BottegaSyncLogRow[] }>('/api/admin/sync/logs'),
    getCatalogSources: () =>
      requestJson<{ sources: CatalogSourceRow[]; bottega_logs: BottegaSyncLogRow[] }>(
        '/api/admin/catalog/sources'
      ),
    updateCatalogSource: (payload: {
      id: string;
      is_active?: boolean;
      markup_pct?: number;
      enabled_cesate?: boolean;
      enabled_garbagnate?: boolean;
      enabled_arese?: boolean;
    }) =>
      requestJson<{
        source: CatalogSourceRow;
        sources: CatalogSourceRow[];
        settings: PublicSettings;
        menu: MenuItem[];
      }>('/api/admin/catalog/sources', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    getListino: () => requestJson<{ items: UnifiedListinoRow[] }>('/api/admin/listino'),
    updateListinoItem: (payload: {
      menu_item_id: string;
      variant_id?: string | null;
      action?: 'recalculate';
      price?: number;
      min_stock?: number;
      is_active?: boolean;
    }) =>
      requestJson<{ item: UnifiedListinoRow }>('/api/admin/listino/item', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    updateSyncSources: (payload: {
      sync_source_cesate: boolean;
      sync_source_arese: boolean;
      sync_source_garbagnate?: boolean;
      run_sync_now?: boolean;
    }) =>
      requestJson<{
        settings: PublicSettings;
        sync_log?: SyncLogRow;
        menu: MenuItem[];
        logs: SyncLogRow[];
        sources?: CatalogSourceRow[];
      }>('/api/admin/sync/sources', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    updateLocationMenuConfig: (payload: {
      location_id: LocationId;
      menu_item_id: string;
      is_enabled?: boolean;
      custom_price?: number | null;
      realign_price?: boolean;
    }) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/location-config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    saveLocalProduct: (payload: {
      id?: string;
      name: string;
      category: string;
      description: string;
      price: number;
      owner_location_id?: LocationId;
      image_url?: string;
      is_active?: boolean;
    }) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/local', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    toggleMenuItem: (payload: {
      id: string;
      is_active: boolean;
      price?: number;
      location_id?: LocationId;
    }) =>
      requestJson<{ item: MenuItem }>('/api/admin/menu/toggle', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    updateHours: (location_id: LocationId, hours: StoreHoursRow[]) =>
      requestJson<{ hours: StoreHoursRow[] }>('/api/admin/hours', {
        method: 'PUT',
        body: JSON.stringify({ location_id, hours }),
      }),
    saveCalendarOverride: (payload: {
      location_id: LocationId;
      date: string;
      is_open: boolean;
      open_morning?: string;
      close_morning?: string;
      open_afternoon?: string;
      close_afternoon?: string;
      pickup_slots?: string[];
      note?: string;
    }) =>
      requestJson<{ overrides: CalendarOverrideRow[] }>('/api/admin/calendar-override', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    deleteCalendarOverride: (location_id: LocationId, date: string) =>
      requestJson<{ overrides: CalendarOverrideRow[] }>(
        `/api/admin/calendar-override?location=${encodeURIComponent(location_id)}&date=${encodeURIComponent(date)}`,
        {
          method: 'DELETE',
        }
      ),
    getCustomers: () => requestJson<{ customers: CustomerRow[] }>('/api/admin/customers'),
    getUsers: () => requestJson<{ users: AdminUserRow[] }>('/api/admin/users'),
    saveUser: (payload: {
      id?: string;
      name: string;
      pin?: string;
      role: AdminRole;
      location_id?: LocationId | null;
      is_active?: boolean;
    }) =>
      requestJson<{ users: AdminUserRow[] }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deleteUser: (id: string) =>
      requestJson<{ users: AdminUserRow[] }>(`/api/admin/users?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    bottega: {
      getOverview: (params?: { batch_week?: string; location?: LocationId | 'all' }) => {
        const qs = new URLSearchParams();
        if (params?.batch_week) qs.set('batch_week', params.batch_week);
        if (params?.location) qs.set('location', params.location);
        const q = qs.toString();
        return requestJson<{
          overview: BottegaLogisticsOverview;
          catalog: MenuItem[];
          forno_catalog?: MenuItem[];
          settings: BottegaSettings;
        }>(`/api/admin/bottega/overview${q ? `?${q}` : ''}`);
      },
      sync: (fullReconcile = false) =>
        requestJson<{
          sync_log: BottegaSyncLogRow;
          overview: BottegaLogisticsOverview;
          catalog: MenuItem[];
          settings: BottegaSettings;
        }>('/api/admin/bottega/sync', {
          method: 'POST',
          body: JSON.stringify({ full_reconcile: fullReconcile }),
        }),
      manualImport: (payload: {
        format: 'json' | 'csv';
        payload: unknown;
        supplier_name?: string;
      }) =>
        requestJson<{
          sync_log: BottegaSyncLogRow;
          overview: BottegaLogisticsOverview;
          catalog: MenuItem[];
          settings: BottegaSettings;
        }>('/api/admin/bottega/import', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      updatePricing: (payload: {
        menu_item_id: string;
        variant_id?: string | null;
        pricing_mode?: 'markup_pct' | 'manual';
        manual_price?: number | null;
        is_active?: boolean;
      }) =>
        requestJson<{ item: MenuItem }>('/api/admin/bottega/pricing', {
          method: 'PUT',
          body: JSON.stringify(payload),
        }),
      updateSettings: (payload: {
        delivery_fee?: number;
        free_delivery_threshold?: number;
        cutoff_dow?: number;
        cutoff_time?: string;
        markup_pct?: number;
      }) =>
        requestJson<{ settings: BottegaSettings }>('/api/admin/bottega/settings', {
          method: 'PUT',
          body: JSON.stringify(payload),
        }),
      createPointRequest: (payload: {
        channel?: 'bottega_dropship' | 'point_forno';
        location_id?: LocationId;
        menu_item_id: string;
        variant_id?: string;
        quantity: number;
        batch_week?: string;
        pickup_date?: string;
        note?: string;
      }) =>
        requestJson<{
          channel?: 'bottega_dropship' | 'point_forno';
          request?: BottegaPointRequestRow;
          forno_order?: OrderRow | null;
          message?: string;
        }>('/api/admin/bottega/point-requests', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      updateLogistics: (payload: {
        target_type:
          | 'order_item'
          | 'order'
          | 'point_request'
          | 'batch_hub_arrival'
          | 'forno_stock_item';
        target_id: string;
        action: Extract<
          BottegaLogisticsStatus,
          'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled'
        >;
      }) =>
        requestJson<{ updated_count: number; message: string }>('/api/admin/bottega/logistics', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      markOrderPaid: (order_id: string) =>
        requestJson<{ order: OrderRow; already_paid: boolean; message: string }>(
          '/api/admin/bottega/mark-paid',
          {
            method: 'POST',
            body: JSON.stringify({ order_id }),
          }
        ),
      adjustStock: (payload: {
        warehouse_id: LocationId;
        menu_item_id: string;
        variant_id?: string;
        quantity_delta: number;
        movement_type?: 'load_from_supplier' | 'manual_adjust';
        batch_week?: string | null;
        note?: string;
      }) =>
        requestJson<{ ok: boolean }>('/api/admin/bottega/stock/adjust', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      transferStock: (payload: {
        from_warehouse_id: LocationId;
        to_warehouse_id: LocationId;
        menu_item_id: string;
        variant_id?: string;
        quantity: number;
        batch_week?: string | null;
        note?: string;
      }) =>
        requestJson<{ ok: boolean }>('/api/admin/bottega/stock/transfer', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      getBatchCsvUrl: (batchWeek: string) =>
        `/api/admin/bottega/batch/csv?batch_week=${encodeURIComponent(batchWeek)}`,
      downloadBatchCsv: async (batchWeek: string): Promise<void> => {
        const url = `/api/admin/bottega/batch/csv?batch_week=${encodeURIComponent(batchWeek)}`;
        const res = await fetch(url, {
          credentials: 'same-origin',
          headers: getAdminAuthHeaders(),
        });
        if (!res.ok) {
          if (res.status === 401) {
            adminPreviewToken = null;
            onAdminUnauthorizedCallback?.();
          }
          let errMsg = `Errore download CSV (${res.status})`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // ignore non-json error
          }
          throw new Error(errMsg);
        }
        const blob = await res.blob();
        const disposition = res.headers.get('content-disposition') || '';
        const match = /filename="?([^";\n]+)"?/i.exec(disposition);
        const filename = match?.[1] || `bottega-lotto-${batchWeek}.csv`;
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(blobUrl);
      },
      submitDropSyncOrder: (batchWeek: string, notes?: string) =>
        requestJson<{
          batch_week: string;
          external_order_ref: string;
          submitted_items_count: number;
          skipped_items: Array<{ item_name: string; reason: string }>;
          dropsync_order: {
            id: string;
            external_order_ref: string;
            status: string;
            total_gross?: number;
          };
        }>('/api/admin/bottega/dropsync-order', {
          method: 'POST',
          body: JSON.stringify({ batch_week: batchWeek, notes }),
        }),
      listDropSyncOrders: (params?: { status?: string; limit?: number; offset?: number }) => {
        const qs = new URLSearchParams();
        if (params?.status) qs.set('status', params.status);
        if (params?.limit) qs.set('limit', String(params.limit));
        if (params?.offset) qs.set('offset', String(params.offset));
        const q = qs.toString();
        return requestJson<{ orders: unknown[] }>(
          `/api/admin/bottega/dropsync-orders${q ? `?${q}` : ''}`
        );
      },
    },
  },
};
