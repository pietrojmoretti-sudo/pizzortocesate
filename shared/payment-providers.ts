import { getDropSyncConfig, type DropSyncEnv } from './dropsync-client';
import { AppError } from './security';
import type { OrderRow, PaymentCapabilities, PaymentProvider } from './types';

export interface PaymentEnv {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  REVOLUT_API_KEY?: string;
  REVOLUT_WEBHOOK_SECRET?: string;
  REVOLUT_ENV?: string;
  SATISPAY_KEY_ID?: string;
  SATISPAY_PRIVATE_KEY?: string;
  SATISPAY_ENV?: string;
  PAYMENT_DEMO_MODE?: string;
  APP_URL?: string;
}

export interface CheckoutSessionResult {
  provider: PaymentProvider;
  session_id: string;
  checkout_url: string;
  amount_cents: number;
  currency: string;
}

export interface VerifiedSessionResult {
  paid: boolean;
  status: 'paid' | 'pending' | 'failed' | 'expired';
  provider: PaymentProvider;
  session_id: string;
  payment_intent: string | null;
  amount_cents: number;
  currency: string;
  order_id?: string;
  order_code?: string;
}

export function cleanPaymentEnvValue(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^x+$/i.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'placeholder' || lower === 'changeme' || lower.startsWith('your-')) {
    return '';
  }
  return trimmed;
}

export function getPaymentCapabilities(env: PaymentEnv & DropSyncEnv): PaymentCapabilities {
  const stripe = Boolean(cleanPaymentEnvValue(env.STRIPE_SECRET_KEY));
  const dsCfg = getDropSyncConfig(env);
  const dropsync_stripe = Boolean(dsCfg.configured);
  const dropsync_checkout_mode = dsCfg.checkoutMode;
  const revolut = Boolean(cleanPaymentEnvValue(env.REVOLUT_API_KEY));
  const satispay = Boolean(
    cleanPaymentEnvValue(env.SATISPAY_KEY_ID) && cleanPaymentEnvValue(env.SATISPAY_PRIVATE_KEY)
  );
  const demo_mode = cleanPaymentEnvValue(env.PAYMENT_DEMO_MODE).toLowerCase() === 'true';

  const active_providers: PaymentProvider[] = [];
  if (stripe) active_providers.push('stripe');
  if (revolut) active_providers.push('revolut');
  if (satispay) active_providers.push('satispay');
  if (demo_mode) active_providers.push('demo');

  return {
    stripe,
    dropsync_stripe,
    dropsync_checkout_mode,
    revolut,
    satispay,
    demo_mode,
    active_providers,
  };
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const normA = a.toLowerCase();
  const normB = b.toLowerCase();
  if (normA.length !== normB.length) return false;
  let diff = 0;
  for (let i = 0; i < normA.length; i += 1) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Base64(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  const bytes = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function signSatispayHeaders(
  keyId: string,
  privateKeyPem: string,
  method: string,
  path: string,
  host: string,
  body: string
): Promise<Record<string, string>> {
  const dateStr = new Date().toUTCString();
  const digest = `SHA-256=${await sha256Base64(body)}`;
  const signingString = [
    `(request-target): ${method.toLowerCase()} ${path}`,
    `host: ${host}`,
    `date: ${dateStr}`,
    `digest: ${digest}`,
  ].join('\n');

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signatureBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingString)
  );
  const sigBytes = new Uint8Array(signatureBuf);
  let bin = '';
  for (let i = 0; i < sigBytes.length; i += 1) {
    bin += String.fromCharCode(sigBytes[i]);
  }
  const signatureB64 = btoa(bin);

  return {
    Host: host,
    Date: dateStr,
    Digest: digest,
    Authorization: `Signature keyId="${keyId}", algorithm="rsa-sha256", headers="(request-target) host date digest", signature="${signatureB64}"`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

export async function createCheckoutForOrder(
  env: PaymentEnv,
  order: OrderRow,
  provider: PaymentProvider,
  appOrigin: string,
  orderToken?: string
): Promise<CheckoutSessionResult> {
  const origin = (appOrigin || cleanPaymentEnvValue(env.APP_URL) || 'http://localhost:3000').replace(/\/+$/, '');
  const amountCents = Math.round(Number(order.total_amount) * 100);
  if (amountCents <= 0) {
    throw new AppError('Importo ordine non valido per il pagamento online.', 400);
  }

  const tokenQuery = orderToken ? `&token=${encodeURIComponent(orderToken)}` : '';

  const itemsSummary = (order.items || [])
    .map((i) => `${i.quantity}x ${i.item_name}`)
    .join(', ')
    .slice(0, 450);

  if (provider === 'stripe') {
    const secret = cleanPaymentEnvValue(env.STRIPE_SECRET_KEY);
    if (!secret) throw new AppError('Stripe non è ancora configurato (STRIPE_SECRET_KEY mancante).', 400);

    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('client_reference_id', order.id);
    params.set(
      'success_url',
      `${origin}/?payment=success&code=${encodeURIComponent(order.order_code)}&provider=stripe&session_id={CHECKOUT_SESSION_ID}${tokenQuery}`
    );
    params.set(
      'cancel_url',
      `${origin}/?payment=cancel&code=${encodeURIComponent(order.order_code)}&provider=stripe${tokenQuery}`
    );
    params.set('line_items[0][price_data][currency]', 'eur');
    params.set('line_items[0][price_data][unit_amount]', String(amountCents));
    params.set(
      'line_items[0][price_data][product_data][name]',
      `Ordine ${order.order_code} · ${order.location_name || "Pizz'Orto"}`
    );
    if (itemsSummary) {
      params.set('line_items[0][price_data][product_data][description]', itemsSummary);
    }
    params.set('line_items[0][quantity]', '1');
    params.set('metadata[order_id]', order.id);
    params.set('metadata[order_code]', order.order_code);
    params.set('metadata[location_id]', order.location_id);
    if (order.customer_email) {
      params.set('customer_email', order.customer_email);
    }

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    const data = (await res.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.id || !data.url) {
      throw new Error(data.error?.message || `Errore creazione sessione Stripe (${res.status})`);
    }
    return {
      provider: 'stripe',
      session_id: data.id,
      checkout_url: data.url,
      amount_cents: amountCents,
      currency: 'EUR',
    };
  }

  if (provider === 'revolut') {
    const apiKey = cleanPaymentEnvValue(env.REVOLUT_API_KEY);
    if (!apiKey) throw new AppError('Revolut Business non è ancora configurato (REVOLUT_API_KEY mancante).', 400);

    const isSandbox = cleanPaymentEnvValue(env.REVOLUT_ENV).toLowerCase() === 'sandbox';
    const baseUrl = isSandbox
      ? 'https://sandbox-merchant.revolut.com'
      : 'https://merchant.revolut.com';

    const payload: Record<string, unknown> = {
      amount: amountCents,
      currency: 'EUR',
      description: `Ordine ${order.order_code} (${order.location_name || order.location_id})${itemsSummary ? ` - ${itemsSummary}` : ''}`.slice(0, 255),
      merchant_order_ext_ref: order.order_code,
      redirect_url: `${origin}/?payment=success&code=${encodeURIComponent(order.order_code)}&provider=revolut${tokenQuery}`,
      metadata: {
        order_id: order.id,
        order_code: order.order_code,
        location_id: order.location_id,
      },
    };
    if (order.customer_email) {
      payload.customer = { email: order.customer_email };
    }

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Revolut-Api-Version': '2024-09-01',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      id?: string;
      checkout_url?: string;
      message?: string;
    };
    if (!res.ok || !data.id || !data.checkout_url) {
      throw new Error(data.message || `Errore creazione ordine Revolut (${res.status})`);
    }
    return {
      provider: 'revolut',
      session_id: data.id,
      checkout_url: data.checkout_url,
      amount_cents: amountCents,
      currency: 'EUR',
    };
  }

  if (provider === 'satispay') {
    const keyId = cleanPaymentEnvValue(env.SATISPAY_KEY_ID);
    const privateKey = cleanPaymentEnvValue(env.SATISPAY_PRIVATE_KEY);
    if (!keyId || !privateKey) {
      throw new AppError('Satispay non è ancora configurato (SATISPAY_KEY_ID / SATISPAY_PRIVATE_KEY mancanti).', 400);
    }

    const isSandbox = cleanPaymentEnvValue(env.SATISPAY_ENV).toLowerCase() === 'sandbox';
    const host = isSandbox ? 'staging.authservices.satispay.com' : 'authservices.satispay.com';
    const path = '/g_business/v1/payments';
    const body = JSON.stringify({
      flow: 'MATCH_CODE',
      amount_unit: amountCents,
      currency: 'EUR',
      external_code: order.order_code,
      callback_url: `${origin}/api/webhooks/satispay?order_code=${encodeURIComponent(order.order_code)}&payment_id={uuid}`,
      redirect_url: `${origin}/?payment=success&code=${encodeURIComponent(order.order_code)}&provider=satispay${tokenQuery}`,
      metadata: {
        order_id: order.id,
        order_code: order.order_code,
        location_id: order.location_id,
      },
    });

    const headers = await signSatispayHeaders(keyId, privateKey, 'POST', path, host, body);
    const res = await fetch(`https://${host}${path}`, {
      method: 'POST',
      headers,
      body,
    });
    const data = (await res.json()) as {
      id?: string;
      redirect_url?: string;
      message?: string;
    };
    if (!res.ok || !data.id || !data.redirect_url) {
      throw new Error(data.message || `Errore creazione pagamento Satispay (${res.status})`);
    }
    return {
      provider: 'satispay',
      session_id: data.id,
      checkout_url: data.redirect_url,
      amount_cents: amountCents,
      currency: 'EUR',
    };
  }

  if (provider === 'demo') {
    if (cleanPaymentEnvValue(env.PAYMENT_DEMO_MODE).toLowerCase() !== 'true') {
      throw new AppError('Modalità demo pagamenti non abilitata.', 400);
    }
    const sessionId = `demo_${order.id}_${Date.now()}`;
    return {
      provider: 'demo',
      session_id: sessionId,
      checkout_url: `${origin}/?payment=demo_checkout&code=${encodeURIComponent(order.order_code)}&provider=demo&session_id=${encodeURIComponent(sessionId)}${tokenQuery}`,
      amount_cents: amountCents,
      currency: 'EUR',
    };
  }

  throw new AppError(`Provider di pagamento non supportato: ${provider}`, 400);
}

export async function verifyProviderSession(
  env: PaymentEnv,
  provider: PaymentProvider,
  sessionId: string
): Promise<VerifiedSessionResult> {
  if (provider === 'stripe') {
    const secret = cleanPaymentEnvValue(env.STRIPE_SECRET_KEY);
    if (!secret) throw new AppError('Stripe non configurato.', 400);
    const res = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
      {
        headers: { Authorization: `Bearer ${secret}` },
      }
    );
    const data = (await res.json()) as {
      id?: string;
      payment_status?: string;
      status?: string;
      amount_total?: number;
      currency?: string;
      payment_intent?: string;
      client_reference_id?: string;
      metadata?: Record<string, string>;
      error?: { message?: string };
    };
    if (!res.ok || !data.id) {
      throw new Error(data.error?.message || `Verifica sessione Stripe fallita (${res.status})`);
    }
    const isPaid = data.payment_status === 'paid';
    const isExpired = data.status === 'expired';
    return {
      paid: isPaid,
      status: isPaid ? 'paid' : isExpired ? 'expired' : 'pending',
      provider: 'stripe',
      session_id: data.id,
      payment_intent: typeof data.payment_intent === 'string' ? data.payment_intent : null,
      amount_cents: Number(data.amount_total ?? 0),
      currency: String(data.currency || 'eur').toUpperCase(),
      order_id: data.metadata?.order_id || data.client_reference_id,
      order_code: data.metadata?.order_code,
    };
  }

  if (provider === 'revolut') {
    const apiKey = cleanPaymentEnvValue(env.REVOLUT_API_KEY);
    if (!apiKey) throw new AppError('Revolut non configurato.', 400);
    const isSandbox = cleanPaymentEnvValue(env.REVOLUT_ENV).toLowerCase() === 'sandbox';
    const baseUrl = isSandbox
      ? 'https://sandbox-merchant.revolut.com'
      : 'https://merchant.revolut.com';
    const res = await fetch(`${baseUrl}/api/orders/${encodeURIComponent(sessionId)}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Revolut-Api-Version': '2024-09-01',
      },
    });
    const data = (await res.json()) as {
      id?: string;
      state?: string;
      amount?: number;
      currency?: string;
      merchant_order_ext_ref?: string;
      metadata?: Record<string, string>;
      message?: string;
    };
    if (!res.ok || !data.id) {
      throw new AppError(data.message || `Verifica ordine Revolut fallita (${res.status})`, 400);
    }
    const state = (data.state || '').toUpperCase();
    const isPaid = state === 'COMPLETED' || state === 'AUTHORISED';
    const isFailed = state === 'FAILED' || state === 'CANCELLED';
    return {
      paid: isPaid,
      status: isPaid ? 'paid' : isFailed ? 'failed' : 'pending',
      provider: 'revolut',
      session_id: data.id,
      payment_intent: data.id,
      amount_cents: Number(data.amount ?? 0),
      currency: String(data.currency || 'EUR').toUpperCase(),
      order_id: data.metadata?.order_id,
      order_code: data.metadata?.order_code || data.merchant_order_ext_ref,
    };
  }

  if (provider === 'satispay') {
    const keyId = cleanPaymentEnvValue(env.SATISPAY_KEY_ID);
    const privateKey = cleanPaymentEnvValue(env.SATISPAY_PRIVATE_KEY);
    if (!keyId || !privateKey) throw new AppError('Satispay non configurato.', 400);
    const isSandbox = cleanPaymentEnvValue(env.SATISPAY_ENV).toLowerCase() === 'sandbox';
    const host = isSandbox ? 'staging.authservices.satispay.com' : 'authservices.satispay.com';
    const path = `/g_business/v1/payments/${encodeURIComponent(sessionId)}`;
    const headers = await signSatispayHeaders(keyId, privateKey, 'GET', path, host, '');
    const res = await fetch(`https://${host}${path}`, { method: 'GET', headers });
    const data = (await res.json()) as {
      id?: string;
      status?: string;
      amount_unit?: number;
      currency?: string;
      external_code?: string;
      metadata?: Record<string, string>;
      message?: string;
    };
    if (!res.ok || !data.id) {
      throw new AppError(data.message || `Verifica pagamento Satispay fallita (${res.status})`, 400);
    }
    const st = (data.status || '').toUpperCase();
    const isPaid = st === 'ACCEPTED';
    const isFailed = st === 'CANCELED' || st === 'CANCELLED';
    return {
      paid: isPaid,
      status: isPaid ? 'paid' : isFailed ? 'failed' : 'pending',
      provider: 'satispay',
      session_id: data.id,
      payment_intent: data.id,
      amount_cents: Number(data.amount_unit ?? 0),
      currency: String(data.currency || 'EUR').toUpperCase(),
      order_id: data.metadata?.order_id,
      order_code: data.metadata?.order_code || data.external_code,
    };
  }

  throw new AppError(`Verifica sessione non supportata per ${provider}`, 400);
}

export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string | undefined
): Promise<boolean> {
  const secret = cleanPaymentEnvValue(webhookSecret);
  if (!secret) return false;
  if (!signatureHeader) return false;

  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;
  const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - tsNum);
  if (ageSeconds > 300) return false;

  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return signatures.some((sig) => timingSafeEqualHex(sig, expected));
}

export async function verifyRevolutWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  webhookSecret: string | undefined,
  maxAgeSeconds = 300
): Promise<boolean> {
  const secret = cleanPaymentEnvValue(webhookSecret);
  if (!secret || !signatureHeader || !timestampHeader) return false;

  const trimmedTs = timestampHeader.trim();
  if (!/^\d+$/.test(trimmedTs)) return false;
  const rawTsNum = Number(trimmedTs);
  if (!Number.isFinite(rawTsNum) || rawTsNum <= 0) return false;
  // Revolut sends epoch milliseconds (13 digits) or seconds (10 digits)
  const tsSeconds = rawTsNum > 1e12 ? Math.floor(rawTsNum / 1000) : rawTsNum;
  const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - tsSeconds);
  if (ageSeconds > maxAgeSeconds) return false;

  const expectedHex = await hmacSha256Hex(secret, `v1.${trimmedTs}.${rawBody}`);
  const sigs = signatureHeader.split(',').map((s) => s.trim());
  return sigs.some((s) => {
    const cleaned = s.startsWith('v1=') ? s.slice(3) : s;
    return timingSafeEqualHex(cleaned, expectedHex);
  });
}
