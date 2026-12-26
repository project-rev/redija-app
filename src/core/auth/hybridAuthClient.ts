// =====================================================================
// RedijaApp — Cliente HTTP de Autenticação Híbrida (/api/auth/google/*)
// Troca código OAuth, renova Access Token via cookie HttpOnly e faz logout.
// =====================================================================

export interface HybridAuthUser {
  id: string;
  email: string;
  name: string;
  picture: string;
}

export interface HybridExchangeResponse {
  accessToken: string;
  expiresIn: number;
  user: HybridAuthUser;
  hasRefreshSession: boolean;
}

export interface HybridRefreshResponse {
  accessToken: string;
  expiresIn: number;
  user: HybridAuthUser;
}

export interface HybridLogoutResponse {
  success: boolean;
}

export type HybridAuthResult<T> =
  | {
      ok: true;
      status: number;
      data: T;
    }
  | {
      ok: false;
      status: number;
      errorCode?: string;
      errorMessage: string;
      isNetworkError: boolean;
      isNotFound: boolean;
    };

const AUTH_API_HEADERS: Record<string, string> = {
  'X-Requested-With': 'redija-app',
};

async function postAuthJson<T>(
  endpoint: string,
  body?: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<HybridAuthResult<T>> {
  try {
    const hasBody = body !== undefined;
    const res = await fetchFn(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: hasBody
        ? { ...AUTH_API_HEADERS, 'Content-Type': 'application/json' }
        : AUTH_API_HEADERS,
      body: hasBody ? JSON.stringify(body) : undefined,
    });

    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (!res.ok) {
      const errorStr = typeof payload.error === 'string' ? payload.error : '';
      return {
        ok: false,
        status: res.status,
        errorCode: errorStr || undefined,
        errorMessage: errorStr || `Erro HTTP ${res.status} na autenticação.`,
        isNetworkError: false,
        isNotFound: res.status === 404,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: payload as unknown as T,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Falha de rede ao comunicar com o servidor de autenticação.';
    return {
      ok: false,
      status: 0,
      errorCode: 'network_error',
      errorMessage: message,
      isNetworkError: true,
      isNotFound: false,
    };
  }
}

export function exchangeGoogleAuthCode(
  code: string,
  fetchFn: typeof fetch = fetch,
): Promise<HybridAuthResult<HybridExchangeResponse>> {
  return postAuthJson<HybridExchangeResponse>(
    '/api/auth/google/exchange',
    { code },
    fetchFn,
  );
}

export function refreshGoogleSession(
  fetchFn: typeof fetch = fetch,
): Promise<HybridAuthResult<HybridRefreshResponse>> {
  return postAuthJson<HybridRefreshResponse>(
    '/api/auth/google/refresh',
    undefined,
    fetchFn,
  );
}

export function logoutGoogleSession(
  revoke = false,
  fetchFn: typeof fetch = fetch,
): Promise<HybridAuthResult<HybridLogoutResponse>> {
  return postAuthJson<HybridLogoutResponse>(
    '/api/auth/google/logout',
    { revoke },
    fetchFn,
  );
}

export interface HybridTokenCoordinatorOptions {
  refreshSession: () => Promise<HybridAuthResult<HybridRefreshResponse>>;
  onSessionRestored?: (data: HybridRefreshResponse) => void;
  onSessionRevoked?: () => void;
  onEndpointNotFound?: () => void;
  now?: () => number;
  safetyMarginMs?: number;
}

/**
 * Coordena o ciclo de vida do Access Token exclusivamente em RAM com deduplicação single-flight.
 * Nunca grava tokens em localStorage ou sessionStorage.
 */
export function createHybridTokenCoordinator(options: HybridTokenCoordinatorOptions) {
  const now = options.now ?? (() => Date.now());
  const safetyMarginMs = options.safetyMarginMs ?? 60_000;

  let accessToken: string | null = null;
  let expiresAt = 0;
  let pendingRefresh: Promise<string | null> | null = null;

  const setToken = (token: string | null, expiresInSeconds = 0) => {
    accessToken = token;
    if (token && expiresInSeconds > 0) {
      expiresAt = now() + expiresInSeconds * 1000;
    } else {
      expiresAt = 0;
    }
  };

  const clearToken = () => {
    accessToken = null;
    expiresAt = 0;
  };

  const getCachedToken = (): string | null => {
    if (accessToken && expiresAt > now() + safetyMarginMs) {
      return accessToken;
    }
    return null;
  };

  const refreshSingleFlight = async (): Promise<string | null> => {
    if (pendingRefresh) {
      return pendingRefresh;
    }

    const promise = (async () => {
      const result = await options.refreshSession();
      if (result.ok) {
        if (result.data?.accessToken && result.data?.user) {
          setToken(result.data.accessToken, result.data.expiresIn);
          options.onSessionRestored?.(result.data);
          return result.data.accessToken;
        }
        options.onEndpointNotFound?.();
        return null;
      }

      if (result.isNotFound) {
        options.onEndpointNotFound?.();
        return null;
      }

      // 401 com session_revoked ou session_invalid (cookie expirado/adulterado) desloga o usuário.
      // Erros de rede/offline/5xx e session_missing preservam modo offline/guest local.
      if (
        result.status === 401 &&
        (result.errorCode === 'session_revoked' || result.errorCode === 'session_invalid')
      ) {
        clearToken();
        options.onSessionRevoked?.();
      }

      return null;
    })();

    pendingRefresh = promise;
    try {
      return await promise;
    } finally {
      if (pendingRefresh === promise) {
        pendingRefresh = null;
      }
    }
  };

  const getValidToken = async (
    interactive = false,
    onInteractiveReauth?: () => Promise<string | null>,
  ): Promise<string | null> => {
    const cached = getCachedToken();
    if (cached) {
      return cached;
    }

    const refreshed = await refreshSingleFlight();
    if (refreshed) {
      return refreshed;
    }

    if (interactive && onInteractiveReauth) {
      return onInteractiveReauth();
    }

    return null;
  };

  return {
    setToken,
    clearToken,
    getCachedToken,
    getRawToken: () => accessToken,
    getExpiresAt: () => expiresAt,
    refreshSingleFlight,
    getValidToken,
  };
}
