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
  parseJsonBody,
  readRefreshCookieFromRequest,
  resolveAuthEnvConfig,
  sendAuthJsonResponse,
  shouldUseSecureCookie,
} from '../_sessionCookie.js';

const MAX_CODE_LENGTH = 2048;
const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_RATE_LIMIT_ENTRIES = 1000;

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfoResponse {
  sub?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface ExchangeHandlerOptions {
  fetchFn?: typeof fetch;
  env?: Partial<AuthEnvConfig>;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => number;
}

export function createExchangeHandler(options: ExchangeHandlerOptions = {}) {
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

  return async function googleExchangeHandler(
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
        error: 'Muitas tentativas de autenticação. Aguarde alguns minutos e tente novamente.',
      });
    }

    const isWebStandard = typeof req.json === 'function' && !res;
    const parsedBody = await parseJsonBody<{ code?: unknown }>(req, isWebStandard);
    if (!parsedBody.ok) {
      return sendAuthJsonResponse(req, res, 400, {
        error: 'JSON inválido no corpo da requisição.',
      });
    }

    const code =
      typeof parsedBody.data?.code === 'string' ? parsedBody.data.code.trim() : '';
    if (!code || code.length > MAX_CODE_LENGTH) {
      return sendAuthJsonResponse(req, res, 400, {
        error: 'Código de autorização inválido.',
      });
    }

    if (!env.clientId || !env.clientSecret || !env.cookieSecret) {
      return sendAuthJsonResponse(req, res, 503, {
        error: 'Autenticação híbrida não configurada neste ambiente.',
      });
    }

    let tokenData: GoogleTokenResponse;
    try {
      const formBody = new URLSearchParams({
        code,
        client_id: env.clientId,
        client_secret: env.clientSecret,
        redirect_uri: 'postmessage',
        grant_type: 'authorization_code',
      });

      const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
      });

      if (!tokenRes.ok) {
        return sendAuthJsonResponse(req, res, 401, {
          error: 'Falha ao trocar código de autorização com o Google.',
        });
      }

      tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    } catch {
      return sendAuthJsonResponse(req, res, 502, {
        error: 'Falha de comunicação com o provedor de autenticação Google.',
      });
    }

    if (!tokenData.access_token) {
      return sendAuthJsonResponse(req, res, 401, {
        error: 'Nenhum access token retornado pelo Google.',
      });
    }

    let profileData: GoogleUserInfoResponse;
    try {
      const profileRes = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      });
      if (!profileRes.ok) {
        return sendAuthJsonResponse(req, res, 401, {
          error: 'Não foi possível obter os dados do perfil Google.',
        });
      }
      profileData = (await profileRes.json()) as GoogleUserInfoResponse;
    } catch {
      return sendAuthJsonResponse(req, res, 502, {
        error: 'Falha ao consultar perfil do usuário Google.',
      });
    }

    if (!profileData.sub || !profileData.email) {
      return sendAuthJsonResponse(req, res, 401, {
        error: 'Perfil Google incompleto.',
      });
    }

    const user = {
      id: profileData.sub,
      email: profileData.email,
      name: profileData.name || profileData.email,
      picture: profileData.picture || '',
    };

    const isSecureCookie = shouldUseSecureCookie(originCheck.origin, env.vercelEnv);
    const extraHeaders: Record<string, string> = {};
    let hasRefreshSession = false;

    const incomingRefreshToken =
      typeof tokenData.refresh_token === 'string' && tokenData.refresh_token.trim().length > 0
        ? tokenData.refresh_token.trim()
        : null;

    let refreshTokenToPersist: string | null = incomingRefreshToken;

    if (!refreshTokenToPersist) {
      const existingCookie = readRefreshCookieFromRequest(req);
      if (existingCookie) {
        const existingSession = decryptSessionCookie(existingCookie, env.cookieSecret, now());
        if (existingSession && existingSession.sub === user.id) {
          refreshTokenToPersist = existingSession.rt;
        } else {
          // Limpa cookie antigo de outro usuário ou corrompido
          extraHeaders['Set-Cookie'] = buildClearRefreshCookieHeader(isSecureCookie);
        }
      }
    }

    if (refreshTokenToPersist) {
      try {
        const sessionPayload: EncryptedSessionPayload = {
          v: 1,
          rt: refreshTokenToPersist,
          sub: user.id,
          email: user.email,
          name: user.name,
          picture: user.picture,
          iat: now(),
        };
        const encryptedCookie = encryptSessionCookie(sessionPayload, env.cookieSecret);
        extraHeaders['Set-Cookie'] = buildSetRefreshCookieHeader(
          encryptedCookie,
          isSecureCookie,
        );
        hasRefreshSession = true;
      } catch {
        return sendAuthJsonResponse(req, res, 503, {
          error: 'Configuração de criptografia de sessão inválida.',
        });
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
        user,
        hasRefreshSession,
      },
      extraHeaders,
    );
  };
}

export default createExchangeHandler();
