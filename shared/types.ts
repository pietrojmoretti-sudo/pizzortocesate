export type LocationId = 'cesate' | 'garbagnate' | 'arese';
export type AdminRole = 'super_admin' | 'manager' | 'staff' | 'lab';
export type MenuSource =
  | 'pizzorto_cesate'
  | 'pizzorto_arese'
  | 'pizzorto_garbagnate'
  | 'pizzorto_master'
  | 'local';
export type SyncStatus = 'active' | 'removed_from_source' | 'source_disabled' | 'local';
export type OrderStatus = 'pending' | 'sent_to_lab' | 'ready_for_pickup' | 'picked_up' | 'cancelled';
export type PaymentStatus = 'pay_on_pickup' | 'pending_phase2' | 'awaiting_payment' | 'paid';
export type PaymentProvider = 'stripe' | 'revolut' | 'satispay' | 'demo';
export type PaymentChoice = 'pay_on_pickup' | 'pay_online';
export type NotificationChannel = 'email' | 'sms' | 'whatsapp';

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
  pin: string;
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

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number; // In storefront location view: effective_price; in master view: official/base price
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
  event_type: 'order_confirmed' | 'payment_paid' | 'ready_for_pickup' | 'lab_consolidated';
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
}
