import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Home,
  MapPin,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AvailabilityResponse,
  BottegaFulfillmentMethod,
  BottegaSettings,
  CustomerRow,
  LocationId,
  LocationRow,
  MenuItem,
  OrderRow,
  PaymentCapabilities,
  PaymentChoice,
  PaymentProvider,
} from '../../shared/types';
import { api, formatEuro } from '../lib/api';

export interface CartEntry {
  item: MenuItem;
  quantity: number;
}

export interface BottegaCartEntry {
  key: string; // `${item.id}::${variantId || ''}`
  item: MenuItem;
  variantId: string | null;
  variantTitle: string | null;
  unitPrice: number;
  stockByWarehouse: Record<LocationId, number>;
  supplierAvailable: boolean;
  quantity: number;
}

const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  stripe: 'Carta / Apple Pay / Google Pay (Stripe)',
  dropsync_stripe: 'Carta / Apple Pay / Google Pay (Stripe)',
  revolut: 'Revolut Business',
  satispay: 'Satispay',
  demo: 'Checkout Test Demo (Locale)',
};

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeChannel: 'forno' | 'bottega';
  onChangeChannel: (ch: 'forno' | 'bottega') => void;
  onNavigateBottega: () => void;
  onNavigateForno: () => void;
  cart: CartEntry[];
  onUpdateQty: (itemId: string, delta: number) => void;
  onClearCart: () => void;
  bottegaCart: BottegaCartEntry[];
  onUpdateBottegaQty: (entryKey: string, delta: number) => void;
  onClearBottegaCart: () => void;
  bottegaSettings: BottegaSettings | null;
  locations: LocationRow[];
  selectedLocationId: LocationId | null;
  onSelectLocation: (locId: LocationId) => void;
  availabilityByLocation: Record<LocationId, AvailabilityResponse> | null;
  paymentThresholdEur: number;
  paymentCapabilities: PaymentCapabilities | null;
  cartAdjustmentNotice: string | null;
  onDismissAdjustmentNotice: () => void;
  loggedCustomer: CustomerRow | null;
  onCustomerAuthenticated: (customer: CustomerRow, orders: OrderRow[]) => void;
  onOrderCreated: (order: OrderRow) => void;
  onOrderUpdated?: (order: OrderRow) => void;
  verifiedOrder?: OrderRow | null;
  onClearVerifiedOrder?: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  activeChannel,
  onChangeChannel,
  onNavigateBottega,
  onNavigateForno,
  cart,
  onUpdateQty,
  onClearCart,
  bottegaCart,
  onUpdateBottegaQty,
  onClearBottegaCart,
  bottegaSettings,
  locations,
  selectedLocationId,
  onSelectLocation,
  availabilityByLocation,
  paymentThresholdEur,
  paymentCapabilities,
  cartAdjustmentNotice,
  onDismissAdjustmentNotice,
  loggedCustomer,
  onCustomerAuthenticated,
  onOrderCreated,
  onOrderUpdated,
  verifiedOrder,
  onClearVerifiedOrder,
}) => {
  const [checkoutMode, setCheckoutMode] = useState<'guest' | 'account'>(
    loggedCustomer ? 'account' : 'guest'
  );
  const [accountTab, setAccountTab] = useState<'login' | 'register'>('register');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [notes, setNotes] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>('pay_on_pickup');
  const [selectedProvider, setSelectedProvider] = useState<PaymentProvider>('stripe');
  const [bottegaProvider, setBottegaProvider] = useState<PaymentProvider>('dropsync_stripe');
  const [submitting, setSubmitting] = useState(false);
  const [redirectingGateway, setRedirectingGateway] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRow | null>(null);

  // Bottega fulfillment state
  const [bottegaFulfillment, setBottegaFulfillment] = useState<BottegaFulfillmentMethod>(() => {
    if (selectedLocationId === 'garbagnate') return 'pickup_garbagnate';
    if (selectedLocationId === 'arese') return 'pickup_arese';
    return 'pickup_cesate';
  });
  const [deliveryAddress, setDeliveryAddress] = useState('');

  const activeProviders = paymentCapabilities?.active_providers ?? [];
  const bottegaProviders: PaymentProvider[] = paymentCapabilities?.dropsync_stripe
    ? ['dropsync_stripe', ...activeProviders.filter((p) => p !== 'dropsync_stripe')]
    : activeProviders;

  useEffect(() => {
    if (activeProviders.length > 0 && !activeProviders.includes(selectedProvider)) {
      setSelectedProvider(activeProviders[0]);
    }
  }, [activeProviders, selectedProvider]);

  useEffect(() => {
    if (bottegaProviders.length > 0 && !bottegaProviders.includes(bottegaProvider)) {
      setBottegaProvider(bottegaProviders[0]);
    }
  }, [bottegaProviders, bottegaProvider]);

  useEffect(() => {
    if (verifiedOrder) {
      setConfirmedOrder(verifiedOrder);
    }
  }, [verifiedOrder]);

  const allowedBottegaPickupLocs: LocationId[] = (['cesate', 'garbagnate', 'arese'] as LocationId[]).filter(
    (lid) =>
      bottegaCart.every((entry) =>
        entry.item.enabled_locations ? entry.item.enabled_locations.includes(lid) : true
      )
  );

  useEffect(() => {
    if (bottegaFulfillment !== 'home_delivery' && selectedLocationId) {
      if (selectedLocationId === 'cesate' && allowedBottegaPickupLocs.includes('cesate')) {
        setBottegaFulfillment('pickup_cesate');
      } else if (
        selectedLocationId === 'garbagnate' &&
        allowedBottegaPickupLocs.includes('garbagnate')
      ) {
        setBottegaFulfillment('pickup_garbagnate');
      } else if (selectedLocationId === 'arese' && allowedBottegaPickupLocs.includes('arese')) {
        setBottegaFulfillment('pickup_arese');
      }
    }
  }, [selectedLocationId]);

  useEffect(() => {
    if (bottegaCart.length === 0 || bottegaFulfillment === 'home_delivery') return;
    const currentLoc: LocationId =
      bottegaFulfillment === 'pickup_garbagnate'
        ? 'garbagnate'
        : bottegaFulfillment === 'pickup_arese'
        ? 'arese'
        : 'cesate';
    if (!allowedBottegaPickupLocs.includes(currentLoc)) {
      if (allowedBottegaPickupLocs.length > 0) {
        setBottegaFulfillment(`pickup_${allowedBottegaPickupLocs[0]}` as BottegaFulfillmentMethod);
      } else {
        setBottegaFulfillment('home_delivery');
      }
    }
  }, [bottegaCart, bottegaFulfillment, allowedBottegaPickupLocs.join(',')]);

  const activeAvailability =
    selectedLocationId && availabilityByLocation
      ? availabilityByLocation[selectedLocationId]
      : null;
  const availableDates = activeAvailability?.available_dates ?? [];
  const activeLocation = locations.find((l) => l.id === selectedLocationId) || null;

  useEffect(() => {
    if (availableDates.length > 0 && !availableDates.some((d) => d.date === selectedDate)) {
      const first = availableDates[0];
      setSelectedDate(first.date);
      setSelectedSlot(first.pickup_slots[0] || first.hours_summary);
    } else if (availableDates.length === 0) {
      setSelectedDate('');
      setSelectedSlot('');
    }
  }, [availableDates, selectedDate]);

  useEffect(() => {
    if (loggedCustomer) {
      setCheckoutMode('account');
      setCustomerName(loggedCustomer.name);
      setCustomerPhone(loggedCustomer.phone || '');
      setCustomerEmail(loggedCustomer.email || '');
      setMarketingOptIn(loggedCustomer.marketing_opt_in === 1);
    }
  }, [loggedCustomer]);

  if (!isOpen) return null;

  const subtotal = cart.reduce((sum, entry) => sum + entry.item.price * entry.quantity, 0);
  const isOverThreshold = subtotal > paymentThresholdEur;
  const effectivePayOnline =
    isOverThreshold || (paymentChoice === 'pay_online' && activeProviders.length > 0);
  const currentDayObj = availableDates.find((d) => d.date === selectedDate);

  // Bottega derived pricing & smart split
  const bottegaTargetHub: LocationId =
    bottegaFulfillment === 'home_delivery'
      ? 'garbagnate'
      : bottegaFulfillment === 'pickup_garbagnate'
      ? 'garbagnate'
      : bottegaFulfillment === 'pickup_arese'
      ? 'arese'
      : 'cesate';
  const bottegaSubtotal = bottegaCart.reduce((sum, e) => sum + e.unitPrice * e.quantity, 0);
  const configuredFee = bottegaSettings?.delivery_fee ?? 5;
  const freeThreshold = bottegaSettings?.free_delivery_threshold ?? 50;
  const bottegaDeliveryFee =
    bottegaFulfillment === 'home_delivery'
      ? bottegaSubtotal >= freeThreshold
        ? 0
        : configuredFee
      : 0;
  const bottegaTotal = Math.round((bottegaSubtotal + bottegaDeliveryFee) * 100) / 100;
  const missingForFreeShipping =
    bottegaFulfillment === 'home_delivery' && bottegaSubtotal < freeThreshold
      ? Math.max(0, Math.round((freeThreshold - bottegaSubtotal) * 100) / 100)
      : 0;

  let anyBottegaReady = false;
  let anyBottegaBatch = false;
  for (const entry of bottegaCart) {
    const avail = entry.stockByWarehouse[bottegaTargetHub] ?? 0;
    const ready = Math.min(entry.quantity, avail);
    const batch = entry.quantity - ready;
    if (ready > 0) anyBottegaReady = true;
    if (batch > 0) anyBottegaBatch = true;
  }
  const hasMixedSplit = anyBottegaReady && anyBottegaBatch;

  const totalFornoCount = cart.reduce((s, e) => s + e.quantity, 0);
  const totalBottegaCount = bottegaCart.reduce((s, e) => s + e.quantity, 0);

  const handleDateChange = (dateStr: string) => {
    setSelectedDate(dateStr);
    const dayObj = availableDates.find((d) => d.date === dateStr);
    if (dayObj) {
      setSelectedSlot(dayObj.pickup_slots[0] || dayObj.hours_summary);
    }
  };

  const handleAccountLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.loginCustomer({ identifier: loginIdentifier, password });
      onCustomerAuthenticated(res.customer, res.orders);
      setPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore accesso');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryOnlineFromReceipt = async (order: OrderRow, provider: PaymentProvider) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const checkout = await api.createCheckout({
        order_code: order.order_code,
        provider,
        order_token: order.order_token,
      });
      setConfirmedOrder(checkout.order);
      onOrderUpdated?.(checkout.order);
      setRedirectingGateway(true);
      window.location.assign(checkout.checkout_url);
    } catch (err) {
      setRedirectingGateway(false);
      setErrorMsg(err instanceof Error ? err.message : 'Errore avvio pagamento online');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchOrderToPickup = async (order: OrderRow) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.switchToPickup(order.order_code, {
        order_token: order.order_token,
      });
      setConfirmedOrder(res.order);
      onOrderUpdated?.(res.order);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore cambio modalità pagamento');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedLocationId) {
      setErrorMsg('Seleziona il Point di ritiro (Cesate, Garbagnate o Arese).');
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('Aggiungi almeno un prodotto al carrello.');
      return;
    }
    if (!selectedDate) {
      setErrorMsg('Nessuna data disponibile per il ritiro in questa sede.');
      return;
    }

    setSubmitting(true);
    try {
      let activeCustomerId = loggedCustomer?.id ?? null;

      if (checkoutMode === 'account' && !loggedCustomer) {
        if (!customerEmail.trim() && !customerPhone.trim()) {
          throw new Error('Per creare un account inserisci almeno Email o Telefono.');
        }
        const regRes = await api.registerCustomer({
          name: customerName,
          email: customerEmail || undefined,
          phone: customerPhone || undefined,
          password,
          marketing_opt_in: marketingOptIn,
        });
        activeCustomerId = regRes.customer.id;
        onCustomerAuthenticated(regRes.customer, regRes.orders);
      }

      const res = await api.createOrder({
        location_id: selectedLocationId,
        customer_name: customerName,
        customer_phone: customerPhone || undefined,
        customer_email: customerEmail || undefined,
        customer_id: activeCustomerId,
        is_guest: checkoutMode === 'guest',
        marketing_opt_in: marketingOptIn,
        pickup_date: selectedDate,
        pickup_slot: selectedSlot,
        notes,
        payment_choice: effectivePayOnline ? 'pay_online' : 'pay_on_pickup',
        items: cart.map((c) => ({ menu_item_id: c.item.id, quantity: c.quantity })),
      });

      onOrderCreated(res.order);
      onClearCart();

      if (res.order.payment_status === 'awaiting_payment' && activeProviders.length > 0) {
        const providerToUse = activeProviders.includes(selectedProvider)
          ? selectedProvider
          : activeProviders[0];
        const checkout = await api.createCheckout({
          order_code: res.order.order_code,
          provider: providerToUse,
          order_token: res.order.order_token,
        });
        setConfirmedOrder(checkout.order);
        onOrderUpdated?.(checkout.order);
        setRedirectingGateway(true);
        window.location.assign(checkout.checkout_url);
        return;
      }

      setConfirmedOrder(res.order);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore invio ordine');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitBottegaOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (bottegaCart.length === 0) {
      setErrorMsg('Aggiungi almeno un articolo Bottega Tipica al carrello.');
      return;
    }
    if (bottegaFulfillment === 'home_delivery' && deliveryAddress.trim().length < 6) {
      setErrorMsg('Inserisci indirizzo completo (via, civico, CAP, comune) per la consegna da Garbagnate.');
      return;
    }
    const trimmedEmail = customerEmail.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg('Inserisci un indirizzo email valido per completare il pagamento Bottega Tipica.');
      return;
    }

    setSubmitting(true);
    try {
      let activeCustomerId = loggedCustomer?.id ?? null;

      if (checkoutMode === 'account' && !loggedCustomer) {
        const regRes = await api.registerCustomer({
          name: customerName,
          email: trimmedEmail,
          phone: customerPhone || undefined,
          password,
          marketing_opt_in: marketingOptIn,
        });
        activeCustomerId = regRes.customer.id;
        onCustomerAuthenticated(regRes.customer, regRes.orders);
      }

      const res = await api.createOrder({
        location_id: bottegaTargetHub,
        channel: 'bottega_dropship',
        fulfillment_method: bottegaFulfillment,
        delivery_address: bottegaFulfillment === 'home_delivery' ? deliveryAddress.trim() : undefined,
        customer_name: customerName,
        customer_phone: customerPhone || undefined,
        customer_email: trimmedEmail,
        customer_id: activeCustomerId,
        is_guest: checkoutMode === 'guest',
        marketing_opt_in: marketingOptIn,
        pickup_slot:
          bottegaFulfillment === 'home_delivery'
            ? 'Consegna da Hub Garbagnate'
            : 'Ritiro Bottega Tipica',
        notes,
        payment_choice: 'pay_online',
        items: bottegaCart.map((c) => ({
          menu_item_id: c.item.id,
          variant_id: c.variantId,
          quantity: c.quantity,
        })),
      });

      onOrderCreated(res.order);
      onClearBottegaCart();

      if (res.order.payment_status === 'awaiting_payment' && bottegaProviders.length > 0) {
        const providerToUse = bottegaProviders.includes(bottegaProvider)
          ? bottegaProvider
          : bottegaProviders[0];
        const checkout = await api.createCheckout({
          order_code: res.order.order_code,
          provider: providerToUse,
          order_token: res.order.order_token,
        });
        setConfirmedOrder(checkout.order);
        onOrderUpdated?.(checkout.order);
        setRedirectingGateway(true);
        window.location.assign(checkout.checkout_url);
        return;
      }

      setConfirmedOrder(res.order);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore invio ordine Bottega Tipica');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setConfirmedOrder(null);
    setErrorMsg(null);
    setRedirectingGateway(false);
    onClearVerifiedOrder?.();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px]">
      <div
        className="relative flex h-full w-full max-w-lg flex-col bg-white shadow-2xl border-l border-[#E4E5E7]"
        role="dialog"
        aria-modal="true"
        aria-label="Riepilogo ordine"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E4E5E7] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="h-5 w-5 text-[#991B1B]" />
            <h2 className="font-display text-lg font-semibold text-[#141619]">
              {confirmedOrder
                ? confirmedOrder.payment_status === 'paid'
                  ? 'Ordine & Pagamento Confermati'
                  : confirmedOrder.payment_status === 'partially_refunded'
                  ? 'Ordine con Rimborso Parziale'
                  : confirmedOrder.payment_status === 'refunded'
                  ? 'Ordine Rimborsato'
                  : confirmedOrder.payment_status === 'awaiting_payment'
                  ? 'Ordine in Attesa di Pagamento'
                  : 'Prenotazione Confermata'
                : activeChannel === 'bottega'
                ? 'Carrello Bottega Tipica'
                : activeLocation
                ? `Ordine Forno · ${activeLocation.short_name}`
                : 'Carrello Menu Forno'}
            </h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="rounded-lg p-2 text-[#525866] hover:bg-[#F3F4F6] hover:text-[#141619] transition-colors"
            aria-label="Chiudi carrello"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Channel isolation switch (only before receipt confirmation) */}
        {!confirmedOrder && (
          <div className="border-b border-[#E4E5E7] bg-[#F7F7F5] px-6 py-2.5">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#EBECE8] p-1">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  onChangeChannel('forno');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeChannel === 'forno'
                    ? 'bg-white text-[#141619] shadow-sm'
                    : 'text-[#525866] hover:text-[#141619]'
                }`}
              >
                Menu Forno ({totalFornoCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  onChangeChannel('bottega');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeChannel === 'bottega'
                    ? 'bg-white text-[#141619] shadow-sm'
                    : 'text-[#525866] hover:text-[#141619]'
                }`}
              >
                Bottega Tipica ({totalBottegaCount})
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {cartAdjustmentNotice && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{cartAdjustmentNotice}</span>
              </div>
              <button
                type="button"
                onClick={onDismissAdjustmentNotice}
                className="text-amber-800 hover:text-amber-950 font-semibold shrink-0"
              >
                OK
              </button>
            </div>
          )}

          {confirmedOrder ? (
            <div className="space-y-5">
              {confirmedOrder.payment_status === 'awaiting_payment' ||
              confirmedOrder.payment_status === 'pending_phase2' ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="h-6 w-6 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-medium text-amber-950">
                        Ordine registrato in attesa di pagamento online ({confirmedOrder.location_name || 'Point'})
                      </p>
                      <p className="mt-1 text-xs text-amber-900">
                        {confirmedOrder.channel === 'bottega_dropship'
                          ? 'Gli ordini Bottega Tipica richiedono il saldo online anticipato prima della presa in carico.'
                          : (
                            <>
                              L&apos;ordine entrerà in produzione al laboratorio solo dopo la conferma del pagamento online.
                              {confirmedOrder.payment_required === 0
                                ? ' Essendo entro soglia puoi anche passare al pagamento al ritiro.'
                                : ''}
                            </>
                          )}
                      </p>
                    </div>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 px-4 py-3 text-center">
                    <span className="block text-xs text-[#525866]">Codice Ordine</span>
                    <span className="font-mono text-2xl font-semibold tracking-wider text-[#141619] tabular-nums">
                      {confirmedOrder.order_code}
                    </span>
                  </div>
                  {confirmedOrder.status !== 'cancelled' && (
                    <div className="space-y-2.5">
                      {(() => {
                        const receiptProviders =
                          confirmedOrder.channel === 'bottega_dropship'
                            ? bottegaProviders
                            : activeProviders;
                        const receiptSelected =
                          confirmedOrder.channel === 'bottega_dropship'
                            ? bottegaProviders.includes(bottegaProvider)
                              ? bottegaProvider
                              : bottegaProviders[0]
                            : activeProviders.includes(selectedProvider)
                            ? selectedProvider
                            : activeProviders[0];
                        if (receiptProviders.length === 0) return null;
                        return (
                          <div className="space-y-2">
                            <label className="block text-xs font-medium text-amber-950">
                              Gateway per pagare ora
                            </label>
                            <select
                              value={receiptSelected}
                              onChange={(e) => {
                                const val = e.target.value as PaymentProvider;
                                if (confirmedOrder.channel === 'bottega_dropship') {
                                  setBottegaProvider(val);
                                } else {
                                  setSelectedProvider(val);
                                }
                              }}
                              className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-[#141619]"
                            >
                              {receiptProviders.map((p) => (
                                <option key={p} value={p}>
                                  {PROVIDER_LABELS[p]}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={submitting || redirectingGateway}
                              onClick={() =>
                                handleRetryOnlineFromReceipt(confirmedOrder, receiptSelected)
                              }
                              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#991B1B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              {redirectingGateway ? 'Reindirizzamento...' : 'Riprova pagamento online'}
                            </button>
                          </div>
                        );
                      })()}
                      {confirmedOrder.channel !== 'bottega_dropship' &&
                        confirmedOrder.payment_required === 0 && (
                          <button
                            type="button"
                            disabled={submitting || redirectingGateway}
                            onClick={() => handleSwitchOrderToPickup(confirmedOrder)}
                            className="w-full rounded-lg border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100/60 disabled:opacity-50"
                          >
                            Passa a pagamento al ritiro
                          </button>
                        )}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className={`rounded-xl border p-5 ${
                    confirmedOrder.payment_status === 'refunded'
                      ? 'border-[#E4E5E7] bg-[#F7F7F5]'
                      : confirmedOrder.payment_status === 'partially_refunded'
                      ? 'border-amber-200 bg-amber-50/70'
                      : 'border-emerald-200 bg-emerald-50/70'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className={`h-6 w-6 shrink-0 mt-0.5 ${
                        confirmedOrder.payment_status === 'refunded'
                          ? 'text-[#525866]'
                          : confirmedOrder.payment_status === 'partially_refunded'
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    />
                    <div>
                      <p
                        className={`text-sm font-medium ${
                          confirmedOrder.payment_status === 'refunded'
                            ? 'text-[#141619]'
                            : confirmedOrder.payment_status === 'partially_refunded'
                            ? 'text-amber-950'
                            : 'text-emerald-900'
                        }`}
                      >
                        {confirmedOrder.payment_status === 'paid'
                          ? `Pagato online (${PROVIDER_LABELS[confirmedOrder.payment_provider as PaymentProvider] || confirmedOrder.payment_provider || 'online'}) · Ordine confermato`
                          : confirmedOrder.payment_status === 'partially_refunded'
                          ? `Rimborsato parzialmente (${formatEuro((confirmedOrder.refunded_amount_cents ?? 0) / 100)})`
                          : confirmedOrder.payment_status === 'refunded'
                          ? 'Ordine rimborsato integralmente'
                          : `Ordine registrato per il ritiro presso ${confirmedOrder.location_name || 'Point'}`}
                      </p>
                      <p className="mt-1 text-xs text-emerald-800">
                        {confirmedOrder.fulfillment_method === 'home_delivery'
                          ? `Spedizione a domicilio gestita dal Centro Logistico Garbagnate verso ${confirmedOrder.delivery_address}.`
                          : (
                            <>
                              Mostra questo codice al banco in{' '}
                              <strong>{confirmedOrder.location_address}</strong> quando passi a ritirare.
                            </>
                          )}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 rounded-lg bg-white border border-emerald-200 px-4 py-3 text-center">
                    <span className="block text-xs text-[#525866]">Codice Ordine</span>
                    <span className="font-mono text-2xl font-semibold tracking-wider text-[#141619] tabular-nums">
                      {confirmedOrder.order_code}
                    </span>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-[#E4E5E7] p-4 space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#525866]">
                    {confirmedOrder.fulfillment_method === 'home_delivery' ? 'Consegna da' : 'Sede ritiro'}
                  </span>
                  <span className="font-medium text-[#141619] text-right">
                    {confirmedOrder.fulfillment_method === 'home_delivery'
                      ? 'Hub Garbagnate Milanese'
                      : confirmedOrder.location_name}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#525866]">Indirizzo</span>
                  <span className="text-xs font-medium text-[#141619] text-right">
                    {confirmedOrder.fulfillment_method === 'home_delivery'
                      ? confirmedOrder.delivery_address
                      : confirmedOrder.location_address}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#525866]">Intestatario</span>
                  <span className="font-medium text-[#141619]">{confirmedOrder.customer_name}</span>
                </div>
                {confirmedOrder.channel === 'bottega_dropship' ? (
                  <div className="flex justify-between">
                    <span className="text-[#525866]">Lotto / Evasione</span>
                    <span className="font-medium text-[#141619] tabular-nums">
                      {confirmedOrder.batch_week
                        ? `Lotto ${confirmedOrder.batch_week} / Pronta consegna`
                        : 'Pronta consegna immediata'}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-[#525866]">Data ritiro</span>
                      <span className="font-medium text-[#141619] tabular-nums">
                        {confirmedOrder.pickup_date}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#525866]">Fascia oraria</span>
                      <span className="font-medium text-[#141619]">{confirmedOrder.pickup_slot}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between">
                  <span className="text-[#525866]">Stato pagamento</span>
                  <span className="font-medium text-[#141619]">
                    {confirmedOrder.payment_status === 'paid'
                      ? `Pagato online (${PROVIDER_LABELS[confirmedOrder.payment_provider as PaymentProvider] || confirmedOrder.payment_provider || 'online'})`
                      : confirmedOrder.payment_status === 'partially_refunded'
                      ? `Rimborso parziale (${formatEuro((confirmedOrder.refunded_amount_cents ?? 0) / 100)})`
                      : confirmedOrder.payment_status === 'refunded'
                      ? 'Rimborsato'
                      : confirmedOrder.payment_status === 'awaiting_payment' ||
                        confirmedOrder.payment_status === 'pending_phase2'
                      ? 'In attesa di pagamento online'
                      : 'Pagamento al ritiro al Point'}
                  </span>
                </div>
                <div className="border-t border-[#E4E5E7] pt-3 space-y-1.5">
                  {confirmedOrder.items?.map((item) => (
                    <div key={item.id} className="flex justify-between text-xs">
                      <span className="text-[#141619]">
                        <span className="font-mono font-medium tabular-nums">{item.quantity}×</span>{' '}
                        {item.item_name}
                        {item.variant_label ? ` (${item.variant_label})` : ''}
                        {confirmedOrder.channel === 'bottega_dropship' && (
                          <span className="text-[#525866]">
                            {' '}
                            · {item.fulfillment_type === 'local_stock' ? 'Pronta consegna' : `Lotto ${item.batch_week || ''}`}
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[#525866] tabular-nums">
                        {formatEuro(item.line_total)}
                      </span>
                    </div>
                  ))}
                  {confirmedOrder.channel === 'bottega_dropship' && (
                    <div className="flex justify-between text-xs text-[#525866]">
                      <span>Spedizione</span>
                      <span className="font-mono tabular-nums">
                        {(confirmedOrder.delivery_fee ?? 0) > 0
                          ? formatEuro(confirmedOrder.delivery_fee || 0)
                          : 'Gratis'}
                      </span>
                    </div>
                  )}
                </div>
                <div className="border-t border-[#E4E5E7] pt-3 flex justify-between font-semibold">
                  <span>
                    {confirmedOrder.payment_status === 'paid'
                      ? 'Totale pagato online'
                      : confirmedOrder.payment_status === 'partially_refunded'
                      ? 'Totale ordine (rimborso parziale)'
                      : confirmedOrder.payment_status === 'refunded'
                      ? 'Totale rimborsato'
                      : confirmedOrder.payment_status === 'awaiting_payment' ||
                        confirmedOrder.payment_status === 'pending_phase2'
                      ? 'Totale da pagare online'
                      : 'Totale al ritiro'}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatEuro(confirmedOrder.total_amount)}
                  </span>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {errorMsg}
                </div>
              )}

              <button
                type="button"
                onClick={resetAndClose}
                className="w-full rounded-lg bg-[#141619] px-4 py-3 text-sm font-medium text-white hover:bg-[#272A30] transition-colors"
              >
                Torna al catalogo
              </button>
            </div>
          ) : activeChannel === 'bottega' ? (
            bottegaCart.length === 0 ? (
              <div className="py-14 text-center space-y-4">
                <Package className="mx-auto h-10 w-10 text-[#9CA3AF]" />
                <p className="text-sm font-medium text-[#141619]">Il carrello Bottega Tipica è vuoto</p>
                <p className="text-xs text-[#525866] max-w-xs mx-auto">
                  Esplora oli EVO, taralli, vini e specialità artigianali con ritiro gratuito ai Point o spedizione da Garbagnate (gratis da {formatEuro(freeThreshold)}).
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateBottega();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D]"
                >
                  Vai alla Bottega Tipica
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitBottegaOrder} className="space-y-6">
                {/* Fulfillment Method Selector */}
                <div className="space-y-2.5">
                  <label className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#991B1B]" />
                    Modalità di Ritiro o Consegna
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      {
                        id: 'pickup_cesate' as const,
                        loc: 'cesate' as LocationId,
                        title: 'Ritiro a Cesate',
                        sub: allowedBottegaPickupLocs.includes('cesate') ? 'B-CS · Gratis' : 'Non attivo',
                      },
                      {
                        id: 'pickup_garbagnate' as const,
                        loc: 'garbagnate' as LocationId,
                        title: 'Ritiro a Garbagnate',
                        sub: allowedBottegaPickupLocs.includes('garbagnate') ? 'B-GB · Gratis' : 'Non attivo',
                      },
                      {
                        id: 'pickup_arese' as const,
                        loc: 'arese' as LocationId,
                        title: 'Ritiro ad Arese',
                        sub: allowedBottegaPickupLocs.includes('arese') ? 'B-AR · Gratis' : 'Non attivo',
                      },
                      {
                        id: 'home_delivery' as const,
                        loc: null,
                        title: 'Consegna a Casa',
                        sub:
                          bottegaSubtotal >= freeThreshold
                            ? 'B-DOM · Gratis'
                            : `B-DOM · +${formatEuro(configuredFee)}`,
                      },
                    ].map((opt) => {
                      const active = bottegaFulfillment === opt.id;
                      const disabled = opt.loc !== null && !allowedBottegaPickupLocs.includes(opt.loc);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => setBottegaFulfillment(opt.id)}
                          className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                            disabled
                              ? 'border-[#E4E5E7] bg-[#F7F7F5] text-[#9CA3AF] opacity-60 cursor-not-allowed'
                              : active
                              ? 'border-[#991B1B] bg-[#991B1B]/5 text-[#141619]'
                              : 'border-[#E4E5E7] bg-white text-[#525866] hover:border-[#9CA3AF]'
                          }`}
                        >
                          <span className="block text-xs font-semibold">{opt.title}</span>
                          <span className="block text-[11px]">{opt.sub}</span>
                        </button>
                      );
                    })}
                  </div>

                  {bottegaFulfillment === 'home_delivery' && (
                    <div className="space-y-2 pt-1">
                      <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#141619]">
                        <Home className="h-3.5 w-3.5 text-[#991B1B]" />
                        Indirizzo di Consegna (spedito da Hub Garbagnate) <span className="text-[#991B1B]">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Es. Via Roma 14, 20024 Garbagnate Milanese"
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                      />
                      <p className="text-xs text-[#525866]">
                        {missingForFreeShipping > 0
                          ? `Consegna a domicilio ${formatEuro(configuredFee)} · Aggiungi ${formatEuro(
                              missingForFreeShipping
                            )} per la consegna gratuita (da ${formatEuro(freeThreshold)} inclusi).`
                          : `Soglia ${formatEuro(freeThreshold)} raggiunta: consegna a domicilio gratuita!`}
                      </p>
                    </div>
                  )}
                </div>

                {/* Bottega Items with Smart Split Info */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#525866]">Articoli Bottega Tipica</h3>
                    <button
                      type="button"
                      onClick={onClearBottegaCart}
                      className="inline-flex items-center gap-1 text-xs text-[#525866] hover:text-[#991B1B]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Svuota
                    </button>
                  </div>
                  <div className="divide-y divide-[#E4E5E7] rounded-xl border border-[#E4E5E7]">
                    {bottegaCart.map((entry) => {
                      const localAvail = entry.stockByWarehouse[bottegaTargetHub] ?? 0;
                      const readyQty = Math.min(entry.quantity, localAvail);
                      const batchQty = entry.quantity - readyQty;
                      return (
                        <div key={entry.key} className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-[#141619]">
                              {entry.item.name}
                              {entry.variantTitle ? ` · ${entry.variantTitle}` : ''}
                            </p>
                            <p className="text-xs text-[#525866] tabular-nums">
                              {formatEuro(entry.unitPrice)} cad.
                            </p>
                            <p className="text-[11px] font-medium mt-0.5">
                              {readyQty > 0 && batchQty === 0 ? (
                                <span className="text-emerald-700">
                                  Pronta consegna ({localAvail} disp. in sede)
                                </span>
                              ) : readyQty > 0 && batchQty > 0 ? (
                                <span className="text-[#525866]">
                                  <strong className="text-emerald-700">{readyQty} pronta consegna</strong> ·{' '}
                                  {batchQty} lotto {bottegaSettings?.next_batch_week || ''}
                                </span>
                              ) : (
                                <span className="text-amber-700">
                                  Pre-ordine lotto {bottegaSettings?.next_batch_week || ''} ({bottegaSettings?.cutoff_label || 'Lunedì 13:00'})
                                </span>
                              )}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => onUpdateBottegaQty(entry.key, -1)}
                              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] text-[#141619] hover:bg-[#F7F7F5]"
                              aria-label={`Riduci ${entry.item.name}`}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="w-6 text-center font-mono text-sm font-medium tabular-nums">
                              {entry.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={!entry.supplierAvailable && entry.quantity >= localAvail}
                              onClick={() => onUpdateBottegaQty(entry.key, 1)}
                              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] text-[#141619] hover:bg-[#F7F7F5] disabled:opacity-40"
                              aria-label={`Aumenta ${entry.item.name}`}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {hasMixedSplit && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950">
                      <strong>Ritiro / invio separato immediato (Opzione B):</strong> puoi ritirare subito i prodotti già presenti in sede e completare il resto all&apos;arrivo del lotto del lunedì.
                    </div>
                  )}
                </div>

                {/* Guest vs Account & Customer Fields (reused cleanly) */}
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                    <button
                      type="button"
                      onClick={() => setCheckoutMode('guest')}
                      className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        checkoutMode === 'guest'
                          ? 'bg-white text-[#141619] shadow-sm'
                          : 'text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      Ordine Rapido (Guest)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCheckoutMode('account')}
                      className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        checkoutMode === 'account'
                          ? 'bg-white text-[#141619] shadow-sm'
                          : 'text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      Account Cliente
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#141619]">
                      Nome e Cognome <span className="text-[#991B1B]">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Es. Marco Rossi"
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Telefono
                      </label>
                      <input
                        type="tel"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="Telefono (consigliato per avviso)"
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Email <span className="text-[#991B1B]">*</span>
                      </label>
                      <input
                        type="email"
                        required
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="Email obbligatoria (ricevuta e Stripe)"
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  {checkoutMode === 'account' && !loggedCustomer && (
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password per creare l'account (min 4 caratteri)"
                      className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                    />
                  )}
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Note consegna o preferenze orario (facoltativo)"
                    className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                  />
                </div>

                {/* Always Online Pre-Payment */}
                <div className="space-y-2.5">
                  <label className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-[#991B1B]" />
                    Pagamento Online Anticipato Obbligatorio
                  </label>
                  <p className="text-xs text-[#525866]">
                    Per gli articoli della Bottega Tipica il pagamento viene completato online prima della conferma (non disponibile al ritiro).
                  </p>
                  {bottegaProviders.length > 0 ? (
                    <div className="space-y-1.5 rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-3">
                      {bottegaProviders.map((p) => (
                        <label
                          key={p}
                          className="flex items-center gap-2.5 rounded-md border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619] cursor-pointer"
                        >
                          <input
                            type="radio"
                            name="bottega_payment_provider"
                            checked={bottegaProvider === p}
                            onChange={() => setBottegaProvider(p)}
                            className="h-3.5 w-3.5 text-[#991B1B]"
                          />
                          <span className="font-medium">{PROVIDER_LABELS[p]}</span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Nessun gateway configurato: l&apos;ordine verrà registrato in attesa di pagamento online.
                    </p>
                  )}
                </div>

                {errorMsg && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {errorMsg}
                  </div>
                )}

                <div className="border-t border-[#E4E5E7] pt-4 space-y-2">
                  <div className="flex justify-between text-xs text-[#525866]">
                    <span>Subtotale articoli</span>
                    <span className="font-mono tabular-nums">{formatEuro(bottegaSubtotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-[#525866]">
                    <span>
                      {bottegaFulfillment === 'home_delivery'
                        ? 'Spedizione da Hub Garbagnate'
                        : 'Ritiro al Point'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {bottegaDeliveryFee > 0 ? formatEuro(bottegaDeliveryFee) : 'Gratis'}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-[#141619] pt-1">
                    <span>Totale Bottega Tipica</span>
                    <span className="font-mono text-lg tabular-nums">{formatEuro(bottegaTotal)}</span>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting || redirectingGateway}
                    className="mt-2 w-full rounded-lg bg-[#991B1B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50 transition-colors"
                  >
                    {redirectingGateway
                      ? 'Reindirizzamento al gateway...'
                      : submitting
                      ? 'Registrazione ordine...'
                      : 'Conferma e Paga Online'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateForno();
                    }}
                    className="w-full pt-1 text-center text-xs font-medium text-[#525866] hover:text-[#141619] underline underline-offset-4"
                  >
                    Vuoi aggiungere pane o pizza fresca? Vai al Menu Forno
                  </button>
                </div>
              </form>
            )
          ) : cart.length === 0 ? (
            <div className="py-14 text-center space-y-4">
              <ShoppingBag className="mx-auto h-10 w-10 text-[#9CA3AF]" />
              <p className="text-sm font-medium text-[#141619]">Il carrello Menu Forno è vuoto</p>
              <p className="text-xs text-[#525866] max-w-xs mx-auto">
                Scegli pane, pizze al tegamino o gastronomia dal menu per prenotare il tuo ritiro a Cesate, Garbagnate o Arese.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateBottega();
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#991B1B] underline underline-offset-4"
              >
                Oppure esplora la Bottega Tipica
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitOrder} className="space-y-6">
              {/* Location Picker (always accessible so user can switch or pick location) */}
              <div className="space-y-2.5">
                <label className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#991B1B]" />
                  Punto Vendita di Ritiro
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {locations.map((loc) => {
                    const active = selectedLocationId === loc.id;
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => onSelectLocation(loc.id)}
                        className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'border-[#991B1B] bg-[#991B1B]/5 text-[#141619]'
                            : 'border-[#E4E5E7] bg-white text-[#525866] hover:border-[#9CA3AF]'
                        }`}
                      >
                        <span className="block text-xs font-semibold text-[#141619]">
                          {loc.short_name}
                        </span>
                        <span className="block text-[11px] truncate">{loc.order_prefix}-XXXX</span>
                      </button>
                    );
                  })}
                </div>
                {activeLocation ? (
                  <p className="text-xs text-[#525866]">
                    Ritiro in <strong>{activeLocation.address}</strong> · Tel. {activeLocation.phone}
                  </p>
                ) : (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Seleziona una sede qui sopra per verificare disponibilità e fasce di ritiro.
                  </p>
                )}
              </div>

              {/* Items */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#525866]">Prodotti selezionati</h3>
                  <button
                    type="button"
                    onClick={onClearCart}
                    className="inline-flex items-center gap-1 text-xs text-[#525866] hover:text-[#991B1B]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Svuota
                  </button>
                </div>
                <div className="divide-y divide-[#E4E5E7] rounded-xl border border-[#E4E5E7]">
                  {cart.map(({ item, quantity }) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[#141619]">{item.name}</p>
                        <p className="text-xs text-[#525866] tabular-nums">
                          {formatEuro(item.price)} cad.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.id, -1)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] text-[#141619] hover:bg-[#F7F7F5]"
                          aria-label={`Riduci ${item.name}`}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center font-mono text-sm font-medium tabular-nums">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateQty(item.id, 1)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] text-[#141619] hover:bg-[#F7F7F5]"
                          aria-label={`Aumenta ${item.name}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Pickup Date & Slot */}
              {selectedLocationId && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5" />
                      Giorno e fascia di ritiro ({activeLocation?.short_name})
                    </label>
                    {activeAvailability && (
                      <span className="text-xs text-[#525866] tabular-nums">
                        Cut-off {activeAvailability.cutoff_hour}:00
                      </span>
                    )}
                  </div>

                  {activeAvailability?.is_after_cutoff && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <Clock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Sono passate le {activeAvailability.cutoff_hour}:00: le prenotazioni per domani sono chiuse. Puoi prenotare a partire dal primo giorno aperto successivo.
                      </span>
                    </div>
                  )}

                  {availableDates.length === 0 ? (
                    <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                      Nessun giorno di apertura disponibile nelle prossime settimane per questa sede.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {availableDates.slice(0, 8).map((d) => {
                        const active = selectedDate === d.date;
                        return (
                          <button
                            type="button"
                            key={d.date}
                            onClick={() => handleDateChange(d.date)}
                            className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                              active
                                ? 'border-[#991B1B] bg-[#991B1B]/5 text-[#141619]'
                                : 'border-[#E4E5E7] bg-white text-[#141619] hover:border-[#9CA3AF]'
                            }`}
                          >
                            <span className="block text-xs font-semibold">{d.weekday_name}</span>
                            <span className="block text-xs text-[#525866] tabular-nums">
                              {d.formatted_date}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {currentDayObj && currentDayObj.pickup_slots.length > 0 && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#525866]">
                        Fascia oraria ritiro ({currentDayObj.hours_summary})
                      </label>
                      <select
                        value={selectedSlot}
                        onChange={(e) => setSelectedSlot(e.target.value)}
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                      >
                        {currentDayObj.pickup_slots.map((slot) => (
                          <option key={slot} value={slot}>
                            {slot}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* Guest vs Account Toggle */}
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1">
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('guest')}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      checkoutMode === 'guest'
                        ? 'bg-white text-[#141619] shadow-sm'
                        : 'text-[#525866] hover:text-[#141619]'
                    }`}
                  >
                    Ordine Rapido (Guest)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('account')}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      checkoutMode === 'account'
                        ? 'bg-white text-[#141619] shadow-sm'
                        : 'text-[#525866] hover:text-[#141619]'
                    }`}
                  >
                    Account Cliente
                  </button>
                </div>

                {checkoutMode === 'account' && !loggedCustomer && (
                  <div className="rounded-xl border border-[#E4E5E7] bg-[#F7F7F5] p-4 space-y-3">
                    <div className="flex items-center gap-3 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => setAccountTab('register')}
                        className={
                          accountTab === 'register'
                            ? 'text-[#991B1B] underline underline-offset-4'
                            : 'text-[#525866]'
                        }
                      >
                        Nuovo account
                      </button>
                      <span className="text-[#D1D5DB]">·</span>
                      <button
                        type="button"
                        onClick={() => setAccountTab('login')}
                        className={
                          accountTab === 'login'
                            ? 'text-[#991B1B] underline underline-offset-4'
                            : 'text-[#525866]'
                        }
                      >
                        Ho già un account
                      </button>
                    </div>

                    {accountTab === 'login' ? (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={loginIdentifier}
                          onChange={(e) => setLoginIdentifier(e.target.value)}
                          placeholder="Email o telefono registrato"
                          className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                        />
                        <input
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Password"
                          className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm"
                        />
                        <button
                          type="button"
                          onClick={handleAccountLogin}
                          disabled={submitting}
                          className="w-full rounded-lg bg-[#141619] px-3 py-2 text-xs font-medium text-white hover:bg-[#272A30]"
                        >
                          Accedi e compila i dati
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-[#525866]">
                        Creando un account potrai consultare lo storico ordini su tutte le sedi e ricevere offerte riservate Pizz&apos;Orto.
                      </p>
                    )}
                  </div>
                )}

                {loggedCustomer && checkoutMode === 'account' && (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
                    <UserCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                    <span>
                      Accesso attivo come <strong>{loggedCustomer.name}</strong>
                    </span>
                  </div>
                )}

                {(checkoutMode === 'guest' || loggedCustomer || accountTab === 'register') && (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#141619]">
                        Nome e Cognome <span className="text-[#991B1B]">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Es. Marco Rossi"
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#525866]">
                          Telefono (facoltativo)
                        </label>
                        <input
                          type="tel"
                          value={customerPhone}
                          onChange={(e) => setCustomerPhone(e.target.value)}
                          placeholder="Es. 333 1234567"
                          className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#525866]">
                          Email (facoltativa)
                        </label>
                        <input
                          type="email"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          placeholder="Es. marco@email.it"
                          className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                        />
                      </div>
                    </div>

                    <p className="text-xs text-[#525866] leading-relaxed">
                      Telefono ed email sono facoltativi: <strong>senza un recapito non riceverai la notifica automatica</strong> quando l&apos;ordine sarà pronto per il ritiro (potrai comunque ritirare con il codice ordine).
                    </p>

                    {checkoutMode === 'account' && !loggedCustomer && accountTab === 'register' && (
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#141619]">
                          Scegli una password <span className="text-[#991B1B]">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          minLength={4}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimo 4 caratteri"
                          className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2.5 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#525866]">
                        Note per il Point (facoltativo)
                      </label>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Es. Pane affettato, ritiro intorno alle 18..."
                        className="w-full rounded-lg border border-[#E4E5E7] bg-white px-3 py-2 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 pt-1 text-xs text-[#525866] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={marketingOptIn}
                        onChange={(e) => setMarketingOptIn(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#991B1B] focus:ring-[#991B1B]"
                      />
                      <span>
                        Desidero ricevere comunicazioni su nuovi pani speciali e promozioni Pizz&apos;Orto.
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {/* Payment Choice & Threshold Info */}
              <div className="space-y-3">
                <label className="text-xs font-semibold text-[#525866] flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-[#991B1B]" />
                  Modalità di Pagamento
                </label>

                {!isOverThreshold ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2">
                      <label
                        className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                          paymentChoice === 'pay_on_pickup'
                            ? 'border-[#991B1B] bg-[#991B1B]/5 text-[#141619]'
                            : 'border-[#E4E5E7] bg-white text-[#525866]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="payment_choice"
                          checked={paymentChoice === 'pay_on_pickup'}
                          onChange={() => setPaymentChoice('pay_on_pickup')}
                          className="mt-0.5 h-4 w-4 text-[#991B1B]"
                        />
                        <div>
                          <span className="block font-semibold text-[#141619]">
                            Paga al ritiro al Point (predefinito entro {formatEuro(paymentThresholdEur)})
                          </span>
                          <span className="block text-[11px] text-[#525866]">
                            Conferma immediata: paghi direttamente al banco quando ritiri.
                          </span>
                        </div>
                      </label>

                      <label
                        className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                          paymentChoice === 'pay_online'
                            ? 'border-[#991B1B] bg-[#991B1B]/5 text-[#141619]'
                            : 'border-[#E4E5E7] bg-white text-[#525866]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="payment_choice"
                          checked={paymentChoice === 'pay_online'}
                          onChange={() => setPaymentChoice('pay_online')}
                          className="mt-0.5 h-4 w-4 text-[#991B1B]"
                        />
                        <div>
                          <span className="block font-semibold text-[#141619]">
                            Paga subito online (facoltativo)
                          </span>
                          <span className="block text-[11px] text-[#525866]">
                            Salda in anticipo con Stripe, Revolut o Satispay e ritira senza attesa in cassa.
                          </span>
                        </div>
                      </label>
                    </div>

                    {paymentChoice === 'pay_online' && (
                      activeProviders.length > 0 ? (
                        <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-3 space-y-2">
                          <span className="block text-[11px] font-semibold text-[#525866]">
                            Scegli il gateway online
                          </span>
                          <div className="space-y-1.5">
                            {activeProviders.map((p) => (
                              <label
                                key={p}
                                className="flex items-center gap-2.5 rounded-md border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619] cursor-pointer"
                              >
                                <input
                                  type="radio"
                                  name="payment_provider"
                                  checked={selectedProvider === p}
                                  onChange={() => setSelectedProvider(p)}
                                  className="h-3.5 w-3.5 text-[#991B1B]"
                                />
                                <span className="font-medium">{PROVIDER_LABELS[p]}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          Nessun gateway online attivo in questo ambiente: puoi pagare comodamente al ritiro.
                        </p>
                      )
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Ordine superiore a <strong>{formatEuro(paymentThresholdEur)}</strong>: è richiesto il pagamento online anticipato prima dell&apos;ingresso in produzione al laboratorio.
                      </span>
                    </div>

                    {activeProviders.length > 0 ? (
                      <div className="rounded-lg border border-[#E4E5E7] bg-[#F7F7F5] p-3 space-y-2">
                        <span className="block text-[11px] font-semibold text-[#525866]">
                          Seleziona metodo di pagamento online
                        </span>
                        <div className="space-y-1.5">
                          {activeProviders.map((p) => (
                            <label
                              key={p}
                              className="flex items-center gap-2.5 rounded-md border border-[#E4E5E7] bg-white px-3 py-2 text-xs text-[#141619] cursor-pointer"
                            >
                              <input
                                type="radio"
                                name="payment_provider"
                                checked={selectedProvider === p}
                                onChange={() => setSelectedProvider(p)}
                                className="h-3.5 w-3.5 text-[#991B1B]"
                              />
                              <span className="font-medium">{PROVIDER_LABELS[p]}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        Nessun gateway online configurato al momento: l&apos;ordine verrà salvato in attesa di pagamento online fino all&apos;attivazione del gateway.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {errorMsg}
                </div>
              )}

              {/* Footer total + Submit */}
              <div className="border-t border-[#E4E5E7] pt-4 space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#525866]">
                    {effectivePayOnline
                      ? 'Totale da pagare online'
                      : 'Totale stimato (pagamento al ritiro)'}
                  </span>
                  <span className="font-mono text-lg font-semibold text-[#141619] tabular-nums">
                    {formatEuro(subtotal)}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    redirectingGateway ||
                    !selectedLocationId ||
                    availableDates.length === 0
                  }
                  className="w-full rounded-lg bg-[#991B1B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#7F1D1D] disabled:opacity-50 transition-colors"
                >
                  {redirectingGateway
                    ? 'Reindirizzamento al gateway...'
                    : submitting
                    ? 'Registrazione ordine...'
                    : effectivePayOnline && activeProviders.length > 0
                    ? 'Conferma e Paga Online'
                    : 'Conferma Prenotazione'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateBottega();
                  }}
                  className="w-full pt-1 text-center text-xs font-medium text-[#525866] hover:text-[#141619] underline underline-offset-4"
                >
                  Completa l&apos;ordine con la Bottega Tipica →
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
