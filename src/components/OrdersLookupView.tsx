import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  MapPin,
  PackageCheck,
  RotateCcw,
  Search,
  User,
} from 'lucide-react';
import type {
  CustomerRow,
  LocationId,
  OrderRow,
  OrderStatus,
  PaymentCapabilities,
  PaymentProvider,
} from '../../shared/types';
import { api, formatEuro } from '../lib/api';

interface OrdersLookupViewProps {
  recentLocalOrders: OrderRow[];
  loggedCustomer: CustomerRow | null;
  customerOrders: OrderRow[];
  paymentCapabilities: PaymentCapabilities | null;
  initialOrderCode?: string | null;
  onCustomerAuthenticated: (customer: CustomerRow, orders: OrderRow[]) => void;
  onCustomerLogout: () => void;
  onOrderUpdated?: (order: OrderRow) => void;
  onReorderItems: (
    locationId: LocationId,
    items: Array<{ menu_item_id: string; quantity: number }>
  ) => void;
}

const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  stripe: 'Carta / Apple Pay (Stripe)',
  revolut: 'Revolut Business',
  satispay: 'Satispay',
  demo: 'Checkout Demo (Locale)',
};

const STATUS_LABELS: Record<OrderStatus, { label: string; colorClass: string }> = {
  pending: { label: 'Prenotato · In attesa di invio al laboratorio', colorClass: 'text-[#525866]' },
  sent_to_lab: { label: 'In preparazione presso il laboratorio', colorClass: 'text-amber-700' },
  ready_for_pickup: { label: 'Pronto per il ritiro al Point', colorClass: 'text-emerald-700' },
  picked_up: { label: 'Ritirato', colorClass: 'text-[#525866]' },
  cancelled: { label: 'Annullato', colorClass: 'text-[#991B1B]' },
};

export const OrdersLookupView: React.FC<OrdersLookupViewProps> = ({
  recentLocalOrders,
  loggedCustomer,
  customerOrders,
  paymentCapabilities,
  initialOrderCode,
  onCustomerAuthenticated,
  onCustomerLogout,
  onOrderUpdated,
  onReorderItems,
}) => {
  const [orderCode, setOrderCode] = useState(initialOrderCode || '');
  const [lookedUpOrder, setLookedUpOrder] = useState<OrderRow | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [loadingLookup, setLoadingLookup] = useState(false);

  const [selectedProvidersByOrder, setSelectedProvidersByOrder] = useState<
    Record<string, PaymentProvider>
  >({});
  const [actionBusyOrderId, setActionBusyOrderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regMarketing, setRegMarketing] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const activeProviders = paymentCapabilities?.active_providers ?? [];

  useEffect(() => {
    if (!initialOrderCode || !initialOrderCode.trim()) return;
    const normalized = initialOrderCode.trim().toUpperCase();
    setOrderCode(normalized);
    setLookupError(null);
    setLoadingLookup(true);
    api
      .lookupOrder(normalized)
      .then((res) => setLookedUpOrder(res.order))
      .catch((err) => setLookupError(err instanceof Error ? err.message : 'Ordine non trovato'))
      .finally(() => setLoadingLookup(false));
  }, [initialOrderCode]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookedUpOrder(null);
    if (!orderCode.trim()) return;
    setLoadingLookup(true);
    try {
      const res = await api.lookupOrder(orderCode);
      setLookedUpOrder(res.order);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Ordine non trovato');
    } finally {
      setLoadingLookup(false);
    }
  };

  const handleRetryOnline = async (order: OrderRow) => {
    if (activeProviders.length === 0) return;
    const chosen =
      selectedProvidersByOrder[order.id] && activeProviders.includes(selectedProvidersByOrder[order.id])
        ? selectedProvidersByOrder[order.id]
        : activeProviders[0];
    setActionError(null);
    setActionSuccess(null);
    setActionBusyOrderId(order.id);
    try {
      const checkout = await api.createCheckout({
        order_code: order.order_code,
        provider: chosen,
      });
      if (lookedUpOrder?.id === checkout.order.id) {
        setLookedUpOrder(checkout.order);
      }
      onOrderUpdated?.(checkout.order);
      window.location.assign(checkout.checkout_url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Errore avvio pagamento online');
      setActionBusyOrderId(null);
    }
  };

  const handleSwitchToPickup = async (order: OrderRow) => {
    setActionError(null);
    setActionSuccess(null);
    setActionBusyOrderId(order.id);
    try {
      const res = await api.switchToPickup(order.order_code);
      if (lookedUpOrder?.id === res.order.id) {
        setLookedUpOrder(res.order);
      }
      onOrderUpdated?.(res.order);
      setActionSuccess(
        `Ordine ${res.order.order_code} passato a pagamento al ritiro e ammesso in produzione.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Errore cambio modalità pagamento');
    } finally {
      setActionBusyOrderId(null);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      if (authTab === 'login') {
        const res = await api.loginCustomer({ identifier, password });
        onCustomerAuthenticated(res.customer, res.orders);
      } else {
        const res = await api.registerCustomer({
          name: regName,
          email: regEmail || undefined,
          phone: regPhone || undefined,
          password,
          marketing_opt_in: regMarketing,
        });
        onCustomerAuthenticated(res.customer, res.orders);
      }
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Errore autenticazione');
    } finally {
      setAuthLoading(false);
    }
  };

  const renderOrderCard = (order: OrderRow) => {
    const statusMeta = STATUS_LABELS[order.status] ?? STATUS_LABELS.pending;
    const locId: LocationId = order.location_id || 'cesate';
    const isAwaitingOnline =
      order.status !== 'cancelled' &&
      (order.payment_status === 'awaiting_payment' || order.payment_status === 'pending_phase2');
    const selectedProvider =
      selectedProvidersByOrder[order.id] && activeProviders.includes(selectedProvidersByOrder[order.id])
        ? selectedProvidersByOrder[order.id]
        : activeProviders[0];
    const isBusy = actionBusyOrderId === order.id;

    return (
      <div key={order.id} className="rounded-xl border border-[#E4E5E7] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4E5E7] pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#525866]">
              <span className="font-mono font-semibold text-[#141619] tabular-nums">
                {order.order_code}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-[#141619]">
                <MapPin className="h-3 w-3 text-[#991B1B]" />
                {order.location_name || locId}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Ritiro {order.pickup_date}</span>
              <span aria-hidden="true">·</span>
              <span>{order.pickup_slot}</span>
            </div>
            <p className={`mt-1 text-sm font-semibold ${statusMeta.colorClass}`}>
              {isAwaitingOnline
                ? 'In attesa di pagamento online · Non ancora in produzione'
                : statusMeta.label}
            </p>
            {order.location_address && (
              <p className="mt-0.5 text-xs text-[#525866]">{order.location_address}</p>
            )}
          </div>
          <div className="text-right">
            <span className="block font-mono text-base font-semibold text-[#141619] tabular-nums">
              {formatEuro(order.total_amount)}
            </span>
            <span className="block text-xs text-[#525866]">{order.customer_name}</span>
            <span
              className={`block text-[11px] font-medium ${
                order.payment_status === 'paid'
                  ? 'text-emerald-700'
                  : isAwaitingOnline
                  ? 'text-amber-700'
                  : 'text-[#525866]'
              }`}
            >
              {order.payment_status === 'paid'
                ? `Pagato online (${order.payment_provider || 'online'})`
                : isAwaitingOnline
                ? 'In attesa di pagamento online'
                : 'Pagamento al ritiro'}
            </span>
          </div>
        </div>

        {isAwaitingOnline && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3.5 space-y-3">
            <div className="flex items-start gap-2 text-xs text-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Ordine salvato ma non ancora inviato in produzione al laboratorio.
                {order.payment_required === 0
                  ? ' Puoi riprovare il pagamento online oppure passare al pagamento al ritiro al Point.'
                  : ' Completa il pagamento online per confermare la preparazione.'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeProviders.length > 0 && (
                <>
                  <select
                    value={selectedProvider}
                    onChange={(e) =>
                      setSelectedProvidersByOrder((prev) => ({
                        ...prev,
                        [order.id]: e.target.value as PaymentProvider,
                      }))
                    }
                    className="rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-[#141619]"
                  >
                    {activeProviders.map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_LABELS[p]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleRetryOnline(order)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#991B1B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {isBusy ? 'Apertura...' : 'Riprova pagamento online'}
                  </button>
                </>
              )}
              {order.payment_required === 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleSwitchToPickup(order)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100/60 disabled:opacity-50"
                >
                  Passa a pagamento al ritiro
                </button>
              )}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          {order.items?.map((item) => (
            <div key={item.id} className="flex justify-between text-xs text-[#141619]">
              <span>
                <span className="font-mono font-semibold tabular-nums">{item.quantity}×</span>{' '}
                {item.item_name}
              </span>
              <span className="font-mono text-[#525866] tabular-nums">
                {formatEuro(item.line_total)}
              </span>
            </div>
          ))}
        </div>

        {order.items && order.items.length > 0 && (
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() =>
                onReorderItems(
                  locId,
                  order.items!.map((i) => ({ menu_item_id: i.menu_item_id, quantity: i.quantity }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E5E7] px-3 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5] transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Riordina prodotti
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <div>
        <p className="text-xs font-medium text-[#525866]">Area Clienti · Sedi Pizz&apos;Orto</p>
        <h1 className="mt-1 font-display text-3xl font-semibold text-[#141619]">
          Verifica il tuo ordine e storico ritiri
        </h1>
      </div>

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {actionSuccess}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {/* Left: Guest Order Code Lookup */}
        <section className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <PackageCheck className="h-5 w-5 text-[#991B1B]" />
            <h2 className="font-display text-xl font-semibold text-[#141619]">
              Controlla ordine con Codice
            </h2>
          </div>
          <p className="text-sm text-[#525866]">
            Hai ordinato in modalità Guest? Inserisci il codice ordine (es.{' '}
            <span className="font-mono text-[#141619]">CS-1042</span>,{' '}
            <span className="font-mono text-[#141619]">GB-1042</span> o{' '}
            <span className="font-mono text-[#141619]">AR-1042</span>) per verificare lo stato e la sede di ritiro.
          </p>

          <form onSubmit={handleLookup} className="flex gap-2">
            <input
              type="text"
              value={orderCode}
              onChange={(e) => setOrderCode(e.target.value)}
              placeholder="Es. CS-1234"
              className="flex-1 rounded-lg border border-[#E4E5E7] bg-white px-3.5 py-2.5 font-mono text-sm uppercase text-[#141619] focus:border-[#991B1B] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loadingLookup}
              className="inline-flex items-center gap-2 rounded-lg bg-[#141619] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#272A30] disabled:opacity-50 whitespace-nowrap"
            >
              <Search className="h-4 w-4" />
              Cerca
            </button>
          </form>

          {lookupError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {lookupError}
            </p>
          )}

          {lookedUpOrder && renderOrderCard(lookedUpOrder)}

          {recentLocalOrders.length > 0 && (
            <div className="pt-4 border-t border-[#E4E5E7] space-y-3">
              <h3 className="text-xs font-semibold text-[#525866]">Ordini inviati da questo dispositivo</h3>
              <div className="space-y-3">{recentLocalOrders.map(renderOrderCard)}</div>
            </div>
          )}
        </section>

        {/* Right: Registered Customer Account */}
        <section className="rounded-xl border border-[#E4E5E7] bg-white p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <User className="h-5 w-5 text-[#991B1B]" />
              <h2 className="font-display text-xl font-semibold text-[#141619]">
                Account Cliente Registrato
              </h2>
            </div>
            {loggedCustomer && (
              <button
                type="button"
                onClick={onCustomerLogout}
                className="text-xs font-medium text-[#525866] hover:text-[#991B1B] underline underline-offset-4"
              >
                Esci
              </button>
            )}
          </div>

          {loggedCustomer ? (
            <div className="space-y-5">
              <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-4 text-sm space-y-1">
                <p className="font-semibold text-[#141619]">{loggedCustomer.name}</p>
                <p className="text-xs text-[#525866]">
                  {[loggedCustomer.email, loggedCustomer.phone].filter(Boolean).join(' · ') || 'Account attivo'}
                </p>
              </div>
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-[#525866]">
                  I tuoi ordini ({customerOrders.length})
                </h3>
                {customerOrders.length === 0 ? (
                  <p className="text-xs text-[#525866]">Nessun ordine registrato finora con questo account.</p>
                ) : (
                  customerOrders.map(renderOrderCard)
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                <button
                  type="button"
                  onClick={() => setAuthTab('login')}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                    authTab === 'login' ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866]'
                  }`}
                >
                  Accedi
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('register')}
                  className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                    authTab === 'register' ? 'bg-white text-[#141619] shadow-sm' : 'text-[#525866]'
                  }`}
                >
                  Registrati
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {authTab === 'login' ? (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Email o Telefono
                      </label>
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="es. marco@email.it oppure 3331234567"
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">Password</label>
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Nome e Cognome <span className="text-[#991B1B]">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#525866]">Email</label>
                        <input
                          type="email"
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#525866]">Telefono</label>
                        <input
                          type="tel"
                          value={regPhone}
                          onChange={(e) => setRegPhone(e.target.value)}
                          className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Password <span className="text-[#991B1B]">*</span>
                      </label>
                      <input
                        type="password"
                        required
                        minLength={4}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] px-3 py-2.5 text-sm"
                      />
                    </div>
                    <label className="flex items-start gap-2 text-xs text-[#525866]">
                      <input
                        type="checkbox"
                        checked={regMarketing}
                        onChange={(e) => setRegMarketing(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B]"
                      />
                      <span>Acconsento alle comunicazioni promozionali su pani speciali e offerte.</span>
                    </label>
                  </>
                )}

                {authError && (
                  <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {authError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-[#991B1B] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#7F1D1D] disabled:opacity-50"
                >
                  {authLoading
                    ? 'Attendere...'
                    : authTab === 'login'
                    ? 'Accedi al profilo'
                    : 'Crea account cliente'}
                </button>
              </form>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
