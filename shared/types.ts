export type LocationId = 'cesate' | 'garbagnate' | 'arese';
export type AdminRole = 'super_admin' | 'manager' | 'warehouse' | 'staff' | 'lab';
export type MenuSource =
  | 'pizzorto_cesate'
  | 'pizzorto_arese'
  | 'pizzorto_garbagnate'
  | 'pizzorto_master'
  | 'local'
  | 'dropsync'
  | 'manual_bottega';
export type ProductChannel = 'point_forno' | 'bottega_dropship';
export type PricingMode = 'markup_pct' | 'manual';
export type BottegaFulfillmentMethod =
  | 'pickup_cesate'
  | 'pickup_garbagnate'
  | 'pickup_arese'
  | 'home_delivery';
export type BottegaItemFulfillmentType = 'local_stock' | 'weekly_batch';
export type BottegaLogisticsStatus =
  | 'pending'
  | 'received_at_hub'
  | 'received_at_point'
  | 'picked_up'
  | 'cancelled';
export type SyncStatus = 'active' | 'removed_from_source' | 'source_disabled' | 'local';
export type OrderStatus = 'pending' | 'sent_to_lab' | 'ready_for_pickup' | 'picked_up' | 'cancelled';
export type PaymentStatus =
  | 'pay_on_pickup'
  | 'pending_phase2'
  | 'awaiting_payment'
  | 'paid'
  | 'partially_refunded'
  | 'refunded';
export type PaymentProvider = 'stripe' | 'dropsync_stripe' | 'revolut' | 'satispay' | 'demo';
export type PaymentChoice = 'pay_on_pickup' | 'pay_online';
export type NotificationChannel = 'email' | 'sms' | 'whatsapp' | 'dropsync';

export interface LocationRow {
  id: LocationId;
  name: string;
  short_name: string;
  address: string;
  phone: string;
  order_prefix: string;
  pizzorto_slug: string;
  is_active: number;
  sort_order: number;
  created_at: string;
}

export interface AdminUserRow {
  id: string;
  name: string;
  pin?: string;
  pin_configured?: boolean;
  pin_updated_at?: string | null;
  token_version?: number;
  role: AdminRole;
  location_id: LocationId | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface AdminSessionUser {
  id: string;
  name: string;
  role: AdminRole;
  location_id: LocationId | null;
}

export interface LocationMenuConfig {
  is_enabled: boolean;
  custom_price: number | null;
  manual_override: boolean;
}

export interface BottegaVariantRow {
  id: string;
  menu_item_id: string;
  external_variant_id: string;
  sku: string | null;
  title: string;
  options_json: string;
  supplier_price: number | null;
  manual_price: number | null;
  pricing_mode: PricingMode;
  price: number;
  availability: string;
  supplier_stock_qty: number | null;
  min_stock?: number;
  image_url: string | null;
  sort_order: number;
  is_active: number;
  updated_at: string;
  stock_by_warehouse?: Record<LocationId, number>;
}

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number; // Listino unico di vendita (uguale su tutti i Point)
  official_price?: number | null;
  canonical_slug?: string | null;
  source: MenuSource;
  source_url: string | null;
  source_presence?: string; // JSON array of LocationId present on pizzorto.it
  owner_location_id?: LocationId | null; // non-null for exclusive local products
  is_active: number; // 1 = ordinabile, 0 = disattivato / non ordinabile
  manual_override: number;
  sync_status: SyncStatus;
  image_url: string | null;
  sort_order: number;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
  location_configs?: Record<LocationId, LocationMenuConfig>;
  enabled_locations?: LocationId[];
  min_stock?: number;
  // Fase 3: Bottega Tipica / DropSync
  channel?: ProductChannel;
  external_id?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  supplier_sku?: string | null;
  supplier_price?: number | null;
  pricing_mode?: PricingMode;
  markup_pct?: number | null;
  supplier_availability?: string | null;
  has_variants?: number;
  missing_price?: number;
  dropsync_updated_at?: string | null;
  variants?: BottegaVariantRow[];
  stock_by_warehouse?: Record<LocationId, number>;
  // DropSync B2B v2.1 extended metadata
  brand?: string | null;
  ean_gtin?: string | null;
  unit_measure?: string | null;
  pack_quantity?: number | null;
  format?: string | null;
  category_slug?: string | null;
  region?: string | null;
  is_new?: number;
  short_description?: string | null;
  long_description?: string | null;
  price_net?: number | null;
  vat_rate?: number | null;
  images_json?: string | null;
  attributes_json?: string | null;
  is_orderable?: number;
}

export interface LocationMenuItemRow {
  location_id: LocationId;
  menu_item_id: string;
  is_enabled: number;
  custom_price: number | null;
  manual_override: number;
  updated_at: string;
}

export interface StoreHoursRow {
  location_id?: LocationId;
  day_of_week: number; // 0 = Domenica .. 6 = Sabato
  is_open: number;
  open_morning: string;
  close_morning: string;
  open_afternoon: string;
  close_afternoon: string;
  pickup_slots: string; // JSON array string
}

export interface CalendarOverrideRow {
  location_id?: LocationId;
  date: string; // YYYY-MM-DD
  is_open: number;
  open_morning: string | null;
  close_morning: string | null;
  open_afternoon: string | null;
  close_afternoon: string | null;
  pickup_slots: string | null;
  note: string;
  updated_at: string;
}

export interface AvailablePickupDate {
  date: string; // YYYY-MM-DD
  weekday_name: string;
  formatted_date: string;
  hours_summary: string;
  pickup_slots: string[];
  is_override: boolean;
  override_note: string;
}

export interface AvailabilityResponse {
  location_id: LocationId;
  rome_date: string;
  rome_time: string;
  rome_hour: number;
  cutoff_hour: number;
  consolidation_hour: number;
  is_after_cutoff: boolean;
  is_in_consolidation_buffer: boolean;
  is_consolidated: boolean;
  earliest_candidate_date: string;
  available_dates: AvailablePickupDate[];
}

export interface SyncLogRow {
  id: string;
  ran_at: string;
  trigger_type: 'cron' | 'manual' | 'source_toggle';
  cesate_enabled: number;
  arese_enabled: number;
  garbagnate_enabled?: number;
  added_count: number;
  reactivated_count: number;
  deactivated_count: number;
  unchanged_count: number;
  details_json: string;
  status: 'success' | 'partial' | 'error';
  error_message: string | null;
}

export interface OrderItemRow {
  id: string;
  order_id: string;
  menu_item_id: string;
  item_name: string;
  category: string;
  source: MenuSource;
  quantity: number;
  unit_price: number;
  line_total: number;
  variant_id?: string | null;
  variant_label?: string | null;
  fulfillment_type?: BottegaItemFulfillmentType | null;
  batch_week?: string | null;
  logistics_status?: BottegaLogisticsStatus | null;
}

export interface OrderNotificationEntry {
  at: string;
  channel: 'email' | 'sms_ready' | 'sms' | 'whatsapp' | 'none';
  recipient: string | null;
  message: string;
  status?: 'sent' | 'failed' | 'skipped' | 'queued';
  provider?: string;
}

export interface NotificationDeliveryRow {
  id: string;
  order_id: string | null;
  event_type:
    | 'order_confirmed'
    | 'payment_paid'
    | 'ready_for_pickup'
    | 'lab_consolidated'
    | 'dropsync_order_dispatch';
  channel: NotificationChannel;
  provider: string;
  recipient: string;
  subject: string | null;
  body_preview: string;
  status: 'sent' | 'failed' | 'skipped';
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
}

export interface PaymentTransactionRow {
  id: string;
  order_id: string;
  provider: PaymentProvider;
  provider_session_id: string;
  provider_payment_intent: string | null;
  amount_cents: number;
  currency: string;
  status: 'created' | 'paid' | 'failed' | 'expired' | 'refunded';
  checkout_url: string | null;
  last_event_id: string | null;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

export interface LabDispatchLogRow {
  id: string;
  pickup_date: string;
  dispatch_type: 'auto_19' | 'manual';
  recipient_email: string;
  total_orders: number;
  total_items: number;
  status: 'sent' | 'failed' | 'skipped';
  provider_message_id: string | null;
  error_message: string | null;
  sent_at: string;
}

export interface PaymentCapabilities {
  stripe: boolean;
  dropsync_stripe?: boolean;
  dropsync_checkout_mode?: 'sandbox' | 'live';
  revolut: boolean;
  satispay: boolean;
  demo_mode: boolean;
  active_providers: PaymentProvider[];
}

export interface NotificationCapabilities {
  email_provider: 'resend' | 'brevo' | 'none';
  sms_provider: 'twilio' | 'none';
  whatsapp_provider: 'twilio' | 'whatsapp_cloud' | 'none';
  lab_report_email: string;
}

export interface OrderRow {
  id: string;
  order_code: string;
  location_id: LocationId;
  location_name?: string;
  location_address?: string;
  location_phone?: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  is_guest: number;
  marketing_opt_in: number;
  pickup_date: string;
  pickup_slot: string;
  notes: string;
  total_amount: number;
  payment_required: number;
  payment_status: PaymentStatus;
  payment_provider: string | null;
  payment_reference: string | null;
  payment_checkout_url?: string | null;
  paid_at: string | null;
  ready_notified_at?: string | null;
  status: OrderStatus;
  notification_log: string;
  created_at: string;
  updated_at: string;
  items?: OrderItemRow[];
  notifications?: NotificationDeliveryRow[];
  order_token?: string;
  requires_verification?: boolean;
  verification_unavailable?: boolean;
  // Fase 3: Bottega Tipica / Dropshipping
  channel?: ProductChannel;
  fulfillment_method?: BottegaFulfillmentMethod | null;
  delivery_address?: string | null;
  delivery_fee?: number;
  subtotal_amount?: number | null;
  batch_week?: string | null;
  refunded_amount_cents?: number;
  refunded_at?: string | null;
  dropsync_order_id?: string | null;
  dropsync_checkout_session_id?: string | null;
  application_fee_cents?: number | null;
}

export interface DropSyncCategoryRow {
  id: string;
  slug: string;
  name: string;
  parent_id: string | null;
  full_path: string | null;
  sort_order: number;
  is_active: number;
  products_count: number;
  updated_at: string;
}

export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  marketing_opt_in: number;
  is_registered: number;
  created_at: string;
  updated_at: string;
}

export interface AggregatedProductLine {
  menu_item_id: string;
  item_name: string;
  category: string;
  source: MenuSource;
  total_quantity: number;
  total_revenue: number;
  order_count: number;
  by_location: Record<LocationId, number>;
}

export interface LocationSortingSlip {
  location: LocationRow;
  total_orders: number;
  total_items: number;
  items: Array<{
    menu_item_id: string;
    item_name: string;
    category: string;
    total_quantity: number;
  }>;
}

export interface LabReportResponse {
  pickup_date: string;
  location_id: LocationId | 'all';
  hide_prices: boolean;
  total_orders: number;
  total_items: number;
  total_revenue: number;
  orders_by_location: Record<LocationId, number>;
  items_by_location: Record<LocationId, number>;
  status_counts: Record<OrderStatus, number>;
  aggregated_items: AggregatedProductLine[];
  location_breakdowns: LocationSortingSlip[];
  orders: OrderRow[];
  unpaid_pending_orders?: OrderRow[];
  unpaid_pending_count?: number;
  consolidation_status: {
    cutoff_hour: number;
    consolidation_hour: number;
    rome_time: string;
    phase: 'collecting' | 'buffer_18_19' | 'consolidated_19';
  };
  email_preview_subject: string;
  email_preview_body: string;
}

export interface BottegaSupplierRow {
  id: string;
  name: string;
  domain: string;
  base_url: string;
  strategy: string;
  product_count: number;
  is_active: number;
  default_markup_pct: number;
  enabled_cesate?: number;
  enabled_garbagnate?: number;
  enabled_arese?: number;
  delivery_hub: LocationId;
  cutoff_dow: number;
  cutoff_time: string;
  last_synced_at: string | null;
  last_cursor: string | null;
  last_etag: string | null;
  updated_at: string;
}

export interface CatalogSourceRow {
  id: string;
  kind: 'pizzorto' | 'dropsync' | 'manual_import';
  name: string;
  description: string;
  url_or_domain: string;
  is_active: boolean;
  markup_pct: number;
  enabled_cesate: boolean;
  enabled_garbagnate: boolean;
  enabled_arese: boolean;
  product_count: number;
  last_synced_at: string | null;
  updated_at: string;
}

export interface UnifiedListinoRow {
  row_key: string; // `${menu_item_id}` or `${menu_item_id}::${variant_id}`
  menu_item_id: string;
  variant_id: string | null;
  variant_title: string | null;
  sku: string | null;
  channel: ProductChannel;
  name: string;
  category: string;
  description: string;
  image_url: string | null;
  source_id: string;
  source_label: string;
  base_price: number | null;
  source_markup_pct: number | null;
  calculated_price: number | null;
  selling_price: number;
  pricing_mode: PricingMode;
  min_stock: number;
  is_active: boolean;
  missing_price: boolean;
  enabled_locations: LocationId[];
  owner_location_id: LocationId | null;
  updated_at: string;
}

export interface BottegaMinStockAlert {
  warehouse_id: LocationId;
  menu_item_id: string;
  variant_id: string;
  item_name: string;
  variant_title: string | null;
  category: string;
  supplier_name: string | null;
  available_quantity: number;
  min_stock: number;
  deficit: number;
}

export interface BottegaSyncLogRow {
  id: string;
  ran_at: string;
  trigger_type: 'cron' | 'manual' | 'manual_import';
  sources_count: number;
  added_count: number;
  updated_count: number;
  deactivated_count: number;
  missing_price_count: number;
  status: 'success' | 'partial' | 'error';
  error_message: string | null;
  details_json: string;
}

export interface BottegaWarehouseStockRow {
  warehouse_id: LocationId;
  menu_item_id: string;
  variant_id: string;
  quantity: number;
  reserved_quantity: number;
  available_quantity: number;
  min_stock?: number;
  updated_at: string;
  item_name?: string;
  variant_title?: string | null;
  category?: string;
  supplier_name?: string | null;
  supplier_sku?: string | null;
}

export interface BottegaStockMovementRow {
  id: string;
  warehouse_id: LocationId;
  menu_item_id: string;
  variant_id: string;
  movement_type: string;
  quantity_delta: number;
  batch_week: string | null;
  reference_id: string | null;
  actor_id: string | null;
  note: string;
  created_at: string;
  item_name?: string;
  variant_title?: string | null;
}

export interface BottegaPointRequestRow {
  id: string;
  batch_week: string;
  location_id: LocationId;
  menu_item_id: string;
  variant_id: string;
  quantity: number;
  logistics_status: 'requested' | 'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled';
  requested_by: string | null;
  note: string;
  created_at: string;
  updated_at: string;
  item_name?: string;
  variant_title?: string | null;
  category?: string;
  supplier_name?: string | null;
  supplier_sku?: string | null;
}

export interface BottegaBatchLineSummary {
  key: string; // `${menu_item_id}::${variant_id}`
  menu_item_id: string;
  variant_id: string;
  item_name: string;
  variant_title: string | null;
  category: string;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_sku: string | null;
  supplier_price: number | null;
  selling_price: number;
  customer_qty: number;
  point_stock_qty: number;
  total_to_order_qty: number;
  garbagnate_available_stock: number;
  by_location_customer: Record<LocationId, number>;
  by_location_stock: Record<LocationId, number>;
}

export interface FornoPointRequestRow {
  id: string;
  order_id: string;
  order_code: string;
  location_id: LocationId;
  pickup_date: string;
  menu_item_id: string;
  item_name: string;
  category: string;
  quantity: number;
  order_status: OrderStatus;
  note: string;
  requested_by: string;
  created_at: string;
  updated_at: string;
}

export interface BottegaLogisticsOverview {
  current_batch_week: string;
  selected_batch_week: string;
  cutoff_label: string;
  next_cutoff_iso: string;
  default_forno_pickup_date?: string;
  suppliers: BottegaSupplierRow[];
  sync_logs: BottegaSyncLogRow[];
  missing_price_items: MenuItem[];
  warehouse_stock: BottegaWarehouseStockRow[];
  below_min_stock_alerts: BottegaMinStockAlert[];
  recent_movements: BottegaStockMovementRow[];
  batch_aggregate_lines: BottegaBatchLineSummary[];
  point_requests: BottegaPointRequestRow[];
  forno_point_requests?: FornoPointRequestRow[];
  orders: OrderRow[];
  unpaid_pending_orders: OrderRow[];
  total_batch_revenue: number;
  total_batch_supplier_cost: number;
  hide_financials?: boolean;
}

export interface BottegaSettings {
  markup_pct: number;
  delivery_fee: number;
  free_delivery_threshold: number;
  cutoff_dow: number;
  cutoff_time: string;
  last_sync_at: string | null;
  next_batch_week: string;
  cutoff_label: string;
  dropsync_configured?: boolean;
}

export interface PublicSettings {
  point_name: string;
  point_address: string;
  point_phone: string;
  cutoff_hour: number;
  consolidation_hour: number;
  payment_threshold_eur: number;
  sync_source_cesate: boolean;
  sync_source_arese: boolean;
  sync_source_garbagnate: boolean;
  last_sync_at: string | null;
  lab_report_email?: string;
  payment_capabilities?: PaymentCapabilities;
  bottega?: BottegaSettings;
}

