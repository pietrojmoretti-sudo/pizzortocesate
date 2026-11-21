import type { DbClient } from './db-adapter';
import type { AdminRole, AdminSessionUser, LocationId } from './types';

export const PBKDF2_ITERATIONS = 100_000;
export const PBKDF2_HASH_ALGO = 'SHA-256';
export const PBKDF2_PREFIX = `pbkdf2_sha256$${PBKDF2_ITERATIONS}$`;

export const ADMIN_COOKIE_NAME = 'pizzorto_admin_session';
export const CUSTOMER_COOKIE_NAME = 'pizzorto_customer_session';

export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours
export const CUSTOMER_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const ORDER_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60; // 90 days

export class AppError extends Error {
  status: number;
  retryAfterSeconds?: number;

  constructor(message: string, status = 400, retryAfterSeconds?: number) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function cleanSecretEnvValue(value: string | undefined): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^x+$/i.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'placeholder' || lower === 'changeme' || lower.startsWith('your-')) {
    return '';
  }
  return trimmed;
}

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export function buildSecurityHeaders(_isHttps = false): Record<string, string> {
  return {
    ...SECURITY_HEADERS,
  };
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const norm = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function randomTokenHex(byteCount = 16): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function derivePbkdf2Bits(
  secret: string,
  saltBytes: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as unknown as BufferSource,
      iterations,
      hash: PBKDF2_HASH_ALGO,
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

export async function hashSecretPbkdf2(plainSecret: string): Promise<{
  encoded: string;
  salt: string;
  hash: string;
}> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const hashBytes = await derivePbkdf2Bits(plainSecret, saltBytes, PBKDF2_ITERATIONS);
  const salt = bytesToBase64Url(saltBytes);
  const hash = bytesToBase64Url(hashBytes);
  return {
    encoded: `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt}$${hash}`,
    salt,
    hash,
  };
}

export async function verifySecretPbkdf2(
  plainSecret: string,
  encodedOrHash: string,
  separateSalt?: string | null
): Promise<boolean> {
  if (!plainSecret || !encodedOrHash) return false;

  if (encodedOrHash.startsWith('pbkdf2_sha256$')) {
    const parts = encodedOrHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltB64 = parts[2];
    const expectedHash = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) return false;
    try {
      const saltBytes = base64UrlToBytes(saltB64);
      const derived = await derivePbkdf2Bits(plainSecret, saltBytes, iterations);
      return timingSafeEqualString(bytesToBase64Url(derived), expectedHash);
    } catch {
      return false;
    }
  }

  if (separateSalt) {
    try {
      const saltBytes = base64UrlToBytes(separateSalt);
      const derived = await derivePbkdf2Bits(plainSecret, saltBytes, PBKDF2_ITERATIONS);
      return timingSafeEqualString(bytesToBase64Url(derived), encodedOrHash);
    } catch {
      return false;
    }
  }

  return false;
}

let cachedDbSessionSecret: string | null = null;

export function resetSessionSecretCacheForTests(): void {
  cachedDbSessionSecret = null;
}

export async function resolveSessionSecret(
  db: DbClient,
  env?: { SESSION_SECRET?: string; ADMIN_PASSCODE?: string }
): Promise<string> {
  const envSecret = cleanSecretEnvValue(env?.SESSION_SECRET);
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }

  if (cachedDbSessionSecret) {
    return cachedDbSessionSecret;
  }

  try {
    const row = await db.first<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      ['session_hmac_secret']
    );
    if (row?.value && row.value.length >= 32) {
      cachedDbSessionSecret = row.value;
      return row.value;
    }
  } catch {
    // settings table might not exist yet
  }

  const generated = randomTokenHex(32);
  try {
    const now = new Date().toISOString();
    await db.run(
      'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['session_hmac_secret', generated, now]
    );
    const persisted = await db.first<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      ['session_hmac_secret']
    );
    cachedDbSessionSecret = persisted?.value || generated;
    return cachedDbSessionSecret;
  } catch {
    return cleanSecretEnvValue(env?.ADMIN_PASSCODE) || generated;
  }
}

async function hmacSignBase64Url(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function signPayloadToken<T extends Record<string, unknown>>(
  secret: string,
  payload: T
): Promise<string> {
  const json = JSON.stringify(payload);
  const body = bytesToBase64Url(new TextEncoder().encode(json));
  const sig = await hmacSignBase64Url(secret, body);
  return `${body}.${sig}`;
}

async function verifyPayloadToken<T extends { exp?: number }>(
  secret: string,
  token: string
): Promise<T | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = await hmacSignBase64Url(secret, body);
  if (!timingSafeEqualString(sig, expectedSig)) return null;

  try {
    const jsonBytes = base64UrlToBytes(body);
    const payload = JSON.parse(new TextDecoder().decode(jsonBytes)) as T;
    if (typeof payload.exp === 'number') {
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec >= payload.exp) return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export interface AdminTokenClaims {
  typ: 'admin';
  jti: string;
  sub: string;
  name: string;
  role: AdminRole;
  loc: LocationId | null;
  ver: number;
  iat: number;
  exp: number;
}

export async function signAdminSessionToken(
  secret: string,
  user: AdminSessionUser,
  tokenVersion = 1
): Promise<{ token: string; claims: AdminTokenClaims }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: AdminTokenClaims = {
    typ: 'admin',
    jti: `adm_${randomTokenHex(12)}`,
    sub: user.id,
    name: user.name,
    role: user.role,
    loc: user.location_id,
    ver: tokenVersion,
    iat: nowSec,
    exp: nowSec + ADMIN_SESSION_TTL_SECONDS,
  };
  const token = await signPayloadToken(secret, claims as unknown as Record<string, unknown>);
  return { token, claims };
}

export async function verifyAdminSessionToken(
  secret: string,
  token: string
): Promise<AdminTokenClaims | null> {
  const claims = await verifyPayloadToken<AdminTokenClaims>(secret, token);
  if (!claims || claims.typ !== 'admin' || !claims.sub || !claims.jti || !claims.role) {
    return null;
  }
  return claims;
}

export interface CustomerTokenClaims {
  typ: 'customer';
  jti: string;
  sub: string;
  iat: number;
  exp: number;
}

export async function signCustomerSessionToken(
  secret: string,
  customerId: string
): Promise<{ token: string; claims: CustomerTokenClaims }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: CustomerTokenClaims = {
    typ: 'customer',
    jti: `cst_${randomTokenHex(12)}`,
    sub: customerId,
    iat: nowSec,
    exp: nowSec + CUSTOMER_SESSION_TTL_SECONDS,
  };
  const token = await signPayloadToken(secret, claims as unknown as Record<string, unknown>);
  return { token, claims };
}

export async function verifyCustomerSessionToken(
  secret: string,
  token: string
): Promise<CustomerTokenClaims | null> {
  const claims = await verifyPayloadToken<CustomerTokenClaims>(secret, token);
  if (!claims || claims.typ !== 'customer' || !claims.sub || !claims.jti) {
    return null;
  }
  return claims;
}

export interface OrderAccessTokenClaims {
  typ: 'order';
  oid: string;
  code: string;
  iat: number;
  exp: number;
}

export async function signOrderAccessToken(
  secret: string,
  orderId: string,
  orderCode: string
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: OrderAccessTokenClaims = {
    typ: 'order',
    oid: orderId,
    code: orderCode.trim().toUpperCase(),
    iat: nowSec,
    exp: nowSec + ORDER_TOKEN_TTL_SECONDS,
  };
  return signPayloadToken(secret, claims as unknown as Record<string, unknown>);
}

export async function verifyOrderAccessToken(
  secret: string,
  token: string,
  expectedOrderId?: string,
  expectedOrderCode?: string
): Promise<OrderAccessTokenClaims | null> {
  const claims = await verifyPayloadToken<OrderAccessTokenClaims>(secret, token);
  if (!claims || claims.typ !== 'order' || !claims.oid || !claims.code) return null;
  if (expectedOrderId && claims.oid !== expectedOrderId) return null;
  if (expectedOrderCode && claims.code !== expectedOrderCode.trim().toUpperCase()) return null;
  return claims;
}

export function parseCookieHeader(cookieHeader: string | null | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name) {
      try {
        cookies[name] = decodeURIComponent(val);
      } catch {
        cookies[name] = val;
      }
    }
  }
  return cookies;
}

export function serializeSetCookie(options: {
  name: string;
  value: string;
  path: string;
  maxAgeSeconds: number;
  secure: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
  partitioned?: boolean;
}): string {
  const sameSite = options.sameSite || 'Lax';
  const parts = [
    `${options.name}=${encodeURIComponent(options.value)}`,
    `Path=${options.path}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    'HttpOnly',
    `SameSite=${sameSite}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  if (options.partitioned && options.secure && sameSite === 'None') {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

export async function isTokenRevoked(db: DbClient, jti: string): Promise<boolean> {
  try {
    const row = await db.first<{ jti: string }>(
      'SELECT jti FROM revoked_tokens WHERE jti = ?',
      [jti]
    );
    return Boolean(row);
  } catch {
    return false;
  }
}

export async function revokeToken(
  db: DbClient,
  jti: string,
  expUnixSeconds: number
): Promise<void> {
  const nowIsoStr = new Date().toISOString();
  const expIsoStr = new Date(expUnixSeconds * 1000).toISOString();
  await db.run(
    'INSERT OR IGNORE INTO revoked_tokens (jti, expires_at, revoked_at) VALUES (?, ?, ?)',
    [jti, expIsoStr, nowIsoStr]
  );
  // Opportunistic cleanup of expired revocations
  await db.run('DELETE FROM revoked_tokens WHERE expires_at < ?', [nowIsoStr]).catch(() => {});
}

export async function recordSecurityAudit(
  db: DbClient,
  eventType: string,
  details: Record<string, unknown>,
  actorId?: string | null,
  rawIp?: string | null
): Promise<void> {
  try {
    const ipHash = rawIp ? (await sha256Hex(`ip:${rawIp}`)).slice(0, 24) : null;
    await db.run(
      `INSERT INTO security_audit_logs (id, event_type, actor_id, ip_hash, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        `sec_${Date.now()}_${randomTokenHex(4)}`,
        eventType,
        actorId ?? null,
        ipHash,
        JSON.stringify(details),
        new Date().toISOString(),
      ]
    );
  } catch {
    // Non-blocking audit logging
  }
}

export interface RateLimitPolicy {
  scope: string;
  maxAttempts: number;
  windowSeconds: number;
  lockSeconds?: number;
}

export async function checkRateLimitStatus(
  db: DbClient,
  policy: RateLimitPolicy,
  rawKey: string
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const keyHash = (await sha256Hex(`${policy.scope}:${rawKey}`)).slice(0, 40);
  const nowMs = Date.now();
  const row = await db.first<{
    attempts: number;
    window_start: string;
    locked_until: string | null;
  }>('SELECT attempts, window_start, locked_until FROM auth_rate_limits WHERE scope = ? AND subject_key = ?', [
    policy.scope,
    keyHash,
  ]);

  if (!row) return { allowed: true, retryAfterSeconds: 0 };

  if (row.locked_until) {
    const lockMs = Date.parse(row.locked_until);
    if (Number.isFinite(lockMs) && lockMs > nowMs) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((lockMs - nowMs) / 1000)) };
    }
  }

  const winStartMs = Date.parse(row.window_start);
  if (Number.isFinite(winStartMs) && nowMs - winStartMs < policy.windowSeconds * 1000) {
    if (row.attempts >= policy.maxAttempts) {
      const retryAfter = Math.max(1, Math.ceil((winStartMs + policy.windowSeconds * 1000 - nowMs) / 1000));
      return { allowed: false, retryAfterSeconds: retryAfter };
    }
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function incrementRateLimitCounter(
  db: DbClient,
  policy: RateLimitPolicy,
  rawKey: string
): Promise<{ attempts: number; locked: boolean; retryAfterSeconds: number }> {
  const keyHash = (await sha256Hex(`${policy.scope}:${rawKey}`)).slice(0, 40);
  const nowMs = Date.now();
  const nowIsoStr = new Date(nowMs).toISOString();

  const existing = await db.first<{
    attempts: number;
    window_start: string;
    locked_until: string | null;
  }>('SELECT attempts, window_start, locked_until FROM auth_rate_limits WHERE scope = ? AND subject_key = ?', [
    policy.scope,
    keyHash,
  ]);

  let nextAttempts = 1;
  let windowStart = nowIsoStr;

  if (existing) {
    const winStartMs = Date.parse(existing.window_start);
    if (Number.isFinite(winStartMs) && nowMs - winStartMs < policy.windowSeconds * 1000) {
      nextAttempts = existing.attempts + 1;
      windowStart = existing.window_start;
    }
  }

  const lockDuration = policy.lockSeconds ?? policy.windowSeconds;
  let lockedUntil: string | null = null;
  let locked = false;
  let retryAfterSeconds = 0;

  if (nextAttempts >= policy.maxAttempts) {
    locked = true;
    retryAfterSeconds = lockDuration;
    lockedUntil = new Date(nowMs + lockDuration * 1000).toISOString();
  }

  await db.run(
    `INSERT OR REPLACE INTO auth_rate_limits (scope, subject_key, attempts, window_start, locked_until, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [policy.scope, keyHash, nextAttempts, windowStart, lockedUntil, nowIsoStr]
  );

  return { attempts: nextAttempts, locked, retryAfterSeconds };
}

export async function clearRateLimit(
  db: DbClient,
  scope: string,
  rawKey: string
): Promise<void> {
  const keyHash = (await sha256Hex(`${scope}:${rawKey}`)).slice(0, 40);
  await db.run('DELETE FROM auth_rate_limits WHERE scope = ? AND subject_key = ?', [
    scope,
    keyHash,
  ]).catch(() => {});
}

export async function consumeRateLimit(
  db: DbClient,
  policy: RateLimitPolicy,
  rawKey: string
): Promise<void> {
  const status = await checkRateLimitStatus(db, policy, rawKey);
  if (!status.allowed) {
    throw new AppError(
      `Troppe richieste. Riprova tra ${status.retryAfterSeconds} secondi.`,
      429,
      status.retryAfterSeconds
    );
  }
  await incrementRateLimitCounter(db, policy, rawKey);
}

export async function claimWebhookEvent(
  db: DbClient,
  provider: string,
  eventId: string,
  orderId?: string | null
): Promise<boolean> {
  if (!eventId) return true;
  const res = await db.run(
    'INSERT OR IGNORE INTO webhook_events (provider, event_id, order_id, received_at) VALUES (?, ?, ?, ?)',
    [provider, eventId, orderId ?? null, new Date().toISOString()]
  );
  return res.changes > 0;
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

export function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 160) return false;
  if (/[\r\n\0]/.test(email)) return false;
  return /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[a-zA-Z]{2,}$/.test(email);
}

export function hasDisallowedControlChars(str: string, allowNewlines = false): boolean {
  if (!str) return false;
  if (allowNewlines) {
    return /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(str);
  }
  return /[\x00-\x1F\x7F]/.test(str);
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedLeading = raw.replace(/^[\s\uFEFF\xA0]+/, '');
  const needsPrefix = /^[=+\-@\t\r]/.test(trimmedLeading) || /^[\t\r]/.test(raw);
  const safe = needsPrefix ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function maskPersonName(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'Cliente';
  return trimmed
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(4, part.length - 1))}`))
    .join(' ');
}
