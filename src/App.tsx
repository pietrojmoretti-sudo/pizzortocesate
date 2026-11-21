import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  AvailabilityResponse,
  CalendarOverrideRow,
  CustomerRow,
  LocationId,
  LocationRow,
  MenuItem,
  OrderRow,
  PaymentProvider,
  PublicSettings,
  StoreHoursRow,
} from '../shared/types';
import { AdminPanel } from './components/AdminPanel';
import { CartDrawer, type BottegaCartEntry, type CartEntry } from './components/CartDrawer';
import { OrdersLookupView } from './components/OrdersLookupView';
import { api, formatEuro } from './lib/api';

type ActiveView = 'storefront' | 'bottega' | 'orders' | 'admin';
type SourceFilter = 'all' | 'pane' | 'gastro' | 'pizze';

const HERO_IMG = '/src/assets/images/hero_forno_cesate_1794832624195.jpg';
const BOTTEGA_HERO_IMG = '/src/assets/images/bottega_tipica_hero_1795176267179.jpg';
const BREAD_IMG = '/src/assets/images/category_pane_speciale_1794832624097.jpg';
const PIZZA_IMG = '/src/assets/images/category_pizze_tegamino_1794832624973.jpg';
const GASTRO_IMG = '/src/assets/images/category_gastronomia_fritti_1794832624296.jpg';
const PANUOZZI_IMG = '/src/assets/images/category_panuozzi_panzerotti_1794834491739.jpg';
const SECONDI_IMG = '/src/assets/images/category_secondi_pollo_1794834491858.jpg';
const PASTICCERIA_IMG = '/src/assets/images/category_pasticceria_napoletana_1794834492052.jpg';
const BIBITE_IMG = '/src/assets/images/category_bibite_birre_1794834492613.jpg';

const WEEKDAY_NAMES = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];

function parseRouteState(): { view: ActiveView; locationId: LocationId | null } {
  if (typeof window === 'undefined') {
    return { view: 'storefront', locationId: null };
  }
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const queryPoint = params.get('point');

  if (path === '/admin') return { view: 'admin', locationId: null };
  if (path === '/ordini') return { view: 'orders', locationId: null };
  if (path === '/bottega') {
    const loc =
      queryPoint === 'cesate' || queryPoint === 'garbagnate' || queryPoint === 'arese'
        ? queryPoint
        : null;
    return { view: 'bottega', locationId: loc };
  }
  if (path === '/cesate' || queryPoint === 'cesate') {
    return { view: 'storefront', locationId: 'cesate' };
  }
  if (path === '/garbagnate' || queryPoint === 'garbagnate') {
    return { view: 'storefront', locationId: 'garbagnate' };
  }
  if (path === '/arese' || queryPoint === 'arese') {
    return { view: 'storefront', locationId: 'arese' };
  }
  return { view: 'storefront', locationId: null };
}

function getProductImage(item: MenuItem): string {
  if (item.image_url) return item.image_url;
  const cat = item.category.toLowerCase();
  if (cat.includes('pane')) return BREAD_IMG;
  if (cat.includes('panuozz') || cat.includes('panzerott')) return PANUOZZI_IMG;
  if (cat.includes('pizz') || cat.includes('tegamino') || cat.includes('special guest')) return PIZZA_IMG;
  if (cat.includes('second')) return SECONDI_IMG;
  if (cat.includes('pasticcer') || cat.includes('dolc')) return PASTICCERIA_IMG;
  if (cat.includes('bibit') || cat.includes('bevand')) return BIBITE_IMG;
  return GASTRO_IMG;
}

function isItemVisibleInLocation(item: MenuItem, locId: LocationId | null): boolean {
  if (!locId) return true;
  if (item.owner_location_id && item.owner_location_id !== locId) return false;
  if (item.enabled_locations && !item.enabled_locations.includes(locId)) return false;
  return true;
}

function isItemOrderableAt(item: MenuItem, locId: LocationId | null): boolean {
  if (item.is_active !== 1) return false;
  if (!locId) {
    return (item.enabled_locations?.length ?? 1) > 0;
  }
  if (item.owner_location_id && item.owner_location_id !== locId) return false;
  if (item.enabled_locations) return item.enabled_locations.includes(locId);
  const cfg = item.location_configs?.[locId];
  return cfg ? cfg.is_enabled : true;
}

function getEffectivePriceForLocation(item: MenuItem, _locId: LocationId | null): number {
  return item.price;
}

function matchesSourceFilter(item: MenuItem, filter: SourceFilter): boolean {
  if (filter === 'all') return true;
  const cat = item.category.toLowerCase();
  const isBread = cat.includes('pane');
  const isPizza =
    cat.includes('pizz') || cat.includes('tegamino') || cat.includes('special guest');
  if (filter === 'pane') return isBread;
  if (filter === 'pizze') return isPizza;
  return !isBread && !isPizza;
}

function ResilientImage({
  src,
  alt,
  className,
  fallbackLabel,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#EBECE8] to-[#DFDDD6] text-[#525866] p-6 text-center ${className || ''}`}
      >
        <UtensilsCrossed className="h-8 w-8 mb-2 opacity-60" />
        <span className="font-display text-sm font-medium">{fallbackLabel}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export default function App() {
  const initialRoute = useMemo(() => parseRouteState(), []);
  const [view, setView] = useState<ActiveView>(initialRoute.view);
  const [selectedLocationId, setSelectedLocationId] = useState<LocationId | null>(
    initialRoute.locationId
  );
  const [hoursTabLocationId, setHoursTabLocationId] = useState<LocationId>(
    initialRoute.locationId ?? 'cesate'
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [availabilityByLocation, setAvailabilityByLocation] = useState<
    Record<LocationId, AvailabilityResponse> | null
  >(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [bottegaMenu, setBottegaMenu] = useState<MenuItem[]>([]);
  const [hoursByLocation, setHoursByLocation] = useState<Record<LocationId, StoreHoursRow[]> | null>(
    null
  );
  const [overridesByLocation, setOverridesByLocation] = useState<
    Record<LocationId, CalendarOverrideRow[]> | null
  >(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [showInactive, setShowInactive] = useState(false);

  // Bottega storefront state (isolated from Forno)
  const [bottegaSearch, setBottegaSearch] = useState('');
  const [bottegaCategory, setBottegaCategory] = useState<string>('all');
  const [bottegaHubPreview, setBottegaHubPreview] = useState<LocationId | 'all'>(
    initialRoute.locationId ?? 'all'
  );
  const [selectedVariantByItem, setSelectedVariantByItem] = useState<Record<string, string>>({});

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [bottegaCart, setBottegaCart] = useState<BottegaCartEntry[]>(() => {
    try {
      const saved = localStorage.getItem('pizzorto_bottega_cart');
      return saved ? (JSON.parse(saved) as BottegaCartEntry[]) : [];
    } catch {
      return [];
    }
  });
  const [cartChannel, setCartChannel] = useState<'forno' | 'bottega'>(
    initialRoute.view === 'bottega' ? 'bottega' : 'forno'
  );
  const [cartOpen, setCartOpen] = useState(false);
  const [cartAdjustmentNotice, setCartAdjustmentNotice] = useState<string | null>(null);

  const [initialLookupCode, setInitialLookupCode] = useState<string | null>(null);
  const [initialLookupToken, setInitialLookupToken] = useState<string | null>(null);
  const [verifiedReceiptOrder, setVerifiedReceiptOrder] = useState<OrderRow | null>(null);
  const [paymentBanner, setPaymentBanner] = useState<{
    type: 'success' | 'cancel' | 'error';
    code?: string;
    message: string;
  } | null>(null);
  const [demoModal, setDemoModal] = useState<{
    orderCode: string;
    sessionId: string;
    orderToken?: string;
    busy: boolean;
    error: string | null;
  } | null>(null);

  const [loggedCustomer, setLoggedCustomer] = useState<CustomerRow | null>(null);
  const [customerOrders, setCustomerOrders] = useState<OrderRow[]>([]);
  const [recentLocalOrders, setRecentLocalOrders] = useState<OrderRow[]>(() => {
    try {
      const saved = localStorage.getItem('pizzorto_recent_orders');
      return saved ? (JSON.parse(saved) as OrderRow[]) : [];
    } catch {
      return [];
    }
  });

  const upsertLocalOrder = useCallback((updated: OrderRow) => {
    setRecentLocalOrders((prev) => {
      const exists = prev.some((o) => o.id === updated.id || o.order_code === updated.order_code);
      const next = (
        exists
          ? prev.map((o) =>
              o.id === updated.id || o.order_code === updated.order_code ? updated : o
            )
          : [updated, ...prev]
      ).slice(0, 8);
      try {
        localStorage.setItem('pizzorto_recent_orders', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
    setCustomerOrders((prev) =>
      prev.some((o) => o.id === updated.id || o.order_code === updated.order_code)
        ? prev.map((o) =>
            o.id === updated.id || o.order_code === updated.order_code ? updated : o
          )
        : prev
    );
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      setLoadError(null);
      const data = await api.bootstrap(null);
      setSettings(data.settings);
      setLocations(data.locations);
      setAvailabilityByLocation(data.availability_by_location);
      setMenu(data.menu);
      setBottegaMenu(data.bottega_menu || []);
      setHoursByLocation(data.hours_by_location);
      setOverridesByLocation(data.overrides_by_location);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossibile caricare il menu');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('pizzorto_bottega_cart', JSON.stringify(bottegaCart));
    } catch {
      // ignore storage quota
    }
  }, [bottegaCart]);

  useEffect(() => {
    loadBootstrap();
    api
      .getCustomerSession()
      .then((res) => {
        if (res.authenticated && res.customer) {
          setLoggedCustomer(res.customer);
          setCustomerOrders(res.orders || []);
        }
      })
      .catch(() => {});
  }, [loadBootstrap]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paymentParam = params.get('payment');
    const codeParam = params.get('code');
    const providerParam = params.get('provider') as PaymentProvider | null;
    const sessionParam = params.get('session_id');
    const tokenParam = params.get('token');

    if (codeParam && !paymentParam) {
      setInitialLookupCode(codeParam);
      if (tokenParam) setInitialLookupToken(tokenParam);
    }

    if (!paymentParam || !codeParam) return;

    const cleanParams = () => {
      const nextParams = new URLSearchParams(window.location.search);
      nextParams.delete('payment');
      nextParams.delete('provider');
      nextParams.delete('session_id');
      nextParams.delete('token');
      const qs = nextParams.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
    };

    if (paymentParam === 'demo_checkout' && sessionParam) {
      setDemoModal({
        orderCode: codeParam,
        sessionId: sessionParam,
        orderToken: tokenParam || undefined,
        busy: false,
        error: null,
      });
      cleanParams();
      return;
    }

    if (paymentParam === 'cancel') {
      setInitialLookupCode(codeParam);
      if (tokenParam) setInitialLookupToken(tokenParam);
      setPaymentBanner({
        type: 'cancel',
        code: codeParam,
        message: `Pagamento annullato per l'ordine ${codeParam}. L'ordine resta salvato in attesa: puoi riprovare online o (se entro soglia) passare al pagamento al ritiro.`,
      });
      cleanParams();
      return;
    }

    if (paymentParam === 'success') {
      api
        .verifyPayment({
          order_code: codeParam,
          provider: providerParam || undefined,
          session_id: sessionParam || undefined,
          order_token: tokenParam || undefined,
        })
        .then((res) => {
          upsertLocalOrder(res.order);
          if (res.verified || res.order.payment_status === 'paid') {
            setVerifiedReceiptOrder(res.order);
            setCartOpen(true);
            setPaymentBanner({
              type: 'success',
              code: res.order.order_code,
              message: `Pagamento online confermato per l'ordine ${res.order.order_code}! La prenotazione è ammessa in produzione.`,
            });
          } else {
            setInitialLookupCode(codeParam);
            if (tokenParam) setInitialLookupToken(tokenParam);
            setPaymentBanner({
              type: 'cancel',
              code: codeParam,
              message: `Pagamento ancora in verifica per ${codeParam} (${res.status}). Puoi controllare lo stato in "I Miei Ordini".`,
            });
          }
        })
        .catch((err) => {
          setPaymentBanner({
            type: 'error',
            code: codeParam,
            message: err instanceof Error ? err.message : 'Impossibile verificare il pagamento online.',
          });
        })
        .finally(() => {
          cleanParams();
        });
    }
  }, [upsertLocalOrder]);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseRouteState();
      setView(parsed.view);
      setSelectedLocationId(parsed.locationId);
      if (parsed.locationId) setHoursTabLocationId(parsed.locationId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const locationMap = useMemo(() => {
    const map = new Map<LocationId, LocationRow>();
    for (const l of locations) map.set(l.id, l);
    return map;
  }, [locations]);

  const navigateTo = useCallback((nextView: ActiveView, nextLoc: LocationId | null) => {
    setView(nextView);
    if (nextView === 'storefront') {
      setSelectedLocationId(nextLoc);
      if (nextLoc) setHoursTabLocationId(nextLoc);
    }
    if (nextView === 'bottega') {
      setCartChannel('bottega');
      if (nextLoc) setBottegaHubPreview(nextLoc);
    } else if (nextView === 'storefront') {
      setCartChannel('forno');
    }
    if (typeof window !== 'undefined') {
      const targetUrl =
        nextView === 'admin'
          ? '/admin'
          : nextView === 'orders'
          ? '/ordini'
          : nextView === 'bottega'
          ? '/bottega'
          : nextLoc
          ? `/${nextLoc}`
          : '/';
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({}, '', targetUrl);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleSelectLocation = useCallback(
    (nextLocId: LocationId | null) => {
      setSelectedLocationId(nextLocId);
      if (nextLocId) setHoursTabLocationId(nextLocId);
      setCategoryFilter('all');

      if (typeof window !== 'undefined') {
        const targetUrl = nextLocId ? `/${nextLocId}` : '/';
        if (window.location.pathname !== targetUrl) {
          window.history.pushState({}, '', targetUrl);
        }
      }

      if (cart.length > 0 && nextLocId !== null) {
        const menuMap = new Map(menu.map((m) => [m.id, m]));
        const locName = locationMap.get(nextLocId)?.short_name || nextLocId;
        const removedNames: string[] = [];
        let priceUpdatedCount = 0;
        const keptEntries: CartEntry[] = [];

        for (const entry of cart) {
          const latestItem = menuMap.get(entry.item.id) || entry.item;
          if (!isItemOrderableAt(latestItem, nextLocId)) {
            removedNames.push(latestItem.name);
            continue;
          }
          const nextPrice = getEffectivePriceForLocation(latestItem, nextLocId);
          if (Math.abs(nextPrice - entry.item.price) > 0.001) {
            priceUpdatedCount += 1;
          }
          keptEntries.push({
            item: { ...latestItem, price: nextPrice },
            quantity: entry.quantity,
          });
        }

        setCart(keptEntries);
        if (removedNames.length > 0) {
          setCartAdjustmentNotice(
            `Sede cambiata in ${locName}: rimossi ${removedNames.length} articoli non ordinabili in questa sede (${removedNames.join(
              ', '
            )}).`
          );
        } else if (priceUpdatedCount > 0) {
          setCartAdjustmentNotice(
            `Sede cambiata in ${locName}: prezzi del carrello aggiornati al listino unico.`
          );
        } else {
          setCartAdjustmentNotice(null);
        }
      } else {
        setCartAdjustmentNotice(null);
      }
    },
    [cart, menu, locationMap]
  );

  const cartQtyById = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cart) map.set(c.item.id, c.quantity);
    return map;
  }, [cart]);

  const bottegaQtyByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of bottegaCart) map.set(c.key, c.quantity);
    return map;
  }, [bottegaCart]);

  const totalFornoCount = useMemo(() => cart.reduce((acc, c) => acc + c.quantity, 0), [cart]);
  const totalBottegaCount = useMemo(
    () => bottegaCart.reduce((acc, c) => acc + c.quantity, 0),
    [bottegaCart]
  );
  const totalCartCount = totalFornoCount + totalBottegaCount;
  const totalFornoAmount = useMemo(
    () => cart.reduce((acc, c) => acc + c.item.price * c.quantity, 0),
    [cart]
  );
  const totalBottegaAmount = useMemo(
    () => bottegaCart.reduce((acc, c) => acc + c.unitPrice * c.quantity, 0),
    [bottegaCart]
  );
  const totalCartAmount = totalFornoAmount + totalBottegaAmount;

  const updateCartQty = (itemId: string, delta: number) => {
    const itemObj = menu.find((m) => m.id === itemId);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.item.id === itemId);
      if (idx === -1) {
        if (delta > 0 && itemObj && isItemOrderableAt(itemObj, selectedLocationId)) {
          const effectivePrice = getEffectivePriceForLocation(itemObj, selectedLocationId);
          return [...prev, { item: { ...itemObj, price: effectivePrice }, quantity: delta }];
        }
        return prev;
      }
      const nextQty = prev[idx].quantity + delta;
      if (nextQty <= 0) {
        return prev.filter((c) => c.item.id !== itemId);
      }
      return prev.map((c, i) => (i === idx ? { ...c, quantity: nextQty } : c));
    });
  };

  const updateBottegaCartByKey = (entryKey: string, delta: number) => {
    setBottegaCart((prev) => {
      const idx = prev.findIndex((c) => c.key === entryKey);
      if (idx === -1) return prev;
      const entry = prev[idx];
      const nextQty = entry.quantity + delta;
      if (nextQty <= 0) return prev.filter((c) => c.key !== entryKey);
      if (!entry.supplierAvailable) {
        const totalLocal =
          (entry.stockByWarehouse.cesate || 0) +
          (entry.stockByWarehouse.garbagnate || 0) +
          (entry.stockByWarehouse.arese || 0);
        if (nextQty > totalLocal) return prev;
      }
      return prev.map((c, i) => (i === idx ? { ...c, quantity: nextQty } : c));
    });
  };

  const addBottegaItem = (
    item: MenuItem,
    variantId: string | null,
    variantTitle: string | null,
    unitPrice: number,
    stockByWarehouse: Record<LocationId, number>,
    supplierAvailable: boolean
  ) => {
    const key = `${item.id}::${variantId || ''}`;
    setBottegaCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key);
      if (idx === -1) {
        return [
          ...prev,
          {
            key,
            item,
            variantId,
            variantTitle,
            unitPrice,
            stockByWarehouse,
            supplierAvailable,
            quantity: 1,
          },
        ];
      }
      return prev.map((c, i) => (i === idx ? { ...c, quantity: c.quantity + 1 } : c));
    });
  };

  const handleOrderCreated = (order: OrderRow) => {
    setRecentLocalOrders((prev) => {
      const next = [order, ...prev].slice(0, 8);
      try {
        localStorage.setItem('pizzorto_recent_orders', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
    if (loggedCustomer) {
      setCustomerOrders((prev) => [order, ...prev]);
    }
  };

  const handleReorderItems = (
    locId: LocationId,
    items: Array<{ menu_item_id: string; variant_id?: string | null; quantity: number }>,
    channel?: OrderRow['channel']
  ) => {
    if (channel === 'bottega_dropship') {
      const bottegaMap = new Map(bottegaMenu.map((m) => [m.id, m]));
      const nextBottega: BottegaCartEntry[] = [];
      for (const entry of items) {
        const product = bottegaMap.get(entry.menu_item_id);
        if (!product) continue;
        const vr = entry.variant_id
          ? product.variants?.find((v) => v.external_variant_id === entry.variant_id)
          : undefined;
        const supAvail =
          (vr?.availability || product.supplier_availability || 'in_stock') === 'in_stock';
        const stock = vr?.stock_by_warehouse ||
          product.stock_by_warehouse || { cesate: 0, garbagnate: 0, arese: 0 };
        nextBottega.push({
          key: `${product.id}::${entry.variant_id || ''}`,
          item: product,
          variantId: entry.variant_id || null,
          variantTitle: vr?.title || null,
          unitPrice: vr?.price ?? product.price,
          stockByWarehouse: stock,
          supplierAvailable: supAvail,
          quantity: entry.quantity,
        });
      }
      navigateTo('bottega', locId);
      if (nextBottega.length > 0) {
        setBottegaCart(nextBottega);
        setCartChannel('bottega');
        setCartOpen(true);
      }
      return;
    }

    const menuMap = new Map(menu.map((m) => [m.id, m]));
    const nextCart: CartEntry[] = [];
    const skipped: string[] = [];
    for (const entry of items) {
      const product = menuMap.get(entry.menu_item_id);
      if (product && isItemOrderableAt(product, locId)) {
        nextCart.push({
          item: { ...product, price: getEffectivePriceForLocation(product, locId) },
          quantity: entry.quantity,
        });
      } else if (product) {
        skipped.push(product.name);
      }
    }
    navigateTo('storefront', locId);
    if (nextCart.length > 0) {
      setCart(nextCart);
      setCartChannel('forno');
      setCartAdjustmentNotice(
        skipped.length > 0
          ? `Alcuni prodotti storici non sono più disponibili (${skipped.join(', ')}).`
          : null
      );
      setCartOpen(true);
    }
  };

  const visibleMenuForLocation = useMemo(
    () => menu.filter((item) => isItemVisibleInLocation(item, selectedLocationId)),
    [menu, selectedLocationId]
  );

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of visibleMenuForLocation) {
      const orderable = isItemOrderableAt(item, selectedLocationId);
      if (!showInactive && !orderable) continue;
      if (!matchesSourceFilter(item, sourceFilter)) continue;
      set.add(item.category);
    }
    return Array.from(set);
  }, [visibleMenuForLocation, selectedLocationId, showInactive, sourceFilter]);

  const filteredMenu = useMemo(() => {
    return visibleMenuForLocation.filter((item) => {
      const orderable = isItemOrderableAt(item, selectedLocationId);
      if (!showInactive && !orderable) return false;
      if (!matchesSourceFilter(item, sourceFilter)) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [visibleMenuForLocation, selectedLocationId, showInactive, sourceFilter, categoryFilter, searchQuery]);

  const inactiveCount = useMemo(
    () => visibleMenuForLocation.filter((m) => !isItemOrderableAt(m, selectedLocationId)).length,
    [visibleMenuForLocation, selectedLocationId]
  );

  const bottegaCategories = useMemo(() => {
    const set = new Set<string>();
    for (const it of bottegaMenu) set.add(it.category);
    return Array.from(set);
  }, [bottegaMenu]);

  const filteredBottegaMenu = useMemo(() => {
    const q = bottegaSearch.trim().toLowerCase();
    return bottegaMenu.filter((it) => {
      if (
        bottegaHubPreview !== 'all' &&
        it.enabled_locations &&
        !it.enabled_locations.includes(bottegaHubPreview)
      ) {
        return false;
      }
      if (bottegaCategory !== 'all' && it.category !== bottegaCategory) return false;
      if (q) {
        return (
          it.name.toLowerCase().includes(q) ||
          it.description.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          (it.supplier_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [bottegaMenu, bottegaHubPreview, bottegaCategory, bottegaSearch]);

  const activeLocationObj = selectedLocationId ? locationMap.get(selectedLocationId) ?? null : null;
  const activeAvailability =
    availabilityByLocation?.[selectedLocationId ?? 'cesate'] ?? null;
  const earliestPickup = activeAvailability?.available_dates?.[0];

  const displayedHoursLocation = selectedLocationId ?? hoursTabLocationId;
  const displayedHours = hoursByLocation?.[displayedHoursLocation] ?? [];

  const jumpToMenuWithFilter = (filter: SourceFilter) => {
    setSourceFilter(filter);
    setCategoryFilter('all');
    setView('storefront');
    setTimeout(() => {
      document.getElementById('menu-catalogo')?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const openCartDrawer = () => {
    if (view === 'bottega') {
      setCartChannel('bottega');
    } else if (totalFornoCount === 0 && totalBottegaCount > 0) {
      setCartChannel('bottega');
    } else {
      setCartChannel('forno');
    }
    setCartOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F7F5] text-[#141619]">
      {/* TOP BAR CONTRACT: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-[#E4E5E7] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8 py-3.5">
          {/* Zone 1: Brand Logo + Active Point */}
          <button
            type="button"
            onClick={() => navigateTo('storefront', null)}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left"
          >
            <img
              src="/assets/aistudio/image_8f417382.png"
              alt="Pizz'Orto"
              className="h-9 w-auto object-contain"
            />
            <span className="font-display text-sm font-semibold tracking-tight text-[#141619]">
              {view === 'bottega'
                ? 'Bottega Tipica'
                : activeLocationObj
                ? activeLocationObj.short_name
                : 'Multi-Point'}
            </span>
          </button>

          {/* Zone 2: Clean single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#525866]">
            <button
              type="button"
              onClick={() => navigateTo('storefront', selectedLocationId)}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'storefront' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              Menu Forno
            </button>
            <button
              type="button"
              onClick={() => navigateTo('bottega', selectedLocationId)}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'bottega' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              Bottega Tipica
            </button>
            <button
              type="button"
              onClick={() => {
                setView('storefront');
                setTimeout(() => document.getElementById('come-funziona')?.scrollIntoView({ behavior: 'smooth' }), 50);
              }}
              className="hover:text-[#141619] transition-colors whitespace-nowrap shrink-0"
            >
              Come Funziona
            </button>
            <button
              type="button"
              onClick={() => navigateTo('orders', selectedLocationId)}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'orders' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              I Miei Ordini
            </button>
            <button
              type="button"
              onClick={() => navigateTo('admin', null)}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'admin' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              Gestione Sedi
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={openCartDrawer}
              className="inline-flex items-center gap-2 rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1D1D] transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Carrello</span>
              <span className="font-mono tabular-nums">
                ({totalCartCount})
                {totalCartCount > 0 ? ` · ${formatEuro(totalCartAmount)}` : ''}
              </span>
            </button>
          </div>
        </div>

        {/* Mobile Secondary Nav Row */}
        <div className="flex md:hidden items-center justify-around border-t border-[#E4E5E7] bg-white px-2 py-2 text-xs font-medium text-[#525866]">
          <button
            type="button"
            onClick={() => navigateTo('storefront', selectedLocationId)}
            className={`px-2 py-1 whitespace-nowrap ${view === 'storefront' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Forno
          </button>
          <button
            type="button"
            onClick={() => navigateTo('bottega', selectedLocationId)}
            className={`px-2 py-1 whitespace-nowrap ${view === 'bottega' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Bottega
          </button>
          <button
            type="button"
            onClick={() => navigateTo('orders', selectedLocationId)}
            className={`px-2 py-1 whitespace-nowrap ${view === 'orders' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Ordini
          </button>
          <button
            type="button"
            onClick={() => navigateTo('admin', null)}
            className={`px-2 py-1 whitespace-nowrap ${view === 'admin' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Sedi
          </button>
        </div>
      </header>

      {/* PAYMENT STATUS BANNER */}
      {paymentBanner && (
        <div
          className={`border-b ${
            paymentBanner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : paymentBanner.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {paymentBanner.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
              )}
              <span>{paymentBanner.message}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {paymentBanner.code && view !== 'orders' && (
                <button
                  type="button"
                  onClick={() => {
                    setInitialLookupCode(paymentBanner.code || null);
                    navigateTo('orders', selectedLocationId);
                  }}
                  className="font-semibold underline underline-offset-4"
                >
                  Gestisci ordine {paymentBanner.code}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPaymentBanner(null)}
                className="p-1 opacity-70 hover:opacity-100"
                aria-label="Chiudi avviso pagamento"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MAIN CONTENT */}
      <main className="flex-1">
        {view === 'admin' ? (
          <AdminPanel
            locations={locations}
            settings={settings}
            availabilityByLocation={availabilityByLocation}
            menu={menu}
            hoursByLocation={hoursByLocation}
            overridesByLocation={overridesByLocation}
            onDataChanged={loadBootstrap}
          />
        ) : view === 'orders' ? (
          <OrdersLookupView
            recentLocalOrders={recentLocalOrders}
            loggedCustomer={loggedCustomer}
            customerOrders={customerOrders}
            paymentCapabilities={settings?.payment_capabilities ?? null}
            initialOrderCode={initialLookupCode}
            initialOrderToken={initialLookupToken}
            onCustomerAuthenticated={(c, orders) => {
              setLoggedCustomer(c);
              setCustomerOrders(orders);
            }}
            onCustomerLogout={async () => {
              await api.logoutCustomer().catch(() => {});
              setLoggedCustomer(null);
              setCustomerOrders([]);
            }}
            onOrderUpdated={upsertLocalOrder}
            onReorderItems={handleReorderItems}
          />
        ) : view === 'bottega' ? (
          <>
            {/* BOTTEGA TIPICA DEDICATED STOREFRONT (/bottega) */}
            <section className="border-b border-[#E4E5E7] bg-white">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
                  <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
                    <div className="space-y-4">
                      <p className="text-xs font-medium text-[#525866]">
                        Selezione Artigianale DropSync · Listino Unico Multi-Point · IVA Inclusa
                      </p>
                      <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-[#141619] text-balance leading-[1.12]">
                        Bottega Tipica Pizz&apos;Orto
                      </h1>
                      <p className="max-w-xl text-base text-[#525866] leading-relaxed">
                        Oli extravergine, taralli artigianali, vini del Salento e conserve selezionate.
                        Ordina con pagamento online: i prodotti già in sede sono in <strong>pronta consegna</strong>, il resto entra nel lotto settimanale del <strong>lunedì alle 13:00</strong>.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#E4E5E7] pt-5 text-xs">
                      <div>
                        <span className="text-[#525866]">Prossimo lotto cumulativo</span>
                        <p className="mt-1 font-semibold text-[#141619]">
                          {settings?.bottega?.next_batch_week || 'Settimanale'} ·{' '}
                          {settings?.bottega?.cutoff_label || 'Lunedì entro le 13:00'}
                        </p>
                      </div>
                      <div>
                        <span className="text-[#525866]">Ritiro nei Point Pizz&apos;Orto</span>
                        <p className="mt-1 font-semibold text-emerald-700">
                          Gratuito · Cesate, Garbagnate, Arese
                        </p>
                      </div>
                      <div>
                        <span className="text-[#525866]">Consegna a casa (da Garbagnate)</span>
                        <p className="mt-1 font-semibold text-[#141619] tabular-nums">
                          {formatEuro(settings?.bottega?.delivery_fee ?? 5)} sotto{' '}
                          {formatEuro(settings?.bottega?.free_delivery_threshold ?? 50)} · Gratis da{' '}
                          {formatEuro(settings?.bottega?.free_delivery_threshold ?? 50)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <div className="h-64 sm:h-72 lg:h-full w-full overflow-hidden rounded-xl border border-[#E4E5E7]">
                      <ResilientImage
                        src={BOTTEGA_HERO_IMG}
                        alt="Bottega Tipica Pizz'Orto: olio extravergine, taralli e conserve artigianali"
                        fallbackLabel="Bottega Tipica Pizz'Orto"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* FILTERS & HUB AVAILABILITY PREVIEW */}
            <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#E4E5E7] pb-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#525866] mr-1">
                    Vetrina &amp; Pronta consegna su:
                  </span>
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
                    <button
                      type="button"
                      onClick={() => setBottegaHubPreview('all')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        bottegaHubPreview === 'all'
                          ? 'bg-white text-[#141619] shadow-sm'
                          : 'text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      Tutti i Point
                    </button>
                    {locations.map((loc) => (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => setBottegaHubPreview(loc.id)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          bottegaHubPreview === loc.id
                            ? 'bg-white text-[#141619] shadow-sm'
                            : 'text-[#525866] hover:text-[#141619]'
                        }`}
                      >
                        {loc.short_name}
                        {loc.id === 'garbagnate' ? ' (Hub)' : ''}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                  <input
                    type="text"
                    value={bottegaSearch}
                    onChange={(e) => setBottegaSearch(e.target.value)}
                    placeholder="Cerca olio, taralli, vini..."
                    className="w-full sm:w-72 rounded-lg border border-[#E4E5E7] bg-white pl-9 pr-3 py-2 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBottegaCategory('all')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    bottegaCategory === 'all'
                      ? 'border-[#141619] bg-[#141619] text-white'
                      : 'border-[#E4E5E7] bg-white text-[#525866] hover:text-[#141619]'
                  }`}
                >
                  Tutte le categorie
                </button>
                {bottegaCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setBottegaCategory(cat)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      bottegaCategory === cat
                        ? 'border-[#141619] bg-[#141619] text-white'
                        : 'border-[#E4E5E7] bg-white text-[#525866] hover:text-[#141619]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {filteredBottegaMenu.length === 0 ? (
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center space-y-3">
                  <p className="text-sm font-medium text-[#141619]">
                    {bottegaMenu.length === 0
                      ? 'Il catalogo Bottega Tipica è in fase di caricamento dai fornitori'
                      : 'Nessun prodotto trovato con questi filtri'}
                  </p>
                  {bottegaMenu.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBottegaSearch('');
                        setBottegaCategory('all');
                      }}
                      className="text-xs font-medium text-[#991B1B] underline underline-offset-4"
                    >
                      Ripristina filtri
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredBottegaMenu.map((item) => {
                    const variants = item.variants || [];
                    const selectedVarId =
                      variants.length > 0
                        ? selectedVariantByItem[item.id] &&
                          variants.some((v) => v.external_variant_id === selectedVariantByItem[item.id])
                          ? selectedVariantByItem[item.id]
                          : variants[0].external_variant_id
                        : null;
                    const activeVariant = selectedVarId
                      ? variants.find((v) => v.external_variant_id === selectedVarId) || null
                      : null;

                    const unitPrice = activeVariant ? activeVariant.price : item.price;
                    const stockMap =
                      activeVariant?.stock_by_warehouse ||
                      item.stock_by_warehouse || { cesate: 0, garbagnate: 0, arese: 0 };
                    const localReadyQty =
                      bottegaHubPreview === 'all'
                        ? (stockMap.cesate ?? 0) + (stockMap.garbagnate ?? 0) + (stockMap.arese ?? 0)
                        : stockMap[bottegaHubPreview] ?? 0;
                    const enabledPointNames = (item.enabled_locations ?? ['cesate', 'garbagnate', 'arese'])
                      .map((lid) => locationMap.get(lid)?.short_name || lid)
                      .join(' · ');
                    const supAvail =
                      (activeVariant?.availability || item.supplier_availability || 'in_stock') ===
                      'in_stock';
                    const entryKey = `${item.id}::${selectedVarId || ''}`;
                    const qty = bottegaQtyByKey.get(entryKey) || 0;
                    const cardImg = activeVariant?.image_url || item.image_url || BOTTEGA_HERO_IMG;

                    return (
                      <article
                        key={item.id}
                        className="group flex flex-col justify-between overflow-hidden rounded-xl border border-[#E4E5E7] bg-white hover:border-[#C5C7CC] transition-colors"
                      >
                        <div>
                          <div className="aspect-[4/3] w-full overflow-hidden bg-[#EBECE8]">
                            <ResilientImage
                              src={cardImg}
                              alt={item.name}
                              fallbackLabel={item.name}
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                            />
                          </div>
                          <div className="p-5 pb-0 space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#525866]">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.supplier_name || 'Macchia del Barone'}</span>
                            </div>
                            <h3 className="text-base font-semibold text-[#141619]">{item.name}</h3>
                            {item.description && (
                              <p className="text-xs text-[#525866] leading-relaxed line-clamp-2">
                                {item.description}
                              </p>
                            )}

                            {variants.length > 0 && (
                              <div className="pt-1 space-y-1">
                                <span className="block text-[11px] font-medium text-[#525866]">
                                  Formato / Variante:
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {variants.map((v) => {
                                    const active = v.external_variant_id === selectedVarId;
                                    return (
                                      <button
                                        key={v.id}
                                        type="button"
                                        onClick={() =>
                                          setSelectedVariantByItem((prev) => ({
                                            ...prev,
                                            [item.id]: v.external_variant_id,
                                          }))
                                        }
                                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                                          active
                                            ? 'border-[#141619] bg-[#141619] text-white'
                                            : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#141619] hover:border-[#9CA3AF]'
                                        }`}
                                      >
                                        {v.title} · {formatEuro(v.price)}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <p className="text-xs font-medium pt-1">
                              {localReadyQty > 0 ? (
                                <span className="text-emerald-700">
                                  {bottegaHubPreview === 'all'
                                    ? `Pronta consegna (${localReadyQty} disp. totali)`
                                    : `Pronta consegna a ${
                                        locationMap.get(bottegaHubPreview)?.short_name || bottegaHubPreview
                                      } (${localReadyQty} disp.)`}
                                </span>
                              ) : supAvail ? (
                                <span className="text-[#525866]">
                                  Su ordinazione · Lotto {settings?.bottega?.next_batch_week || ''} (chiusura lunedì 13:00)
                                </span>
                              ) : (
                                <span className="text-amber-700">
                                  Disponibile fino ad esaurimento scorte sedi
                                </span>
                              )}
                            </p>
                            {enabledPointNames && (
                              <p className="text-[11px] text-[#525866]">
                                Ritiro Point: {enabledPointNames}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="m-5 mt-4 flex items-center justify-between pt-3 border-t border-[#F0F0EE]">
                          <div>
                            <span className="font-mono text-base font-semibold text-[#141619] tabular-nums">
                              {formatEuro(unitPrice)}
                            </span>
                            <span className="block text-[11px] text-[#525866]">IVA inclusa</span>
                          </div>

                          {!supAvail &&
                          localReadyQty <= 0 &&
                          stockMap.cesate + stockMap.garbagnate + stockMap.arese <= 0 ? (
                            <span className="text-xs font-medium text-[#525866]">Esaurito</span>
                          ) : qty === 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                addBottegaItem(
                                  item,
                                  selectedVarId,
                                  activeVariant?.title || null,
                                  unitPrice,
                                  stockMap,
                                  supAvail
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#141619] px-3.5 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#141619] hover:text-white transition-colors whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Aggiungi
                            </button>
                          ) : (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => updateBottegaCartByKey(entryKey, -1)}
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] hover:bg-[#F7F7F5]"
                                aria-label={`Riduci ${item.name}`}
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-5 text-center font-mono text-sm font-semibold tabular-nums">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateBottegaCartByKey(entryKey, 1)}
                                className="flex h-8 w-8 items-center justify-center rounded-md bg-[#141619] text-white hover:bg-[#272A30]"
                                aria-label={`Aumenta ${item.name}`}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            {/* POINT SELECTOR BAR */}
            <section className="border-b border-[#E4E5E7] bg-[#F7F7F5]">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#525866]">
                  <MapPin className="h-3.5 w-3.5 text-[#991B1B] shrink-0" />
                  <span>
                    {activeLocationObj
                      ? `${activeLocationObj.name} · ${activeLocationObj.address} · Codice ${activeLocationObj.order_prefix}-XXXX`
                      : 'Scegli il tuo Punto Vendita Pizz’Orto per filtrare disponibilità, prezzi e ritiro'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
                  <button
                    type="button"
                    onClick={() => handleSelectLocation(null)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      selectedLocationId === null
                        ? 'bg-white text-[#141619] shadow-sm'
                        : 'text-[#525866] hover:text-[#141619]'
                    }`}
                  >
                    Tutte le Sedi
                  </button>
                  {locations.map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => handleSelectLocation(loc.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        selectedLocationId === loc.id
                          ? 'bg-white text-[#141619] shadow-sm'
                          : 'text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      {loc.short_name}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* CART ADJUSTMENT NOTIFICATION */}
            {cartAdjustmentNotice && (
              <div className="border-b border-amber-200 bg-amber-50">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>{cartAdjustmentNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCartAdjustmentNotice(null)}
                    className="font-semibold underline underline-offset-4 shrink-0"
                  >
                    Chiudi
                  </button>
                </div>
              </div>
            )}

            {/* HERO SECTION */}
            <section className="border-b border-[#E4E5E7] bg-white">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 lg:py-16">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
                  <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
                    <div className="space-y-4">
                      <p className="text-xs font-medium text-[#525866]">
                        {activeLocationObj
                          ? `${activeLocationObj.address} · Tel. ${activeLocationObj.phone} · Ritiro su prenotazione`
                          : 'Cesate · Garbagnate Milanese · Arese · Ritiro programmato al Point'}
                      </p>
                      <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-[#141619] text-balance leading-[1.12]">
                        {activeLocationObj
                          ? `${activeLocationObj.name}: pane, forno e gastronomia`
                          : 'Pane cotto a legna, pizze al tegamino e gastronomia napoletana'}
                      </h1>
                      <p className="max-w-xl text-base text-[#525866] leading-relaxed">
                        {activeLocationObj
                          ? `Ordina dal catalogo ufficiale Pizz'Orto e dai prodotti esclusivi di ${activeLocationObj.short_name}. Prenota entro le ${
                              settings?.cutoff_hour ?? 18
                            }:00 e ritira direttamente in negozio senza attese.`
                          : "Sfoglia il catalogo completo Pizz'Orto e le specialità esclusive di Cesate, Garbagnate Milanese e Arese. Seleziona la tua sede preferita per il ritiro programmato."}
                      </p>
                      <div className="pt-2 flex flex-wrap items-center gap-4">
                        <a
                          href="#menu-catalogo"
                          className="inline-flex items-center gap-2 rounded-lg bg-[#991B1B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#7F1D1D] transition-colors whitespace-nowrap"
                        >
                          Prenota per il ritiro
                          <ArrowRight className="h-4 w-4" />
                        </a>
                        <button
                          type="button"
                          onClick={() => navigateTo('orders', selectedLocationId)}
                          className="rounded-lg border border-[#E4E5E7] bg-white px-5 py-3 text-sm font-medium text-[#141619] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap"
                        >
                          Verifica codice ordine
                        </button>
                      </div>
                    </div>

                    {/* Availability & 18:00 Cut-Off Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[#E4E5E7] pt-6">
                      <div>
                        <span className="text-xs text-[#525866] flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5" />
                          Regola ordini (ora attuale {activeAvailability?.rome_time || '--:--'})
                        </span>
                        <p className="mt-1 text-sm font-semibold text-[#141619]">
                          {activeAvailability?.is_after_cutoff
                            ? `Cut-off ${activeAvailability.cutoff_hour}:00 superato · Ritiri da dopodomani`
                            : `Ordina entro le ${activeAvailability?.cutoff_hour ?? 18}:00 per ritirare domani`}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-[#525866]">
                          {activeLocationObj
                            ? `Primo giorno aperto · ${activeLocationObj.short_name}`
                            : 'Primo giorno aperto (Cesate)'}
                        </span>
                        <p className="mt-1 text-sm font-semibold text-[#15803D] tabular-nums">
                          {earliestPickup
                            ? `${earliestPickup.weekday_name} ${earliestPickup.formatted_date} (${earliestPickup.hours_summary})`
                            : 'Verifica calendario aperture'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <div className="h-64 sm:h-80 lg:h-full w-full overflow-hidden rounded-xl border border-[#E4E5E7]">
                      <ResilientImage
                        src={HERO_IMG}
                        alt="Bancone di pane rustico, pizza al tegamino e gastronomia Pizz'Orto"
                        fallbackLabel={activeLocationObj?.name || "Pizz'Orto Multi-Point"}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 3 FEATURED COLLECTIONS */}
            <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {[
                  {
                    title: 'Il Nostro Pane Speciale',
                    subtitle: 'Cafone · Curcuma · Noci · Nero 7 Cereali · Sesamo',
                    img: BREAD_IMG,
                    filter: 'pane' as SourceFilter,
                  },
                  {
                    title: 'Pizze, Tegamino e Fritte',
                    subtitle: 'Classiche al tegamino · Maxi · Montanare · Special Guest',
                    img: PIZZA_IMG,
                    filter: 'pizze' as SourceFilter,
                  },
                  {
                    title: 'Gastronomia e Fritti',
                    subtitle: 'Lasagne · Parmigiana · Pollo a legna · Cuoppi & Dolci',
                    img: GASTRO_IMG,
                    filter: 'gastro' as SourceFilter,
                  },
                ].map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    onClick={() => jumpToMenuWithFilter(card.filter)}
                    className="group text-left rounded-xl border border-[#E4E5E7] bg-white overflow-hidden transition-transform duration-150 hover:-translate-y-0.5"
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-[#EBECE8]">
                      <ResilientImage
                        src={card.img}
                        alt={card.title}
                        fallbackLabel={card.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-[#525866]">{card.subtitle}</p>
                      <h2 className="mt-1 font-display text-lg font-semibold text-[#141619]">
                        {card.title}
                      </h2>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            {/* COMPACT BOTTEGA TIPICA SHOWCASE ON HOME */}
            <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-12">
              <div className="grid grid-cols-1 lg:grid-cols-12 overflow-hidden rounded-xl border border-[#E4E5E7] bg-white items-stretch">
                <div className="lg:col-span-5 h-56 lg:h-auto overflow-hidden bg-[#EBECE8]">
                  <ResilientImage
                    src={BOTTEGA_HERO_IMG}
                    alt="Bottega Tipica Pizz'Orto: selezione olio, vini e taralli"
                    fallbackLabel="Bottega Tipica Pizz'Orto"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-5">
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#525866]">
                      Novità Multi-Point · Pronta consegna in sede &amp; lotti del lunedì · Spedizione gratuita da{' '}
                      {formatEuro(settings?.bottega?.free_delivery_threshold ?? 50)}
                    </p>
                    <h2 className="font-display text-2xl font-semibold text-[#141619]">
                      Bottega Tipica: Oli, Vini, Taralli &amp; Conserve
                    </h2>
                    <p className="text-sm text-[#525866] leading-relaxed max-w-xl">
                      Sfoglia i prodotti artigianali selezionati dai nostri fornitori con listino unico su tutte le sedi: puoi ritirare subito ciò che è già in negozio o riceverlo a domicilio dal centro di Garbagnate.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => navigateTo('bottega', selectedLocationId)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#991B1B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1D1D] transition-colors whitespace-nowrap"
                    >
                      Esplora la Bottega Tipica
                      <ArrowRight className="h-4 w-4" />
                    </button>
                    <span className="text-xs text-[#525866]">
                      {bottegaMenu.length > 0
                        ? `${bottegaMenu.length} specialità disponibili online`
                        : 'Ritiro gratuito ai 3 Point'}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* MENU CATALOG SECTION */}
            <section id="menu-catalogo" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-16 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
                <div>
                  <p className="text-xs text-[#525866]">
                    {activeLocationObj
                      ? `Listino attivo per ${activeLocationObj.name} (${activeLocationObj.order_prefix}-XXXX)`
                      : 'Catalogo unificato Pizz’Orto + esclusive dei 3 Point'}
                  </p>
                  <h2 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#141619]">
                    Menu Prenotabile {activeLocationObj ? `· ${activeLocationObj.short_name}` : ''}
                  </h2>
                </div>

                {/* Search & Source Tabs */}
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cerca pane, pizza, lasagna..."
                      className="w-full sm:w-64 rounded-lg border border-[#E4E5E7] bg-white pl-9 pr-3 py-2 text-sm text-[#141619] focus:border-[#991B1B] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
                    {[
                      { id: 'all' as const, label: 'Tutto' },
                      { id: 'pane' as const, label: 'Pane Speciale' },
                      { id: 'gastro' as const, label: 'Gastronomia' },
                      { id: 'pizze' as const, label: 'Pizze' },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setSourceFilter(tab.id);
                          setCategoryFilter('all');
                        }}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          sourceFilter === tab.id
                            ? 'bg-white text-[#141619] shadow-sm'
                            : 'text-[#525866] hover:text-[#141619]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Category Chips Bar + Optional Inactive Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      categoryFilter === 'all'
                        ? 'border-[#141619] bg-[#141619] text-white'
                        : 'border-[#E4E5E7] bg-white text-[#525866] hover:text-[#141619]'
                    }`}
                  >
                    Tutte le categorie
                  </button>
                  {availableCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        categoryFilter === cat
                          ? 'border-[#141619] bg-[#141619] text-white'
                          : 'border-[#E4E5E7] bg-white text-[#525866] hover:text-[#141619]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                {inactiveCount > 0 && (
                  <label className="inline-flex items-center gap-2 text-xs text-[#525866] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setShowInactive(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[#D1D5DB] text-[#991B1B]"
                    />
                    <span>Mostra anche non ordinabili ({inactiveCount})</span>
                  </label>
                )}
              </div>

              {/* Menu Grid */}
              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div key={n} className="h-36 rounded-xl border border-[#E4E5E7] bg-white animate-pulse" />
                  ))}
                </div>
              ) : loadError ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 space-y-3">
                  <p>{loadError}</p>
                  <button
                    type="button"
                    onClick={loadBootstrap}
                    className="rounded-lg bg-[#991B1B] px-4 py-2 text-xs font-medium text-white"
                  >
                    Riprova
                  </button>
                </div>
              ) : filteredMenu.length === 0 ? (
                <div className="rounded-xl border border-[#E4E5E7] bg-white p-12 text-center space-y-2">
                  <p className="text-sm font-medium text-[#141619]">Nessun prodotto trovato con questi filtri</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSourceFilter('all');
                      setCategoryFilter('all');
                    }}
                    className="text-xs font-medium text-[#991B1B] underline underline-offset-4"
                  >
                    Ripristina filtri
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredMenu.map((item) => {
                    const qty = cartQtyById.get(item.id) || 0;
                    const active = isItemOrderableAt(item, selectedLocationId);
                    const effectivePrice = getEffectivePriceForLocation(item, selectedLocationId);

                    let metaOrigin = 'Catalogo Pizz’Orto';
                    if (item.owner_location_id) {
                      const ownerName =
                        locationMap.get(item.owner_location_id)?.short_name ||
                        item.owner_location_id;
                      metaOrigin = `Esclusiva Point ${ownerName}`;
                    } else if (selectedLocationId === null && item.enabled_locations && item.enabled_locations.length > 0) {
                      const names = item.enabled_locations
                        .map((lid) => locationMap.get(lid)?.short_name || lid)
                        .join(', ');
                      metaOrigin = names;
                    }

                    return (
                      <article
                        key={item.id}
                        className={`group flex flex-col justify-between overflow-hidden rounded-xl border border-[#E4E5E7] bg-white transition-colors ${
                          active ? 'hover:border-[#C5C7CC]' : 'opacity-60 bg-[#FAFAFA]'
                        }`}
                      >
                        <div>
                          <div className="aspect-[4/3] w-full overflow-hidden bg-[#EBECE8]">
                            <ResilientImage
                              src={getProductImage(item)}
                              alt={item.name}
                              fallbackLabel={item.name}
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                            />
                          </div>
                          <div className="p-5 pb-0 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#525866]">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className={item.owner_location_id ? 'font-medium text-[#991B1B]' : ''}>
                                {metaOrigin}
                              </span>
                            </div>
                            <h3 className="text-base font-semibold text-[#141619]">{item.name}</h3>
                            {item.description && (
                              <p className="text-xs text-[#525866] leading-relaxed line-clamp-2">
                                {item.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="m-5 mt-4 flex items-center justify-between pt-3 border-t border-[#F0F0EE]">
                          <span className="font-mono text-base font-semibold text-[#141619] tabular-nums">
                            {formatEuro(effectivePrice)}
                          </span>

                          {!active ? (
                            <span className="text-xs font-medium text-[#525866]">Non ordinabile</span>
                          ) : qty === 0 ? (
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.id, 1)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#141619] px-3.5 py-1.5 text-xs font-medium text-[#141619] hover:bg-[#141619] hover:text-white transition-colors whitespace-nowrap"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Aggiungi
                            </button>
                          ) : (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, -1)}
                                className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E5E7] hover:bg-[#F7F7F5]"
                                aria-label={`Riduci ${item.name}`}
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-5 text-center font-mono text-sm font-semibold tabular-nums">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, 1)}
                                className="flex h-8 w-8 items-center justify-center rounded-md bg-[#141619] text-white hover:bg-[#272A30]"
                                aria-label={`Aumenta ${item.name}`}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* HOW IT WORKS & OPENING HOURS */}
            <section id="come-funziona" className="border-t border-[#E4E5E7] bg-white">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 lg:grid-cols-12 gap-10">
                <div className="lg:col-span-7 space-y-6">
                  <div>
                    <p className="text-xs font-medium text-[#525866]">Ritiro programmato multi-sede</p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#141619]">
                      Come funziona la prenotazione nei Point Pizz&apos;Orto
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                    <div className="space-y-1.5">
                      <span className="font-mono text-xs font-semibold text-[#991B1B]">
                        01. Cut-off {settings?.cutoff_hour ?? 18}:00
                      </span>
                      <p className="text-sm font-semibold text-[#141619]">Prenotazione differita</p>
                      <p className="text-xs text-[#525866] leading-relaxed">
                        Ordina entro le {settings?.cutoff_hour ?? 18}:00 per il giorno aperto successivo, oppure dopo le {settings?.cutoff_hour ?? 18}:00 per le date seguenti. Alle {settings?.consolidation_hour ?? 19}:00 il laboratorio consolida la produzione.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <span className="font-mono text-xs font-semibold text-[#991B1B]">02. Nome obbligatorio</span>
                      <p className="text-sm font-semibold text-[#141619]">Guest o Account</p>
                      <p className="text-xs text-[#525866] leading-relaxed">
                        Basta il tuo nome per prenotare. Email e telefono sono facoltativi e servono se vuoi ricevere l&apos;avviso di merce pronta.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <span className="font-mono text-xs font-semibold text-[#991B1B]">03. Ritiro in Sede</span>
                      <p className="text-sm font-semibold text-[#141619]">
                        {activeLocationObj ? activeLocationObj.short_name : 'Cesate · Garbagnate · Arese'}
                      </p>
                      <p className="text-xs text-[#525866] leading-relaxed">
                        {activeLocationObj
                          ? `Ritira in ${activeLocationObj.address} mostrando il tuo codice ordine ${activeLocationObj.order_prefix}-XXXX.`
                          : 'Ritira al banco della sede scelta (Cesate CS, Garbagnate GB o Arese AR) mostrando il tuo codice ordine.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Live Opening Hours from Admin D1 */}
                <div className="lg:col-span-5 rounded-xl border border-[#E4E5E7] bg-[#F7F7F5] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-semibold text-[#141619]">
                      Orari · {locationMap.get(displayedHoursLocation)?.short_name || displayedHoursLocation}
                    </h3>
                    {selectedLocationId === null && locations.length > 0 && (
                      <div className="flex items-center gap-1 rounded-lg bg-[#EBECE8] p-1">
                        {locations.map((loc) => (
                          <button
                            key={loc.id}
                            type="button"
                            onClick={() => setHoursTabLocationId(loc.id)}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              hoursTabLocationId === loc.id
                                ? 'bg-white text-[#141619] shadow-sm'
                                : 'text-[#525866]'
                            }`}
                          >
                            {loc.short_name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <ul className="divide-y divide-[#E4E5E7] text-xs">
                    {[1, 2, 3, 4, 5, 6, 0].map((dow) => {
                      const row = displayedHours.find((h) => h.day_of_week === dow);
                      const open = row?.is_open === 1;
                      const slots: string[] = [];
                      if (row?.open_morning && row?.close_morning) {
                        slots.push(`${row.open_morning}–${row.close_morning}`);
                      }
                      if (row?.open_afternoon && row?.close_afternoon) {
                        slots.push(`${row.open_afternoon}–${row.close_afternoon}`);
                      }
                      return (
                        <li key={dow} className="flex items-center justify-between py-2">
                          <span className="font-medium text-[#141619]">{WEEKDAY_NAMES[dow]}</span>
                          <span className={`font-mono tabular-nums ${open ? 'text-[#141619]' : 'text-[#991B1B]'}`}>
                            {open ? slots.join(' · ') || 'Aperto' : 'Chiuso'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </section>
          </>
        )}
      </main>

      {/* CLEAN FOOTER */}
      <footer className="border-t border-[#E4E5E7] bg-white">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 py-6 text-xs text-[#525866]">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/image_8f417382.png"
              alt="Pizz'Orto"
              className="h-6 w-auto object-contain"
            />
            <span>
              © {new Date().getFullYear()}{' '}
              {activeLocationObj
                ? `${activeLocationObj.name} · ${activeLocationObj.address}`
                : "Pizz'Orto Point · Cesate · Garbagnate Milanese · Arese"}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span>
              Tel. {activeLocationObj ? activeLocationObj.phone : settings?.point_phone || '+39 392 079 7630'}
            </span>
            <span aria-hidden="true">·</span>
            <a
              href="https://pizzorto.it/"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#141619] underline underline-offset-4"
            >
              Listino pizzorto.it
            </a>
          </div>
        </div>
      </footer>

      {/* CART DRAWER */}
      <CartDrawer
        isOpen={cartOpen}
        onClose={() => setCartOpen(false)}
        activeChannel={cartChannel}
        onChangeChannel={setCartChannel}
        onNavigateBottega={() => navigateTo('bottega', selectedLocationId)}
        onNavigateForno={() => navigateTo('storefront', selectedLocationId)}
        cart={cart}
        onUpdateQty={updateCartQty}
        onClearCart={() => setCart([])}
        bottegaCart={bottegaCart}
        onUpdateBottegaQty={updateBottegaCartByKey}
        onClearBottegaCart={() => setBottegaCart([])}
        bottegaSettings={settings?.bottega ?? null}
        locations={locations}
        selectedLocationId={selectedLocationId}
        onSelectLocation={(locId) => handleSelectLocation(locId)}
        availabilityByLocation={availabilityByLocation}
        paymentThresholdEur={settings?.payment_threshold_eur ?? 20}
        paymentCapabilities={settings?.payment_capabilities ?? null}
        cartAdjustmentNotice={cartAdjustmentNotice}
        onDismissAdjustmentNotice={() => setCartAdjustmentNotice(null)}
        loggedCustomer={loggedCustomer}
        onCustomerAuthenticated={(c, orders) => {
          setLoggedCustomer(c);
          setCustomerOrders(orders);
        }}
        onOrderCreated={handleOrderCreated}
        onOrderUpdated={upsertLocalOrder}
        verifiedOrder={verifiedReceiptOrder}
        onClearVerifiedOrder={() => setVerifiedReceiptOrder(null)}
      />

      {/* CONTROLLED DEMO PAYMENT MODAL (when PAYMENT_DEMO_MODE=true) */}
      {demoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E5E7] bg-white p-6 shadow-2xl space-y-4"
            role="dialog"
            aria-modal="true"
            aria-label="Checkout Test Demo"
          >
            <div className="flex items-center gap-2.5">
              <CreditCard className="h-5 w-5 text-[#991B1B]" />
              <h2 className="font-display text-lg font-semibold text-[#141619]">
                Checkout Test Demo · {demoModal.orderCode}
              </h2>
            </div>
            <p className="text-xs text-[#525866] leading-relaxed">
              Ambiente controllato di test locale (<span className="font-mono">PAYMENT_DEMO_MODE</span>). Conferma il pagamento simulato per marcare l&apos;ordine come <strong>Pagato online</strong> o annulla per testare il flusso di recupero ordine.
            </p>
            {demoModal.error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {demoModal.error}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                disabled={demoModal.busy}
                onClick={async () => {
                  setDemoModal((prev) => (prev ? { ...prev, busy: true, error: null } : null));
                  try {
                    const res = await api.completeDemoPayment({
                      order_code: demoModal.orderCode,
                      session_id: demoModal.sessionId,
                      order_token: demoModal.orderToken,
                    });
                    upsertLocalOrder(res.order);
                    setVerifiedReceiptOrder(res.order);
                    setCartOpen(true);
                    setPaymentBanner({
                      type: 'success',
                      code: res.order.order_code,
                      message: `Pagamento demo completato per ${res.order.order_code}.`,
                    });
                    setDemoModal(null);
                  } catch (err) {
                    setDemoModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            busy: false,
                            error:
                              err instanceof Error
                                ? err.message
                                : 'Errore completamento pagamento demo',
                          }
                        : null
                    );
                  }
                }}
                className="flex-1 rounded-lg bg-[#15803D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                {demoModal.busy ? 'Conferma in corso...' : 'Conferma pagamento simulato'}
              </button>
              <button
                type="button"
                disabled={demoModal.busy}
                onClick={() => {
                  const code = demoModal.orderCode;
                  setDemoModal(null);
                  setInitialLookupCode(code);
                  setPaymentBanner({
                    type: 'cancel',
                    code,
                    message: `Pagamento demo annullato per l'ordine ${code}. Puoi riprovare online o passare al ritiro in sede.`,
                  });
                }}
                className="rounded-lg border border-[#E4E5E7] px-4 py-2.5 text-xs font-medium text-[#141619] hover:bg-[#F7F7F5]"
              >
                Annulla pagamento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
