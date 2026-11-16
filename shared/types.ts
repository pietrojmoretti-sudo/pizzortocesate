export type MenuSource = 'pizzorto_cesate' | 'pizzorto_arese' | 'local';
export type SyncStatus = 'active' | 'removed_from_source' | 'source_disabled' | 'local';
export type OrderStatus = 'pending' | 'sent_to_lab' | 'ready_for_pickup' | 'picked_up' | 'cancelled';

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  source: MenuSource;
  source_url: string | null;
  is_active: number; // 1 = ordinabile, 0 = disattivato / non ordinabile
  manual_override: number;
  sync_status: SyncStatus;
  image_url: string | null;
  sort_order: number;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoreHoursRow {
  day_of_week: number; // 0 = Domenica .. 6 = Sabato
  is_open: number;
  open_morning: string;
  close_morning: string;
  open_afternoon: string;
  close_afternoon: string;
  pickup_slots: string; // JSON array string
}

export interface CalendarOverrideRow {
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
  rome_date: string;
  rome_time: string;
  rome_hour: number;
  cutoff_hour: number;
  is_after_cutoff: boolean;
  earliest_candidate_date: string;
  available_dates: AvailablePickupDate[];
}

export interface SyncLogRow {
  id: string;
  ran_at: string;
  trigger_type: 'cron' | 'manual' | 'source_toggle';
  cesate_enabled: number;
  arese_enabled: number;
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
  channel: 'email' | 'sms_ready' | 'none';
  recipient: string | null;
  message: string;
}

export interface OrderRow {
  id: string;
  order_code: string;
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
  status: OrderStatus;
  notification_log: string;
  created_at: string;
  updated_at: string;
  items?: OrderItemRow[];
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
}

export interface LabReportResponse {
  pickup_date: string;
  total_orders: number;
  total_items: number;
  total_revenue: number;
  status_counts: Record<OrderStatus, number>;
  aggregated_items: AggregatedProductLine[];
  orders: OrderRow[];
  email_preview_subject: string;
  email_preview_body: string;
}

export interface PublicSettings {
  point_name: string;
  point_address: string;
  point_phone: string;
  cutoff_hour: number;
  sync_source_cesate: boolean;
  sync_source_arese: boolean;
  last_sync_at: string | null;
}
