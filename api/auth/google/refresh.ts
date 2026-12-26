import {
  type AuthEnvConfig,
  type EncryptedSessionPayload,
  type NodeLikeRequest,
  type NodeLikeResponse,
  assertValidAuthOrigin,
  buildClearRefreshCookieHeader,
  buildSetRefreshCookieHeader,
  decryptSessionCookie,
  encryptSessionCookie,
  extractClientIp,
  readRefreshCookieFromRequest,
  resolveAuthEnvConfig,
  sendAuthJsonResponse,
  shouldUseSecureCookie,
} from '../_sessionCookie.ts';

const DEFAULT_RATE_LIMIT_MAX = 60;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_RATE_LIMIT_ENTRIES = 1000;

interface GoogleRefreshResponse {
  access_token?: string;
  expires_in?: number | string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

export interface RefreshHandlerOptions {
  fetchFn?: typeof fetch;
  env?: Partial<AuthEnvConfig>;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => number;
}

export function createRefreshHandler(options: RefreshHandlerOptions = {}) {
  const fetchFn = options.fetchFn ?? fetch;
  const rateLimitMax = options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const now = options.now ?? (() => Date.now());
  const rateBuckets = new Map<string, number[]>();

  const checkRateLimit = (ip: string): boolean => {
    const currentTime = now();
    const windowStart = currentTime - rateLimitWindowMs;
    const recent = (rateBuckets.get(ip) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= rateLimitMax) {
      rateBuckets.set(ip, recent);
      return false;
    }
    recent.push(currentTime);
    rateBuckets.set(ip, recent);
    if (rateBuckets.size > MAX_RATE_LIMIT_ENTRIES) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
    return true;
  };

  return async function googleRefreshHandler(
    req: NodeLikeRequest,
    res?: NodeLikeResponse,
  ) {
    const env = resolveAuthEnvConfig(options.env);
    const originCheck = assertValidAuthOrigin(req, {
      vercelEnv: env.vercelEnv,
      allowedOriginsRaw: env.allowedOriginsRaw,
    });
    if (!originCheck.ok) {
      return sendAuthJsonResponse(req, res, originCheck.status, {
        error: originCheck.error || 'Requisição não autorizada.',
      });
    }

    if (!checkRateLimit(extractClientIp(req))) {
      return sendAuthJsonResponse(req, res, 429, {
        error: 'Muitas tentativas de renovação de sessão. Aguarde alguns minutos.',
      });
    }

    if (!env.clientId || !env.clientSecret || !env.cookieSecret) {
      return sendAuthJsonResponse(req, res, 503, {
        error: 'Autenticação híbrida não configurada neste ambiente.',
      });
    }

    const isSecureCookie = shouldUseSecureCookie(originCheck.origin, env.vercelEnv);
    const rawCookie = readRefreshCookieFromRequest(req);
    if (!rawCookie) {
      return sendAuthJsonResponse(req, res, 401, {
        error: 'session_missing',
      });
    }

    const session = decryptSessionCookie(rawCookie, env.cookieSecret, now());
    if (!session) {
      return sendAuthJsonResponse(
        req,
        res,
        401,
        { error: 'session_invalid' },
        { 'Set-Cookie': buildClearRefreshCookieHeader(isSecureCookie) },
      );
    }

    let tokenRes: Response;
    let tokenData: GoogleRefreshResponse;
    try {
      const formBody = new URLSearchParams({
        client_id: env.clientId,
        client_secret: env.clientSecret,
        refresh_token: session.rt,
        grant_type: 'refresh_token',
      });

      tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
      });

      try {
        tokenData = (await tokenRes.json()) as GoogleRefreshResponse;
      } catch {
        tokenData = {};
      }
    } catch {
      return sendAuthJsonResponse(req, res, 502, {
        error: 'provider_unreachable',
      });
    }

    if (!tokenRes.ok) {
      if (tokenRes.status === 400 && tokenData.error === 'invalid_grant') {
        return sendAuthJsonResponse(
          req,
          res,
          401,
          { error: 'session_revoked' },
          { 'Set-Cookie': buildClearRefreshCookieHeader(isSecureCookie) },
        );
      }

      return sendAuthJsonResponse(req, res, 502, {
        error: 'refresh_failed',
      });
    }

    if (!tokenData.access_token) {
      return sendAuthJsonResponse(req, res, 502, {
        error: 'refresh_failed',
      });
    }

    const extraHeaders: Record<string, string> = {};
    const rotatedRefreshToken =
      typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.trim().length > 0
        ? tokenData.refresh_token.trim()
        : null;

    if (rotatedRefreshToken) {
      try {
        const updatedPayload: EncryptedSessionPayload = {
          ...session,
          rt: rotatedRefreshToken,
          iat: now(),
        };
        const encryptedCookie = encryptSessionCookie(updatedPayload, env.cookieSecret);
        extraHeaders['Set-Cookie'] = buildSetRefreshCookieHeader(
          encryptedCookie,
          isSecureCookie,
        );
      } catch {
        // Mantém cookie anterior caso a re-criptografia falhe inesperadamente
      }
    }

    const expiresIn = Number(tokenData.expires_in) || 3599;

    return sendAuthJsonResponse(
      req,
      res,
      200,
      {
        accessToken: tokenData.access_token,
        expiresIn,
        user: {
          id: session.sub,
          email: session.email,
          name: session.name,
          picture: session.picture,
        },
      },
      extraHeaders,
    );
  };
}

export default createRefreshHandler();
