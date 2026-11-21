import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Package,
  Plus,
  Settings2,
  Truck,
} from 'lucide-react';
import type {
  AdminSessionUser,
  BottegaLogisticsOverview,
  BottegaLogisticsStatus,
  BottegaMinStockAlert,
  BottegaSettings,
  LocationId,
  LocationRow,
  MenuItem,
} from '../../shared/types';
import { api, formatEuro } from '../lib/api';

interface BottegaAdminSectionProps {
  actor: AdminSessionUser;
  locations: LocationRow[];
  onDataChanged: () => Promise<void>;
}

type SubView = 'orders' | 'batch' | 'warehouse' | 'settings';

const LOGISTICS_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'In attesa lotto fornitore', cls: 'text-amber-700' },
  requested: { label: 'Richiesto nel lotto', cls: 'text-amber-700' },
  received_at_hub: { label: 'Ricevuto a magazzino (Garbagnate)', cls: 'text-blue-700' },
  received_at_point: { label: 'Ricevuto in punto vendita', cls: 'text-emerald-700' },
  picked_up: { label: 'Ritirato / Consegnato', cls: 'text-[#525866]' },
  cancelled: { label: 'Annullato', cls: 'text-[#991B1B]' },
};

const DOW_LABELS = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];

export const BottegaAdminSection: React.FC<BottegaAdminSectionProps> = ({
  actor,
  locations,
  onDataChanged,
}) => {
  const isSuperAdmin = actor.role === 'super_admin';
  const isStaff = actor.role === 'staff';
  const isManager = actor.role === 'manager';
  const isWarehouse = actor.role === 'warehouse';
  const isGarbagnateManager = isManager && actor.location_id === 'garbagnate';
  const canHubReceive = isSuperAdmin || isWarehouse || isGarbagnateManager;
  const canDownloadCsv = isSuperAdmin || isWarehouse || isGarbagnateManager;
  const canCancel = isSuperAdmin || isManager;
  const canRequestPointStock = isSuperAdmin || isManager;

  const [subView, setSubView] = useState<SubView>('orders');
  const [selectedLoc, setSelectedLoc] = useState<LocationId | 'all'>(
    isStaff || isManager ? actor.location_id || 'cesate' : 'all'
  );
  const [batchWeek, setBatchWeek] = useState<string>('');
  const [overview, setOverview] = useState<BottegaLogisticsOverview | null>(null);
  const [catalog, setCatalog] = useState<MenuItem[]>([]);
  const [settings, setSettings] = useState<BottegaSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const hideFinancials = isWarehouse || Boolean(overview?.hide_financials);

  // Point Stock Request form
  const [reqLoc, setReqLoc] = useState<LocationId>(actor.location_id || 'cesate');
  const [reqItemId, setReqItemId] = useState<string>('');
  const [reqVariantId, setReqVariantId] = useState<string>('');
  const [reqQty, setReqQty] = useState<string>('6');
  const [reqNote, setReqNote] = useState<string>('');

  // Warehouse adjust & transfer forms
  const [adjWarehouse, setAdjWarehouse] = useState<LocationId>(actor.location_id || 'garbagnate');
  const [adjItemId, setAdjItemId] = useState<string>('');
  const [adjVariantId, setAdjVariantId] = useState<string>('');
  const [adjDelta, setAdjDelta] = useState<string>('10');
  const [adjNote, setAdjNote] = useState<string>('');

  const [txFrom, setTxFrom] = useState<LocationId>('garbagnate');
  const [txTo, setTxTo] = useState<LocationId>('cesate');
  const [txItemId, setTxItemId] = useState<string>('');
  const [txVariantId, setTxVariantId] = useState<string>('');
  const [txQty, setTxQty] = useState<string>('4');
  const [txNote, setTxNote] = useState<string>('');

  // Global Bottega Settings form (super_admin)
  const [feeInput, setFeeInput] = useState('5.00');
  const [thresholdInput, setThresholdInput] = useState('50.00');
  const [markupInput, setMarkupInput] = useState('50');
  const [cutoffDowInput, setCutoffDowInput] = useState('1');
  const [cutoffTimeInput, setCutoffTimeInput] = useState('13:00');

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const loadOverview = useCallback(
    async (targetWeek?: string, targetLoc?: LocationId | 'all') => {
      setLoading(true);
      try {
        const res = await api.admin.bottega.getOverview({
          batch_week: targetWeek || batchWeek || undefined,
          location: isStaff || isManager ? actor.location_id || 'cesate' : targetLoc ?? selectedLoc,
        });
        setOverview(res.overview);
        setCatalog(res.catalog);
        setSettings(res.settings);
        if (!batchWeek) setBatchWeek(res.overview.selected_batch_week);
        setFeeInput(res.settings.delivery_fee.toFixed(2));
        setThresholdInput(res.settings.free_delivery_threshold.toFixed(2));
        setMarkupInput(String(res.settings.markup_pct));
        setCutoffDowInput(String(res.settings.cutoff_dow));
        setCutoffTimeInput(res.settings.cutoff_time);

        if (res.catalog.length > 0 && !reqItemId) {
          const first = res.catalog[0];
          setReqItemId(first.id);
          setReqVariantId(first.variants?.[0]?.external_variant_id || '');
          setAdjItemId(first.id);
          setAdjVariantId(first.variants?.[0]?.external_variant_id || '');
          setTxItemId(first.id);
          setTxVariantId(first.variants?.[0]?.external_variant_id || '');
        }
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Errore caricamento modulo Bottega',
        });
      } finally {
        setLoading(false);
      }
    },
    [actor.location_id, batchWeek, selectedLoc, reqItemId]
  );

  useEffect(() => {
    loadOverview();
  }, [selectedLoc]);

  const handleLogisticsAction = async (
    targetType: 'order_item' | 'order' | 'point_request' | 'batch_hub_arrival',
    targetId: string,
    action: Extract<
      BottegaLogisticsStatus,
      'received_at_hub' | 'received_at_point' | 'picked_up' | 'cancelled'
    >
  ) => {
    setBusyAction(`${targetType}:${targetId}:${action}`);
    setFeedback(null);
    try {
      const res = await api.admin.bottega.updateLogistics({
        target_type: targetType,
        target_id: targetId,
        action,
      });
      setFeedback({ type: 'ok', text: res.message });
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore aggiornamento logistica Bottega',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreatePointRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqItemId) return;
    setBusyAction('point_request');
    setFeedback(null);
    try {
      await api.admin.bottega.createPointRequest({
        location_id: actor.location_id || reqLoc,
        menu_item_id: reqItemId,
        variant_id: reqVariantId || undefined,
        quantity: Number(reqQty),
        batch_week: batchWeek || overview?.current_batch_week,
        note: reqNote,
      });
      setReqNote('');
      setFeedback({
        type: 'ok',
        text: 'Richiesta scorta Point inserita nel lotto settimanale.',
      });
      await loadOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore inserimento richiesta scorta',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjItemId) return;
    setBusyAction('adjust_stock');
    setFeedback(null);
    try {
      await api.admin.bottega.adjustStock({
        warehouse_id: actor.location_id || adjWarehouse,
        menu_item_id: adjItemId,
        variant_id: adjVariantId || undefined,
        quantity_delta: Number(adjDelta),
        note: adjNote,
      });
      setAdjNote('');
      setFeedback({ type: 'ok', text: 'Giacenza magazzino aggiornata.' });
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore rettifica magazzino',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransferStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txItemId) return;
    const fromHub = isWarehouse ? 'garbagnate' : txFrom;
    setBusyAction('transfer_stock');
    setFeedback(null);
    try {
      await api.admin.bottega.transferStock({
        from_warehouse_id: fromHub,
        to_warehouse_id: txTo,
        menu_item_id: txItemId,
        variant_id: txVariantId || undefined,
        quantity: Number(txQty),
        batch_week: batchWeek || overview?.current_batch_week || null,
        note: txNote,
      });
      setTxNote('');
      setFeedback({
        type: 'ok',
        text: `Trasferiti ${txQty} pz da ${locMap.get(fromHub)?.short_name || fromHub} a ${
          locMap.get(txTo)?.short_name || txTo
        }.`,
      });
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore trasferimento tra hub',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadBatchCsv = async () => {
    if (!overview) return;
    setBusyAction('download_csv');
    setFeedback(null);
    try {
      await api.admin.bottega.downloadBatchCsv(overview.selected_batch_week);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore scaricamento CSV lotto',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickRestockAlert = async (alert: BottegaMinStockAlert) => {
    setBusyAction(`restock:${alert.warehouse_id}:${alert.menu_item_id}:${alert.variant_id}`);
    setFeedback(null);
    try {
      await api.admin.bottega.createPointRequest({
        location_id: alert.warehouse_id,
        menu_item_id: alert.menu_item_id,
        variant_id: alert.variant_id || undefined,
        quantity: Math.max(1, alert.deficit),
        batch_week: batchWeek || overview?.current_batch_week,
        note: `Riassortimento sotto scorta minima (${alert.available_quantity}/${alert.min_stock})`,
      });
      setFeedback({
        type: 'ok',
        text: `Richiesta di riassortimento (+${alert.deficit} pz per "${alert.item_name}") inserita nel lotto.`,
      });
      await loadOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore inserimento riassortimento',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('settings');
    setFeedback(null);
    try {
      const res = await api.admin.bottega.updateSettings({
        delivery_fee: Number(feeInput.replace(',', '.')),
        free_delivery_threshold: Number(thresholdInput.replace(',', '.')),
        markup_pct: Number(markupInput.replace(',', '.')),
        cutoff_dow: Number(cutoffDowInput),
        cutoff_time: cutoffTimeInput,
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: 'Parametri globali Bottega Tipica salvati.' });
      await loadOverview();
      await onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore salvataggio parametri Bottega',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const renderLogisticsButtons = (
    targetType: 'order_item' | 'order' | 'point_request',
    targetId: string,
    currentStatus: string,
    targetLoc: LocationId,
    options?: { compact?: boolean }
  ) => {
    const busyPrefix = `${targetType}:${targetId}:`;
    const canPointAction = !isWarehouse || targetLoc === 'garbagnate';
    const btnCls = options?.compact
      ? 'rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-40'
      : 'rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40';

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {canHubReceive && (
          <button
            type="button"
            disabled={
              Boolean(busyAction) ||
              currentStatus === 'received_at_hub' ||
              currentStatus === 'received_at_point' ||
              currentStatus === 'picked_up' ||
              currentStatus === 'cancelled'
            }
            onClick={() => handleLogisticsAction(targetType, targetId, 'received_at_hub')}
            className={`${btnCls} border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100`}
          >
            {busyAction === `${busyPrefix}received_at_hub` ? '...' : 'Ricevuto a magazzino'}
          </button>
        )}
        {canPointAction && (
          <>
            <button
              type="button"
              disabled={
                Boolean(busyAction) ||
                currentStatus === 'received_at_point' ||
                currentStatus === 'picked_up' ||
                currentStatus === 'cancelled'
              }
              onClick={() => handleLogisticsAction(targetType, targetId, 'received_at_point')}
              className={`${btnCls} border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100`}
            >
              {busyAction === `${busyPrefix}received_at_point` ? '...' : 'Ricevuto in punto vendita'}
            </button>
            <button
              type="button"
              disabled={
                Boolean(busyAction) ||
                currentStatus === 'picked_up' ||
                currentStatus === 'cancelled'
              }
              onClick={() => handleLogisticsAction(targetType, targetId, 'picked_up')}
              className={`${btnCls} border-[#141619] bg-[#141619] text-white hover:bg-[#272A30]`}
            >
              {busyAction === `${busyPrefix}picked_up` ? '...' : 'Ritira'}
            </button>
          </>
        )}
        {canCancel && (
          <button
            type="button"
            disabled={
              Boolean(busyAction) ||
              currentStatus === 'picked_up' ||
              currentStatus === 'cancelled'
            }
            onClick={() => handleLogisticsAction(targetType, targetId, 'cancelled')}
            className={`${btnCls} border-red-200 bg-white text-[#991B1B] hover:bg-red-50`}
          >
            {busyAction === `${busyPrefix}cancelled` ? '...' : 'Annullato'}
          </button>
        )}
      </div>
    );
  };

  const selectedReqProduct = useMemo(
    () => catalog.find((c) => c.id === reqItemId) || null,
    [catalog, reqItemId]
  );
  const selectedAdjProduct = useMemo(
    () => catalog.find((c) => c.id === adjItemId) || null,
    [catalog, adjItemId]
  );
  const selectedTxProduct = useMemo(
    () => catalog.find((c) => c.id === txItemId) || null,
    [catalog, txItemId]
  );

  if (loading && !overview) {
    return (
      <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center text-sm text-[#525866]">
        Caricamento modulo Bottega Tipica...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#991B1B] shrink-0" />
            )}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-semibold underline underline-offset-4 shrink-0"
          >
            Chiudi
          </button>
        </div>
      )}

      {/* Navigation & Batch Header */}
      {!isStaff && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
            {[
              { id: 'orders' as const, label: 'Ordini & Consegne' },
              { id: 'batch' as const, label: 'Lotto Lunedì 13:00' },
              {
                id: 'warehouse' as const,
                label: isWarehouse ? 'Magazzino & Smistamento Hub' : 'Magazzino & Scorte Point',
              },
              ...(isSuperAdmin
                ? [{ id: 'settings' as const, label: 'Parametri Spedizione & Cut-off' }]
                : []),
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubView(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  subView === t.id
                    ? 'bg-white text-[#141619] shadow-sm'
                    : 'text-[#525866] hover:text-[#141619]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {(isSuperAdmin || isWarehouse) && (
              <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1">
                <button
                  type="button"
                  onClick={() => setSelectedLoc('all')}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    selectedLoc === 'all' ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866]'
                  }`}
                >
                  Tutte
                </button>
                {locations.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setSelectedLoc(l.id)}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      selectedLoc === l.id ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866]'
                    }`}
                  >
                    {l.short_name}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-[#525866]">Lotto:</label>
              <input
                type="text"
                value={batchWeek}
                onChange={(e) => setBatchWeek(e.target.value)}
                placeholder="YYYY-Wxx"
                className="w-28 rounded-lg border border-[#E4E5E7] px-2.5 py-1.5 font-mono text-xs text-[#141619]"
              />
              <button
                type="button"
                onClick={() => loadOverview(batchWeek, selectedLoc)}
                className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                Aggiorna
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAFF VIEW & MANAGER/ADMIN ORDERS SUBVIEW */}
      {(isStaff || subView === 'orders') && overview && (
        <div className="space-y-6">
          {/* Unpaid Pending Online Alert (hidden from staff and warehouse) */}
          {!isStaff && !isWarehouse && overview.unpaid_pending_orders.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Ordini Bottega in attesa di pagamento online ({overview.unpaid_pending_orders.length})
              </div>
              <p className="text-xs text-amber-900">
                Non ancora inclusi nel lotto settimanale finché non vengono pagati online. Puoi annullarli se necessario.
              </p>
              <div className="divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
                {overview.unpaid_pending_orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#141619]">{ord.order_code}</span>{' '}
                      <span className="font-medium">{ord.customer_name}</span>
                      <span className="text-[#525866]"> · {formatEuro(ord.total_amount)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleLogisticsAction('order', ord.id, 'cancelled')}
                      className="rounded border border-red-200 px-2.5 py-1 font-medium text-[#991B1B] hover:bg-red-50"
                    >
                      Annullato
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Customer Orders */}
          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="border-b border-[#E4E5E7] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#141619]">
                  Ordini Clienti Bottega Tipica ({overview.orders.length})
                </h2>
                <p className="text-xs text-[#525866]">
                  Ritiro gratuito al Point o consegna da Hub Garbagnate · Split automatico Pronta consegna / Lotto
                </p>
              </div>
            </div>

            {overview.orders.length === 0 ? (
              <p className="p-10 text-center text-sm text-[#525866]">
                Nessun ordine Bottega Tipica pagato per il filtro selezionato.
              </p>
            ) : (
              <div className="divide-y divide-[#E4E5E7]">
                {overview.orders.map((ord) => {
                  const isHome = ord.fulfillment_method === 'home_delivery';
                  return (
                    <div key={ord.id} className="p-5 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-mono font-semibold text-[#141619] tabular-nums">
                              {ord.order_code}
                            </span>
                            <span className="font-semibold text-[#141619]">{ord.customer_name}</span>
                            <span className="text-xs text-[#525866]">
                              ·{' '}
                              {isHome
                                ? `Domicilio (da Garbagnate): ${ord.delivery_address || '—'}`
                                : `Ritiro in ${ord.location_name || ord.location_id}`}
                            </span>
                            {ord.batch_week && (
                              <span className="font-mono text-xs text-[#525866]">
                                · Lotto {ord.batch_week}
                              </span>
                            )}
                          </div>
                          {ord.notes && (
                            <p className="text-xs text-[#525866]">Note: {ord.notes}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 shrink-0">
                          {!isWarehouse && (
                            <span className="font-mono text-sm font-semibold tabular-nums text-[#141619]">
                              {formatEuro(ord.total_amount)}
                              {(ord.delivery_fee ?? 0) > 0
                                ? ` (incl. ${formatEuro(ord.delivery_fee || 0)} cons.)`
                                : ''}
                            </span>
                          )}
                          {renderLogisticsButtons(
                            'order',
                            ord.id,
                            ord.status === 'picked_up' ? 'picked_up' : ord.status === 'cancelled' ? 'cancelled' : 'pending',
                            isHome ? 'garbagnate' : ord.location_id
                          )}
                        </div>
                      </div>

                      {/* Split order lines (Opzione B) */}
                      {ord.items && ord.items.length > 0 && (
                        <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5]/60 divide-y divide-[#E4E5E7]">
                          {ord.items.map((line) => {
                            const st =
                              LOGISTICS_STATUS_LABELS[line.logistics_status || 'pending'] ||
                              LOGISTICS_STATUS_LABELS.pending;
                            return (
                              <div
                                key={line.id}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                              >
                                <div className="space-y-0.5">
                                  <p className="font-medium text-[#141619]">
                                    <span className="font-mono font-semibold tabular-nums">
                                      {line.quantity}×
                                    </span>{' '}
                                    {line.item_name}
                                    {line.variant_label ? ` (${line.variant_label})` : ''}
                                  </p>
                                  <p className="text-[11px] text-[#525866]">
                                    {line.fulfillment_type === 'local_stock'
                                      ? 'Pronta consegna da scorta sede'
                                      : `Lotto fornitore ${line.batch_week || ''}`}{' '}
                                    · <span className={`font-semibold ${st.cls}`}>{st.label}</span>
                                  </p>
                                </div>

                                {renderLogisticsButtons(
                                  'order_item',
                                  line.id,
                                  line.logistics_status || 'pending',
                                  isHome ? 'garbagnate' : ord.location_id,
                                  { compact: true }
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Point Stock Requests Arrivals (visible to Staff too!) */}
          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="border-b border-[#E4E5E7] px-5 py-4">
              <h3 className="font-display text-lg font-semibold text-[#141619]">
                Richieste Scorta Magazzino Point ({overview.point_requests.length})
              </h3>
              <p className="text-xs text-[#525866]">
                Cliccando &quot;Ricevuto in punto vendita&quot; la quantità entra automaticamente nello stock pronta consegna della sede.
              </p>
            </div>
            {overview.point_requests.length === 0 ? (
              <p className="p-8 text-center text-xs text-[#525866]">
                Nessuna richiesta scorta registrata per il lotto {overview.selected_batch_week}.
              </p>
            ) : (
              <div className="divide-y divide-[#E4E5E7]">
                {overview.point_requests.map((pr) => {
                  const st =
                    LOGISTICS_STATUS_LABELS[pr.logistics_status] || LOGISTICS_STATUS_LABELS.requested;
                  return (
                    <div
                      key={pr.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-semibold text-[#141619]">
                          <span className="font-mono tabular-nums">{pr.quantity}×</span> {pr.item_name}
                          {pr.variant_title ? ` (${pr.variant_title})` : ''} ·{' '}
                          <span className="text-[#991B1B]">
                            {locMap.get(pr.location_id)?.short_name || pr.location_id}
                          </span>
                        </p>
                        <p className="text-[#525866]">
                          Lotto {pr.batch_week} ·{' '}
                          <span className={`font-semibold ${st.cls}`}>{st.label}</span>
                          {pr.note ? ` · ${pr.note}` : ''}
                        </p>
                      </div>
                      {renderLogisticsButtons('point_request', pr.id, pr.logistics_status, pr.location_id, {
                        compact: true,
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 2: AGGREGATED MONDAY 13:00 BATCH (manager, warehouse & super_admin) */}
      {!isStaff && subView === 'batch' && overview && (
        <div className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-xl border border-[#E4E5E7] bg-white p-5">
            <div>
              <p className="text-xs text-[#525866]">
                Chiusura settimanale: {overview.cutoff_label} · Consegna unica fornitore a{' '}
                <strong>Pizz&apos;Orto Garbagnate</strong>
              </p>
              <h2 className="mt-1 font-display text-xl font-semibold text-[#141619]">
                Ordine Cumulativo Settimanale · Lotto {overview.selected_batch_week}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {canDownloadCsv && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleDownloadBatchCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  {busyAction === 'download_csv'
                    ? 'Scaricamento...'
                    : isSuperAdmin
                    ? 'Scarica CSV Fornitore'
                    : 'Scarica Packing List CSV'}
                </button>
              )}
              {canHubReceive && (
                <button
                  type="button"
                  disabled={Boolean(busyAction) || overview.batch_aggregate_lines.length === 0}
                  onClick={() =>
                    handleLogisticsAction(
                      'batch_hub_arrival',
                      overview.selected_batch_week,
                      'received_at_hub'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#272A30] disabled:opacity-40 whitespace-nowrap"
                >
                  <Truck className="h-3.5 w-3.5" />
                  Ricevuto a magazzino (Garbagnate)
                </button>
              )}
            </div>
          </div>

          <div className={`grid grid-cols-1 ${isSuperAdmin && !hideFinancials ? 'sm:grid-cols-3' : 'sm:grid-cols-1'} gap-4`}>
            <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
              <span className="text-xs text-[#525866]">Righe prodotto nel lotto</span>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141619]">
                {overview.batch_aggregate_lines.length}
              </p>
            </div>
            {isSuperAdmin && !hideFinancials && (
              <>
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Valore lordo ordini clienti</span>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141619]">
                    {formatEuro(overview.total_batch_revenue)}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-4">
                  <span className="text-xs text-[#525866]">Totale acquisto fornitore (ivato)</span>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#991B1B]">
                    {formatEuro(overview.total_batch_supplier_cost)}
                  </p>
                </div>
              </>
            )}
          </div>

          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            {overview.batch_aggregate_lines.length === 0 ? (
              <p className="p-10 text-center text-sm text-[#525866]">
                Nessun articolo da ordinare nel lotto {overview.selected_batch_week}.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]">
                    <tr>
                      <th className="px-4 py-3">Articolo / Formato</th>
                      <th className="px-3 py-3">Fornitore / SKU</th>
                      <th className="px-3 py-3 text-right">Clienti (CS/GB/AR)</th>
                      <th className="px-3 py-3 text-right">Scorta Point (CS/GB/AR)</th>
                      <th className="px-3 py-3 text-right font-semibold text-[#141619]">
                        Totale Ordine
                      </th>
                      {isSuperAdmin && !hideFinancials && (
                        <th className="px-4 py-3 text-right">Fornitore (Ivato)</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E5E7]">
                    {overview.batch_aggregate_lines.map((line) => (
                      <tr key={line.key} className="hover:bg-[#F7F7F5]/60">
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#141619]">
                            {line.item_name}
                            {line.variant_title ? ` · ${line.variant_title}` : ''}
                          </p>
                          <p className="text-[11px] text-[#525866]">{line.category}</p>
                        </td>
                        <td className="px-3 py-3 text-[#525866]">
                          <p>{line.supplier_name || '—'}</p>
                          <p className="font-mono text-[11px]">{line.supplier_sku || '—'}</p>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <strong>{line.customer_qty}</strong>{' '}
                          <span className="text-[11px] text-[#525866]">
                            ({line.by_location_customer.cesate}/
                            {line.by_location_customer.garbagnate}/
                            {line.by_location_customer.arese})
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <strong>{line.point_stock_qty}</strong>{' '}
                          <span className="text-[11px] text-[#525866]">
                            ({line.by_location_stock.cesate}/{line.by_location_stock.garbagnate}/
                            {line.by_location_stock.arese})
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-sm font-semibold tabular-nums text-[#991B1B]">
                          {line.total_to_order_qty}
                        </td>
                        {isSuperAdmin && !hideFinancials && (
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-[#525866]">
                            {line.supplier_price !== null ? formatEuro(line.supplier_price) : '—'}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: WAREHOUSE, TRANSFERS & POINT STOCK REQUESTS */}
      {!isStaff && subView === 'warehouse' && overview && (
        <div className="space-y-6">
          {overview.below_min_stock_alerts && overview.below_min_stock_alerts.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Alert Sotto Scorta Minima ({overview.below_min_stock_alerts.length})
                </div>
                <span className="text-xs text-amber-900">
                  Le vendite ai clienti restano sempre attive (Lotto settimanale); usa il tasto rapido per riassortire il Point.
                </span>
              </div>
              <div className="divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
                {overview.below_min_stock_alerts.map((al) => {
                  const busyKey = `restock:${al.warehouse_id}:${al.menu_item_id}:${al.variant_id}`;
                  return (
                    <div
                      key={`${al.warehouse_id}-${al.menu_item_id}-${al.variant_id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#991B1B]">
                          {locMap.get(al.warehouse_id)?.short_name || al.warehouse_id}
                        </span>{' '}
                        · <span className="font-semibold text-[#141619]">{al.item_name}</span>
                        {al.variant_title ? ` (${al.variant_title})` : ''}
                        <span className="text-[#525866]">
                          {' '}
                          · Disponibili:{' '}
                          <strong className="font-mono text-[#991B1B]">{al.available_quantity}</strong> / Min:{' '}
                          <strong className="font-mono text-[#141619]">{al.min_stock}</strong> pz
                        </span>
                      </div>
                      {(canRequestPointStock && (isSuperAdmin || al.warehouse_id === actor.location_id)) && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => handleQuickRestockAlert(al)}
                          className="inline-flex items-center gap-1 rounded border border-[#141619] bg-[#141619] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#272A30] disabled:opacity-40"
                        >
                          <Plus className="h-3 w-3" />
                          {busyAction === busyKey
                            ? 'Inserimento...'
                            : `Richiedi riassortimento (+${al.deficit})`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Insert Point Stock Request (super_admin & manager only) */}
            {canRequestPointStock && (
              <form
                onSubmit={handleCreatePointRequest}
                className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Plus className="h-4 w-4 text-[#991B1B]" />
                  <h3 className="font-display text-lg font-semibold text-[#141619]">
                    Richiedi Scorta Magazzino Point
                  </h3>
                </div>
              <p className="text-xs text-[#525866]">
                Aggiunge pezzi per il Point al prossimo lotto cumulativo di lunedì 13:00.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#525866]">Point</label>
                  <select
                    value={actor.location_id || reqLoc}
                    disabled={Boolean(actor.location_id)}
                    onChange={(e) => setReqLoc(e.target.value as LocationId)}
                    className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619] disabled:bg-[#F7F7F5]"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.short_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#525866]">Quantità</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    required
                    value={reqQty}
                    onChange={(e) => setReqQty(e.target.value)}
                    className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-xs text-[#141619]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">Articolo</label>
                <select
                  value={reqItemId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setReqItemId(nextId);
                    const found = catalog.find((c) => c.id === nextId);
                    setReqVariantId(found?.variants?.[0]?.external_variant_id || '');
                  }}
                  className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619]"
                >
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.category})
                    </option>
                  ))}
                </select>
              </div>

              {selectedReqProduct?.variants && selectedReqProduct.variants.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#525866]">Formato / Variante</label>
                  <select
                    value={reqVariantId}
                    onChange={(e) => setReqVariantId(e.target.value)}
                    className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619]"
                  >
                    {selectedReqProduct.variants.map((v) => (
                      <option key={v.external_variant_id} value={v.external_variant_id}>
                        {hideFinancials ? v.title : `${v.title} · ${formatEuro(v.price)}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">Nota (facoltativa)</label>
                <input
                  type="text"
                  value={reqNote}
                  onChange={(e) => setReqNote(e.target.value)}
                  placeholder="Es. Esposizione banco ingresso"
                  className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 text-xs text-[#141619]"
                />
              </div>

              <button
                type="submit"
                disabled={Boolean(busyAction) || !reqItemId}
                className="w-full rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-40"
              >
                Inserisci richiesta scorta nel lotto {batchWeek || overview.current_batch_week}
              </button>
            </form>
            )}

            {/* Stock Adjust + Transfer */}
            <div className={canRequestPointStock ? 'space-y-6' : 'lg:col-span-2 grid grid-cols-1 lg:grid-cols-2 gap-6 items-start'}>
              <form
                onSubmit={handleAdjustStock}
                className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-[#141619]" />
                  <h3 className="font-display text-lg font-semibold text-[#141619]">
                    Carico / Rettifica Magazzino Locale
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={actor.location_id || adjWarehouse}
                    disabled={Boolean(actor.location_id)}
                    onChange={(e) => setAdjWarehouse(e.target.value as LocationId)}
                    className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs disabled:bg-[#F7F7F5]"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.short_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    required
                    value={adjDelta}
                    onChange={(e) => setAdjDelta(e.target.value)}
                    placeholder="+/- pz"
                    className="rounded-lg border border-[#E4E5E7] px-2.5 py-2 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={adjNote}
                    onChange={(e) => setAdjNote(e.target.value)}
                    placeholder="Causale..."
                    className="rounded-lg border border-[#E4E5E7] px-2.5 py-2 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={adjItemId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setAdjItemId(nextId);
                      const found = catalog.find((c) => c.id === nextId);
                      setAdjVariantId(found?.variants?.[0]?.external_variant_id || '');
                    }}
                    className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs"
                  >
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {selectedAdjProduct?.variants && selectedAdjProduct.variants.length > 0 && (
                    <select
                      value={adjVariantId}
                      onChange={(e) => setAdjVariantId(e.target.value)}
                      className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs"
                    >
                      {selectedAdjProduct.variants.map((v) => (
                        <option key={v.external_variant_id} value={v.external_variant_id}>
                          {v.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={Boolean(busyAction) || !adjItemId}
                  className="rounded-lg bg-[#141619] px-4 py-2 text-xs font-medium text-white hover:bg-[#272A30] disabled:opacity-40"
                >
                  Registra movimento magazzino
                </button>
              </form>

              {canHubReceive && (
                <form
                  onSubmit={handleTransferStock}
                  className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <ArrowRightLeft className="h-4 w-4 text-[#991B1B]" />
                    <h3 className="font-display text-lg font-semibold text-[#141619]">
                      Smistamento / Trasferimento tra Hub
                    </h3>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <select
                      value={isWarehouse ? 'garbagnate' : txFrom}
                      disabled={isWarehouse}
                      onChange={(e) => setTxFrom(e.target.value as LocationId)}
                      className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs disabled:bg-[#F7F7F5]"
                    >
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          Da: {l.short_name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={txTo}
                      onChange={(e) => setTxTo(e.target.value as LocationId)}
                      className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs"
                    >
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          A: {l.short_name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      required
                      value={txQty}
                      onChange={(e) => setTxQty(e.target.value)}
                      className="rounded-lg border border-[#E4E5E7] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={txItemId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setTxItemId(nextId);
                        const found = catalog.find((c) => c.id === nextId);
                        setTxVariantId(found?.variants?.[0]?.external_variant_id || '');
                      }}
                      className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs"
                    >
                      {catalog.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    {selectedTxProduct?.variants && selectedTxProduct.variants.length > 0 && (
                      <select
                        value={txVariantId}
                        onChange={(e) => setTxVariantId(e.target.value)}
                        className="rounded-lg border border-[#E4E5E7] bg-white px-2.5 py-2 text-xs"
                      >
                        {selectedTxProduct.variants.map((v) => (
                          <option key={v.external_variant_id} value={v.external_variant_id}>
                            {v.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={Boolean(busyAction) || !txItemId}
                    className="rounded-lg border border-[#141619] bg-white px-4 py-2 text-xs font-semibold text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
                  >
                    Esegui trasferimento atomico
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Current Stock Table */}
          <div className="rounded-xl border border-[#E4E5E7] bg-white overflow-hidden">
            <div className="border-b border-[#E4E5E7] px-5 py-4">
              <h3 className="font-display text-lg font-semibold text-[#141619]">
                Giacenze Attuali Multi-Hub ({overview.warehouse_stock.length})
              </h3>
            </div>
            {overview.warehouse_stock.length === 0 ? (
              <p className="p-8 text-center text-xs text-[#525866]">
                Nessuna giacenza registrata nei magazzini Bottega.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E4E5E7] bg-[#F7F7F5] text-[#525866]">
                    <tr>
                      <th className="px-4 py-3">Sede Hub</th>
                      <th className="px-3 py-3">Prodotto / Variante</th>
                      <th className="px-3 py-3 text-right">Fisico</th>
                      <th className="px-3 py-3 text-right">Impegnato</th>
                      <th className="px-3 py-3 text-right">Giac. Min</th>
                      <th className="px-4 py-3 text-right">Pronta Consegna</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E5E7]">
                    {overview.warehouse_stock.map((s) => {
                      const minSt = s.min_stock ?? 0;
                      const isLow = minSt > 0 && s.available_quantity < minSt;
                      return (
                        <tr key={`${s.warehouse_id}-${s.menu_item_id}-${s.variant_id}`}>
                          <td className="px-4 py-2.5 font-medium text-[#141619]">
                            {locMap.get(s.warehouse_id)?.short_name || s.warehouse_id}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-medium text-[#141619]">{s.item_name}</span>
                            {s.variant_title && (
                              <span className="text-[#525866]"> · {s.variant_title}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {s.quantity}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                            {s.reserved_quantity}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#525866]">
                            {minSt}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-semibold tabular-nums ${
                              isLow ? 'text-[#991B1B]' : 'text-emerald-700'
                            }`}
                          >
                            {s.available_quantity}
                            {isLow ? ' (Sotto soglia)' : ''}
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

      {/* SUBVIEW 4: SUPER ADMIN BOTTEGA OPERATIONAL SETTINGS */}
      {isSuperAdmin && subView === 'settings' && (
        <div className="max-w-2xl">
          <form
            onSubmit={handleSaveSettings}
            className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-[#991B1B]" />
              <h3 className="font-display text-lg font-semibold text-[#141619]">
                Parametri Spedizione, Ricarico Predefinito &amp; Cut-off
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">
                  Tariffa consegna casa (€)
                </label>
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  required
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">
                  Soglia gratis inclusa (€)
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={thresholdInput}
                  onChange={(e) => setThresholdInput(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">
                  Ricarico default nuovi fornitori (%)
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={markupInput}
                  onChange={(e) => setMarkupInput(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#525866]">
                  Giorno &amp; Ora cut-off
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={cutoffDowInput}
                    onChange={(e) => setCutoffDowInput(e.target.value)}
                    className="flex-1 rounded-lg border border-[#E4E5E7] bg-white px-2 py-2 text-xs"
                  >
                    {DOW_LABELS.map((lbl, idx) => (
                      <option key={lbl} value={idx}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={cutoffTimeInput}
                    onChange={(e) => setCutoffTimeInput(e.target.value)}
                    placeholder="13:00"
                    className="w-20 rounded-lg border border-[#E4E5E7] px-2 py-2 font-mono text-xs"
                  />
                </div>
              </div>
            </div>
            <p className="text-xs text-[#525866]">
              Regola attiva: sotto soglia si applica la tariffa di consegna; da{' '}
              <strong>{formatEuro(Number(thresholdInput) || 50)} tondi in su</strong> la spedizione da Garbagnate è gratuita. Fonti, vetrine, ricarichi per fonte e Listino Unico si gestiscono nei tab dedicati <strong>Catalogo &amp; Sync</strong> e <strong>Listino</strong>.
            </p>
            <button
              type="submit"
              disabled={Boolean(busyAction)}
              className="rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-40"
            >
              Salva impostazioni Bottega
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
