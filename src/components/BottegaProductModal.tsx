import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, ShoppingBag, X } from 'lucide-react';
import type {
  LocationId,
  LocationRow,
  MenuItem,
  PublicSettings,
} from '../../shared/types';
import { formatEuro } from '../lib/api';

interface BottegaProductModalProps {
  item: MenuItem;
  fallbackImage: string;
  locations: LocationRow[];
  settings: PublicSettings | null;
  selectedVariantId: string | null;
  onSelectVariant: (variantId: string) => void;
  qtyInCart: number;
  onAddToCart: (
    variantId: string | null,
    variantTitle: string | null,
    unitPrice: number,
    stockMap: Record<LocationId, number>,
    supplierAvailable: boolean
  ) => void;
  onUpdateQty: (delta: number) => void;
  onOpenCart: () => void;
  onClose: () => void;
}

function parseDescription(raw: string | null | undefined): {
  body: string;
  origin: string | null;
} {
  let text = String(raw || '').trim();
  if (!text) return { body: '', origin: null };

  let origin: string | null = null;
  const originMatch = /\(\s*Origine\s*:\s*([^)]+)\)\s*$/i.exec(text);
  if (originMatch) {
    origin = originMatch[1].trim();
    text = text.slice(0, originMatch.index).trim();
  }

  // Migliora leggibilità quando le frasi del catalogo fornitore mancano di spazio dopo il punto
  text = text
    .replace(/([.!?])([A-ZÀ-Ü])/g, '$1 $2')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { body: text, origin };
}

export const BottegaProductModal: React.FC<BottegaProductModalProps> = ({
  item,
  fallbackImage,
  locations,
  settings,
  selectedVariantId,
  onSelectVariant,
  qtyInCart,
  onAddToCart,
  onUpdateQty,
  onOpenCart,
  onClose,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const variants = item.variants || [];
  const activeVariant = useMemo(
    () =>
      selectedVariantId
        ? variants.find((v) => v.external_variant_id === selectedVariantId) || null
        : null,
    [variants, selectedVariantId]
  );

  const displayImage = activeVariant?.image_url || item.image_url || fallbackImage;

  useEffect(() => {
    setImgFailed(false);
  }, [displayImage, item.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const unitPrice = activeVariant ? activeVariant.price : item.price;
  const stockMap: Record<LocationId, number> =
    activeVariant?.stock_by_warehouse ||
    item.stock_by_warehouse || { cesate: 0, garbagnate: 0, arese: 0 };

  const enabledLocationIds: LocationId[] =
    item.enabled_locations && item.enabled_locations.length > 0
      ? item.enabled_locations
      : ['cesate', 'garbagnate', 'arese'];

  const totalReadyQty = enabledLocationIds.reduce(
    (sum, lid) => sum + (stockMap[lid] ?? 0),
    0
  );

  const supAvail =
    (activeVariant?.availability || item.supplier_availability || 'in_stock') !== 'out_of_stock' &&
    Number(item.is_orderable ?? 1) !== 0;
  const isSoldOut = !supAvail && totalReadyQty <= 0;

  const { body: cleanDescription, origin } = useMemo(
    () => parseDescription(item.description),
    [item.description]
  );

  const sku = activeVariant?.sku || item.supplier_sku || item.external_id || null;
  const deliveryFee = settings?.bottega?.delivery_fee ?? 5;
  const freeThreshold = settings?.bottega?.free_delivery_threshold ?? 50;
  const nextBatchWeek = settings?.bottega?.next_batch_week || 'Settimanale';
  const cutoffLabel = settings?.bottega?.cutoff_label || 'Lunedì entro le 13:00';

  const variantOptions = useMemo(() => {
    if (!activeVariant?.options_json) return [] as Array<[string, string]>;
    try {
      const parsed = JSON.parse(activeVariant.options_json) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') return [] as Array<[string, string]>;
      return Object.entries(parsed)
        .filter(([k, v]) => Boolean(k.trim()) && Boolean(String(v ?? '').trim()))
        .map(([k, v]) => [k, String(v)] as [string, string]);
    } catch {
      return [] as Array<[string, string]>;
    }
  }, [activeVariant]);

  const locationMap = useMemo(
    () => new Map(locations.map((loc) => [loc.id, loc])),
    [locations]
  );

  const enabledPointLabels = enabledLocationIds
    .map((lid) => locationMap.get(lid)?.short_name || lid)
    .join(' · ');

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#141619]/60 p-0 sm:p-6 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bottega-product-modal-title"
      onClick={onClose}
    >
      <div
        className="relative flex h-[92dvh] lg:h-[min(86vh,760px)] w-full max-w-4xl flex-col lg:flex-row overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[#E4E5E7] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Chiudi scheda prodotto"
          className="absolute right-3 top-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-[#E4E5E7] bg-white/95 text-[#141619] hover:bg-[#F7F7F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B] transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Desktop Left column: Fixed studio product image */}
        <div className="hidden lg:flex lg:w-[44%] shrink-0 items-center justify-center bg-[#F7F7F5] border-r border-[#E4E5E7] p-8">
          {!imgFailed && displayImage ? (
            <img
              src={displayImage}
              alt={item.name}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <div className="flex h-56 w-full flex-col items-center justify-center gap-2 text-center text-[#525866]">
              <ShoppingBag className="h-8 w-8 opacity-40" />
              <span className="text-xs font-medium">{item.name}</span>
            </div>
          )}
        </div>

        {/* Right column (or full column on mobile/tablet): scrollable body + pinned purchase footer */}
        <div className="flex min-h-0 flex-1 flex-col bg-white">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {/* Mobile / Tablet studio product image inside scroll flow */}
            <div className="flex lg:hidden items-center justify-center bg-[#F7F7F5] border-b border-[#E4E5E7] p-6">
              {!imgFailed && displayImage ? (
                <img
                  src={displayImage}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="max-h-60 sm:max-h-72 w-full object-contain"
                />
              ) : (
                <div className="flex h-44 w-full flex-col items-center justify-center gap-2 text-center text-[#525866]">
                  <ShoppingBag className="h-8 w-8 opacity-40" />
                  <span className="text-xs font-medium">{item.name}</span>
                </div>
              )}
            </div>

            <div className="px-5 sm:px-7 pt-6 pb-8 space-y-6">
            {/* Header & unboxed metadata */}
            <div className="space-y-2 pr-10">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#525866]">
                <span>{item.category}</span>
                {origin && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Origine: {origin}</span>
                  </>
                )}
                {sku && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">Cod. {sku}</span>
                  </>
                )}
              </div>

              <h2
                id="bottega-product-modal-title"
                className="font-display text-2xl sm:text-[28px] font-semibold tracking-tight text-[#141619] leading-snug text-balance"
              >
                {item.name}
              </h2>

              {item.supplier_name && (
                <p className="text-xs text-[#525866]">
                  Produttore:{' '}
                  <span className="font-medium text-[#141619]">{item.supplier_name}</span>
                  {item.region ? ` · ${item.region}` : ''}
                </p>
              )}
              {(item.format || item.unit_measure || item.pack_quantity) && (
                <p className="text-xs text-[#525866]">
                  {[
                    item.format,
                    item.unit_measure,
                    item.pack_quantity && item.pack_quantity > 1
                      ? `Confezione da ${item.pack_quantity}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>

            {/* Price & primary availability summary */}
            <div className="flex flex-wrap items-baseline justify-between gap-3 border-y border-[#E4E5E7] py-4">
              <div>
                <p className="font-mono text-2xl font-semibold text-[#141619] tabular-nums">
                  {formatEuro(unitPrice)}
                </p>
                <p className="text-xs text-[#525866]">Prezzo unico multi-sede · IVA inclusa</p>
              </div>
              <div className="text-right">
                {totalReadyQty > 0 ? (
                  <>
                    <p className="text-xs font-semibold text-emerald-700">
                      Pronta consegna ({totalReadyQty} disp.)
                    </p>
                    <p className="text-[11px] text-[#525866]">
                      Disponibile subito in sede
                    </p>
                  </>
                ) : supAvail ? (
                  <>
                    <p className="text-xs font-semibold text-[#141619]">
                      Su ordinazione · Lotto {nextBatchWeek}
                    </p>
                    <p className="text-[11px] text-[#525866]">
                      Chiusura ordini: {cutoffLabel}
                    </p>
                  </>
                ) : (
                  <p className="text-xs font-semibold text-[#991B1B]">
                    Momentaneamente esaurito
                  </p>
                )}
              </div>
            </div>

            {/* Variants selector if present */}
            {variants.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#141619]">
                  Seleziona formato / variante
                </p>
                <div className="flex flex-wrap gap-2">
                  {variants.map((v) => {
                    const active = v.external_variant_id === selectedVariantId;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => onSelectVariant(v.external_variant_id)}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-[#141619] bg-[#141619] text-white'
                            : 'border-[#E4E5E7] bg-[#F7F7F5] text-[#141619] hover:border-[#9CA3AF]'
                        }`}
                      >
                        {v.title} · <span className="font-mono tabular-nums">{formatEuro(v.price)}</span>
                      </button>
                    );
                  })}
                </div>
                {variantOptions.length > 0 && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-[#525866]">
                    {variantOptions.map(([k, v]) => (
                      <span key={k}>
                        {k}: <strong className="font-medium text-[#141619]">{v}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Full product description */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#141619]">Descrizione prodotto</h3>
              {cleanDescription ? (
                <p className="text-sm text-[#3F4450] leading-relaxed whitespace-pre-line">
                  {cleanDescription}
                </p>
              ) : (
                <p className="text-sm text-[#525866]">
                  Prodotto artigianale selezionato per la Bottega Tipica Pizz&apos;Orto.
                </p>
              )}
            </div>

            {/* Detailed Point availability & delivery specifications */}
            <div className="space-y-3 border-t border-[#E4E5E7] pt-5">
              <h3 className="text-xs font-semibold text-[#141619]">
                Disponibilità nei Point &amp; Consegna
              </h3>
              <dl className="divide-y divide-[#F0F0EE] text-xs">
                {enabledLocationIds.map((lid) => {
                  const loc = locationMap.get(lid);
                  const qtyLoc = stockMap[lid] ?? 0;
                  return (
                    <div
                      key={lid}
                      className="flex items-center justify-between gap-4 py-2.5"
                    >
                      <dt className="text-[#525866]">
                        {loc?.name || lid}
                        {lid === 'garbagnate' ? ' (Hub)' : ''}
                      </dt>
                      <dd className="text-right font-medium tabular-nums">
                        {qtyLoc > 0 ? (
                          <span className="text-emerald-700">
                            Pronta consegna ({qtyLoc} disp.)
                          </span>
                        ) : supAvail ? (
                          <span className="text-[#141619]">Su ordinazione</span>
                        ) : (
                          <span className="text-[#525866]">Non disponibile</span>
                        )}
                      </dd>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#525866]">Ritiro nei Point</dt>
                  <dd className="text-right font-medium text-emerald-700">
                    Gratuito ({enabledPointLabels})
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#525866]">Consegna a domicilio</dt>
                  <dd className="text-right font-medium text-[#141619] tabular-nums">
                    {formatEuro(deliveryFee)} · Gratis da {formatEuro(freeThreshold)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#525866]">Lotto cumulativo</dt>
                  <dd className="text-right font-medium text-[#141619]">
                    {nextBatchWeek} · {cutoffLabel}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#525866]">Modalità pagamento</dt>
                  <dd className="text-right font-medium text-[#141619]">
                    Online anticipato alla conferma
                  </dd>
                </div>
              </dl>
            </div>
            </div>
          </div>

          {/* Sticky contiguous purchase footer */}
          <div className="shrink-0 border-t border-[#E4E5E7] bg-[#F7F7F5] px-5 sm:px-7 py-4">
            {isSoldOut ? (
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-[#525866]">
                  Prodotto momentaneamente esaurito
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[#E4E5E7] bg-white px-4 py-2.5 text-xs font-medium text-[#141619] hover:bg-[#EBECE8] whitespace-nowrap"
                >
                  Torna al catalogo
                </button>
              </div>
            ) : qtyInCart === 0 ? (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <span className="block font-mono text-lg font-semibold text-[#141619] tabular-nums">
                    {formatEuro(unitPrice)}
                  </span>
                  <span className="text-[11px] text-[#525866]">IVA inclusa</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAddToCart(
                      selectedVariantId,
                      activeVariant?.title || null,
                      unitPrice,
                      stockMap,
                      supAvail
                    )
                  }
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#141619] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#272A30] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B] transition-colors whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  Aggiungi al carrello
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateQty(-1)}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4E5E7] bg-white text-[#141619] hover:bg-[#EBECE8]"
                    aria-label={`Riduci quantità di ${item.name}`}
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-8 text-center font-mono text-base font-semibold text-[#141619] tabular-nums">
                    {qtyInCart}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty(1)}
                    className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#141619] text-white hover:bg-[#272A30]"
                    aria-label={`Aumenta quantità di ${item.name}`}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                  <span className="ml-2 font-mono text-sm font-semibold text-[#141619] tabular-nums">
                    {formatEuro(unitPrice * qtyInCart)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCart();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#991B1B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1D1D] transition-colors whitespace-nowrap"
                >
                  <ShoppingBag className="h-4 w-4" />
                  Vai al carrello
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
