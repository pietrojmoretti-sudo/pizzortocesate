import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  Lock,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  Truck,
  Users,
} from 'lucide-react';
import type {
  AvailabilityResponse,
  CalendarOverrideRow,
  CustomerRow,
  LabReportResponse,
  MenuItem,
  OrderStatus,
  PublicSettings,
  StoreHoursRow,
  SyncLogRow,
} from '../../shared/types';
import { api, formatEuro } from '../lib/api';

interface AdminPanelProps {
  settings: PublicSettings | null;
  availability: AvailabilityResponse | null;
  menu: MenuItem[];
  hours: StoreHoursRow[];
  overrides: CalendarOverrideRow[];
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

type AdminTab = 'report' | 'calendar' | 'catalog' | 'qr_customers';

export const AdminPanel: React.FC<AdminPanelProps> = ({
  settings,
  availability,
  menu,
  hours,
  overrides,
  onDataChanged,
}) => {
  const [pin, setPin] = useState(() => sessionStorage.getItem('pizzorto_admin_pin') || '');
  const [authenticated, setAuthenticated] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('report');

  // Report state
  const [reportDate, setReportDate] = useState('');
  const [report, setReport] = useState<LabReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Weekly hours & Calendar override state
  const [editableHours, setEditableHours] = useState<StoreHoursRow[]>(hours);
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSavedMsg, setHoursSavedMsg] = useState<string | null>(null);

  const todayRome = availability?.rome_date || new Date().toISOString().slice(0, 10);
  const [calMonth, setCalMonth] = useState(() => Number(todayRome.slice(5, 7)) - 1);
  const [calYear, setCalYear] = useState(() => Number(todayRome.slice(0, 4)));
  const [selectedCalDate, setSelectedCalDate] = useState<string>(todayRome);
  const [overrideIsOpen, setOverrideIsOpen] = useState(false);
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideSlots, setOverrideSlots] = useState('10:00 - 13:00, 17:00 - 19:30');

  // Sync & Catalog state
  const [syncLogs, setSyncLogs] = useState<SyncLogRow[]>([]);
  const [syncRunning, setSyncRunning] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'active' | 'inactive' | 'local'>('all');
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('Il Nostro Pane Speciale');
  const [newProdPrice, setNewProdPrice] = useState('7.00');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [newProdImageUrl, setNewProdImageUrl] = useState('');

  // QR & Customers state
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [customers, setCustomers] = useState<CustomerRow[]>([]);

  useEffect(() => {
    setEditableHours(hours);
  }, [hours]);

  useEffect(() => {
    if (!reportDate && availability?.earliest_candidate_date) {
      setReportDate(availability.earliest_candidate_date);
    }
  }, [availability, reportDate]);

  useEffect(() => {
    if (pin) {
      api.admin
        .verify(pin)
        .then(() => setAuthenticated(true))
        .catch(() => {
          sessionStorage.removeItem('pizzorto_admin_pin');
          setPin('');
        });
    }
  }, [pin]);

  const loadReport = async (targetDate: string) => {
    if (!authenticated || !pin || !targetDate) return;
    setLoadingReport(true);
    try {
      const data = await api.admin.getReport(pin, targetDate);
      setReport(data);
    } finally {
      setLoadingReport(false);
    }
  };

  useEffect(() => {
    if (authenticated && activeTab === 'report' && reportDate) {
      loadReport(reportDate);
    }
  }, [authenticated, activeTab, reportDate]);

  useEffect(() => {
    if (authenticated && activeTab === 'catalog') {
      api.admin.getSyncLogs(pin).then((r) => setSyncLogs(r.logs)).catch(console.error);
    }
    if (authenticated && activeTab === 'qr_customers') {
      api.admin.getCustomers(pin).then((r) => setCustomers(r.customers)).catch(console.error);
      const menuUrl = window.location.origin;
      QRCode.toDataURL(menuUrl, { width: 512, margin: 2, color: { dark: '#141619', light: '#FFFFFF' } })
        .then(setQrDataUrl)
        .catch(console.error);
    }
  }, [authenticated, activeTab, pin]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      await api.admin.verify(pinInput);
      sessionStorage.setItem('pizzorto_admin_pin', pinInput);
      setPin(pinInput);
      setAuthenticated(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'PIN errato');
    }
  };

  const handleBatchStatus = async (status: OrderStatus, orderId?: string) => {
    if (!reportDate) return;
    setBatchFeedback(null);
    const res = await api.admin.updateBatchStatus(pin, {
      pickup_date: reportDate,
      status,
      order_id: orderId,
    });
    if (status === 'ready_for_pickup') {
      setBatchFeedback(
        `Aggiornati ${res.updated_count} ordini a "Pronto per il ritiro". Notifiche accodate: ${res.notified_customers} clienti con recapito (${res.no_contact_customers} senza recapito: ritireranno con codice).`
      );
    } else {
      setBatchFeedback(`Aggiornati ${res.updated_count} ordini.`);
    }
    await loadReport(reportDate);
  };

  const handleCopyEmail = () => {
    if (!report) return;
    navigator.clipboard.writeText(`${report.email_preview_subject}\n\n${report.email_preview_body}`);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const handleExportCsv = () => {
    if (!report) return;
    const rows = [
      ['Prodotto', 'Categoria', 'Fonte', 'Quantita Totale', 'Numero Ordini', 'Valore EUR'],
      ...report.aggregated_items.map((i) => [
        i.item_name,
        i.category,
        i.source,
        String(i.total_quantity),
        String(i.order_count),
        i.total_revenue.toFixed(2),
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-laboratorio-${report.pickup_date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveHours = async () => {
    setSavingHours(true);
    setHoursSavedMsg(null);
    try {
      await api.admin.updateHours(pin, editableHours);
      await onDataChanged();
      setHoursSavedMsg('Orari settimanali salvati e calendario prenotazioni aggiornato.');
    } finally {
      setSavingHours(false);
    }
  };

  const overrideMap = useMemo(() => new Map(overrides.map((o) => [o.date, o])), [overrides]);
  const hoursMap = useMemo(() => new Map(editableHours.map((h) => [h.day_of_week, h])), [editableHours]);

  const calendarDays = useMemo(() => {
    const firstDay = new Date(Date.UTC(calYear, calMonth, 1));
    const startOffset = (firstDay.getUTCDay() + 6) % 7; // Monday = 0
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
      setOverrideIsOpen(weekly ? weekly.is_open === 0 : false); // default toggle suggestion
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
    await api.admin.saveCalendarOverride(pin, {
      date: selectedCalDate,
      is_open: overrideIsOpen,
      pickup_slots: overrideIsOpen ? slots : [],
      note: overrideNote,
    });
    await onDataChanged();
  };

  const handleDeleteOverride = async (date: string) => {
    await api.admin.deleteCalendarOverride(pin, date);
    await onDataChanged();
  };

  const handleRunManualSync = async () => {
    setSyncRunning(true);
    setSyncFeedback(null);
    try {
      const res = await api.admin.runSync(pin);
      setSyncLogs(res.logs);
      await onDataChanged();
      setSyncFeedback(
        `Sincronizzazione completata: +${res.sync_log.added_count} aggiunti, ${res.sync_log.reactivated_count} riattivati, ${res.sync_log.deactivated_count} disattivati.`
      );
    } catch (err) {
      setSyncFeedback(err instanceof Error ? err.message : 'Errore sync');
    } finally {
      setSyncRunning(false);
    }
  };

  const handleToggleSource = async (which: 'cesate' | 'arese', nextValue: boolean) => {
    if (!settings) return;
    setSyncRunning(true);
    setSyncFeedback(null);
    try {
      const res = await api.admin.updateSyncSources(pin, {
        sync_source_cesate: which === 'cesate' ? nextValue : settings.sync_source_cesate,
        sync_source_arese: which === 'arese' ? nextValue : settings.sync_source_arese,
        run_sync_now: true,
      });
      setSyncLogs(res.logs);
      await onDataChanged();
      setSyncFeedback('Impostazioni fonti aggiornate e menu sincronizzato.');
    } finally {
      setSyncRunning(false);
    }
  };

  const handleAddLocalProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.admin.saveLocalProduct(pin, {
      name: newProdName,
      category: newProdCategory,
      description: newProdDesc,
      price: Number.parseFloat(newProdPrice.replace(',', '.')) || 0,
      image_url: newProdImageUrl.trim() || undefined,
      is_active: true,
    });
    setNewProdName('');
    setNewProdDesc('');
    setNewProdImageUrl('');
    await onDataChanged();
  };

  const handleToggleItem = async (item: MenuItem) => {
    await api.admin.toggleMenuItem(pin, { id: item.id, is_active: item.is_active !== 1 });
    await onDataChanged();
  };

  const filteredCatalog = useMemo(() => {
    return menu.filter((item) => {
      if (catalogFilter === 'active' && item.is_active !== 1) return false;
      if (catalogFilter === 'inactive' && item.is_active === 1) return false;
      if (catalogFilter === 'local' && item.source !== 'local') return false;
      if (catalogSearch.trim()) {
        const q = catalogSearch.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menu, catalogFilter, catalogSearch]);

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-xl border border-[#E4E5E7] bg-white p-8 space-y-5">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-[#991B1B]" />
            <h1 className="font-display text-2xl font-semibold text-[#141619]">
              Gestione Point Cesate
            </h1>
          </div>
          <p className="text-sm text-[#525866]">
            Inserisci il PIN amministratore per accedere a report laboratorio, calendario aperture e sincronizzazione con pizzorto.it.
          </p>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#141619]">PIN Gestore</label>
              <input
                type="password"
                required
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Inserisci PIN (predefinito: 2026)"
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

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header & Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
        <div>
          <p className="text-xs font-medium text-[#525866]">Pannello Gestionale · Pizz&apos;Orto Point Cesate</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-[#141619]">
            Amministrazione &amp; Laboratorio
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
          {[
            { id: 'report' as const, label: 'Report Laboratorio', icon: ClipboardList },
            { id: 'calendar' as const, label: 'Calendario & Orari', icon: CalendarIcon },
            { id: 'catalog' as const, label: 'Sync pizzorto.it', icon: RefreshCw },
            { id: 'qr_customers' as const, label: 'QR Code & Clienti', icon: QrCode },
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

      {/* TAB 1: LAB AGGREGATED REPORT & DELIVERY STATUS */}
      {activeTab === 'report' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-semibold text-[#525866]">Data ritiro:</label>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-sm text-[#141619]"
              />
              <button
                type="button"
                onClick={() => loadReport(reportDate)}
                className="rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                Aggiorna
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBatchStatus('sent_to_lab')}
                disabled={!report || report.total_orders === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                Segna Inviati al Laboratorio
              </button>
              <button
                type="button"
                onClick={() => handleBatchStatus('ready_for_pickup')}
                disabled={!report || report.total_orders === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-40 whitespace-nowrap"
              >
                <Truck className="h-3.5 w-3.5" />
                Merce Arrivata: Pronti al Ritiro
              </button>
            </div>
          </div>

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
                  <span className="text-xs text-[#525866]">Pronti al ritiro</span>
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
                        Somma delle quantità per prodotto (nessun singolo scontrino)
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
                            <th className="px-4 py-3">Categoria</th>
                            <th className="px-4 py-3 text-right">Quantità</th>
                            <th className="px-5 py-3 text-right">Subtotale</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E5E7]">
                          {report.aggregated_items.map((row) => (
                            <tr key={row.menu_item_id} className="hover:bg-[#F7F7F5]/60">
                              <td className="px-5 py-3 font-medium text-[#141619]">{row.item_name}</td>
                              <td className="px-4 py-3 text-xs text-[#525866]">{row.category}</td>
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

                {/* Morning Lab Email Preview */}
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <h3 className="font-display text-base font-semibold text-[#141619]">
                      Report Mattutino Laboratorio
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

              {/* Individual Orders List for Pickup Counter */}
              <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
                <div className="border-b border-[#E4E5E7] px-5 py-4">
                  <h2 className="font-display text-lg font-semibold text-[#141619]">
                    Ordini Singoli per Consegna al Banco ({report.orders.length})
                  </h2>
                </div>
                {report.orders.length === 0 ? (
                  <p className="p-8 text-center text-sm text-[#525866]">Nessun ordine per questa data.</p>
                ) : (
                  <div className="divide-y divide-[#E4E5E7]">
                    {report.orders.map((ord) => (
                      <div key={ord.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono font-semibold text-[#141619] tabular-nums">{ord.order_code}</span>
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
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-sm font-semibold tabular-nums">
                            {formatEuro(ord.total_amount)}
                          </span>
                          <select
                            value={ord.status}
                            onChange={(e) => handleBatchStatus(e.target.value as OrderStatus, ord.id)}
                            className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141619]"
                          >
                            <option value="pending">In attesa</option>
                            <option value="sent_to_lab">Inviato al lab</option>
                            <option value="ready_for_pickup">Pronto al Point</option>
                            <option value="picked_up">Ritirato</option>
                            <option value="cancelled">Annullato</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 2: WEEKLY OPENING HOURS & CALENDAR OVERRIDES */}
      {activeTab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Weekly Schedule */}
          <div className="lg:col-span-6 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  Orari Settimanali del Point
                </h2>
                <p className="text-xs text-[#525866]">
                  I giorni chiusi non saranno selezionabili dai clienti al checkout.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveHours}
                disabled={savingHours}
                className="rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-medium text-white hover:bg-[#7F1D1D] disabled:opacity-50"
              >
                {savingHours ? 'Salvataggio...' : 'Salva Orari'}
              </button>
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
                            value={row.open_morning}
                            onChange={(e) => updateRow({ open_morning: e.target.value })}
                            placeholder="09:00"
                            className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono"
                          />
                        </div>
                        <div>
                          <span className="block text-[#525866] mb-1">Mattina a</span>
                          <input
                            type="text"
                            value={row.close_morning}
                            onChange={(e) => updateRow({ close_morning: e.target.value })}
                            placeholder="13:30"
                            className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono"
                          />
                        </div>
                        <div>
                          <span className="block text-[#525866] mb-1">Pomeriggio da</span>
                          <input
                            type="text"
                            value={row.open_afternoon}
                            onChange={(e) => updateRow({ open_afternoon: e.target.value })}
                            placeholder="16:30"
                            className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono"
                          />
                        </div>
                        <div>
                          <span className="block text-[#525866] mb-1">Pomeriggio a</span>
                          <input
                            type="text"
                            value={row.close_afternoon}
                            onChange={(e) => updateRow({ close_afternoon: e.target.value })}
                            placeholder="20:00"
                            className="w-full rounded border border-[#E4E5E7] px-2 py-1.5 font-mono"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-4">
                          <span className="block text-[#525866] mb-1">Fasce ritiro prenotabili (separate da virgola)</span>
                          <input
                            type="text"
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
                            className="w-full rounded border border-[#E4E5E7] px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive Monthly Exception Calendar */}
          <div className="lg:col-span-6 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  Calendario Eccezioni &amp; Ferie
                </h2>
                <p className="text-xs text-[#525866]">
                  Seleziona un giorno per chiuderlo o impostare un&apos;apertura straordinaria.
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
                  Configura data: {selectedCalDate}
                </span>
                {overrideMap.has(selectedCalDate) && (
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
                  onClick={() => setOverrideIsOpen(false)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    !overrideIsOpen
                      ? 'border-[#991B1B] bg-red-50 text-[#991B1B]'
                      : 'border-[#E4E5E7] bg-white text-[#525866]'
                  }`}
                >
                  Chiuso (Ferie / Festività)
                </button>
                <button
                  type="button"
                  onClick={() => setOverrideIsOpen(true)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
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
                    value={overrideSlots}
                    onChange={(e) => setOverrideSlots(e.target.value)}
                    className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 font-mono text-xs"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs text-[#525866]">Nota (es. Ferragosto, Apertura festiva)</label>
                <input
                  type="text"
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                  placeholder="Facoltativo"
                  className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs"
                />
              </div>

              <button
                type="submit"
                className="w-full rounded-lg bg-[#141619] px-4 py-2 text-xs font-medium text-white hover:bg-[#272A30]"
              >
                Salva eccezione per {selectedCalDate}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: SYNC PIZZORTO.IT & LOCAL PRODUCTS */}
      {activeTab === 'catalog' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sources & Manual Sync */}
            <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#141619]">
                    Sincronizzazione da pizzorto.it
                  </h2>
                  <p className="mt-1 text-xs text-[#525866]">
                    Il Cron Worker sincronizza ogni giorno automaticamente. I nuovi prodotti vengono aggiunti; quelli rimossi dal sito vengono disattivati come non ordinabili.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRunManualSync}
                  disabled={syncRunning}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-medium text-white hover:bg-[#7F1D1D] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncRunning ? 'animate-spin' : ''}`} />
                  {syncRunning ? 'Sync...' : 'Sincronizza Ora'}
                </button>
              </div>

              {syncFeedback && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                  {syncFeedback}
                </p>
              )}

              <div className="space-y-3">
                <label className="flex items-center justify-between rounded-lg border border-[#E4E5E7] p-3.5 cursor-pointer">
                  <div>
                    <span className="block text-sm font-medium text-[#141619]">
                      pizzorto.it/cesate/menu
                    </span>
                    <span className="text-xs text-[#525866]">
                      Gastronomia, Tegamino, Panzerotti, Panuozzi, Fritti, Pane base
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings?.sync_source_cesate ?? true}
                    onChange={(e) => handleToggleSource('cesate', e.target.checked)}
                    disabled={syncRunning}
                    className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border border-[#E4E5E7] p-3.5 cursor-pointer">
                  <div>
                    <span className="block text-sm font-medium text-[#141619]">
                      pizzorto.it/arese/menu
                    </span>
                    <span className="text-xs text-[#525866]">
                      Pizze classiche (Normale/Maxi), Pizze fritte, Special Guest
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings?.sync_source_arese ?? true}
                    onChange={(e) => handleToggleSource('arese', e.target.checked)}
                    disabled={syncRunning}
                    className="h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                  />
                </label>
              </div>

              {/* Sync History */}
              <div className="space-y-2 pt-2">
                <h3 className="text-xs font-semibold text-[#525866]">Ultime sincronizzazioni</h3>
                <div className="max-h-48 overflow-y-auto divide-y divide-[#E4E5E7] rounded-lg border border-[#E4E5E7]">
                  {syncLogs.length === 0 ? (
                    <p className="p-3 text-xs text-[#525866]">Nessun log disponibile.</p>
                  ) : (
                    syncLogs.map((log) => (
                      <div key={log.id} className="px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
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
            </div>

            {/* Add Local Product */}
            <div className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#141619]">
                  Aggiungi Prodotto Esclusivo del Point
                </h2>
                <p className="mt-1 text-xs text-[#525866]">
                  I prodotti locali (es. Pani speciali del Point di Cesate) sono protetti e non vengono mai disattivati dal sync giornaliero.
                </p>
              </div>

              <form onSubmit={handleAddLocalProduct} className="space-y-3">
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
                  Salva prodotto locale
                </button>
              </form>
            </div>
          </div>

          {/* Full Catalog Table */}
          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E5E7] px-5 py-4">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Cerca nel catalogo..."
                  className="rounded-lg border border-[#E4E5E7] px-3 py-1.5 text-xs"
                />
                <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1 text-xs">
                  {(['all', 'active', 'inactive', 'local'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setCatalogFilter(f)}
                      className={`rounded px-2.5 py-1 font-medium ${
                        catalogFilter === f ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866]'
                      }`}
                    >
                      {f === 'all' ? 'Tutti' : f === 'active' ? 'Attivi' : f === 'inactive' ? 'Disattivati' : 'Locali'}
                    </button>
                  ))}
                </div>
              </div>
              <span className="text-xs text-[#525866] tabular-nums">{filteredCatalog.length} prodotti</span>
            </div>

            <div className="max-h-[460px] overflow-y-auto divide-y divide-[#E4E5E7]">
              {filteredCatalog.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 rounded-md object-cover border border-[#E4E5E7] shrink-0"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded-md border border-[#E4E5E7] bg-[#F7F7F5] flex items-center justify-center text-[10px] text-[#9CA3AF] shrink-0">
                        Auto
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className={`truncate font-medium ${item.is_active === 1 ? 'text-[#141619]' : 'text-[#9CA3AF] line-through'}`}>
                        {item.name}
                      </p>
                      <p className="text-xs text-[#525866]">
                        {item.category} · {item.source === 'local' ? 'Esclusivo Point' : item.source === 'pizzorto_cesate' ? 'pizzorto.it/cesate' : 'pizzorto.it/arese'}
                        {item.image_url ? ' · Foto sito' : ''}
                        {item.sync_status === 'removed_from_source' ? ' · Rimosso dal sito fornitore' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span className="font-mono text-xs font-semibold tabular-nums">{formatEuro(item.price)}</span>
                    <button
                      type="button"
                      onClick={() => handleToggleItem(item)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        item.is_active === 1
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-[#E4E5E7] bg-[#F3F4F6] text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      {item.is_active === 1 ? 'Ordinabile' : 'Disattivato'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: QR CODE POINT & CUSTOMERS */}
      {activeTab === 'qr_customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5 text-center">
            <div className="text-left">
              <h2 className="font-display text-xl font-semibold text-[#141619]">
                QR Code per il Negozio di Cesate
              </h2>
              <p className="mt-1 text-xs text-[#525866]">
                Stampa ed esponi questo codice sul bancone o in vetrina: i clienti aprono subito il menu prenotabile.
              </p>
            </div>

            {qrDataUrl && (
              <div className="mx-auto inline-block rounded-xl border border-[#E4E5E7] bg-white p-4">
                <img
                  src={qrDataUrl}
                  alt="QR Code Menu Pizz'Orto Point Cesate"
                  className="h-56 w-56 object-contain"
                  referrerPolicy="no-referrer"
                />
                <p className="mt-2 font-mono text-xs text-[#525866]">{window.location.origin}</p>
              </div>
            )}

            <div className="flex flex-wrap justify-center gap-3">
              <a
                href={qrDataUrl}
                download="qr-pizzorto-point-cesate.png"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#272A30]"
              >
                <Download className="h-3.5 w-3.5" />
                Scarica PNG
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] px-4 py-2.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                <Printer className="h-3.5 w-3.5" />
                Stampa Locandina
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#E4E5E7] px-5 py-4">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[#991B1B]" />
                <h2 className="font-display text-lg font-semibold text-[#141619]">
                  Clienti &amp; Consensi Marketing ({customers.length})
                </h2>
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
    </div>
  );
};
