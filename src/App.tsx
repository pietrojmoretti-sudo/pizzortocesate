import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  AvailabilityResponse,
  CalendarOverrideRow,
  CustomerRow,
  MenuItem,
  OrderRow,
  PublicSettings,
  StoreHoursRow,
} from '../shared/types';
import { AdminPanel } from './components/AdminPanel';
import { CartDrawer, type CartEntry } from './components/CartDrawer';
import { OrdersLookupView } from './components/OrdersLookupView';
import { api, formatEuro } from './lib/api';

type ActiveView = 'storefront' | 'orders' | 'admin';
type SourceFilter = 'all' | 'pane' | 'cesate_gastro' | 'arese_pizze';

const HERO_IMG = '/src/assets/images/hero_forno_cesate_1794832624195.jpg';
const BREAD_IMG = '/src/assets/images/category_pane_speciale_1794832624097.jpg';
const PIZZA_IMG = '/src/assets/images/category_pizze_tegamino_1794832624973.jpg';
const GASTRO_IMG = '/src/assets/images/category_gastronomia_fritti_1794832624296.jpg';
const PANUOZZI_IMG = '/src/assets/images/category_panuozzi_panzerotti_1794834491739.jpg';
const SECONDI_IMG = '/src/assets/images/category_secondi_pollo_1794834491858.jpg';
const PASTICCERIA_IMG = '/src/assets/images/category_pasticceria_napoletana_1794834492052.jpg';
const BIBITE_IMG = '/src/assets/images/category_bibite_birre_1794834492613.jpg';

const WEEKDAY_NAMES = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];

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
  const [view, setView] = useState<ActiveView>('storefront');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [hours, setHours] = useState<StoreHoursRow[]>([]);
  const [overrides, setOverrides] = useState<CalendarOverrideRow[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [showInactive, setShowInactive] = useState(false);

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [cartOpen, setCartOpen] = useState(false);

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

  const loadBootstrap = useCallback(async () => {
    try {
      setLoadError(null);
      const data = await api.bootstrap();
      setSettings(data.settings);
      setAvailability(data.availability);
      setMenu(data.menu);
      setHours(data.hours);
      setOverrides(data.overrides);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossibile caricare il menu');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const cartQtyById = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cart) map.set(c.item.id, c.quantity);
    return map;
  }, [cart]);

  const totalCartCount = useMemo(() => cart.reduce((acc, c) => acc + c.quantity, 0), [cart]);
  const totalCartAmount = useMemo(
    () => cart.reduce((acc, c) => acc + c.item.price * c.quantity, 0),
    [cart]
  );

  const updateCartQty = (itemId: string, delta: number) => {
    const itemObj = menu.find((m) => m.id === itemId);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.item.id === itemId);
      if (idx === -1) {
        if (delta > 0 && itemObj && itemObj.is_active === 1) {
          return [...prev, { item: itemObj, quantity: delta }];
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

  const handleReorderItems = (items: Array<{ menu_item_id: string; quantity: number }>) => {
    const menuMap = new Map(menu.map((m) => [m.id, m]));
    const nextCart: CartEntry[] = [];
    for (const entry of items) {
      const product = menuMap.get(entry.menu_item_id);
      if (product && product.is_active === 1) {
        nextCart.push({ item: product, quantity: entry.quantity });
      }
    }
    if (nextCart.length > 0) {
      setCart(nextCart);
      setView('storefront');
      setCartOpen(true);
    }
  };

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of menu) {
      if (!showInactive && item.is_active !== 1) continue;
      if (sourceFilter === 'pane' && !item.category.toLowerCase().includes('pane')) continue;
      if (sourceFilter === 'cesate_gastro' && item.source !== 'pizzorto_cesate') continue;
      if (sourceFilter === 'arese_pizze' && item.source !== 'pizzorto_arese') continue;
      set.add(item.category);
    }
    return Array.from(set);
  }, [menu, showInactive, sourceFilter]);

  const filteredMenu = useMemo(() => {
    return menu.filter((item) => {
      if (!showInactive && item.is_active !== 1) return false;
      if (sourceFilter === 'pane' && !item.category.toLowerCase().includes('pane')) return false;
      if (sourceFilter === 'cesate_gastro' && item.source !== 'pizzorto_cesate') return false;
      if (sourceFilter === 'arese_pizze' && item.source !== 'pizzorto_arese') return false;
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
  }, [menu, showInactive, sourceFilter, categoryFilter, searchQuery]);

  const inactiveCount = useMemo(() => menu.filter((m) => m.is_active !== 1).length, [menu]);
  const earliestPickup = availability?.available_dates?.[0];

  const jumpToMenuWithFilter = (filter: SourceFilter) => {
    setSourceFilter(filter);
    setCategoryFilter('all');
    setView('storefront');
    setTimeout(() => {
      document.getElementById('menu-catalogo')?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F7F5] text-[#141619]">
      {/* TOP BAR CONTRACT: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-[#E4E5E7] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8 py-3.5">
          {/* Zone 1: Single-line Wordmark */}
          <button
            type="button"
            onClick={() => setView('storefront')}
            className="font-display text-lg font-bold tracking-tight text-[#141619] whitespace-nowrap shrink-0 text-left"
          >
            Pizz&apos;Orto Cesate
          </button>

          {/* Zone 2: Clean single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#525866]">
            <button
              type="button"
              onClick={() => {
                setView('storefront');
                setTimeout(() => document.getElementById('menu-catalogo')?.scrollIntoView({ behavior: 'smooth' }), 50);
              }}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'storefront' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              Menu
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
              onClick={() => setView('orders')}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'orders' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              I Miei Ordini
            </button>
            <button
              type="button"
              onClick={() => setView('admin')}
              className={`hover:text-[#141619] transition-colors whitespace-nowrap shrink-0 ${
                view === 'admin' ? 'text-[#141619] underline underline-offset-8 decoration-[#991B1B]' : ''
              }`}
            >
              Gestione Point
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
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

        {/* Mobile Secondary Nav Row (compact for QR phone users) */}
        <div className="flex md:hidden items-center justify-around border-t border-[#E4E5E7] bg-white px-2 py-2 text-xs font-medium text-[#525866]">
          <button
            type="button"
            onClick={() => setView('storefront')}
            className={`px-2 py-1 whitespace-nowrap ${view === 'storefront' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Menu
          </button>
          <button
            type="button"
            onClick={() => setView('orders')}
            className={`px-2 py-1 whitespace-nowrap ${view === 'orders' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            I Miei Ordini
          </button>
          <button
            type="button"
            onClick={() => setView('admin')}
            className={`px-2 py-1 whitespace-nowrap ${view === 'admin' ? 'text-[#991B1B] font-semibold' : ''}`}
          >
            Gestione Point
          </button>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1">
        {view === 'admin' ? (
          <AdminPanel
            settings={settings}
            availability={availability}
            menu={menu}
            hours={hours}
            overrides={overrides}
            onDataChanged={loadBootstrap}
          />
        ) : view === 'orders' ? (
          <OrdersLookupView
            recentLocalOrders={recentLocalOrders}
            loggedCustomer={loggedCustomer}
            customerOrders={customerOrders}
            onCustomerAuthenticated={(c, orders) => {
              setLoggedCustomer(c);
              setCustomerOrders(orders);
            }}
            onCustomerLogout={() => {
              setLoggedCustomer(null);
              setCustomerOrders([]);
            }}
            onReorderItems={handleReorderItems}
          />
        ) : (
          <>
            {/* HERO SECTION */}
            <section className="border-b border-[#E4E5E7] bg-white">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 lg:py-16">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
                  <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
                    <div className="space-y-4">
                      <p className="text-xs font-medium text-[#525866]">
                        {settings?.point_address || 'Via dei Mille 8, Cesate (MI)'} · Ritiro su prenotazione
                      </p>
                      <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-[#141619] text-balance leading-[1.12]">
                        Pane cotto a legna, pizze al tegamino e gastronomia napoletana
                      </h1>
                      <p className="max-w-xl text-base text-[#525866] leading-relaxed">
                        Ordina dal menu aggiornato del laboratorio Pizz&apos;Orto e aggiungi i pani speciali del Point di Cesate. Scegli la data di ritiro in negozio senza attese al banco.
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
                          onClick={() => setView('orders')}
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
                          Regola ordini (ora attuale {availability?.rome_time || '--:--'})
                        </span>
                        <p className="mt-1 text-sm font-semibold text-[#141619]">
                          {availability?.is_after_cutoff
                            ? `Cut-off ${availability.cutoff_hour}:00 superato · Ritiri da dopodomani`
                            : `Ordina entro le ${availability?.cutoff_hour ?? 18}:00 per ritirare domani`}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-[#525866]">Primo giorno aperto al Point</span>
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
                        alt="Bancone di pane rustico, pizza al tegamino e gastronomia a Cesate"
                        fallbackLabel="Pizz'Orto Point Cesate"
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
                    subtitle: 'Classiche al tegamino · Maxi · Montanare · Calzoni',
                    img: PIZZA_IMG,
                    filter: 'arese_pizze' as SourceFilter,
                  },
                  {
                    title: 'Gastronomia e Fritti',
                    subtitle: 'Lasagne · Parmigiana · Pollo a legna · Arancini',
                    img: GASTRO_IMG,
                    filter: 'cesate_gastro' as SourceFilter,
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

            {/* MENU CATALOG SECTION */}
            <section id="menu-catalogo" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-16 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E4E5E7] pb-5">
                <div>
                  <p className="text-xs text-[#525866]">
                    Listino sincronizzato con pizzorto.it e prodotti locali del Point
                  </p>
                  <h2 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#141619]">
                    Menu Prenotabile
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
                      { id: 'cesate_gastro' as const, label: 'Gastronomia' },
                      { id: 'arese_pizze' as const, label: 'Pizze' },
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
                    const active = item.is_active === 1;
                    const sourceLabel =
                      item.source === 'local'
                        ? 'Esclusiva Point Cesate'
                        : item.source === 'pizzorto_cesate'
                        ? 'Forno & Gastronomia'
                        : 'Pizzeria';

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
                            <div className="flex items-center gap-2 text-xs text-[#525866]">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{sourceLabel}</span>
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
                            {formatEuro(item.price)}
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
                    <p className="text-xs font-medium text-[#525866]">Ritiro programmato</p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#141619]">
                      Come funziona la prenotazione a Cesate
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                    <div className="space-y-1.5">
                      <span className="font-mono text-xs font-semibold text-[#991B1B]">01. Ordina entro le 18:00</span>
                      <p className="text-sm font-semibold text-[#141619]">Prenotazione differita</p>
                      <p className="text-xs text-[#525866] leading-relaxed">
                        Non prepariamo ordini in giornata: ordina entro le 18:00 per il giorno aperto successivo, o dopo le 18:00 per i giorni seguenti.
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
                      <span className="font-mono text-xs font-semibold text-[#991B1B]">03. Ritiro al Point</span>
                      <p className="text-sm font-semibold text-[#141619]">Via dei Mille 8</p>
                      <p className="text-xs text-[#525866] leading-relaxed">
                        Quando il laboratorio consegna al Point ricevi la conferma o ritiri direttamente mostrando il tuo codice ordine.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Live Opening Hours from Admin D1 */}
                <div className="lg:col-span-5 rounded-xl border border-[#E4E5E7] bg-[#F7F7F5] p-6 space-y-4">
                  <h3 className="font-display text-lg font-semibold text-[#141619]">
                    Orari di Apertura · Cesate
                  </h3>
                  <ul className="divide-y divide-[#E4E5E7] text-xs">
                    {[1, 2, 3, 4, 5, 6, 0].map((dow) => {
                      const row = hours.find((h) => h.day_of_week === dow);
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
          <span>
            © {new Date().getFullYear()} {settings?.point_name || "Pizz'Orto Point Cesate"} ·{' '}
            {settings?.point_address || 'Via dei Mille 8, Cesate'}
          </span>
          <div className="flex items-center gap-4">
            <span>Tel. {settings?.point_phone || '+39 392 079 7630'}</span>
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
        cart={cart}
        onUpdateQty={updateCartQty}
        onClearCart={() => setCart([])}
        availability={availability}
        loggedCustomer={loggedCustomer}
        onCustomerAuthenticated={(c, orders) => {
          setLoggedCustomer(c);
          setCustomerOrders(orders);
        }}
        onOrderCreated={handleOrderCreated}
      />
    </div>
  );
}
