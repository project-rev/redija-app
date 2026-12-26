import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  USER_PROFILE_STORAGE_KEY,
  ACCESS_TOKEN_STORAGE_KEY,
  TOKEN_EXPIRES_AT_STORAGE_KEY,
  GoogleUserProfile,
  persistAuthStorageItem,
  readAuthStorageItem,
  removeAuthStorageItem,
  purgeLegacyAuthTokenStorage,
} from '../GoogleAuthContext';
import {
  createHybridTokenCoordinator,
  exchangeGoogleAuthCode,
  refreshGoogleSession,
} from '../hybridAuthClient';

describe('GoogleAuthContext: Autenticação Híbrida (RAM-only + Single-Flight + Resiliência Offline)', () => {
  const mockLocalStorage: Record<string, string> = {};
  const mockSessionStorage: Record<string, string> = {};

  beforeEach(() => {
    for (const key in mockLocalStorage) {
      delete mockLocalStorage[key];
    }
    for (const key in mockSessionStorage) {
      delete mockSessionStorage[key];
    }

    vi.stubGlobal('localStorage', {
      get length() {
        return Object.keys(mockLocalStorage).length;
      },
      key: (i: number) => Object.keys(mockLocalStorage)[i] ?? null,
      getItem: (key: string) => mockLocalStorage[key] ?? null,
      setItem: (key: string, value: string) => {
        mockLocalStorage[key] = String(value);
      },
      removeItem: (key: string) => {
        delete mockLocalStorage[key];
      },
      clear: () => {
        for (const key in mockLocalStorage) {
          delete mockLocalStorage[key];
        }
      },
    });

    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => mockSessionStorage[key] ?? null,
      setItem: (key: string, value: string) => {
        mockSessionStorage[key] = String(value);
      },
      removeItem: (key: string) => {
        delete mockSessionStorage[key];
      },
      clear: () => {
        for (const key in mockSessionStorage) {
          delete mockSessionStorage[key];
        }
      },
    });
  });

  it('possui constantes corretas para sincronização de sessão', () => {
    expect(USER_PROFILE_STORAGE_KEY).toBe('redija:userProfile');
    expect(ACCESS_TOKEN_STORAGE_KEY).toBe('redija:accessToken');
    expect(TOKEN_EXPIRES_AT_STORAGE_KEY).toBe('redija:tokenExpiresAt');
  });

  it('grava e recupera perfil de usuário (hint visual) no localStorage', () => {
    const user: GoogleUserProfile = {
      id: 'sub_123',
      name: 'Pesquisador ABNT',
      email: 'pesquisador@usp.br',
      picture: 'https://lh3.googleusercontent.com/avatar',
    };

    persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(user));
    const raw = readAuthStorageItem(USER_PROFILE_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!);
    expect(parsed.email).toBe('pesquisador@usp.br');
  });

  it('limpa chaves legadas de token do localStorage e sessionStorage no boot', () => {
    mockLocalStorage[ACCESS_TOKEN_STORAGE_KEY] = 'ya29.legacy_local';
    mockLocalStorage[TOKEN_EXPIRES_AT_STORAGE_KEY] = '9999999999999';
    mockSessionStorage[ACCESS_TOKEN_STORAGE_KEY] = 'ya29.legacy_session';
    mockSessionStorage[TOKEN_EXPIRES_AT_STORAGE_KEY] = '9999999999999';

    purgeLegacyAuthTokenStorage();

    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(TOKEN_EXPIRES_AT_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(TOKEN_EXPIRES_AT_STORAGE_KEY)).toBeNull();
  });

  it('mantém accessToken exclusivamente em RAM após login (exchange) e refresh, sem gravar em Web Storage', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      if (String(url) === '/api/auth/google/exchange') {
        return new Response(
          JSON.stringify({
            accessToken: 'ya29.from_exchange',
            expiresIn: 3599,
            user: {
              id: 'sub_1',
              email: 'pesquisador@usp.br',
              name: 'Pesquisador',
              picture: '',
            },
            hasRefreshSession: true,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          accessToken: 'ya29.from_refresh',
          expiresIn: 3599,
          user: {
            id: 'sub_1',
            email: 'pesquisador@usp.br',
            name: 'Pesquisador',
            picture: '',
          },
        }),
        { status: 200 },
      );
    });

    const coordinator = createHybridTokenCoordinator({
      refreshSession: () => refreshGoogleSession(fetchMock),
    });

    const exchangeResult = await exchangeGoogleAuthCode('4/0CodeTest', fetchMock);
    expect(exchangeResult.ok).toBe(true);
    if (exchangeResult.ok) {
      coordinator.setToken(exchangeResult.data.accessToken, exchangeResult.data.expiresIn);
    }

    expect(coordinator.getCachedToken()).toBe('ya29.from_exchange');
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();

    // Simula F5 (RAM zerada) e executa refresh via cookie HttpOnly
    coordinator.clearToken();
    const refreshedToken = await coordinator.getValidToken(false);
    expect(refreshedToken).toBe('ya29.from_refresh');
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('dispara apenas 1 POST /api/auth/google/refresh para chamadas concorrentes a getValidToken (single-flight)', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const coordinator = createHybridTokenCoordinator({
      refreshSession: () => refreshGoogleSession(fetchMock),
    });

    // 5 chamadas simultâneas (ex.: Drive Sync + Collab + Share + Journey + Templates)
    const calls = Promise.all([
      coordinator.getValidToken(false),
      coordinator.getValidToken(false),
      coordinator.getValidToken(false),
      coordinator.getValidToken(false),
      coordinator.getValidToken(false),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe('/api/auth/google/refresh');
    expect(calledInit?.method).toBe('POST');
    expect(calledInit?.credentials).toBe('same-origin');
    expect((calledInit?.headers as Record<string, string>)?.['X-Requested-With']).toBe(
      'redija-app',
    );

    resolveFetch(
      new Response(
        JSON.stringify({
          accessToken: 'ya29.single_flight_token',
          expiresIn: 3600,
          user: { id: 'u1', email: 'u1@usp.br', name: 'U1', picture: '' },
        }),
        { status: 200 },
      ),
    );

    const tokens = await calls;
    expect(tokens).toEqual([
      'ya29.single_flight_token',
      'ya29.single_flight_token',
      'ya29.single_flight_token',
      'ya29.single_flight_token',
      'ya29.single_flight_token',
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserva usuário local (sem deslogar) em falha de rede/offline ou erro 5xx no refresh do boot', async () => {
    const cachedUser: GoogleUserProfile = {
      id: 'sub_offline',
      name: 'Usuário Offline',
      email: 'offline@ufmg.br',
      picture: '',
    };
    persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(cachedUser));

    const onSessionRevoked = vi.fn();

    // 1) Falha de rede (TypeError: Failed to fetch)
    const networkFailFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const offlineCoordinator = createHybridTokenCoordinator({
      refreshSession: () => refreshGoogleSession(networkFailFetch),
      onSessionRevoked,
    });

    const tokenOffline = await offlineCoordinator.refreshSingleFlight();
    expect(tokenOffline).toBeNull();
    expect(onSessionRevoked).not.toHaveBeenCalled();
    expect(readAuthStorageItem(USER_PROFILE_STORAGE_KEY)).not.toBeNull();

    // 2) Erro transitório 502 do backend
    const serverErrorFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ error: 'provider_unreachable' }), { status: 502 }),
    );
    const serverErrorCoordinator = createHybridTokenCoordinator({
      refreshSession: () => refreshGoogleSession(serverErrorFetch),
      onSessionRevoked,
    });

    const token502 = await serverErrorCoordinator.refreshSingleFlight();
    expect(token502).toBeNull();
    expect(onSessionRevoked).not.toHaveBeenCalled();
    expect(readAuthStorageItem(USER_PROFILE_STORAGE_KEY)).not.toBeNull();
  });

  it('aciona onSessionRevoked quando /api/auth/google/refresh retorna 401 session_revoked', async () => {
    const onSessionRevoked = vi.fn();
    const revokedFetch = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ error: 'session_revoked' }), { status: 401 }),
    );

    const coordinator = createHybridTokenCoordinator({
      refreshSession: () => refreshGoogleSession(revokedFetch),
      onSessionRevoked,
    });

    const token = await coordinator.refreshSingleFlight();
    expect(token).toBeNull();
    expect(onSessionRevoked).toHaveBeenCalledTimes(1);
  });

  it('remove credenciais locais no logout (localStorage e sessionStorage)', () => {
    persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, '{"id":"1"}');
    removeAuthStorageItem(USER_PROFILE_STORAGE_KEY);
    expect(readAuthStorageItem(USER_PROFILE_STORAGE_KEY)).toBeNull();
  });

  it('recupera de QuotaExceededError purgando snapshots de emergência antigos e salva perfil', () => {
    mockLocalStorage['redija:emergency_backup:old_1'] = 'big_orphan_payload';
    const originalSetItem = localStorage.setItem;
    let firstAttempt = true;

    vi.stubGlobal('window', { localStorage });
    vi.stubGlobal('localStorage', {
      ...localStorage,
      get length() {
        return Object.keys(mockLocalStorage).length;
      },
      key: (i: number) => Object.keys(mockLocalStorage)[i] ?? null,
      setItem: (key: string, value: string) => {
        if (firstAttempt) {
          firstAttempt = false;
          throw new Error('QuotaExceededError');
        }
        originalSetItem(key, value);
      },
    });
    vi.stubGlobal('window', { localStorage });

    const saved = persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, '{"id":"recovered"}');
    expect(saved).toBe(true);
    expect(mockLocalStorage['redija:emergency_backup:old_1']).toBeUndefined();
    expect(mockLocalStorage[USER_PROFILE_STORAGE_KEY]).toBe('{"id":"recovered"}');
  });

  it('usa sessionStorage como fallback ao recarregar se localStorage falhar', () => {
    mockSessionStorage[USER_PROFILE_STORAGE_KEY] = '{"id":"from_session"}';
    const raw = readAuthStorageItem(USER_PROFILE_STORAGE_KEY);
    expect(raw).toBe('{"id":"from_session"}');
  });
});
