import crypto from 'node:crypto';

export const REFRESH_COOKIE_NAME = 'redija_rt';
export const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 dias
export const COOKIE_PATH = '/api/auth';
export const REQUIRED_REQUESTED_WITH_HEADER = 'redija-app';

const COOKIE_VERSION = 'v1';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const MIN_SECRET_LENGTH = 32;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const REDIJA_VERCEL_PREVIEW_ORIGIN_REGEX = /^https:\/\/redija-app-[a-z0-9-]+\.vercel\.app$/;
const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://app.redija.com.br',
]);
const NON_PROD_ALLOWED_ORIGINS = new Set([
  'https://app.redija.com.br',
  'https://dev.redija.com.br',
]);

export interface EncryptedSessionPayload {
  v: 1;
  rt: string;
  sub: string;
  email: string;
  name: string;
  picture: string;
  iat: number;
}

export interface NodeLikeHeaders {
  get?: (name: string) => string | null;
  [key: string]: unknown;
}

export interface NodeLikeRequest {
  method?: string;
  body?: unknown;
  headers?: NodeLikeHeaders;
  json?: () => Promise<unknown>;
}

export interface NodeLikeResponse {
  status: (code: number) => NodeLikeResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string | string[]) => void;
}

export interface AuthOriginCheckResult {
  ok: boolean;
  status: 200 | 403 | 405;
  error?: string;
  origin?: string;
}

export interface AuthEnvConfig {
  clientId: string;
  clientSecret: string;
  cookieSecret: string;
  vercelEnv: string;
  allowedOriginsRaw: string;
}

export function resolveAuthEnvConfig(
  overrides: Partial<AuthEnvConfig> = {},
): AuthEnvConfig {
  return {
    clientId:
      overrides.clientId ??
      process.env.GOOGLE_CLIENT_ID ??
      process.env.VITE_GOOGLE_CLIENT_ID ??
      '',
    clientSecret: overrides.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? '',
    cookieSecret: overrides.cookieSecret ?? process.env.AUTH_COOKIE_SECRET ?? '',
    vercelEnv: overrides.vercelEnv ?? process.env.VERCEL_ENV ?? '',
    allowedOriginsRaw:
      overrides.allowedOriginsRaw ?? process.env.AUTH_ALLOWED_ORIGINS ?? '',
  };
}

/**
 * Deriva uma chave AES-256 (32 bytes) a partir do segredo configurado.
 * Aceita hex de 64 caracteres, base64 de 32 bytes ou qualquer string >= 32 caracteres (via SHA-256).
 */
export function deriveAes256Key(secret: string): Buffer {
  const trimmed = typeof secret === 'string' ? secret.trim() : '';
  if (trimmed.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `AUTH_COOKIE_SECRET inválido: é necessário ao menos ${MIN_SECRET_LENGTH} caracteres.`,
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  if (/^[A-Za-z0-9+/=]+$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === 32 && decoded.toString('base64').replace(/=+$/, '') === trimmed.replace(/=+$/, '')) {
      return decoded;
    }
  }

  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

export function encryptSessionCookie(
  payload: EncryptedSessionPayload,
  secret: string,
): string {
  const key = deriveAes256Key(secret);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    COOKIE_VERSION,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptSessionCookie(
  cookieValue: string | null | undefined,
  secret: string,
  nowMs: number = Date.now(),
): EncryptedSessionPayload | null {
  if (!cookieValue || typeof cookieValue !== 'string') {
    return null;
  }

  let key: Buffer;
  try {
    key = deriveAes256Key(secret);
  } catch {
    return null;
  }

  const parts = cookieValue.split('.');
  if (parts.length !== 4) {
    return null;
  }

  const [version, ivPart, tagPart, ciphertextPart] = parts;
  if (version !== COOKIE_VERSION) {
    return null;
  }

  if (
    !BASE64URL_REGEX.test(ivPart) ||
    !BASE64URL_REGEX.test(tagPart) ||
    !BASE64URL_REGEX.test(ciphertextPart)
  ) {
    return null;
  }

  try {
    const iv = Buffer.from(ivPart, 'base64url');
    const authTag = Buffer.from(tagPart, 'base64url');
    const ciphertext = Buffer.from(ciphertextPart, 'base64url');

    if (
      iv.length !== IV_LENGTH_BYTES ||
      authTag.length !== AUTH_TAG_LENGTH_BYTES ||
      ciphertext.length === 0
    ) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');

    const parsed: unknown = JSON.parse(decrypted);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const candidate = parsed as Record<string, unknown>;
    if (
      candidate.v !== 1 ||
      typeof candidate.rt !== 'string' ||
      candidate.rt.length === 0 ||
      typeof candidate.sub !== 'string' ||
      candidate.sub.length === 0 ||
      typeof candidate.email !== 'string' ||
      typeof candidate.name !== 'string' ||
      typeof candidate.picture !== 'string' ||
      typeof candidate.iat !== 'number' ||
      !Number.isFinite(candidate.iat)
    ) {
      return null;
    }

    const maxAgeMs = COOKIE_MAX_AGE_SECONDS * 1000;
    if (candidate.iat > nowMs + MAX_FUTURE_SKEW_MS || nowMs - candidate.iat > maxAgeMs) {
      return null;
    }

    return {
      v: 1,
      rt: candidate.rt,
      sub: candidate.sub,
      email: candidate.email,
      name: candidate.name,
      picture: candidate.picture,
      iat: candidate.iat,
    };
  } catch {
    return null;
  }
}

export function buildSetRefreshCookieHeader(value: string, isProd: boolean): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=${value}`,
    'HttpOnly',
    ...(isProd ? ['Secure'] : []),
    'SameSite=Lax',
    `Path=${COOKIE_PATH}`,
    `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
  ];
  return parts.join('; ');
}

export function buildClearRefreshCookieHeader(isProd: boolean): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    ...(isProd ? ['Secure'] : []),
    'SameSite=Lax',
    `Path=${COOKIE_PATH}`,
    'Max-Age=0',
  ];
  return parts.join('; ');
}

export function getHeaderValue(
  headers: NodeLikeHeaders | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    return headers.get(name);
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (typeof v === 'string') return v;
      if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
    }
  }
  return null;
}

export function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const pair of cookieHeader.split(';')) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    const val = pair.slice(eqIndex + 1).trim();
    if (key) {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function readRefreshCookieFromRequest(req: NodeLikeRequest): string | null {
  const cookieHeader = getHeaderValue(req.headers, 'cookie');
  const cookies = parseCookieHeader(cookieHeader);
  return cookies[REFRESH_COOKIE_NAME] || null;
}

export function isLocalhostOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

export function shouldUseSecureCookie(origin: string | undefined, vercelEnv: string): boolean {
  if (vercelEnv === 'production') {
    return true;
  }
  if (!origin) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

export function isOriginAllowed(
  origin: string,
  options: { vercelEnv?: string; allowedOriginsRaw?: string } = {},
): boolean {
  const trimmed = origin.trim();
  if (!trimmed) return false;

  const vercelEnv = options.vercelEnv ?? process.env.VERCEL_ENV ?? '';
  const isProduction = vercelEnv === 'production';

  if (isProduction) {
    if (PRODUCTION_ALLOWED_ORIGINS.has(trimmed)) {
      return true;
    }
  } else {
    if (NON_PROD_ALLOWED_ORIGINS.has(trimmed)) {
      return true;
    }

    if (REDIJA_VERCEL_PREVIEW_ORIGIN_REGEX.test(trimmed)) {
      return true;
    }
  }

  const extraRaw = options.allowedOriginsRaw ?? process.env.AUTH_ALLOWED_ORIGINS ?? '';
  if (extraRaw) {
    const extraOrigins = extraRaw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (extraOrigins.includes(trimmed)) {
      return true;
    }
  }

  if (!isProduction && isLocalhostOrigin(trimmed)) {
    return true;
  }

  return false;
}

export function assertValidAuthOrigin(
  req: NodeLikeRequest,
  options: { vercelEnv?: string; allowedOriginsRaw?: string } = {},
): AuthOriginCheckResult {
  if (req.method !== 'POST') {
    return {
      ok: false,
      status: 405,
      error: 'Método não permitido (utilize POST).',
    };
  }

  const requestedWith = getHeaderValue(req.headers, 'x-requested-with')?.trim();
  if (requestedWith !== REQUIRED_REQUESTED_WITH_HEADER) {
    return {
      ok: false,
      status: 403,
      error: 'Cabeçalho de segurança ausente ou inválido.',
    };
  }

  const origin = getHeaderValue(req.headers, 'origin')?.trim() || '';
  if (!origin || !isOriginAllowed(origin, options)) {
    return {
      ok: false,
      status: 403,
      error: 'Origem da requisição não autorizada.',
    };
  }

  return { ok: true, status: 200, origin };
}

export function extractClientIp(req: NodeLikeRequest): string {
  const vercelForwarded = getHeaderValue(req.headers, 'x-vercel-forwarded-for');
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getHeaderValue(req.headers, 'x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = getHeaderValue(req.headers, 'x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

export async function parseJsonBody<T = Record<string, unknown>>(
  req: NodeLikeRequest,
  isWebStandard: boolean,
): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    if (isWebStandard && typeof req.json === 'function') {
      const data = (await req.json()) as T;
      return { ok: true, data };
    }
    if (typeof req.body === 'string') {
      if (!req.body.trim()) {
        return { ok: true, data: {} as T };
      }
      return { ok: true, data: JSON.parse(req.body) as T };
    }
    if (req.body && typeof req.body === 'object') {
      return { ok: true, data: req.body as T };
    }
    return { ok: true, data: {} as T };
  } catch {
    return { ok: false };
  }
}

export function sendAuthJsonResponse(
  req: NodeLikeRequest,
  res: NodeLikeResponse | undefined,
  status: number,
  data: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Response | undefined {
  const isWebStandard = typeof req.json === 'function' && !res;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    ...extraHeaders,
  };

  if (isWebStandard) {
    return new Response(JSON.stringify(data), {
      status,
      headers,
    });
  }

  if (res) {
    for (const [name, value] of Object.entries(headers)) {
      res.setHeader(name, value);
    }
    res.status(status).json(data);
  }
  return undefined;
}
