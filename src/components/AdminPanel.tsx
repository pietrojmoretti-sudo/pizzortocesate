import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Bell,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Info,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AdminRole,
  AdminSessionUser,
  AdminUserRow,
  AvailabilityResponse,
  BottegaSyncLogRow,
  CalendarOverrideRow,
  CatalogSourceRow,
  CustomerRow,
  LabReportResponse,
  LocationId,
  LocationRow,
  MenuItem,
  OrderStatus,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
  UnifiedListinoRow,
} from '../../shared/types';
import { sanitizeCsvCell } from '../../shared/security';
import { api, formatEuro, setAdminUnauthorizedHandler, type AdminNotificationOverview } from '../lib/api';
import { BottegaAdminSection } from './BottegaAdminSection';

interface AdminPanelProps {
  locations: LocationRow[];
  settings: PublicSettings | null;
  availabilityByLocation: Record<LocationId, AvailabilityResponse> | null;
  menu: MenuItem[];
  hoursByLocation: Record<LocationId, StoreHoursRow[]> | null;
  overridesByLocation: Record<LocationId, CalendarOverrideRow[]> | null;
  onDataChanged: () => Promise<void>;
}

const WEEKDAY_NAMES = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
const MONTHS_IT = [
  'Gennaio',
  'Febbraio',
  'Marzo',
  'Aprile',
  'Maggio',
  'Giugno',
  'Luglio',
  'Agosto',
  'Settembre',
  'Ottobre',
  'Novembre',
  'Dicembre',
];

const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: 'Super Admin',
  manager: 'Manager di Sede',
  warehouse: 'Magazzino Hub',
  staff: 'Dipendente Sede',
  lab: 'Laboratorio Centrale',
};

const STATUS_LABEL_IT: Record<OrderStatus, string> = {
  pending: 'In attesa',
  sent_to_lab: 'Inviato al lab',
  ready_for_pickup: 'Pronto al Point',
  picked_up: 'Ritirato',
  cancelled: 'Annullato',
};

type AdminTab =
  | 'report'
  | 'bottega'
  | 'calendar'
  | 'catalog'
  | 'listino'
  | 'qr_customers'
  | 'users';

export const AdminPanel: React.FC<AdminPanelProps> = ({
  locations,
  settings,
  availabilityByLocation,
  menu,
  hoursByLocation,
  overridesByLocation,
  onDataChanged,
}) => {
  const [actor, setActor] = useState<AdminSessionUser | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('report');
  const [staffChannel, setStaffChannel] = useState<'forno' | 'bottega'>('forno');
  const [warehouseChannel, setWarehouseChannel] = useState<'bottega' | 'forno'>('bottega');

  // Location selectors (super_admin can switch; manager/staff locked to actor.location_id)
  const [reportLocation, setReportLocation] = useState<LocationId | 'all'>('all');
  const [calLocationId, setCalLocationId] = useState<LocationId>('cesate');

  // Report / Orders state
  const [reportDate, setReportDate] = useState('');
  const [report, setReport] = useState<LabReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');

  // Fase 2 Notifications & Lab 19:00 Dispatch state (super_admin & manager only)
  const [notifOverview, setNotifOverview] = useState<AdminNotificationOverview | null>(null);
  const [labEmailInput, setLabEmailInput] = useState('');
  const [savingNotifSettings, setSavingNotifSettings] = useState(false);
  const [dispatchingLabReport, setDispatchingLabReport] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);

  // Weekly hours & Calendar override state
  const [editableHours, setEditableHours] = useState<StoreHoursRow[]>([]);
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSavedMsg, setHoursSavedMsg] = useState<string | null>(null);

  const todayRome =
    availabilityByLocation?.cesate?.rome_date || new Date().toISOString().slice(0, 10);
  const [calMonth, setCalMonth] = useState(() => Number(todayRome.slice(5, 7)) - 1);
  const [calYear, setCalYear] = useState(() => Number(todayRome.slice(0, 4)));
  const [selectedCalDate, setSelectedCalDate] = useState<string>(todayRome);
  const [overrideIsOpen, setOverrideIsOpen] = useState(false);
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideSlots, setOverrideSlots] = useState('10:00 - 13:00, 17:00 - 19:30');

  // Sync & Catalog Sources state
  const [catalogSources, setCatalogSources] = useState<CatalogSourceRow[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogRow[]>([]);
  const [bottegaSyncLogs, setBottegaSyncLogs] = useState<BottegaSyncLogRow[]>([]);
  const [syncRunning, setSyncRunning] = useState(false);
  const [savingSourceId, setSavingSourceId] = useState<string | null>(null);
  const [markupDrafts, setMarkupDrafts] = useState<Record<string, string>>({});
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [catalogFeedback, setCatalogFeedback] = useState<string | null>(null);

  // Manual JSON/CSV fallback import state (moved to Catalogo & Sync)
  const [importFormat, setImportFormat] = useState<'json' | 'csv'>('json');
  const [importSupplierName, setImportSupplierName] = useState('Macchia del Barone');
  const [importText, setImportText] = useState('');
  const [importRunning, setImportRunning] = useState(false);

  // Global Unified Listino state
  const [listinoItems, setListinoItems] = useState<UnifiedListinoRow[]>([]);
  const [loadingListino, setLoadingListino] = useState(false);
  const [listinoSearch, setListinoSearch] = useState('');
  const [listinoSourceFilter, setListinoSourceFilter] = useState<string>('all');
  const [listinoCategoryFilter, setListinoCategoryFilter] = useState<string>('all');
  const [listinoStatusFilter, setListinoStatusFilter] = useState<
    'all' | 'active' | 'inactive' | 'custom' | 'missing_price'
  >('all');
  const [listinoPriceDrafts, setListinoPriceDrafts] = useState<Record<string, string>>({});
  const [listinoMinStockDrafts, setListinoMinStockDrafts] = useState<Record<string, string>>({});
  const [savingListinoKey, setSavingListinoKey] = useState<string | null>(null);
  const [listinoFeedback, setListinoFeedback] = useState<string | null>(null);

  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('Il Nostro Pane Speciale');
  const [newProdPrice, setNewProdPrice] = useState('7.00');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdImageUrl, setNewProdImageUrl] = useState('');
  const [newProdOwnerLoc, setNewProdOwnerLoc] = useState<LocationId>('cesate');

  // QR & Customers state
  const [qrUrls, setQrUrls] = useState<Record<LocationId, string>>(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://pizzortocesate.phoenixonline.it';
    return {
      cesate: `${origin}/cesate`,
      garbagnate: `${origin}/garbagnate`,
      arese: `${origin}/arese`,
    };
  });
  const [qrDataUrls, setQrDataUrls] = useState<Record<LocationId, string>>({
    cesate: '',
    garbagnate: '',
    arese: '',
  });
  const [qrPosterDataUrl, setQrPosterDataUrl] = useState<string>('');
  const [customers, setCustomers] = useState<CustomerRow[]>([]);

  // Users CRUD state
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [userNameInput, setUserNameInput] = useState('');
  const [userPinInput, setUserPinInput] = useState('');
  const [userRoleInput, setUserRoleInput] = useState<AdminRole>('staff');
  const [userLocInput, setUserLocInput] = useState<LocationId>('cesate');
  const [userActiveInput, setUserActiveInput] = useState(true);
  const [userFeedback, setUserFeedback] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);

  const authenticated = actor !== null;

  const locationMap = useMemo(() => {
    const map = new Map<LocationId, LocationRow>();
    for (const l of locations) map.set(l.id, l);
    return map;
  }, [locations]);

  const applyActorDefaults = (user: AdminSessionUser) => {
    setActor(user);
    setStaffChannel('forno');
    setWarehouseChannel('bottega');
    if (user.location_id) {
      setReportLocation(user.location_id);
      setCalLocationId(user.location_id);
      setNewProdOwnerLoc(user.location_id);
      setUserLocInput(user.location_id);
    } else {
      setReportLocation('all');
    }
    setActiveTab('report');
  };

  // Restore cookie-based admin session on mount & handle expired/401 sessions cleanly
  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      setActor(null);
      setReport(null);
      setAdminUsers([]);
      setCustomers([]);
      setNotifOverview(null);
      setBatchFeedback(null);
      setAuthError('Sessione scaduta o non valida. Reinserisci il PIN.');
    });

    api.admin
      .getSession()
      .then((res) => {
        if (res.authenticated && res.user) {
          applyActorDefaults(res.user);
        } else {
          setActor(null);
        }
      })
      .catch(() => {
        setActor(null);
      });

    return () => {
      setAdminUnauthorizedHandler(null);
    };
  }, []);

  // Sync default report date from availability
  useEffect(() => {
    const refLoc: LocationId =
      reportLocation !== 'all' ? reportLocation : actor?.location_id ?? 'cesate';
    const candidate = availabilityByLocation?.[refLoc]?.earliest_candidate_date;
    if (!reportDate && candidate) {
      setReportDate(candidate);
    }
  }, [availabilityByLocation, reportDate, reportLocation, actor]);

  // Update editableHours when selected calendar location or prop changes
  useEffect(() => {
    const rows = hoursByLocation?.[calLocationId] || [];
    setEditableHours(rows);
  }, [hoursByLocation, calLocationId]);

  const loadReport = async (targetDate: string, targetLoc: LocationId | 'all') => {
    if (!authenticated || !targetDate) return;
    setLoadingReport(true);
    try {
      const data = await api.admin.getReport(targetDate, targetLoc);
      setReport(data);
    } catch (err) {
      setBatchFeedback(err instanceof Error ? err.message : 'Errore caricamento report');
    } finally {
      setLoadingReport(false);
    }
  };

  useEffect(() => {
    if (authenticated && activeTab === 'report' && reportDate) {
      const effectiveLoc: LocationId | 'all' =
        actor?.role === 'lab' || actor?.role === 'warehouse'
          ? 'all'
          : actor?.role === 'staff'
          ? actor.location_id || 'cesate'
          : reportLocation;
      loadReport(reportDate, effectiveLoc);
    }
  }, [authenticated, activeTab, reportDate, reportLocation, actor]);

  useEffect(() => {
    if (!authenticated || !actor) return;

    if (activeTab === 'report' && actor.role === 'super_admin') {
      api.admin
        .getNotificationsConfig()
        .then((res) => {
          setNotifOverview(res);
          setLabEmailInput(res.notification_capabilities.lab_report_email || '');
        })
        .catch(console.error);
    }

    if (activeTab === 'catalog' && (actor.role === 'super_admin' || actor.role === 'manager')) {
      api.admin
        .getSyncLogs()
        .then((r) => {
          setSyncLogs(r.logs);
          if (r.bottega_logs) setBottegaSyncLogs(r.bottega_logs);
        })
        .catch(console.error);
      api.admin
        .getCatalogSources()
        .then((r) => {
          setCatalogSources(r.sources);
          if (r.bottega_logs) setBottegaSyncLogs(r.bottega_logs);
        })
        .catch(console.error);
    }

    if (activeTab === 'listino' && (actor.role === 'super_admin' || actor.role === 'manager')) {
      setLoadingListino(true);
      api.admin
        .getListino()
        .then((r) => setListinoItems(r.items))
        .catch((err) =>
          setListinoFeedback(err instanceof Error ? err.message : 'Errore caricamento listino')
        )
        .finally(() => setLoadingListino(false));
    }

    if (activeTab === 'users' && (actor.role === 'super_admin' || actor.role === 'manager')) {
      api.admin.getUsers().then((r) => setAdminUsers(r.users)).catch(console.error);
    }

    if (
      activeTab === 'qr_customers' &&
      (actor.role === 'super_admin' || actor.role === 'manager')
    ) {
      api.admin.getCustomers().then((r) => setCustomers(r.customers)).catch(console.error);
    }

    if (
      activeTab === 'calendar' &&
      (actor.role === 'super_admin' || actor.role === 'manager')
    ) {
      let cancelled = false;
      const generateAllQrs = async () => {
        const nextUrls: Record<LocationId, string> = { cesate: '', garbagnate: '', arese: '' };
        for (const loc of locations) {
          const target = qrUrls[loc.id] || `https://pizzortocesate.phoenixonline.it/${loc.pizzorto_slug}`;
          try {
            nextUrls[loc.id] = await QRCode.toDataURL(target, {
              type: 'image/png',
              width: 1024,
              margin: 2,
              errorCorrectionLevel: 'M',
              color: { dark: '#141619', light: '#00000000' },
            });
          } catch (err) {
            console.error('QR generation error for', loc.id, err);
          }
        }
        if (!cancelled) {
          setQrDataUrls(nextUrls);
        }
      };
      generateAllQrs();

      // Composite Cesate circular poster QR
      const cesateTarget = qrUrls.cesate || 'https://pizzortocesate.phoenixonline.it/cesate';
      const posterImg = new Image();
      posterImg.crossOrigin = 'anonymous';
      posterImg.onload = async () => {
        if (cancelled) return;
        try {
          const w = posterImg.naturalWidth || 2048;
          const h = posterImg.naturalHeight || 2048;
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          ctx.save();
          ctx.beginPath();
          ctx.arc(w / 2, h / 2, Math.min(w, h) / 2 - 4, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(posterImg, 0, 0, w, h);

          const sx = w / 2048;
          const sy = h / 2048;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(862 * sx, 1372 * sy, 348 * sx, 348 * sy);

          const qrCanvas = document.createElement('canvas');
          await QRCode.toCanvas(qrCanvas, cesateTarget, {
            width: Math.round(328 * sx),
            margin: 0,
            errorCorrectionLevel: 'M',
            color: { dark: '#000000', light: '#FFFFFF' },
          });
          ctx.drawImage(qrCanvas, 872 * sx, 1381 * sy, 328 * sx, 328 * sy);
          ctx.restore();

          if (!cancelled) {
            setQrPosterDataUrl(canvas.toDataURL('image/png'));
          }
        } catch (err) {
          console.error('QR poster composite error:', err);
        }
      };
      posterImg.src = '/assets/aistudio/Gemini_Generated_Image_64b1n264b1n264b1_d1281e53.jfif';
      return () => {
        cancelled = true;
      };
    }
  }, [authenticated, activeTab, actor, locations, qrUrls]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.admin.verify(pinInput);
      setPinInput('');
      applyActorDefaults(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'PIN non valido');
    }
  };

  const handleLogout = async () => {
    await api.admin.logout().catch(() => {});
    setActor(null);
    setReport(null);
    setAdminUsers([]);
    setCustomers([]);
    setNotifOverview(null);
    setBatchFeedback(null);
  };

  const handleBatchStatus = async (status: OrderStatus, orderId?: string) => {
    if (!reportDate) return;
    setBatchFeedback(null);
    try {
      const effectiveLoc: LocationId | 'all' =
        actor?.role === 'staff' || actor?.role === 'manager'
          ? actor.location_id || 'cesate'
          : reportLocation;
      const reloadLoc: LocationId | 'all' =
        actor?.role === 'staff' ? actor.location_id || 'cesate' : reportLocation;
      const res = await api.admin.updateBatchStatus({
        pickup_date: reportDate,
        status,
        order_id: orderId,
        location_id: effectiveLoc,
      });
      if (status === 'ready_for_pickup') {
        setBatchFeedback(
          `Aggiornati ${res.updated_count} ordini a "Pronto per il ritiro". Email inviate: ${res.email_sent} · SMS: ${res.sms_sent} · WhatsApp: ${res.whatsapp_sent} · Senza recapito: ${res.no_contact_customers}${
            res.failed_count > 0 ? ` · Errori: ${res.failed_count}` : ''
          }${
            res.skipped_no_provider_count > 0
              ? ` · Provider non configurato (skip): ${res.skipped_no_provider_count}`
              : ''
          }.`
        );
      } else {
        setBatchFeedback(`Aggiornati ${res.updated_count} ordini.`);
      }
      await loadReport(reportDate, reloadLoc);
      if (actor?.role === 'super_admin') {
        api.admin
          .getNotificationsConfig()
          .then((cfg) => setNotifOverview(cfg))
          .catch(() => {});
      }
    } catch (err) {
      setBatchFeedback(err instanceof Error ? err.message : 'Errore aggiornamento ordini');
    }
  };

  const handleSaveNotifSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifFeedback(null);
    setSavingNotifSettings(true);
    try {
      const res = await api.admin.updateNotificationsSettings({
        lab_report_email: labEmailInput.trim(),
      });
      setNotifOverview({
        notification_capabilities: res.notification_capabilities,
        payment_capabilities: res.payment_capabilities,
        lab_dispatch_logs: res.lab_dispatch_logs,
        recent_deliveries: res.recent_deliveries,
      });
      setLabEmailInput(res.lab_report_email);
      setNotifFeedback(
        res.lab_report_email
          ? `Email consuntivo laboratorio aggiornata: ${res.lab_report_email}`
          : 'Email consuntivo personalizzata svuotata (verrà usato il fallback ambiente LAB_REPORT_EMAIL se impostato).'
      );
      await onDataChanged();
    } catch (err) {
      setNotifFeedback(err instanceof Error ? err.message : 'Errore salvataggio email laboratorio');
    } finally {
      setSavingNotifSettings(false);
    }
  };

  const handleSendLabReportNow = async () => {
    setNotifFeedback(null);
    setDispatchingLabReport(true);
    try {
      const res = await api.admin.sendLabReportNow({
        pickup_date: reportDate || undefined,
      });
      const cfg = await api.admin.getNotificationsConfig();
      setNotifOverview(cfg);
      if (res.log.status === 'sent') {
        setNotifFeedback(
          `Consuntivo ${res.log.pickup_date} inviato a ${res.log.recipient_email} (${res.log.total_orders} ordini, ${res.log.total_items} pezzi).`
        );
      } else if (res.log.status === 'skipped') {
        setNotifFeedback(
          `Invio saltato (${res.log.error_message || 'destinatario o provider email mancante'}).`
        );
      } else {
        setNotifFeedback(`Errore invio consuntivo: ${res.log.error_message || 'errore provider'}`);
      }
    } catch (err) {
      setNotifFeedback(err instanceof Error ? err.message : 'Errore invio consuntivo laboratorio');
    } finally {
      setDispatchingLabReport(false);
    }
  };

  const handleCopyEmail = () => {
    if (!report) return;
    navigator.clipboard.writeText(`${report.email_preview_subject}\n\n${report.email_preview_body}`);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const handleExportCsv = () => {
    if (!report) return;
    const hidePrices =
      report.hide_prices ||
      actor?.role === 'lab' ||
      actor?.role === 'warehouse' ||
      actor?.role === 'staff';
    const headers = hidePrices
      ? ['Prodotto', 'Categoria', 'Cesate', 'Garbagnate', 'Arese', 'Totale Pezzi', 'Numero Ordini']
      : ['Prodotto', 'Categoria', 'Cesate', 'Garbagnate', 'Arese', 'Totale Pezzi', 'Numero Ordini', 'Valore EUR'];

    const rows = [
      headers,
      ...report.aggregated_items.map((i) => {
        const base = [
          i.item_name,
          i.category,
          String(i.by_location?.cesate || 0),
          String(i.by_location?.garbagnate || 0),
          String(i.by_location?.arese || 0),
          String(i.total_quantity),
          String(i.order_count),
        ];
        return hidePrices ? base : [...base, i.total_revenue.toFixed(2)];
      }),
    ];
    const csv = rows.map((r) => r.map((c) => sanitizeCsvCell(c)).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-laboratorio-${report.pickup_date}-${report.location_id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveHours = async () => {
    setSavingHours(true);
    setHoursSavedMsg(null);
    try {
      await api.admin.updateHours(calLocationId, editableHours);
      await onDataChanged();
      const locName = locationMap.get(calLocationId)?.short_name || calLocationId;
      setHoursSavedMsg(`Orari settimanali salvati per ${locName} e calendario aggiornato.`);
    } catch (err) {
      setHoursSavedMsg(err instanceof Error ? err.message : 'Errore salvataggio orari');
    } finally {
      setSavingHours(false);
    }
  };

  const currentOverrides = overridesByLocation?.[calLocationId] || [];
  const overrideMap = useMemo(
    () => new Map(currentOverrides.map((o) => [o.date, o])),
    [currentOverrides]
  );
  const hoursMap = useMemo(
    () => new Map(editableHours.map((h) => [h.day_of_week, h])),
    [editableHours]
  );

  const calendarDays = useMemo(() => {
    const firstDay = new Date(Date.UTC(calYear, calMonth, 1));
    const startOffset = (firstDay.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
    const cells: Array<{ date: string; dayNum: number; dow: number } | null> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const mm = String(calMonth + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const iso = `${calYear}-${mm}-${dd}`;
      const dow = new Date(Date.UTC(calYear, calMonth, d)).getUTCDay();
      cells.push({ date: iso, dayNum: d, dow });
    }
    return cells;
  }, [calYear, calMonth]);

  const selectCalendarDay = (iso: string, dow: number) => {
    setSelectedCalDate(iso);
    const existing = overrideMap.get(iso);
    if (existing) {
      setOverrideIsOpen(existing.is_open === 1);
      setOverrideNote(existing.note || '');
      try {
        const s = existing.pickup_slots ? (JSON.parse(existing.pickup_slots) as string[]) : [];
        setOverrideSlots(s.join(', '));
      } catch {
        setOverrideSlots('10:00 - 13:00, 17:00 - 19:30');
      }
    } else {
      const weekly = hoursMap.get(dow);
      setOverrideIsOpen(weekly ? weekly.is_open === 0 : false);
      setOverrideNote('');
      try {
        const s = weekly?.pickup_slots ? (JSON.parse(weekly.pickup_slots) as string[]) : [];
        setOverrideSlots(s.join(', ') || '10:00 - 13:00, 17:00 - 19:30');
      } catch {
        setOverrideSlots('10:00 - 13:00, 17:00 - 19:30');
      }
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    const slots = overrideSlots
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await api.admin.saveCalendarOverride({
      location_id: calLocationId,
      date: selectedCalDate,
      is_open: overrideIsOpen,
      pickup_slots: overrideIsOpen ? slots : [],
      note: overrideNote,
    });
    await onDataChanged();
  };

  const handleDeleteOverride = async (date: string) => {
    await api.admin.deleteCalendarOverride(calLocationId, date);
    await onDataChanged();
  };

  const loadCatalogData = async () => {
    const [logsRes, sourcesRes] = await Promise.all([
      api.admin.getSyncLogs(),
      api.admin.getCatalogSources(),
    ]);
    setSyncLogs(logsRes.logs);
    setCatalogSources(sourcesRes.sources);
    setBottegaSyncLogs(sourcesRes.bottega_logs || logsRes.bottega_logs || []);
  };

  const loadListinoData = async () => {
    setLoadingListino(true);
    try {
      const res = await api.admin.getListino();
      setListinoItems(res.items);
    } catch (err) {
      setListinoFeedback(err instanceof Error ? err.message : 'Errore caricamento listino');
    } finally {
      setLoadingListino(false);
    }
  };

  const handleRunUnifiedSync = async (
    target: 'all' | 'forno' | 'dropsync' = 'all',
    fullReconcile = false
  ) => {
    setSyncRunning(true);
    setSyncFeedback(null);
    try {
      const res = await api.admin.runSync(target, fullReconcile);
      setSyncLogs(res.logs);
      if (res.bottega_logs) setBottegaSyncLogs(res.bottega_logs);
      if (res.sources) setCatalogSources(res.sources);
      await onDataChanged();
      const parts: string[] = [];
      if (res.sync_log) {
        parts.push(
          `pizzorto.it: +${res.sync_log.added_count} aggiunti, ${res.sync_log.reactivated_count} riattivati, ${res.sync_log.deactivated_count} disattivati`
        );
      }
      if (res.bottega_sync_log) {
        parts.push(
          `DropSync: +${res.bottega_sync_log.added_count} nuovi, ${res.bottega_sync_log.updated_count} aggiornati, ${res.bottega_sync_log.deactivated_count} rimossi${
            res.bottega_sync_log.missing_price_count > 0
              ? `, ${res.bottega_sync_log.missing_price_count} prezzi mancanti`
              : ''
          }`
        );
      }
      setSyncFeedback(`Sincronizzazione completata (${parts.join(' · ')}).`);
    } catch (err) {
      setSyncFeedback(err instanceof Error ? err.message : 'Errore sincronizzazione');
    } finally {
      setSyncRunning(false);
    }
  };

  const handleUpdateCatalogSource = async (
    sourceId: string,
    patch: {
      is_active?: boolean;
      markup_pct?: number;
      enabled_cesate?: boolean;
      enabled_garbagnate?: boolean;
      enabled_arese?: boolean;
    }
  ) => {
    setSavingSourceId(sourceId);
    setSyncFeedback(null);
    try {
      const res = await api.admin.updateCatalogSource({ id: sourceId, ...patch });
      setCatalogSources(res.sources);
      if (patch.markup_pct !== undefined) {
        setMarkupDrafts((prev) => {
          const next = { ...prev };
          delete next[sourceId];
          return next;
        });
      }
      await onDataChanged();
      setSyncFeedback(
        patch.markup_pct !== undefined
          ? `Fonte "${res.source.name}" aggiornata (+${res.source.markup_pct}%). I prezzi non Custom sono stati ricalcolati.`
          : `Impostazioni vetrina e stato import salvati per "${res.source.name}".`
      );
    } catch (err) {
      setSyncFeedback(err instanceof Error ? err.message : 'Errore aggiornamento fonte');
    } finally {
      setSavingSourceId(null);
    }
  };

  const handleSaveSourceMarkup = async (source: CatalogSourceRow) => {
    const raw = markupDrafts[source.id];
    if (raw === undefined) return;
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 500) {
      setSyncFeedback('Inserisci un ricarico % valido compreso tra 0 e 500.');
      return;
    }
    await handleUpdateCatalogSource(source.id, { markup_pct: parsed });
  };

  const handleManualCatalogImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) return;
    setImportRunning(true);
    setSyncFeedback(null);
    try {
      const res = await api.admin.bottega.manualImport({
        format: importFormat,
        payload: importText,
        supplier_name: importSupplierName.trim() || 'Fornitore Manuale',
      });
      setImportText('');
      await Promise.all([loadCatalogData(), onDataChanged()]);
      setSyncFeedback(
        `Import manuale completato (+${res.sync_log.added_count} nuovi, ${res.sync_log.updated_count} aggiornati).`
      );
    } catch (err) {
      setSyncFeedback(err instanceof Error ? err.message : 'Errore importazione manuale');
    } finally {
      setImportRunning(false);
    }
  };

  const handleAddLocalProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatalogFeedback(null);
    try {
      const targetOwner = actor?.role === 'manager' && actor.location_id ? actor.location_id : newProdOwnerLoc;
      await api.admin.saveLocalProduct({
        name: newProdName,
        category: newProdCategory,
        description: newProdDesc,
        price: Number.parseFloat(newProdPrice.replace(',', '.')) || 0,
        owner_location_id: targetOwner,
        image_url: newProdImageUrl.trim() || undefined,
        is_active: true,
      });
      setNewProdName('');
      setNewProdDesc('');
      setNewProdImageUrl('');
      setCatalogFeedback(`Prodotto esclusivo salvato per la sede ${locationMap.get(targetOwner)?.short_name || targetOwner}.`);
      await Promise.all([loadCatalogData(), onDataChanged()]);
    } catch (err) {
      setCatalogFeedback(err instanceof Error ? err.message : 'Errore salvataggio prodotto');
    }
  };

  const replaceListinoRow = (updated: UnifiedListinoRow) => {
    setListinoItems((prev) => prev.map((r) => (r.row_key === updated.row_key ? updated : r)));
  };

  const handleSaveListinoPrice = async (row: UnifiedListinoRow) => {
    const raw = listinoPriceDrafts[row.row_key];
    if (raw === undefined) return;
    const parsed = Number.parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 50000) {
      setListinoFeedback('Inserisci un prezzo vendita valido (€ >= 0).');
      return;
    }
    setSavingListinoKey(row.row_key);
    setListinoFeedback(null);
    try {
      const res = await api.admin.updateListinoItem({
        menu_item_id: row.menu_item_id,
        variant_id: row.variant_id,
        price: parsed,
      });
      replaceListinoRow(res.item);
      setListinoPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[row.row_key];
        return next;
      });
      setListinoFeedback(
        `Prezzo Custom salvato (${formatEuro(res.item.selling_price)}) per "${row.name}${row.variant_title ? ` · ${row.variant_title}` : ''}".`
      );
      await onDataChanged();
    } catch (err) {
      setListinoFeedback(err instanceof Error ? err.message : 'Errore salvataggio prezzo');
    } finally {
      setSavingListinoKey(null);
    }
  };

  const handleRecalculateListinoPrice = async (row: UnifiedListinoRow) => {
    setSavingListinoKey(row.row_key);
    setListinoFeedback(null);
    try {
      const res = await api.admin.updateListinoItem({
        menu_item_id: row.menu_item_id,
        variant_id: row.variant_id,
        action: 'recalculate',
      });
      replaceListinoRow(res.item);
      setListinoPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[row.row_key];
        return next;
      });
      setListinoFeedback(
        `Prezzo di "${row.name}${row.variant_title ? ` · ${row.variant_title}` : ''}" ricalcolato a ${formatEuro(res.item.selling_price)} (+${res.item.source_markup_pct}%).`
      );
      await onDataChanged();
    } catch (err) {
      setListinoFeedback(err instanceof Error ? err.message : 'Errore ricalcolo prezzo');
    } finally {
      setSavingListinoKey(null);
    }
  };

  const handleSaveListinoMinStock = async (row: UnifiedListinoRow) => {
    const raw = listinoMinStockDrafts[row.row_key];
    if (raw === undefined) return;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) {
      setListinoFeedback('Inserisci una giacenza minima valida (numero intero >= 0).');
      return;
    }
    setSavingListinoKey(row.row_key);
    setListinoFeedback(null);
    try {
      const res = await api.admin.updateListinoItem({
        menu_item_id: row.menu_item_id,
        variant_id: row.variant_id,
        min_stock: parsed,
      });
      replaceListinoRow(res.item);
      setListinoMinStockDrafts((prev) => {
        const next = { ...prev };
        delete next[row.row_key];
        return next;
      });
      setListinoFeedback(
        `Giacenza minima impostata a ${res.item.min_stock} pz per "${row.name}${row.variant_title ? ` · ${row.variant_title}` : ''}".`
      );
      await onDataChanged();
    } catch (err) {
      setListinoFeedback(err instanceof Error ? err.message : 'Errore salvataggio giacenza minima');
    } finally {
      setSavingListinoKey(null);
    }
  };

  const handleToggleListinoActive = async (row: UnifiedListinoRow) => {
    setSavingListinoKey(row.row_key);
    setListinoFeedback(null);
    try {
      const res = await api.admin.updateListinoItem({
        menu_item_id: row.menu_item_id,
        variant_id: row.variant_id,
        is_active: !row.is_active,
      });
      replaceListinoRow(res.item);
      setListinoFeedback(
        `"${row.name}${row.variant_title ? ` · ${row.variant_title}` : ''}" impostato su ${res.item.is_active ? 'Ordinabile' : 'Disattivo'}.`
      );
      await onDataChanged();
    } catch (err) {
      setListinoFeedback(err instanceof Error ? err.message : 'Errore cambio stato articolo');
    } finally {
      setSavingListinoKey(null);
    }
  };

  const listinoSourceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of listinoItems) {
      if (!map.has(r.source_id)) map.set(r.source_id, r.source_label);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [listinoItems]);

  const listinoCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of listinoItems) {
      if (r.category) set.add(r.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'it'));
  }, [listinoItems]);

  const filteredListino = useMemo(() => {
    const q = listinoSearch.trim().toLowerCase();
    return listinoItems.filter((item) => {
      if (listinoSourceFilter !== 'all' && item.source_id !== listinoSourceFilter) return false;
      if (listinoCategoryFilter !== 'all' && item.category !== listinoCategoryFilter) return false;
      if (listinoStatusFilter === 'active' && !item.is_active) return false;
      if (listinoStatusFilter === 'inactive' && item.is_active) return false;
      if (listinoStatusFilter === 'custom' && item.pricing_mode !== 'manual') return false;
      if (listinoStatusFilter === 'missing_price' && !item.missing_price) return false;
      if (q) {
        const match =
          item.name.toLowerCase().includes(q) ||
          (item.variant_title || '').toLowerCase().includes(q) ||
          (item.sku || '').toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.source_label.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [
    listinoItems,
    listinoSearch,
    listinoSourceFilter,
    listinoCategoryFilter,
    listinoStatusFilter,
  ]);

  const filteredReportOrders = useMemo(() => {
    if (!report?.orders) return [];
    const q = orderSearch.trim().toLowerCase();
    if (!q) return report.orders;
    return report.orders.filter(
      (o) =>
        o.order_code.toLowerCase().includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        (o.location_name || '').toLowerCase().includes(q)
    );
  }, [report, orderSearch]);

  const resetUserForm = () => {
    setEditingUserId(null);
    setUserNameInput('');
    setUserPinInput('');
    setUserRoleInput('staff');
    setUserLocInput(actor?.location_id ?? 'cesate');
    setUserActiveInput(true);
    setUserError(null);
  };

  const startEditUser = (u: AdminUserRow) => {
    setEditingUserId(u.id);
    setUserNameInput(u.name);
    setUserPinInput('');
    setUserRoleInput(u.role);
    setUserLocInput(u.location_id ?? 'cesate');
    setUserActiveInput(u.is_active === 1);
    setUserError(null);
    setUserFeedback(null);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    setUserFeedback(null);
    try {
      const effectiveRole: AdminRole = actor?.role === 'super_admin' ? userRoleInput : 'staff';
      const effectiveLocation: LocationId | null =
        effectiveRole === 'warehouse'
          ? 'garbagnate'
          : effectiveRole === 'manager' || effectiveRole === 'staff'
          ? actor?.role === 'super_admin'
            ? userLocInput
            : actor?.location_id || 'cesate'
          : null;
      const trimmedPin = userPinInput.trim();
      const users = await api.admin.saveUser({
        id: editingUserId || undefined,
        name: userNameInput,
        ...(trimmedPin ? { pin: trimmedPin } : {}),
        role: effectiveRole,
        location_id: effectiveLocation,
        is_active: userActiveInput,
      });
      setAdminUsers(users.users);
      setUserFeedback(editingUserId ? 'Utenza aggiornata.' : 'Nuova utenza creata.');
      resetUserForm();
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Errore salvataggio utenza');
    }
  };

  const handleDeleteUser = async (u: AdminUserRow) => {
    setUserError(null);
    setUserFeedback(null);
    try {
      const res = await api.admin.deleteUser(u.id);
      setAdminUsers(res.users);
      setUserFeedback(`Utenza "${u.name}" eliminata.`);
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Errore eliminazione utenza');
    }
  };

  // =========================================================================
  // LOGIN VIEW (Clean, zero PIN hints)
  // =========================================================================
  if (!authenticated || !actor) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-xl border border-[#E4E5E7] bg-white p-8 space-y-5">
          <div className="space-y-3">
            <img
              src="/assets/aistudio/image_8f417382.png"
              alt="Pizz'Orto"
              className="h-11 w-auto object-contain"
            />
            <div className="flex items-center gap-2.5">
              <Lock className="h-5 w-5 text-[#991B1B]" />
              <h1 className="font-display text-2xl font-semibold text-[#141619]">
                Area Operatori &amp; Sedi
              </h1>
            </div>
          </div>
          <p className="text-sm text-[#525866]">
            Inserisci il tuo PIN personale per accedere alle funzioni abilitate per il tuo profilo e la tua sede.
          </p>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#141619]">PIN Operatore</label>
              <input
                type="password"
                inputMode="numeric"
                required
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Inserisci PIN"
                className="w-full rounded-lg border border-[#E4E5E7] px-3.5 py-2.5 font-mono text-sm focus:border-[#991B1B] focus:outline-none"
              />
            </div>
            {authError && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {authError}
              </p>
            )}
            <button
              type="submit"
              className="w-full rounded-lg bg-[#141619] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#272A30]"
            >
              Accedi al pannello
            </button>
          </form>
        </div>
      </div>
    );
  }

  const actorLocObj = actor.location_id ? locationMap.get(actor.location_id) : null;
  const consolidationPhase = report?.consolidation_status?.phase;

  const renderConsolidationBanner = () => {
    if (!report) return null;
    const { cutoff_hour, consolidation_hour, rome_time, phase } = report.consolidation_status;
    if (phase === 'consolidated_19') {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          <span className="flex items-center gap-2 font-medium">
            <Check className="h-4 w-4 text-emerald-700" />
            Consuntivo delle {consolidation_hour}:00 consolidato per la produzione · Ora server {rome_time}
          </span>
          <span className="font-mono text-[11px] text-emerald-800">Cut-off ordini ore {cutoff_hour}:00</span>
        </div>
      );
    }
    if (phase === 'buffer_18_19') {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span className="flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4 text-amber-700" />
            Finestra cuscinetto {cutoff_hour}:00–{consolidation_hour}:00: nuovi ordini per domani chiusi, consolidamento laboratorio alle {consolidation_hour}:00 (ora {rome_time})
          </span>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs text-[#525866]">
        <span className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#991B1B]" />
          Raccolta prenotazioni in corso · Cut-off clienti alle <strong className="text-[#141619]">{cutoff_hour}:00</strong> · Consuntivo laboratorio alle <strong className="text-[#141619]">{consolidation_hour}:00</strong> (ora {rome_time})
        </span>
      </div>
    );
  };

  // =========================================================================
  // ROLE 4: LAB VIEW (ZERO PRICES, PRODUCTION + BREAKDOWN + SORTING SLIPS)
  // =========================================================================
  if (actor.role === 'lab') {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
          <div>
            <p className="text-xs font-medium text-[#525866]">
              {actor.name} · {ROLE_LABELS[actor.role]} · Tutte le Sedi
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-[#141619]">
              Produzione Laboratorio &amp; Smistamento
            </h1>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] self-start md:self-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            Esci
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold text-[#525866]">Data produzione / ritiro:</label>
            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className="rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm text-[#141619]"
            />
            <button
              type="button"
              onClick={() => loadReport(reportDate, 'all')}
              className="rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
            >
              Aggiorna
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!report || report.aggregated_items.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Esporta CSV Quantità
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#272A30]"
            >
              <Printer className="h-3.5 w-3.5" />
              Stampa Distinta
            </button>
          </div>
        </div>

        {renderConsolidationBanner()}

        {loadingReport ? (
          <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center text-sm text-[#525866]">
            Caricamento distinta di produzione...
          </div>
        ) : report ? (
          <>
            {/* Metrics Row WITHOUT ANY PRICES */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Ordini totali</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                  {report.total_orders}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Pezzi totali da produrre</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#991B1B] tabular-nums">
                  {report.total_items}
                </p>
              </div>
              {locations.map((loc) => (
                <div key={loc.id} className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">{loc.short_name}</span>
                  <p className="mt-1 font-mono text-xl font-semibold text-[#141619] tabular-nums">
                    {report.items_by_location[loc.id] || 0}{' '}
                    <span className="text-xs font-normal text-[#525866]">
                      pz ({report.orders_by_location[loc.id] || 0} ord.)
                    </span>
                  </p>
                </div>
              ))}
            </div>

            {/* Aggregated Table + Copyable Lab Text */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
                <div className="border-b border-[#E4E5E7] px-5 py-4">
                  <h2 className="font-display text-lg font-semibold text-[#141619]">
                    Totale Produzione Aggregata per Prodotto
                  </h2>
                  <p className="text-xs text-[#525866]">
                    Vista operativa laboratorio senza prezzi o importi economici
                  </p>
                </div>

                {report.aggregated_items.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#525866]">
                    Nessun prodotto prenotato per il {report.pickup_date}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] text-xs font-semibold text-[#525866]">
                        <tr>
                          <th className="px-5 py-3">Prodotto</th>
                          <th className="px-3 py-3">Categoria</th>
                          <th className="px-3 py-3 text-right">Cesate</th>
                          <th className="px-3 py-3 text-right">Garbagnate</th>
                          <th className="px-3 py-3 text-right">Arese</th>
                          <th className="px-5 py-3 text-right">Totale</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E5E7]">
                        {report.aggregated_items.map((row) => (
                          <tr key={row.menu_item_id} className="hover:bg-[#F7F7F5]/60">
                            <td className="px-5 py-3 font-medium text-[#141619]">{row.item_name}</td>
                            <td className="px-3 py-3 text-xs text-[#525866]">{row.category}</td>
                            <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                              {row.by_location?.cesate || 0}
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                              {row.by_location?.garbagnate || 0}
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                              {row.by_location?.arese || 0}
                            </td>
                            <td className="px-5 py-3 text-right font-mono font-semibold text-[#991B1B] tabular-nums">
                              {row.total_quantity}×
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#E4E5E7] bg-white p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <h3 className="font-display text-base font-semibold text-[#141619]">
                    Testo Consuntivo Laboratorio
                  </h3>
                  <p className="text-xs font-medium text-[#525866]">{report.email_preview_subject}</p>
                  <pre className="max-h-72 overflow-y-auto rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-3 font-mono text-xs text-[#141619] whitespace-pre-wrap">
                    {report.email_preview_body}
                  </pre>
                </div>
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
                >
                  {copiedEmail ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedEmail ? 'Copiato negli appunti' : 'Copia testo consuntivo'}
                </button>
              </div>
            </div>

            {/* 3 Location Sorting Slips */}
            <div className="space-y-3">
              <h2 className="font-display text-xl font-semibold text-[#141619]">
                Distinta Smistamento per Sede
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {report.location_breakdowns.map((slip) => (
                  <div key={slip.location.id} className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3">
                    <div className="flex items-center justify-between border-b border-[#E4E5E7] pb-3">
                      <div>
                        <h3 className="font-display text-base font-semibold text-[#141619]">
                          {slip.location.name}
                        </h3>
                        <p className="text-xs text-[#525866]">{slip.location.address}</p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#991B1B] tabular-nums">
                        {slip.total_items} pz
                      </span>
                    </div>
                    {slip.items.length === 0 ? (
                      <p className="text-xs text-[#525866]">Nessun articolo per questa sede.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {slip.items.map((it) => (
                          <li key={it.menu_item_id} className="flex items-center justify-between gap-2">
                            <span className="text-[#141619] truncate">{it.item_name}</span>
                            <span className="font-mono font-semibold text-[#141619] tabular-nums shrink-0">
                              {it.total_quantity}×
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    );
  }

  // =========================================================================
  // ROLE 5: WAREHOUSE VIEW (BOTTEGA HUB GARBAGNATE + FORNO SORTING SLIPS ZERO PRICES)
  // =========================================================================
  if (actor.role === 'warehouse') {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
          <div>
            <p className="text-xs font-medium text-[#525866]">
              {actor.name} · {ROLE_LABELS[actor.role]} · Hub Garbagnate
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-[#141619]">
              Logistica Magazzino Hub &amp; Smistamento
            </h1>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] self-start md:self-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            Esci
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1 w-fit">
          <button
            type="button"
            onClick={() => setWarehouseChannel('bottega')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              warehouseChannel === 'bottega'
                ? 'bg-white text-[#141619] shadow-sm'
                : 'text-[#525866] hover:text-[#141619]'
            }`}
          >
            Bottega Tipica · Hub &amp; Domicilio
          </button>
          <button
            type="button"
            onClick={() => setWarehouseChannel('forno')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              warehouseChannel === 'forno'
                ? 'bg-white text-[#141619] shadow-sm'
                : 'text-[#525866] hover:text-[#141619]'
            }`}
          >
            Menu Forno · Smistamento Mattutino
          </button>
        </div>

        {warehouseChannel === 'bottega' ? (
          <BottegaAdminSection actor={actor} locations={locations} onDataChanged={onDataChanged} />
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs font-semibold text-[#525866]">Data smistamento / ritiro:</label>
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm text-[#141619]"
                />
                <button
                  type="button"
                  onClick={() => loadReport(reportDate, 'all')}
                  className="rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
                >
                  Aggiorna
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={!report || report.aggregated_items.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  Esporta CSV Quantità
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#272A30]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Stampa Distinta
                </button>
              </div>
            </div>

            {renderConsolidationBanner()}

            {loadingReport ? (
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center text-sm text-[#525866]">
                Caricamento schede di smistamento Forno...
              </div>
            ) : report ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                    <span className="text-xs text-[#525866]">Ordini totali</span>
                    <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                      {report.total_orders}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                    <span className="text-xs text-[#525866]">Pezzi totali da smistare</span>
                    <p className="mt-1 font-mono text-2xl font-semibold text-[#991B1B] tabular-nums">
                      {report.total_items}
                    </p>
                  </div>
                  {locations.map((loc) => (
                    <div key={loc.id} className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                      <span className="text-xs text-[#525866]">{loc.short_name}</span>
                      <p className="mt-1 font-mono text-xl font-semibold text-[#141619] tabular-nums">
                        {report.items_by_location[loc.id] || 0}{' '}
                        <span className="text-xs font-normal text-[#525866]">
                          pz ({report.orders_by_location[loc.id] || 0} ord.)
                        </span>
                      </p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
                  <div className="border-b border-[#E4E5E7] px-5 py-4">
                    <h2 className="font-display text-lg font-semibold text-[#141619]">
                      Riepilogo Quantità Menu Forno per Sede
                    </h2>
                    <p className="text-xs text-[#525866]">
                      Vista logistica in sola lettura senza prezzi o valori economici
                    </p>
                  </div>
                  {report.aggregated_items.length === 0 ? (
                    <div className="p-10 text-center text-sm text-[#525866]">
                      Nessun prodotto prenotato per il {report.pickup_date}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] text-xs font-semibold text-[#525866]">
                          <tr>
                            <th className="px-5 py-3">Prodotto</th>
                            <th className="px-3 py-3">Categoria</th>
                            <th className="px-3 py-3 text-right">Cesate</th>
                            <th className="px-3 py-3 text-right">Garbagnate</th>
                            <th className="px-3 py-3 text-right">Arese</th>
                            <th className="px-5 py-3 text-right">Totale</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E5E7]">
                          {report.aggregated_items.map((row) => (
                            <tr key={row.menu_item_id} className="hover:bg-[#F7F7F5]/60">
                              <td className="px-5 py-3 font-medium text-[#141619]">{row.item_name}</td>
                              <td className="px-3 py-3 text-xs text-[#525866]">{row.category}</td>
                              <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                {row.by_location?.cesate || 0}
                              </td>
                              <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                {row.by_location?.garbagnate || 0}
                              </td>
                              <td className="px-3 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                {row.by_location?.arese || 0}
                              </td>
                              <td className="px-5 py-3 text-right font-mono font-semibold text-[#991B1B] tabular-nums">
                                {row.total_quantity}×
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Schede Smistamento per Sede
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {report.location_breakdowns.map((slip) => (
                      <div key={slip.location.id} className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3">
                        <div className="flex items-center justify-between border-b border-[#E4E5E7] pb-3">
                          <div>
                            <h3 className="font-display text-base font-semibold text-[#141619]">
                              {slip.location.name}
                            </h3>
                            <p className="text-xs text-[#525866]">{slip.location.address}</p>
                          </div>
                          <span className="font-mono text-xs font-semibold text-[#991B1B] tabular-nums">
                            {slip.total_items} pz
                          </span>
                        </div>
                        {slip.items.length === 0 ? (
                          <p className="text-xs text-[#525866]">Nessun articolo per questa sede.</p>
                        ) : (
                          <ul className="space-y-1.5 text-xs">
                            {slip.items.map((it) => (
                              <li key={it.menu_item_id} className="flex items-center justify-between gap-2">
                                <span className="text-[#141619] truncate">{it.item_name}</span>
                                <span className="font-mono font-semibold text-[#141619] tabular-nums shrink-0">
                                  {it.total_quantity}×
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // ROLE 3: STAFF VIEW (ONLY RECEPTION + COUNTER PICKUP FOR ASSIGNED LOCATION)
  // =========================================================================
  if (actor.role === 'staff') {
    return (
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
          <div>
            <p className="text-xs font-medium text-[#525866]">
              {actor.name} · {ROLE_LABELS[actor.role]} · {actorLocObj?.name || actor.location_id}
            </p>
            <h1 className="mt-1 font-display text-3xl font-semibold text-[#141619]">
              Ricezione Merce &amp; Consegna al Banco
            </h1>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] self-start md:self-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            Esci
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1 w-fit">
          <button
            type="button"
            onClick={() => setStaffChannel('forno')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              staffChannel === 'forno'
                ? 'bg-white text-[#141619] shadow-sm'
                : 'text-[#525866] hover:text-[#141619]'
            }`}
          >
            Menu Forno · Ritiri Sede
          </button>
          <button
            type="button"
            onClick={() => setStaffChannel('bottega')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              staffChannel === 'bottega'
                ? 'bg-white text-[#141619] shadow-sm'
                : 'text-[#525866] hover:text-[#141619]'
            }`}
          >
            Bottega Tipica · Consegne &amp; Arrivi
          </button>
        </div>

        {staffChannel === 'bottega' ? (
          <BottegaAdminSection actor={actor} locations={locations} onDataChanged={onDataChanged} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs font-semibold text-[#525866]">Data ritiro:</label>
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm text-[#141619]"
                />
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9CA3AF]" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Cerca codice o cliente..."
                    className="rounded-lg border border-[#E4E5E7] pl-8 pr-3 py-2 text-xs text-[#141619]"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleBatchStatus('ready_for_pickup')}
                disabled={!report || report.total_orders === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-40 whitespace-nowrap"
              >
                <Truck className="h-3.5 w-3.5" />
                Merce Arrivata: Tutti Pronti al Ritiro
              </button>
            </div>

            {batchFeedback && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                {batchFeedback}
              </div>
            )}

        {loadingReport ? (
          <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center text-sm text-[#525866]">
            Caricamento ordini sede...
          </div>
        ) : report ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Ordini attivi</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                  {report.total_orders}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Pezzi totali</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                  {report.total_items}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Pronti al banco</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                  {report.status_counts.ready_for_pickup}
                </p>
              </div>
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                <span className="text-xs text-[#525866]">Già ritirati</span>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                  {report.status_counts.picked_up}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
              <div className="border-b border-[#E4E5E7] px-5 py-4">
                <h2 className="font-display text-lg font-semibold text-[#141619]">
                  Ordini in Ritiro · {actorLocObj?.short_name || actor.location_id} ({filteredReportOrders.length})
                </h2>
              </div>
              {filteredReportOrders.length === 0 ? (
                <p className="p-10 text-center text-sm text-[#525866]">
                  Nessun ordine trovato per questa data.
                </p>
              ) : (
                <div className="divide-y divide-[#E4E5E7]">
                  {filteredReportOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-mono font-semibold text-[#141619] tabular-nums">
                            {ord.order_code}
                          </span>
                          <span className="font-semibold text-[#141619]">{ord.customer_name}</span>
                          <span className="text-xs text-[#525866]">· {ord.pickup_slot}</span>
                        </div>
                        <p className="text-xs text-[#525866]">
                          {ord.items?.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                          {ord.notes ? ` · Note: ${ord.notes}` : ''}
                        </p>
                        <p className="text-[11px] font-medium">
                          {ord.payment_status === 'paid' ? (
                            <span className="text-emerald-700">
                              Pagato online ({ord.payment_provider || 'online'})
                            </span>
                          ) : (
                            <span className="text-[#525866]">Da incassare al ritiro</span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <span className="font-mono text-sm font-semibold tabular-nums">
                          {formatEuro(ord.total_amount)}
                        </span>
                        {ord.status !== 'picked_up' && ord.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => handleBatchStatus('picked_up', ord.id)}
                            className="rounded-lg bg-[#141619] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#272A30] whitespace-nowrap"
                          >
                            Segna Ritirato
                          </button>
                        )}
                        <select
                          value={ord.status}
                          onChange={(e) => handleBatchStatus(e.target.value as OrderStatus, ord.id)}
                          className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141619]"
                        >
                          {ord.status !== 'ready_for_pickup' && ord.status !== 'picked_up' && (
                            <option value={ord.status} disabled>
                              {STATUS_LABEL_IT[ord.status]}
                            </option>
                          )}
                          <option value="ready_for_pickup">Pronto al Point</option>
                          <option value="picked_up">Ritirato</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
          </>
        )}
      </div>
    );
  }

  // =========================================================================
  // ROLE 1 & 2: SUPER ADMIN & MANAGER VIEW (ALL 5 TABS)
  // =========================================================================
  const isSuperAdmin = actor.role === 'super_admin';
  const isManager = actor.role === 'manager';
  const qrVisibleLocations = locations;
  const canMutateReportScope =
    isSuperAdmin || (reportLocation !== 'all' && reportLocation === actor.location_id);
  const canMutateOrder = (loc: LocationId) => isSuperAdmin || loc === actor.location_id;
  const canEditCalendar = isSuperAdmin || calLocationId === actor.location_id;

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header & Tabs */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#525866]">
            <span>{actor.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#991B1B]">{ROLE_LABELS[actor.role]}</span>
            {actorLocObj && (
              <>
                <span aria-hidden="true">·</span>
                <span>{actorLocObj.name}</span>
              </>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="ml-2 inline-flex items-center gap-1 text-[#525866] hover:text-[#141619] underline underline-offset-4"
            >
              <LogOut className="h-3 w-3" />
              Esci
            </button>
          </div>
          <h1 className="font-display text-3xl font-semibold text-[#141619]">
            {isSuperAdmin
              ? 'Gestione Multi-Sede Pizz’Orto'
              : `Supervisione & Gestione ${actorLocObj?.name || 'Sede'}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
          {[
            { id: 'report' as const, label: 'Report & Ordini', icon: ClipboardList },
            { id: 'bottega' as const, label: 'Bottega Tipica', icon: ShoppingBag },
            { id: 'calendar' as const, label: 'Calendario & Orari', icon: CalendarIcon },
            { id: 'catalog' as const, label: 'Catalogo & Sync', icon: RefreshCw },
            { id: 'listino' as const, label: 'Listino', icon: Tag },
            { id: 'qr_customers' as const, label: 'Clienti', icon: Users },
            { id: 'users' as const, label: 'Utenze & Sedi', icon: Shield },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866] hover:text-[#141619]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: REPORT & ORDERS */}
      {activeTab === 'report' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
            <div className="flex flex-wrap items-center gap-3">
              {(isSuperAdmin || isManager) && (
                <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1">
                  <button
                    type="button"
                    onClick={() => setReportLocation('all')}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                      reportLocation === 'all'
                        ? 'bg-white text-[#141619] shadow-sm'
                        : 'text-[#525866]'
                    }`}
                  >
                    Tutte le Sedi
                  </button>
                  {locations.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => setReportLocation(loc.id)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                        reportLocation === loc.id
                          ? 'bg-white text-[#141619] shadow-sm'
                          : 'text-[#525866]'
                      }`}
                    >
                      {loc.short_name}
                    </button>
                  ))}
                </div>
              )}

              <label className="text-xs font-semibold text-[#525866]">Data ritiro:</label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm text-[#141619]"
              />
              <button
                type="button"
                onClick={() => loadReport(reportDate, reportLocation)}
                className="rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                Aggiorna
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBatchStatus('sent_to_lab')}
                disabled={!canMutateReportScope || !report || report.total_orders === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                Segna Inviati al Laboratorio
              </button>
              <button
                type="button"
                onClick={() => handleBatchStatus('ready_for_pickup')}
                disabled={!canMutateReportScope || !report || report.total_orders === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-40 whitespace-nowrap"
              >
                <Truck className="h-3.5 w-3.5" />
                Merce Arrivata: Pronti al Ritiro
              </button>
            </div>
          </div>

          {isManager && !canMutateReportScope && (
            <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs text-[#525866]">
              Modalità supervisione in sola lettura: puoi consultare i report e gli ordini di tutte le sedi, ma le modifiche stato sono attive solo per{' '}
              <strong className="text-[#141619]">{actorLocObj?.short_name || actor.location_id}</strong>.
            </div>
          )}

          {renderConsolidationBanner()}

          {batchFeedback && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
              {batchFeedback}
            </div>
          )}

          {loadingReport ? (
            <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center text-sm text-[#525866]">
              Caricamento report aggregato...
            </div>
          ) : report ? (
            <>
              {/* Metrics Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Ordini clienti</span>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                    {report.total_orders}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Pezzi totali da produrre</span>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                    {report.total_items}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Valore lotto ritiro</span>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                    {formatEuro(report.total_revenue)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Pronti / Ritirati</span>
                  <p className="mt-1 font-mono text-2xl font-semibold text-[#15803D] tabular-nums">
                    {report.status_counts.ready_for_pickup + report.status_counts.picked_up} / {report.total_orders}
                  </p>
                </div>
              </div>

              {/* Aggregated Table + Email Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[#E4E5E7] px-5 py-4">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#141619]">
                        Riepilogo Aggregato per il Laboratorio
                      </h2>
                      <p className="text-xs text-[#525866]">
                        {report.location_id === 'all'
                          ? 'Totali aggregati con spaccato per Cesate, Garbagnate e Arese'
                          : `Totali aggregati per ${locationMap.get(report.location_id)?.name || report.location_id}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      disabled={report.aggregated_items.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Esporta CSV
                    </button>
                  </div>

                  {report.aggregated_items.length === 0 ? (
                    <div className="p-10 text-center text-sm text-[#525866]">
                      Nessun prodotto prenotato per il {report.pickup_date}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] text-xs font-semibold text-[#525866]">
                          <tr>
                            <th className="px-5 py-3">Prodotto</th>
                            <th className="px-3 py-3">Categoria</th>
                            {report.location_id === 'all' && (
                              <>
                                <th className="px-2 py-3 text-right">CS</th>
                                <th className="px-2 py-3 text-right">GB</th>
                                <th className="px-2 py-3 text-right">AR</th>
                              </>
                            )}
                            <th className="px-4 py-3 text-right">Quantità</th>
                            <th className="px-5 py-3 text-right">Subtotale</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E5E7]">
                          {report.aggregated_items.map((row) => (
                            <tr key={row.menu_item_id} className="hover:bg-[#F7F7F5]/60">
                              <td className="px-5 py-3 font-medium text-[#141619]">{row.item_name}</td>
                              <td className="px-3 py-3 text-xs text-[#525866]">{row.category}</td>
                              {report.location_id === 'all' && (
                                <>
                                  <td className="px-2 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                    {row.by_location?.cesate || 0}
                                  </td>
                                  <td className="px-2 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                    {row.by_location?.garbagnate || 0}
                                  </td>
                                  <td className="px-2 py-3 text-right font-mono text-xs text-[#525866] tabular-nums">
                                    {row.by_location?.arese || 0}
                                  </td>
                                </>
                              )}
                              <td className="px-4 py-3 text-right font-mono font-semibold text-[#991B1B] tabular-nums">
                                {row.total_quantity}×
                              </td>
                              <td className="px-5 py-3 text-right font-mono text-[#141619] tabular-nums">
                                {formatEuro(row.total_revenue)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Consuntivo Preview */}
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <h3 className="font-display text-base font-semibold text-[#141619]">
                      {consolidationPhase === 'consolidated_19'
                        ? 'Consuntivo Laboratorio 19:00'
                        : 'Anteprima Consuntivo Laboratorio'}
                    </h3>
                    <p className="text-xs font-medium text-[#525866]">{report.email_preview_subject}</p>
                    <pre className="max-h-64 overflow-y-auto rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-3 font-mono text-xs text-[#141619] whitespace-pre-wrap">
                      {report.email_preview_body}
                    </pre>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
                  >
                    {copiedEmail ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedEmail ? 'Copiato negli appunti' : 'Copia testo report'}
                  </button>
                </div>
              </div>

              {/* Per-location Sorting Slips when viewing all */}
              {report.location_id === 'all' && report.location_breakdowns.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {report.location_breakdowns.map((slip) => (
                    <div key={slip.location.id} className="rounded-xl border border-[#E4E5E7] bg-white p-4 space-y-2.5">
                      <div className="flex items-center justify-between border-b border-[#E4E5E7] pb-2">
                        <span className="font-display text-sm font-semibold text-[#141619]">
                          Smistamento {slip.location.short_name}
                        </span>
                        <span className="font-mono text-xs text-[#525866] tabular-nums">
                          {slip.total_orders} ord. · {slip.total_items} pz
                        </span>
                      </div>
                      {slip.items.length === 0 ? (
                        <p className="text-xs text-[#525866]">Nessun ordine</p>
                      ) : (
                        <ul className="space-y-1 text-xs">
                          {slip.items.map((it) => (
                            <li key={it.menu_item_id} className="flex justify-between gap-2">
                              <span className="truncate text-[#141619]">{it.item_name}</span>
                              <span className="font-mono font-semibold text-[#991B1B] tabular-nums shrink-0">
                                {it.total_quantity}×
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Individual Orders List for Pickup Counter */}
              <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E5E7] px-5 py-4">
                  <h2 className="font-display text-lg font-semibold text-[#141619]">
                    Ordini Singoli per Consegna al Banco ({filteredReportOrders.length})
                  </h2>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9CA3AF]" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Cerca codice o cliente..."
                      className="rounded-lg border border-[#E4E5E7] pl-8 pr-3 py-1.5 text-xs text-[#141619]"
                    />
                  </div>
                </div>
                {filteredReportOrders.length === 0 ? (
                  <p className="p-8 text-center text-sm text-[#525866]">Nessun ordine per questa selezione.</p>
                ) : (
                  <div className="divide-y divide-[#E4E5E7]">
                    {filteredReportOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono font-semibold text-[#141619] tabular-nums">
                              {ord.order_code}
                            </span>
                            <span className="text-xs font-medium text-[#991B1B]">
                              {ord.location_name || locationMap.get(ord.location_id)?.short_name}
                            </span>
                            <span aria-hidden="true" className="text-[#D1D5DB]">·</span>
                            <span className="font-semibold text-[#141619]">{ord.customer_name}</span>
                            <span className="text-xs text-[#525866]">
                              {ord.customer_email || ord.customer_phone
                                ? `${[ord.customer_phone, ord.customer_email].filter(Boolean).join(' · ')}`
                                : 'Nessun recapito'}
                            </span>
                          </div>
                          <p className="text-xs text-[#525866]">
                            {ord.items?.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                            {ord.notes ? ` · Note: ${ord.notes}` : ''}
                          </p>
                          <p className="text-[11px] text-[#525866]">
                            {ord.payment_status === 'paid' ? (
                              <span className="font-medium text-emerald-700">
                                Pagato online ({ord.payment_provider || 'online'})
                                {ord.payment_required === 1
                                  ? ` · oltre soglia ${formatEuro(settings?.payment_threshold_eur ?? 20)}`
                                  : ` · facoltativo entro ${formatEuro(settings?.payment_threshold_eur ?? 20)}`}
                              </span>
                            ) : (
                              <span>
                                Entro soglia {formatEuro(settings?.payment_threshold_eur ?? 20)}: Pagamento al ritiro
                              </span>
                            )}
                          </p>
                          {ord.notifications && ord.notifications.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {ord.notifications.map((n) => (
                                <span
                                  key={n.id}
                                  className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                                    n.status === 'sent'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : n.status === 'failed'
                                      ? 'border-red-200 bg-red-50 text-red-800'
                                      : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]'
                                  }`}
                                >
                                  {n.event_type === 'ready_for_pickup'
                                    ? 'Pronto'
                                    : n.event_type === 'payment_paid'
                                    ? 'Pagato'
                                    : 'Conferma'}{' '}
                                  · {n.channel.toUpperCase()} ({n.provider}) ·{' '}
                                  {n.status === 'sent'
                                    ? 'Inviata'
                                    : n.status === 'failed'
                                    ? 'Errore'
                                    : 'Skip'}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <span className="font-mono text-sm font-semibold tabular-nums">
                            {formatEuro(ord.total_amount)}
                          </span>
                          {canMutateOrder(ord.location_id) && ord.status !== 'picked_up' && ord.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => handleBatchStatus('picked_up', ord.id)}
                              className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-2.5 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#EBECE8] whitespace-nowrap"
                            >
                              Segna Ritirato
                            </button>
                          )}
                          <select
                            value={ord.status}
                            disabled={!canMutateOrder(ord.location_id)}
                            onChange={(e) => handleBatchStatus(e.target.value as OrderStatus, ord.id)}
                            className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141619] disabled:bg-[#F7F7F5] disabled:opacity-60"
                          >
                            {(Object.keys(STATUS_LABEL_IT) as OrderStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {STATUS_LABEL_IT[st]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Unpaid Awaiting Payment Orders (Excluded from production & 19:00 report) */}
              {report.unpaid_pending_orders && report.unpaid_pending_orders.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 px-5 py-4">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-700" />
                      <h2 className="font-display text-base font-semibold text-amber-950">
                        In attesa di pagamento online ({report.unpaid_pending_orders.length}) — esclusi da produzione &amp; consuntivo 19:00
                      </h2>
                    </div>
                    <span className="text-xs text-amber-900">
                      Entreranno nei totali solo dopo la conferma del gateway
                    </span>
                  </div>
                  <div className="divide-y divide-amber-200/70">
                    {report.unpaid_pending_orders.map((ord) => (
                      <div
                        key={ord.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-[#141619]">
                              {ord.order_code}
                            </span>
                            <span className="font-medium text-[#991B1B]">
                              {ord.location_name || locationMap.get(ord.location_id)?.short_name}
                            </span>
                            <span className="font-semibold text-[#141619]">{ord.customer_name}</span>
                            <span className="text-[#525866]">· {ord.pickup_slot}</span>
                          </div>
                          <p className="text-[#525866]">
                            {ord.items?.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-sm font-semibold text-[#141619] tabular-nums">
                            {formatEuro(ord.total_amount)}
                          </span>
                          {canMutateOrder(ord.location_id) && (
                            <button
                              type="button"
                              onClick={() => handleBatchStatus('cancelled', ord.id)}
                              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-red-50"
                            >
                              Annulla non pagato
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Admin 19:00 Lab Email & Provider Capabilities Panel (Super Admin only) */}
              {isSuperAdmin && (
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-6">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E4E5E7] pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-[#991B1B]" />
                      <h2 className="font-display text-lg font-semibold text-[#141619]">
                        Consuntivo 19:00, Email Laboratorio &amp; Stato Provider
                      </h2>
                    </div>
                    <p className="text-xs text-[#525866]">
                      Il cron invia ogni giorno alle 19:00 (ora Roma) la distinta senza prezzi al laboratorio (incluso avviso &ldquo;0 ordini previsti per domani&rdquo; se vuoto). I provider si attivano via variabili d&apos;ambiente sul server.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={dispatchingLabReport}
                    onClick={handleSendLabReportNow}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2 text-xs font-semibold text-white hover:bg-[#272A30] disabled:opacity-50 whitespace-nowrap self-start lg:self-auto"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    {dispatchingLabReport
                      ? 'Invio in corso...'
                      : `Invia Consuntivo Ora (${report.pickup_date})`}
                  </button>
                </div>

                <form onSubmit={handleSaveNotifSettings} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-9">
                    <label className="mb-1 block text-xs font-semibold text-[#141619]">
                      Email destinatario Consuntivo Laboratorio (separare più indirizzi con virgola)
                    </label>
                    <input
                      type="text"
                      value={labEmailInput}
                      onChange={(e) => setLabEmailInput(e.target.value)}
                      placeholder="es. laboratorio@pizzorto.it, produzione@pizzorto.it"
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <button
                      type="submit"
                      disabled={savingNotifSettings}
                      className="w-full rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50"
                    >
                      {savingNotifSettings ? 'Salvataggio...' : 'Salva Email Laboratorio'}
                    </button>
                  </div>
                </form>

                {notifFeedback && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
                    {notifFeedback}
                  </div>
                )}

                {notifOverview && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141619]">
                          <CreditCard className="h-3.5 w-3.5 text-[#991B1B]" />
                          Gateway Pagamento Online Configurati
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          {[
                            { label: 'Stripe', active: notifOverview.payment_capabilities.stripe },
                            { label: 'Revolut', active: notifOverview.payment_capabilities.revolut },
                            { label: 'Satispay', active: notifOverview.payment_capabilities.satispay },
                            { label: 'Demo Locale', active: notifOverview.payment_capabilities.demo_mode },
                          ].map((p) => (
                            <span
                              key={p.label}
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium ${
                                p.active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-[#E4E5E7] bg-white text-[#525866]'
                              }`}
                            >
                              {p.active && <CheckCircle2 className="h-3 w-3" />}
                              {p.label}: {p.active ? 'Attivo' : 'Non configurato'}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-4 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141619]">
                          <Mail className="h-3.5 w-3.5 text-[#991B1B]" />
                          Provider Notifiche Reali Configurati
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          <span
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                              notifOverview.notification_capabilities.email_provider !== 'none'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-[#E4E5E7] bg-white text-[#525866]'
                            }`}
                          >
                            Email: {notifOverview.notification_capabilities.email_provider}
                          </span>
                          <span
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                              notifOverview.notification_capabilities.sms_provider !== 'none'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-[#E4E5E7] bg-white text-[#525866]'
                            }`}
                          >
                            SMS: {notifOverview.notification_capabilities.sms_provider}
                          </span>
                          <span
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                              notifOverview.notification_capabilities.whatsapp_provider !== 'none'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-[#E4E5E7] bg-white text-[#525866]'
                            }`}
                          >
                            WhatsApp: {notifOverview.notification_capabilities.whatsapp_provider}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-[#E4E5E7] overflow-hidden">
                        <div className="border-b border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs font-semibold text-[#141619]">
                          Storico Invii Consuntivo 19:00 ({notifOverview.lab_dispatch_logs.length})
                        </div>
                        {notifOverview.lab_dispatch_logs.length === 0 ? (
                          <p className="p-4 text-xs text-[#525866]">Nessun invio registrato.</p>
                        ) : (
                          <div className="divide-y divide-[#E4E5E7] max-h-56 overflow-y-auto">
                            {notifOverview.lab_dispatch_logs.slice(0, 10).map((log) => (
                              <div key={log.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-medium text-[#141619] truncate">
                                    {log.pickup_date} · {log.dispatch_type === 'auto_19' ? 'Auto 19:00' : 'Manuale'} · {log.recipient_email || 'nessun destinatario'}
                                  </p>
                                  <p className="text-[11px] text-[#525866] truncate">
                                    {log.total_orders} ordini · {log.total_items} pezzi
                                    {log.error_message ? ` · ${log.error_message}` : ''}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                    log.status === 'sent'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : log.status === 'failed'
                                      ? 'border-red-200 bg-red-50 text-red-800'
                                      : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]'
                                  }`}
                                >
                                  {log.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-[#E4E5E7] overflow-hidden">
                        <div className="border-b border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs font-semibold text-[#141619]">
                          Ultime Notifiche Clienti ({notifOverview.recent_deliveries.length})
                        </div>
                        {notifOverview.recent_deliveries.length === 0 ? (
                          <p className="p-4 text-xs text-[#525866]">Nessuna notifica inviata finora.</p>
                        ) : (
                          <div className="divide-y divide-[#E4E5E7] max-h-56 overflow-y-auto">
                            {notifOverview.recent_deliveries.slice(0, 12).map((d) => (
                              <div key={d.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-medium text-[#141619] truncate">
                                    {d.event_type} · {d.channel.toUpperCase()} ({d.provider}) → {d.recipient}
                                  </p>
                                  <p className="text-[11px] text-[#525866] truncate">
                                    {d.error_message || d.body_preview}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                    d.status === 'sent'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : d.status === 'failed'
                                      ? 'border-red-200 bg-red-50 text-red-800'
                                      : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]'
                                  }`}
                                >
                                  {d.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* TAB 2: WEEKLY HOURS & CALENDAR OVERRIDES PER LOCATION */}
      {activeTab === 'calendar' && (
        <div className="space-y-6">
          {(isSuperAdmin || isManager) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E5E7] bg-white px-5 py-3.5">
              <span className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-[#991B1B]" />
                {isSuperAdmin ? 'Sede da configurare:' : 'Sede da consultare / configurare:'}
              </span>
              <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1">
                {locations.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => {
                      setCalLocationId(loc.id);
                      setHoursSavedMsg(null);
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      calLocationId === loc.id
                        ? 'bg-white text-[#141619] shadow-sm'
                        : 'text-[#525866]'
                    }`}
                  >
                    {loc.short_name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!canEditCalendar && (
            <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs text-[#525866]">
              Visualizzazione in sola lettura (Supervisione Manager): puoi consultare orari ed eccezioni di tutte le sedi, ma modificare solo{' '}
              <strong className="text-[#141619]">{actorLocObj?.short_name || actor.location_id}</strong>.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Orari Settimanali · {locationMap.get(calLocationId)?.short_name || calLocationId}
                  </h2>
                  <p className="text-xs text-[#525866]">
                    I giorni chiusi non saranno selezionabili dai clienti al checkout di questa sede.
                  </p>
                </div>
                {canEditCalendar && (
                  <button
                    type="button"
                    onClick={handleSaveHours}
                    disabled={savingHours}
                    className="rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-medium text-white hover:bg-[#7F1D1D] disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingHours ? 'Salvataggio...' : 'Salva Orari'}
                  </button>
                )}
              </div>

              {hoursSavedMsg && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  {hoursSavedMsg}
                </p>
              )}

              <div className="divide-y divide-[#E4E5E7]">
                {[1, 2, 3, 4, 5, 6, 0].map((dow) => {
                  const row = editableHours.find((h) => h.day_of_week === dow);
                  if (!row) return null;
                  const updateRow = (patch: Partial<StoreHoursRow>) => {
                    if (!canEditCalendar) return;
                    setEditableHours((prev) =>
                      prev.map((item) => (item.day_of_week === dow ? { ...item, ...patch } : item))
                    );
                  };
                  let slotsText = '';
                  try {
                    slotsText = (JSON.parse(row.pickup_slots || '[]') as string[]).join(', ');
                  } catch {
                    slotsText = '';
                  }

                  return (
                    <div key={dow} className="py-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#141619]">{WEEKDAY_NAMES[dow]}</span>
                        <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!canEditCalendar}
                            checked={row.is_open === 1}
                            onChange={(e) => updateRow({ is_open: e.target.checked ? 1 : 0 })}
                            className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                          />
                          <span className={row.is_open === 1 ? 'font-medium text-[#15803D]' : 'text-[#525866]'}>
                            {row.is_open === 1 ? 'Aperto' : 'Chiuso'}
                          </span>
                        </label>
                      </div>

                      {row.is_open === 1 && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <span className="block text-[#525866] mb-1">Mattina da</span>
                            <input
                              type="text"
                              disabled={!canEditCalendar}
                              value={row.open_morning}
                              onChange={(e) => updateRow({ open_morning: e.target.value })}
                              placeholder="09:00"
                              className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono disabled:bg-[#F7F7F5]"
                            />
                          </div>
                          <div>
                            <span className="block text-[#525866] mb-1">Mattina a</span>
                            <input
                              type="text"
                              disabled={!canEditCalendar}
                              value={row.close_morning}
                              onChange={(e) => updateRow({ close_morning: e.target.value })}
                              placeholder="13:30"
                              className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono disabled:bg-[#F7F7F5]"
                            />
                          </div>
                          <div>
                            <span className="block text-[#525866] mb-1">Pomeriggio da</span>
                            <input
                              type="text"
                              disabled={!canEditCalendar}
                              value={row.open_afternoon}
                              onChange={(e) => updateRow({ open_afternoon: e.target.value })}
                              placeholder="16:30"
                              className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono disabled:bg-[#F7F7F5]"
                            />
                          </div>
                          <div>
                            <span className="block text-[#525866] mb-1">Pomeriggio a</span>
                            <input
                              type="text"
                              disabled={!canEditCalendar}
                              value={row.close_afternoon}
                              onChange={(e) => updateRow({ close_afternoon: e.target.value })}
                              placeholder="20:00"
                              className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono disabled:bg-[#F7F7F5]"
                            />
                          </div>
                          <div className="col-span-2 sm:col-span-4">
                            <span className="block text-[#525866] mb-1">
                              Fasce ritiro prenotabili (separate da virgola)
                            </span>
                            <input
                              type="text"
                              disabled={!canEditCalendar}
                              value={slotsText}
                              onChange={(e) =>
                                updateRow({
                                  pickup_slots: JSON.stringify(
                                    e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean)
                                  ),
                                })
                              }
                              placeholder="10:00 - 13:00, 17:00 - 19:30"
                              className="w-full rounded border border-[#E4E5E7] px-2.5 py-1.5 font-mono text-xs disabled:bg-[#F7F7F5]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Calendario Eccezioni · {locationMap.get(calLocationId)?.short_name || calLocationId}
                  </h2>
                  <p className="text-xs text-[#525866]">
                    Seleziona un giorno per chiuderlo (ferie) o impostare un&apos;apertura straordinaria.
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (calMonth === 0) {
                        setCalMonth(11);
                        setCalYear((y) => y - 1);
                      } else {
                        setCalMonth((m) => m - 1);
                      }
                    }}
                    className="rounded-lg border border-[#E4E5E7] p-1.5 hover:bg-[#F7F7F5]"
                    aria-label="Mese precedente"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 text-xs font-semibold text-[#141619] min-w-[110px] text-center">
                    {MONTHS_IT[calMonth]} {calYear}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (calMonth === 11) {
                        setCalMonth(0);
                        setCalYear((y) => y + 1);
                      } else {
                        setCalMonth((m) => m + 1);
                      }
                    }}
                    className="rounded-lg border border-[#E4E5E7] p-1.5 hover:bg-[#F7F7F5]"
                    aria-label="Mese successivo"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-[#525866]">
                {['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'].map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
                {calendarDays.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} />;
                  const override = overrideMap.get(cell.date);
                  const weekly = hoursMap.get(cell.dow);
                  const effectiveOpen = override ? override.is_open === 1 : weekly?.is_open === 1;
                  const isSelected = selectedCalDate === cell.date;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => selectCalendarDay(cell.date, cell.dow)}
                      className={`rounded-lg border py-2 text-xs font-mono tabular-nums transition-colors ${
                        isSelected
                          ? 'border-[#141619] ring-2 ring-[#141619]/20'
                          : 'border-[#E4E5E7]'
                      } ${
                        override
                          ? effectiveOpen
                            ? 'bg-emerald-50 text-emerald-900 font-semibold'
                            : 'bg-red-50 text-[#991B1B] font-semibold'
                          : effectiveOpen
                          ? 'bg-white text-[#141619] hover:bg-[#F7F7F5]'
                          : 'bg-[#F3F4F6] text-[#9CA3AF]'
                      }`}
                    >
                      {cell.dayNum}
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleSaveOverride} className="rounded-xl border border-[#E4E5E7] bg-[#F7F7F5] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#141619] tabular-nums">
                    {canEditCalendar ? 'Configura data:' : 'Dettaglio data:'} {selectedCalDate}
                  </span>
                  {canEditCalendar && overrideMap.has(selectedCalDate) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteOverride(selectedCalDate)}
                      className="text-xs text-[#991B1B] underline underline-offset-4"
                    >
                      Ripristina orario settimanale
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!canEditCalendar}
                    onClick={() => setOverrideIsOpen(false)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-60 ${
                      !overrideIsOpen
                        ? 'border-[#991B1B] bg-red-50 text-[#991B1B]'
                        : 'border-[#E4E5E7] bg-white text-[#525866]'
                    }`}
                  >
                    Chiuso (Ferie / Festività)
                  </button>
                  <button
                    type="button"
                    disabled={!canEditCalendar}
                    onClick={() => setOverrideIsOpen(true)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-60 ${
                      overrideIsOpen
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
                        : 'border-[#E4E5E7] bg-white text-[#525866]'
                    }`}
                  >
                    Apertura Straordinaria
                  </button>
                </div>

                {overrideIsOpen && (
                  <div>
                    <label className="mb-1 block text-xs text-[#525866]">Fasce ritiro (separate da virgola)</label>
                    <input
                      type="text"
                      disabled={!canEditCalendar}
                      value={overrideSlots}
                      onChange={(e) => setOverrideSlots(e.target.value)}
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 font-mono text-xs disabled:bg-[#F7F7F5]"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs text-[#525866]">Nota (es. Ferragosto, Apertura festiva)</label>
                  <input
                    type="text"
                    disabled={!canEditCalendar}
                    value={overrideNote}
                    onChange={(e) => setOverrideNote(e.target.value)}
                    placeholder="Facoltativo"
                    className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs disabled:bg-[#F7F7F5]"
                  />
                </div>

                {canEditCalendar && (
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-[#141619] px-4 py-2 text-xs font-medium text-white hover:bg-[#272A30]"
                  >
                    Salva eccezione per {selectedCalDate}
                  </button>
                )}
              </form>
            </div>
          </div>

          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4 text-[#991B1B]" />
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    QR Code Punti Vendita
                  </h2>
                  <p className="text-xs text-[#525866]">
                    Personalizza i link di destinazione e scarica i QR trasparenti o la locandina di Cesate.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                <Printer className="h-3.5 w-3.5" />
                Stampa QR
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {qrVisibleLocations.map((loc) => {
                const qrSrc = qrDataUrls[loc.id];
                return (
                  <div
                    key={loc.id}
                    className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div>
                        <p className="text-xs font-medium text-[#991B1B]">{loc.order_prefix}-XXXX · /{loc.pizzorto_slug}</p>
                        <h3 className="font-display text-lg font-semibold text-[#141619]">{loc.name}</h3>
                        <p className="text-xs text-[#525866]">{loc.address}</p>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#525866]">
                          URL QR Code {loc.short_name}
                        </label>
                        <input
                          type="url"
                          value={qrUrls[loc.id]}
                          onChange={(e) =>
                            setQrUrls((prev) => ({ ...prev, [loc.id]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-xs text-[#141619]"
                        />
                      </div>

                      {qrSrc && (
                        <div className="mx-auto rounded-xl border border-[#E4E5E7] p-4 bg-[repeating-conic-gradient(#f3f4f6_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] text-center">
                          <img
                            src={qrSrc}
                            alt={`QR Code trasparente ${loc.name}`}
                            className="h-48 w-48 object-contain mx-auto"
                          />
                          <p className="mt-2 truncate rounded bg-white/90 px-2 py-0.5 font-mono text-[11px] text-[#525866]">
                            {qrUrls[loc.id]}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-2">
                      {qrSrc && (
                        <a
                          href={qrSrc}
                          download={`qr-pizzorto-${loc.id}-trasparente.png`}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#272A30]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Scarica QR Trasparente PNG
                        </a>
                      )}

                      {loc.id === 'cesate' && qrPosterDataUrl && (
                        <a
                          href={qrPosterDataUrl}
                          download="qr-cesate-point-locandina.png"
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#991B1B] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#7F1D1D]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Scarica Locandina Circolare Cesate
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: UNIFIED CATALOG SOURCES & SYNC (pizzorto.it + DropSync) */}
      {activeTab === 'catalog' && (
        <div className="space-y-6">
          {/* Header & Unified Sync Controls */}
          <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  Catalogo Master &amp; Fonti Multi-Sede
                </h2>
                <p className="mt-1 text-xs text-[#525866]">
                  Gestisci tutte le fonti di importazione (pizzorto.it e DropSync), il ricarico automatico % e i Point su cui popolare le vetrine. I prodotti esclusivi locali restano protetti dal sync.
                </p>
              </div>
              {isSuperAdmin && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRunUnifiedSync('all')}
                    disabled={syncRunning}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncRunning ? 'animate-spin' : ''}`} />
                    {syncRunning ? 'Sync in corso...' : 'Sincronizza Tutto'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunUnifiedSync('forno')}
                    disabled={syncRunning}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-50 whitespace-nowrap"
                  >
                    Solo pizzorto.it
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunUnifiedSync('dropsync')}
                    disabled={syncRunning}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-50 whitespace-nowrap"
                  >
                    Solo DropSync
                  </button>
                </div>
              )}
            </div>

            {!isSuperAdmin && (
              <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs text-[#525866]">
                Visualizzazione in sola lettura (profilo Manager): le modifiche a fonti, ricarichi, vetrine e sincronizzazioni sono riservate al Super Admin.
              </div>
            )}

            {syncFeedback && (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                {syncFeedback}
              </p>
            )}

            {/* Sources Table */}
            <div className="overflow-x-auto rounded-lg border border-[#E4E5E7]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] font-semibold text-[#525866]">
                  <tr>
                    <th className="px-4 py-3">Fonte / Fornitore</th>
                    <th className="px-3 py-3 text-center">Import Attivo</th>
                    {isSuperAdmin && <th className="px-3 py-3">Ricarico Auto %</th>}
                    <th className="px-3 py-3">Vetrine Point Abilitate</th>
                    <th className="px-4 py-3 text-right">Articoli / Ultimo Sync</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E5E7]">
                  {catalogSources.length === 0 ? (
                    <tr>
                      <td colSpan={isSuperAdmin ? 5 : 4} className="px-4 py-6 text-center text-[#525866]">
                        Nessuna fonte configurata.
                      </td>
                    </tr>
                  ) : (
                    catalogSources.map((src) => {
                      const isSavingThis = savingSourceId === src.id;
                      const draftMarkup = markupDrafts[src.id] ?? String(src.markup_pct);
                      const markupDirty =
                        markupDrafts[src.id] !== undefined &&
                        Number.parseFloat(markupDrafts[src.id].replace(',', '.')) !== src.markup_pct;
                      const kindLabel =
                        src.kind === 'pizzorto'
                          ? 'pizzorto.it'
                          : src.kind === 'dropsync'
                          ? 'DropSync'
                          : 'Import Locale';
                      const kindCls =
                        src.kind === 'pizzorto'
                          ? 'border-red-200 bg-red-50 text-[#991B1B]'
                          : src.kind === 'dropsync'
                          ? 'border-blue-200 bg-blue-50 text-blue-900'
                          : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]';

                      return (
                        <tr key={src.id} className="hover:bg-[#F7F7F5]/60">
                          <td className="px-4 py-3.5 align-top">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-sm text-[#141619]">{src.name}</span>
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${kindCls}`}>
                                {kindLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 font-mono text-[11px] text-[#525866]">{src.url_or_domain}</p>
                            {src.description && (
                              <p className="mt-0.5 text-[11px] text-[#525866]">{src.description}</p>
                            )}
                          </td>

                          <td className="px-3 py-3.5 text-center align-top">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={src.is_active}
                                disabled={!isSuperAdmin || syncRunning || isSavingThis}
                                onChange={(e) =>
                                  handleUpdateCatalogSource(src.id, { is_active: e.target.checked })
                                }
                                className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                              />
                              <span className={src.is_active ? 'font-medium text-emerald-700' : 'text-[#525866]'}>
                                {src.is_active ? 'Attiva' : 'Spenta'}
                              </span>
                            </label>
                          </td>

                          {isSuperAdmin && (
                            <td className="px-3 py-3.5 align-top">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  max="500"
                                  disabled={isSavingThis}
                                  value={draftMarkup}
                                  onChange={(e) =>
                                    setMarkupDrafts((prev) => ({ ...prev, [src.id]: e.target.value }))
                                  }
                                  className="w-20 rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-1 text-right font-mono text-xs tabular-nums"
                                />
                                <span className="text-[#525866]">%</span>
                                {markupDirty && (
                                  <button
                                    type="button"
                                    disabled={isSavingThis}
                                    onClick={() => handleSaveSourceMarkup(src)}
                                    className="inline-flex items-center gap-1 rounded bg-[#141619] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#272A30]"
                                  >
                                    <Save className="h-3 w-3" />
                                    Salva
                                  </button>
                                )}
                              </div>
                            </td>
                          )}

                          <td className="px-3 py-3.5 align-top">
                            <div className="flex flex-wrap items-center gap-3">
                              {(
                                [
                                  { field: 'enabled_cesate' as const, label: 'Cesate', val: src.enabled_cesate },
                                  {
                                    field: 'enabled_garbagnate' as const,
                                    label: 'Garbagnate',
                                    val: src.enabled_garbagnate,
                                  },
                                  { field: 'enabled_arese' as const, label: 'Arese', val: src.enabled_arese },
                                ]
                              ).map((pt) => (
                                <label
                                  key={pt.field}
                                  className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                                >
                                  <input
                                    type="checkbox"
                                    checked={pt.val}
                                    disabled={!isSuperAdmin || syncRunning || isSavingThis}
                                    onChange={(e) =>
                                      handleUpdateCatalogSource(src.id, {
                                        [pt.field]: e.target.checked,
                                      })
                                    }
                                    className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                                  />
                                  <span className={pt.val ? 'font-medium text-[#141619]' : 'text-[#9CA3AF]'}>
                                    {pt.label}
                                  </span>
                                </label>
                              ))}
                            </div>
                          </td>

                          <td className="px-4 py-3.5 text-right align-top">
                            <p className="font-mono font-semibold text-[#141619] tabular-nums">
                              {src.product_count} art.
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[#525866] tabular-nums">
                              {src.last_synced_at
                                ? new Date(src.last_synced_at).toLocaleString('it-IT')
                                : 'Mai eseguito'}
                            </p>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Unified Sync Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3">
              <h3 className="text-xs font-semibold text-[#525866]">
                Ultime Sincronizzazioni Menu Forno (pizzorto.it)
              </h3>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#E4E5E7] rounded-lg border border-[#E4E5E7]">
                {syncLogs.length === 0 ? (
                  <p className="p-3 text-xs text-[#525866]">Nessun log disponibile.</p>
                ) : (
                  syncLogs.map((log) => (
                    <div key={log.id} className="px-3.5 py-2 text-xs flex items-center justify-between gap-3">
                      <div>
                        <span className="font-mono text-[#141619] tabular-nums">
                          {new Date(log.ran_at).toLocaleString('it-IT')}
                        </span>
                        <span className="text-[#525866]"> · {log.trigger_type}</span>
                      </div>
                      <div className="font-mono text-[#525866] tabular-nums">
                        +{log.added_count} / -{log.deactivated_count} / ={log.unchanged_count}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3">
              <h3 className="text-xs font-semibold text-[#525866]">
                Ultime Sincronizzazioni Bottega (DropSync Engine)
              </h3>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#E4E5E7] rounded-lg border border-[#E4E5E7]">
                {bottegaSyncLogs.length === 0 ? (
                  <p className="p-3 text-xs text-[#525866]">Nessun log DropSync disponibile.</p>
                ) : (
                  bottegaSyncLogs.map((log) => (
                    <div key={log.id} className="px-3.5 py-2 text-xs flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-mono text-[#141619] tabular-nums">
                          {new Date(log.ran_at).toLocaleString('it-IT')}
                        </span>
                        <span className="text-[#525866]">
                          {' '}
                          · {log.trigger_type} ({log.status})
                        </span>
                        {log.error_message && (
                          <p className="truncate text-[11px] text-[#991B1B]">{log.error_message}</p>
                        )}
                      </div>
                      <div className="font-mono text-[#525866] tabular-nums shrink-0">
                        +{log.added_count} / ~{log.updated_count} / -{log.deactivated_count}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Manual Import + Exclusive Local Product (Super Admin only) */}
          {isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Manual Fallback JSON / CSV Import */}
              <form
                onSubmit={handleManualCatalogImport}
                className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Upload className="h-4 w-4 text-[#141619]" />
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Import Manuale Catalogo (Fallback JSON / CSV)
                  </h2>
                </div>
                <p className="text-xs text-[#525866]">
                  Importa un nuovo listino fornitore o aggiorna manualmente articoli Bottega applicando il ricarico automatico (+50% difetto 0,10 €).
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={importFormat}
                    onChange={(e) => setImportFormat(e.target.value as 'json' | 'csv')}
                    className="rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs"
                  >
                    <option value="json">Formato JSON</option>
                    <option value="csv">Formato CSV</option>
                  </select>
                  <input
                    type="text"
                    value={importSupplierName}
                    onChange={(e) => setImportSupplierName(e.target.value)}
                    placeholder="Nome fornitore"
                    className="rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs"
                  />
                </div>
                <textarea
                  rows={5}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder={
                    importFormat === 'json'
                      ? '[{"title":"Olio EVO Salento","category":"Oli","supplier_price":12.00,"variants":[{"title":"0,50L","price":12.00}]}]'
                      : 'title;category;supplier_price;sku\nOlio EVO 0,50L;Oli;12.00;MB-EVO-050'
                  }
                  className="w-full rounded-lg border border-[#E4E5E7] p-3 font-mono text-xs text-[#141619]"
                />
                <button
                  type="submit"
                  disabled={importRunning || !importText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#272A30] disabled:opacity-40"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {importRunning ? 'Importazione...' : 'Importa catalogo manuale'}
                </button>
              </form>

              {/* Add Exclusive Local Product */}
              <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Aggiungi Prodotto Esclusivo di Sede
                  </h2>
                  <p className="mt-1 text-xs text-[#525866]">
                    Disponibile esclusivamente nella vetrina del Point selezionato e protetto dal sync automatico.
                  </p>
                </div>

                {catalogFeedback && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                    {catalogFeedback}
                  </p>
                )}

                <form onSubmit={handleAddLocalProduct} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">Nome prodotto</label>
                      <input
                        type="text"
                        required
                        value={newProdName}
                        onChange={(e) => setNewProdName(e.target.value)}
                        placeholder="Es. Pane alle Olive Taggiasche"
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">Sede esclusiva</label>
                      <select
                        value={newProdOwnerLoc}
                        onChange={(e) => setNewProdOwnerLoc(e.target.value as LocationId)}
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                      >
                        {locations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">Categoria</label>
                      <input
                        type="text"
                        required
                        value={newProdCategory}
                        onChange={(e) => setNewProdCategory(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">Prezzo (€)</label>
                      <input
                        type="text"
                        required
                        value={newProdPrice}
                        onChange={(e) => setNewProdPrice(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#141619]">Descrizione</label>
                    <textarea
                      rows={2}
                      value={newProdDesc}
                      onChange={(e) => setNewProdDesc(e.target.value)}
                      placeholder="Ingredienti, peso o dettagli di preparazione"
                      className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#525866]">
                      URL foto prodotto (facoltativo)
                    </label>
                    <input
                      type="url"
                      value={newProdImageUrl}
                      onChange={(e) => setNewProdImageUrl(e.target.value)}
                      placeholder="https://... (se vuoto usa foto categoria)"
                      className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#272A30]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Salva prodotto esclusivo
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: UNIFIED GLOBAL LISTINO (ALL PRODUCTS & VARIANTS) */}
      {activeTab === 'listino' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  Listino Prezzi Unico Multi-Sede ({filteredListino.length} / {listinoItems.length} righe)
                </h2>
                <p className="mt-1 text-xs text-[#525866]">
                  Prezzo di vendita uguale su Cesate, Garbagnate, Arese e Domicilio · Una riga per formato/variante · Passa il mouse sul nome articolo per leggere la descrizione completa.
                </p>
              </div>
              <button
                type="button"
                onClick={loadListinoData}
                disabled={loadingListino}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] self-start lg:self-auto"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingListino ? 'animate-spin' : ''}`} />
                Aggiorna Listino
              </button>
            </div>

            {!isSuperAdmin && (
              <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-4 py-2.5 text-xs text-[#525866]">
                Modalità sola lettura (Manager): puoi consultare i prezzi di vendita al pubblico e le scorte minime, ma solo il Super Admin può modificare il listino.
              </div>
            )}

            {listinoFeedback && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-3">
                <span>{listinoFeedback}</span>
                <button
                  type="button"
                  onClick={() => setListinoFeedback(null)}
                  className="font-semibold underline underline-offset-4"
                >
                  Chiudi
                </button>
              </div>
            )}

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9CA3AF]" />
                <input
                  type="text"
                  value={listinoSearch}
                  onChange={(e) => setListinoSearch(e.target.value)}
                  placeholder="Cerca nome, formato o SKU..."
                  className="w-full rounded-lg border border-[#E4E5E7] pl-8 pr-3 py-2 text-xs text-[#141619]"
                />
              </div>

              <select
                value={listinoSourceFilter}
                onChange={(e) => setListinoSourceFilter(e.target.value)}
                className="rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619]"
              >
                <option value="all">Tutti i fornitori / fonti</option>
                {listinoSourceOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>

              <select
                value={listinoCategoryFilter}
                onChange={(e) => setListinoCategoryFilter(e.target.value)}
                className="rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619]"
              >
                <option value="all">Tutte le categorie</option>
                {listinoCategoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={listinoStatusFilter}
                onChange={(e) =>
                  setListinoStatusFilter(
                    e.target.value as 'all' | 'active' | 'inactive' | 'custom' | 'missing_price'
                  )
                }
                className="rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619]"
              >
                <option value="all">Stato: Tutti</option>
                <option value="active">Solo Ordinabili</option>
                <option value="inactive">Solo Disattivi</option>
                <option value="custom">Solo Prezzo Custom</option>
                <option value="missing_price">Solo Prezzo Mancante</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            {loadingListino && listinoItems.length === 0 ? (
              <div className="p-12 text-center text-sm text-[#525866]">
                Caricamento listino unico...
              </div>
            ) : filteredListino.length === 0 ? (
              <div className="p-12 text-center text-sm text-[#525866]">
                Nessun articolo trovato con i filtri selezionati.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] font-semibold text-[#525866]">
                    <tr>
                      <th className="px-4 py-3 min-w-[260px]">Articolo / Formato</th>
                      <th className="px-3 py-3 min-w-[160px]">Fornitore / Categoria</th>
                      {isSuperAdmin && <th className="px-3 py-3 text-right">Base &amp; Calcolato</th>}
                      <th className="px-3 py-3 min-w-[240px]">Prezzo Vendita (€)</th>
                      <th className="px-3 py-3">Giac. Min.</th>
                      <th className="px-4 py-3 text-right">Stato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E5E7]">
                    {filteredListino.map((row) => {
                      const isSaving = savingListinoKey === row.row_key;
                      const isCustom = row.pricing_mode === 'manual';
                      const priceInputVal =
                        listinoPriceDrafts[row.row_key] !== undefined
                          ? listinoPriceDrafts[row.row_key]
                          : row.selling_price > 0
                          ? row.selling_price.toFixed(2)
                          : '';
                      const priceDirty = listinoPriceDrafts[row.row_key] !== undefined;

                      const minStockInputVal =
                        listinoMinStockDrafts[row.row_key] !== undefined
                          ? listinoMinStockDrafts[row.row_key]
                          : String(row.min_stock);
                      const minStockDirty =
                        listinoMinStockDrafts[row.row_key] !== undefined &&
                        Number.parseInt(listinoMinStockDrafts[row.row_key], 10) !== row.min_stock;

                      return (
                        <tr
                          key={row.row_key}
                          className={`hover:bg-[#F7F7F5]/60 ${!row.is_active ? 'bg-[#F7F7F5]/40' : ''}`}
                        >
                          <td className="px-4 py-3 align-top">
                            <div className="group/tip relative inline-flex items-start gap-1.5">
                              <span
                                className={`font-semibold text-sm cursor-help underline decoration-dotted decoration-[#D1D5DB] underline-offset-4 ${
                                  row.is_active ? 'text-[#141619]' : 'text-[#9CA3AF] line-through'
                                }`}
                              >
                                {row.name}
                              </span>
                              <Info className="h-3.5 w-3.5 text-[#9CA3AF] mt-0.5 shrink-0" />
                              <div className="pointer-events-none hidden group-hover/tip:block absolute left-0 top-full z-30 mt-1.5 w-80 rounded-lg border border-[#141619] bg-[#141619] p-3 text-xs font-normal text-white shadow-lg whitespace-pre-wrap">
                                <p className="font-semibold text-white mb-1">{row.name}</p>
                                <p className="text-[#E4E5E7]">
                                  {row.description?.trim() || 'Nessuna descrizione presente per questo articolo.'}
                                </p>
                              </div>
                            </div>

                            {row.variant_title && (
                              <p className="mt-0.5 font-medium text-[#991B1B]">
                                Formato: {row.variant_title}
                              </p>
                            )}

                            <p className="mt-0.5 text-[11px] text-[#525866]">
                              {row.channel === 'bottega_dropship' ? 'Bottega' : 'Menu Forno'}
                              {row.sku ? (
                                <>
                                  {' · SKU '}
                                  <span className="font-mono">{row.sku}</span>
                                </>
                              ) : null}
                              {row.owner_location_id ? ` · Esclusivo ${row.owner_location_id}` : ''}
                            </p>
                          </td>

                          <td className="px-3 py-3 align-top">
                            <p className="font-medium text-[#141619]">{row.source_label}</p>
                            <p className="text-[11px] text-[#525866]">{row.category}</p>
                            <p className="mt-1 font-mono text-[10px] text-[#525866]">
                              Point:{' '}
                              {row.enabled_locations.length > 0
                                ? row.enabled_locations
                                    .map((l) => (l === 'cesate' ? 'CS' : l === 'garbagnate' ? 'GB' : 'AR'))
                                    .join(' · ')
                                : 'Nessuno'}
                            </p>
                          </td>

                          {isSuperAdmin && (
                            <td className="px-3 py-3 text-right align-top font-mono tabular-nums">
                              <p className="text-[#525866]">
                                {row.base_price !== null ? formatEuro(row.base_price) : 'Mancante'}
                                {row.source_markup_pct !== null && (
                                  <span className="ml-1 text-[10px]">(+{row.source_markup_pct}%)</span>
                                )}
                              </p>
                              <p className="mt-0.5 font-medium text-[#141619]">
                                Calc: {row.calculated_price !== null ? formatEuro(row.calculated_price) : '—'}
                              </p>
                            </td>
                          )}

                          <td className="px-3 py-3 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                disabled={!isSuperAdmin || isSaving}
                                value={priceInputVal}
                                onChange={(e) =>
                                  setListinoPriceDrafts((prev) => ({
                                    ...prev,
                                    [row.row_key]: e.target.value,
                                  }))
                                }
                                placeholder="0.00"
                                className={`w-20 rounded-lg border px-2 py-1 text-right font-mono text-xs tabular-nums disabled:bg-[#F7F7F5] ${
                                  isCustom
                                    ? 'border-amber-400 bg-amber-50/40 font-semibold text-[#141619]'
                                    : 'border-[#E4E5E7] bg-white'
                                }`}
                              />
                              {isSuperAdmin && priceDirty && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleSaveListinoPrice(row)}
                                  className="rounded bg-[#141619] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#272A30] disabled:opacity-40"
                                >
                                  Salva
                                </button>
                              )}
                              {isCustom && (
                                <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                  Custom
                                </span>
                              )}
                              {isSuperAdmin && isCustom && row.calculated_price !== null && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleRecalculateListinoPrice(row)}
                                  title={`Ricalcola al prezzo automatico (${formatEuro(row.calculated_price)})`}
                                  className="inline-flex items-center gap-1 rounded border border-[#E4E5E7] bg-white px-2 py-1 text-[11px] font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
                                >
                                  <RotateCcw className="h-3 w-3 text-[#991B1B]" />
                                  Ricalcola
                                </button>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-3 align-top">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="0"
                                step="1"
                                disabled={!isSuperAdmin || isSaving}
                                value={minStockInputVal}
                                onChange={(e) =>
                                  setListinoMinStockDrafts((prev) => ({
                                    ...prev,
                                    [row.row_key]: e.target.value,
                                  }))
                                }
                                className="w-16 rounded-lg border border-[#E4E5E7] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums disabled:bg-[#F7F7F5]"
                              />
                              {isSuperAdmin && minStockDirty && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleSaveListinoMinStock(row)}
                                  className="rounded bg-[#141619] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#272A30] disabled:opacity-40"
                                >
                                  Salva
                                </button>
                              )}
                            </div>
                          </td>

                          <td className="px-4 py-3 text-right align-top">
                            <div className="inline-flex flex-col items-end gap-1">
                              <button
                                type="button"
                                disabled={!isSuperAdmin || isSaving}
                                onClick={() => handleToggleListinoActive(row)}
                                className={`rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-60 ${
                                  row.is_active
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                    : 'border-[#E4E5E7] bg-[#F3F4F6] text-[#525866] hover:text-[#141619]'
                                }`}
                              >
                                {row.is_active ? 'Ordinabile' : 'Disattivo'}
                              </button>
                              {row.missing_price && (
                                <span className="text-[10px] font-semibold text-amber-800">
                                  Prezzo mancante
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: CUSTOMERS */}
      {activeTab === 'qr_customers' && (
        <div className="space-y-8">
          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#E4E5E7] px-5 py-4">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#991B1B]" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#141619]">
                    Clienti &amp; Consensi Marketing ({customers.length})
                  </h2>
                  {!isSuperAdmin && (
                    <p className="text-xs text-[#525866]">
                      Filtrato ai clienti con almeno un ordine su {actorLocObj?.short_name || actor.location_id}
                    </p>
                  )}
                </div>
              </div>
            </div>
            {customers.length === 0 ? (
              <p className="p-10 text-center text-sm text-[#525866]">
                Nessun cliente registrato o ordine ancora presente.
              </p>
            ) : (
              <div className="max-h-[420px] overflow-y-auto divide-y divide-[#E4E5E7]">
                {customers.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                    <div>
                      <p className="font-medium text-[#141619]">{c.name}</p>
                      <p className="text-xs text-[#525866]">
                        {[c.phone, c.email].filter(Boolean).join(' · ') || 'Nessun recapito'}
                      </p>
                    </div>
                    <div className="text-right text-xs">
                      <span className="block font-medium text-[#141619]">
                        {c.is_registered === 1 ? 'Account registrato' : 'Guest'}
                      </span>
                      <span className={c.marketing_opt_in === 1 ? 'text-emerald-700' : 'text-[#525866]'}>
                        {c.marketing_opt_in === 1 ? 'Consenso promo attivo' : 'Solo ordini'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: UTENZE & SEDI (OPEN TO SUPER_ADMIN & MANAGER) */}
      {activeTab === 'users' && (
        <div className="space-y-8">
          {/* 3 Locations Registry */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {locations.map((loc) => (
              <div key={loc.id} className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-lg font-semibold text-[#141619]">{loc.name}</h3>
                  <span className="font-mono text-xs font-semibold text-[#991B1B]">
                    {loc.order_prefix}-XXXX
                  </span>
                </div>
                <p className="text-xs text-[#525866]">{loc.address}</p>
                <p className="text-xs text-[#525866]">Tel. {loc.phone}</p>
                <p className="font-mono text-xs text-[#141619]">URL dedicato: /{loc.pizzorto_slug}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* User Create/Edit Form */}
            <div className="lg:col-span-5 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  {editingUserId ? 'Modifica Utenza & PIN' : 'Nuova Utenza Operatore'}
                </h2>
                {editingUserId && (
                  <button
                    type="button"
                    onClick={resetUserForm}
                    className="text-xs text-[#525866] underline underline-offset-4"
                  >
                    Annulla modifica
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveUser} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#141619]">Nome operatore</label>
                  <input
                    type="text"
                    required
                    value={userNameInput}
                    onChange={(e) => setUserNameInput(e.target.value)}
                    placeholder="Es. Marco (Banco Cesate)"
                    className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#141619]">
                      {editingUserId ? 'Nuovo PIN (opzionale)' : 'PIN (4-12 cifre)'}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required={!editingUserId}
                      value={userPinInput}
                      onChange={(e) => setUserPinInput(e.target.value)}
                      placeholder={editingUserId ? 'Lascia vuoto per mantenere attuale' : 'Es. 454545'}
                      className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#141619]">Ruolo</label>
                    <select
                      value={isSuperAdmin ? userRoleInput : 'staff'}
                      disabled={!isSuperAdmin}
                      onChange={(e) => setUserRoleInput(e.target.value as AdminRole)}
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm disabled:bg-[#F7F7F5]"
                    >
                      {isSuperAdmin && <option value="super_admin">Super Admin</option>}
                      {isSuperAdmin && <option value="manager">Manager di Sede</option>}
                      {isSuperAdmin && <option value="warehouse">Magazzino Hub (Garbagnate)</option>}
                      <option value="staff">Dipendente Sede</option>
                      {isSuperAdmin && <option value="lab">Laboratorio Centrale</option>}
                    </select>
                  </div>
                </div>

                {userRoleInput === 'warehouse' && isSuperAdmin ? (
                  <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] px-3 py-2 text-xs text-[#525866]">
                    Sede ancorata: <strong className="text-[#141619]">Garbagnate (Hub Logistico Centrale)</strong>
                  </div>
                ) : (userRoleInput === 'manager' || userRoleInput === 'staff' || !isSuperAdmin) && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#141619]">Sede assegnata</label>
                    <select
                      value={isSuperAdmin ? userLocInput : actor.location_id || 'cesate'}
                      disabled={!isSuperAdmin}
                      onChange={(e) => setUserLocInput(e.target.value as LocationId)}
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm disabled:bg-[#F7F7F5]"
                    >
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-[#525866] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={userActiveInput}
                    onChange={(e) => setUserActiveInput(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                  />
                  <span>Utenza attiva</span>
                </label>

                {userError && (
                  <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {userError}
                  </p>
                )}
                {userFeedback && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                    {userFeedback}
                  </p>
                )}

                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#272A30]"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  {editingUserId ? 'Salva modifiche utenza' : 'Crea utenza'}
                </button>
              </form>
            </div>

            {/* Users Table */}
            <div className="lg:col-span-7 rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
              <div className="border-b border-[#E4E5E7] px-5 py-4">
                <h2 className="font-display text-lg font-semibold text-[#141619]">
                  Elenco Utenze &amp; PIN Attivi ({adminUsers.length})
                </h2>
                <p className="text-xs text-[#525866]">
                  {isSuperAdmin
                    ? 'Visualizza e modifica i PIN operativi di Manager, Magazzino Hub, Dipendenti e Laboratorio.'
                    : `Gestisci i dipendenti e i PIN operativi della tua sede (${actorLocObj?.short_name || actor.location_id}).`}
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] font-semibold text-[#525866]">
                    <tr>
                      <th className="px-4 py-3">Nome</th>
                      <th className="px-3 py-3">Ruolo</th>
                      <th className="px-3 py-3">Sede</th>
                      <th className="px-3 py-3">PIN</th>
                      <th className="px-3 py-3">Stato</th>
                      <th className="px-4 py-3 text-right">Azioni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E5E7]">
                    {adminUsers.map((u) => {
                      const canEdit =
                        isSuperAdmin ||
                        (isManager && u.role === 'staff' && u.location_id === actor.location_id);
                      const canDelete = canEdit && u.role !== 'super_admin' && u.id !== actor.id;
                      return (
                        <tr key={u.id} className="hover:bg-[#F7F7F5]/60">
                          <td className="px-4 py-3 font-medium text-[#141619]">{u.name}</td>
                          <td className="px-3 py-3 text-[#525866]">{ROLE_LABELS[u.role]}</td>
                          <td className="px-3 py-3 text-[#525866]">
                            {u.location_id
                              ? locationMap.get(u.location_id)?.short_name || u.location_id
                              : 'Tutte'}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs text-[#525866]">
                            {u.pin_configured === false ? 'Non impostato' : 'Configurato (PBKDF2)'}
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className={
                                u.is_active === 1 ? 'font-medium text-emerald-700' : 'text-[#991B1B]'
                              }
                            >
                              {u.is_active === 1 ? 'Attivo' : 'Disattivato'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => startEditUser(u)}
                                  className="inline-flex items-center gap-1 rounded border border-[#E4E5E7] px-2 py-1 text-[11px] font-medium text-[#141619] hover:bg-[#F7F7F5]"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  Modifica
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-[#991B1B] hover:bg-red-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'bottega' && (
        <BottegaAdminSection actor={actor} locations={locations} onDataChanged={onDataChanged} />
      )}
    </div>
  );
};
