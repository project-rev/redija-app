// =====================================================================
// RedijaApp — Contexto de Autenticação Híbrida (HttpOnly Refresh + RAM Access Token)
// Arquitetura de Sessão:
//   - Refresh Token cifrado em cookie HttpOnly (Path=/api/auth, 30 dias)
//   - Access Token mantido EXCLUSIVAMENTE em RAM (useRef), nunca em Web Storage
//   - Chamadas à Google Drive API continuam diretas (zero-proxy)
// =====================================================================

import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { purgeAllEmergencySnapshots } from '@/core/storage/emergencyBackup';
import {
  createHybridTokenCoordinator,
  exchangeGoogleAuthCode,
  logoutGoogleSession,
  refreshGoogleSession,
} from './hybridAuthClient';

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const FULL_AUTH_SCOPE = `openid email profile ${GOOGLE_DRIVE_SCOPE}`;

export interface GoogleUserProfile {
  id: string;
  email: string;
  name: string;
  picture: string;
}

interface GoogleAuthContextValue {
  user: GoogleUserProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isConfigured: boolean;
  error: string | null;
  login: (promptConsent?: boolean) => Promise<string | null>;
  loginDevMock: () => void;
  logout: () => void;
  revokeAccess: () => Promise<void>;
  getValidAccessToken: (interactive?: boolean) => Promise<string | null>;
  clearError: () => void;
}

const GoogleAuthContext = createContext<GoogleAuthContextValue | undefined>(undefined);

export const USER_PROFILE_STORAGE_KEY = 'redija:userProfile';
export const ACCESS_TOKEN_STORAGE_KEY = 'redija:accessToken';
export const TOKEN_EXPIRES_AT_STORAGE_KEY = 'redija:tokenExpiresAt';
const DEV_MOCK_USER_ID = 'dev_mock_user_1';
const DEV_MOCK_TOKEN = 'mock_dev_token_xyz';

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const RAW_AUTH_MODE = (import.meta.env.VITE_AUTH_MODE || '').trim().toLowerCase();

function shouldStartInLegacyGisMode(): boolean {
  if (RAW_AUTH_MODE === 'gis_legacy') return true;
  if (RAW_AUTH_MODE === 'hybrid') return false;
  return Boolean(import.meta.env.DEV);
}

/**
 * Grava uma chave de metadado de sessão (ex.: perfil visual) no localStorage com recuperação
 * automática de cota e espelho em sessionStorage.
 * Tokens de acesso NÃO devem ser persistidos com esta função.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function persistAuthStorageItem(key: string, value: string): boolean {
  let savedLocal: boolean;
  try {
    localStorage.setItem(key, value);
    savedLocal = true;
  } catch {
    // localStorage possivelmente cheio (ex.: snapshots de emergência antigos) -> limpa e tenta de novo
    try {
      purgeAllEmergencySnapshots();
      localStorage.setItem(key, value);
      savedLocal = true;
    } catch {
      savedLocal = false;
    }
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignora falha de sessionStorage
  }

  return savedLocal;
}

/**
 * Lê uma chave de sessão do localStorage, com fallback para sessionStorage caso o localStorage
 * tenha falhado ou sido bloqueado.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function readAuthStorageItem(key: string): string | null {
  try {
    const localVal = localStorage.getItem(key);
    if (localVal !== null) return localVal;
  } catch {
    // Tenta fallback
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      const sessionVal = sessionStorage.getItem(key);
      if (sessionVal !== null) {
        // Tenta reidratar o localStorage para futuras abas
        persistAuthStorageItem(key, sessionVal);
        return sessionVal;
      }
    }
  } catch {
    // Ignora
  }

  return null;
}

/**
 * Remove uma chave de sessão tanto do localStorage quanto do sessionStorage.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function removeAuthStorageItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignora
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignora
  }
}

/**
 * Remove chaves legadas de access_token que possam ter sido gravadas por versões anteriores (v0.6.0-beta).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function purgeLegacyAuthTokenStorage(): void {
  removeAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY);
  removeAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY);
}

export const GoogleAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<GoogleUserProfile | null>(() => {
    try {
      const stored = readAuthStorageItem(USER_PROFILE_STORAGE_KEY);
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const userRef = useRef<GoogleUserProfile | null>(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Fallback transparente para GIS legado (somente em RAM) quando em `vite dev` sem `/api/auth`
  const useLegacyGisRef = useRef<boolean>(shouldStartInLegacyGisMode());
  const needsConsentRef = useRef<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const isConfigured = Boolean(
    GOOGLE_CLIENT_ID && !GOOGLE_CLIENT_ID.includes('seu_client_id_aqui'),
  );

  const clearError = () => setError(null);

  const applyAuthenticatedUser = useCallback((profile: GoogleUserProfile) => {
    userRef.current = profile;
    setUser(profile);
    persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(profile));
    removeAuthStorageItem('redija:guestMode');
  }, []);

  const clearLocalUserSession = useCallback(() => {
    userRef.current = null;
    setUser(null);
    removeAuthStorageItem(USER_PROFILE_STORAGE_KEY);
    removeAuthStorageItem('redija:guestMode');
    purgeLegacyAuthTokenStorage();
  }, []);

  // Coordenador em RAM (accessToken + single-flight pendingRefresh), inicializado sob demanda fora do render
  const tokenCoordinatorRef = useRef<ReturnType<typeof createHybridTokenCoordinator> | null>(null);
  const getTokenCoordinator = useCallback(() => {
    if (!tokenCoordinatorRef.current) {
      tokenCoordinatorRef.current = createHybridTokenCoordinator({
        refreshSession: () => refreshGoogleSession(),
        onSessionRestored: (data) => {
          applyAuthenticatedUser(data.user);
        },
        onSessionRevoked: () => {
          clearLocalUserSession();
        },
        onEndpointNotFound: () => {
          if (import.meta.env.DEV) {
            useLegacyGisRef.current = true;
          }
        },
      });
    }
    return tokenCoordinatorRef.current;
  }, [applyAuthenticatedUser, clearLocalUserSession]);

  // No mount inicial:
  // 1) Purga snapshots órfãos e eventuais tokens legados em Web Storage
  // 2) Dispara bootstrap silencioso via /api/auth/google/refresh quando em modo híbrido e online
  useEffect(() => {
    purgeAllEmergencySnapshots();
    purgeLegacyAuthTokenStorage();

    const isDevMock = userRef.current?.id === DEV_MOCK_USER_ID;
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

    if (!isDevMock && !useLegacyGisRef.current && isOnline) {
      void getTokenCoordinator().refreshSingleFlight();
    }
  }, [getTokenCoordinator]);

  /**
   * Busca os dados do perfil público do usuário (utilizado no fallback GIS legado em dev).
   */
  const fetchUserInfo = async (token: string): Promise<GoogleUserProfile> => {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('Falha ao obter informações do perfil Google.');
    }
    const data = await res.json();
    return {
      id: data.sub,
      email: data.email,
      name: data.name || data.email,
      picture: data.picture || '',
    };
  };

  /**
   * Solicita Authorization Code via GIS initCodeClient (ux_mode: 'popup').
   */
  const requestAuthCodeFromGoogle = useCallback(
    (promptConsent = false, userHint?: string): Promise<string> => {
      return new Promise((resolve, reject) => {
        if (!isConfigured) {
          return reject(
            new Error(
              'VITE_GOOGLE_CLIENT_ID não configurado. Adicione suas credenciais no arquivo .env.',
            ),
          );
        }

        if (!window.google?.accounts?.oauth2?.initCodeClient) {
          return reject(
            new Error(
              'O SDK do Google Identity Services ainda não foi carregado. Verifique sua conexão.',
            ),
          );
        }

        const shouldForceConsent = promptConsent || needsConsentRef.current || !userHint;
        const client = window.google.accounts.oauth2.initCodeClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: FULL_AUTH_SCOPE,
          ux_mode: 'popup',
          access_type: 'offline',
          prompt: shouldForceConsent ? 'consent' : undefined,
          hint: userHint || undefined,
          select_account: promptConsent ? true : undefined,
          callback: (response) => {
            if (response.error) {
              return reject(new Error(response.error_description || response.error));
            }
            if (!response.code) {
              return reject(new Error('Nenhum código de autorização retornado pelo Google.'));
            }
            resolve(response.code);
          },
          error_callback: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Falha na comunicação com o Google.';
            reject(new Error(msg));
          },
        });

        client.requestCode();
      });
    },
    [isConfigured],
  );

  /**
   * Fallback de desenvolvimento local (vite dev sem vercel dev):
   * Solicita Access Token via GIS initTokenClient mantendo-o apenas em RAM.
   */
  const requestTokenFromGoogleLegacy = useCallback(
    (promptMode = '', userHint?: string): Promise<{ token: string; expiresIn: number }> => {
      return new Promise((resolve, reject) => {
        if (!isConfigured) {
          return reject(
            new Error(
              'VITE_GOOGLE_CLIENT_ID não configurado. Adicione suas credenciais no arquivo .env.',
            ),
          );
        }

        if (!window.google?.accounts?.oauth2?.initTokenClient) {
          return reject(
            new Error(
              'O SDK do Google Identity Services ainda não foi carregado. Verifique sua conexão.',
            ),
          );
        }

        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: FULL_AUTH_SCOPE,
          prompt: promptMode,
          hint: userHint || undefined,
          callback: (response) => {
            if (response.error) {
              return reject(new Error(response.error_description || response.error));
            }
            if (!response.access_token) {
              return reject(new Error('Nenhum token retornado pelo Google.'));
            }
            resolve({
              token: response.access_token,
              expiresIn: Number(response.expires_in) || 3599,
            });
          },
          error_callback: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Falha na comunicação com o Google.';
            reject(new Error(msg));
          },
        });

        client.requestAccessToken({
          prompt: promptMode,
          hint: userHint || undefined,
        });
      });
    },
    [isConfigured],
  );

  /**
   * Dispara o fluxo de Login do Google.
   */
  const login = useCallback(
    async (promptConsent = false): Promise<string | null> => {
      setIsLoading(true);
      setError(null);

      try {
        if (!useLegacyGisRef.current) {
          const code = await requestAuthCodeFromGoogle(promptConsent, userRef.current?.email);
          const exchangeResult = await exchangeGoogleAuthCode(code);

          if (exchangeResult.ok) {
            const { accessToken, expiresIn, user: profile, hasRefreshSession } =
              exchangeResult.data;
            needsConsentRef.current = !hasRefreshSession;
            getTokenCoordinator().setToken(accessToken, expiresIn);
            applyAuthenticatedUser(profile);
            return accessToken;
          }

          // Se em dev sem vercel dev (/api/auth/google/exchange retorna 404), faz fallback transparente
          if (import.meta.env.DEV && exchangeResult.isNotFound) {
            useLegacyGisRef.current = true;
          } else {
            throw new Error(
              exchangeResult.errorMessage || 'Falha ao concluir autenticação com o servidor.',
            );
          }
        }

        // Fallback GIS legado (mantendo token apenas em RAM, nunca em Web Storage)
        const promptMode = promptConsent ? 'consent' : '';
        const { token, expiresIn } = await requestTokenFromGoogleLegacy(
          promptMode,
          userRef.current?.email,
        );
        getTokenCoordinator().setToken(token, expiresIn);
        const profile = await fetchUserInfo(token);
        applyAuthenticatedUser(profile);
        return token;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Falha ao autenticar com o Google.';
        if (!message.includes('popup_closed') && !message.includes('access_denied')) {
          setError(message);
        }
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [
      requestAuthCodeFromGoogle,
      requestTokenFromGoogleLegacy,
      applyAuthenticatedUser,
      getTokenCoordinator,
    ],
  );

  /**
   * Obtém um token de acesso válido (exclusivamente em RAM):
   * - Retorna o token em memória se ainda estiver válido (>60s restantes).
   * - Em modo híbrido, tenta renovação silenciosa single-flight via POST /api/auth/google/refresh.
   * - Se falhar e interactive === true, dispara popup de login com consentimento para emitir novo refresh_token.
   */
  const getValidAccessToken = useCallback(
    async (interactive = false): Promise<string | null> => {
      const coordinator = getTokenCoordinator();
      if (userRef.current?.id === DEV_MOCK_USER_ID) {
        return coordinator.getRawToken() || DEV_MOCK_TOKEN;
      }

      const cached = coordinator.getCachedToken();
      if (cached) {
        return cached;
      }

      if (!useLegacyGisRef.current) {
        return coordinator.getValidToken(interactive, async () => {
          return login(true);
        });
      }

      // Fallback GIS legado em dev
      if (userRef.current && interactive) {
        try {
          const { token, expiresIn } = await requestTokenFromGoogleLegacy(
            '',
            userRef.current.email,
          );
          coordinator.setToken(token, expiresIn);
          return token;
        } catch (err: unknown) {
          console.warn('Renovação de token cancelada ou expirada:', err);
          return null;
        }
      }

      return null;
    },
    [login, requestTokenFromGoogleLegacy, getTokenCoordinator],
  );

  /**
   * Modo de teste/desenvolvimento para quando o Google Cloud Client ID ainda não estiver configurado.
   */
  const loginDevMock = useCallback(() => {
    const mockUser: GoogleUserProfile = {
      id: DEV_MOCK_USER_ID,
      name: 'Vinicius Candeias (Dev)',
      email: 'vinicandeias@gmail.com',
      picture:
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&h=100&fit=crop&crop=faces',
    };
    getTokenCoordinator().setToken(DEV_MOCK_TOKEN, 3600);
    setError(null);
    applyAuthenticatedUser(mockUser);
  }, [applyAuthenticatedUser, getTokenCoordinator]);

  /**
   * Efetua Logout limpo:
   * - Limpa o token em RAM e o estado local do usuário
   * - Limpa o cookie HttpOnly redija_rt no backend (sem revogar permissões no Google)
   */
  const logout = useCallback(() => {
    if (window.google?.accounts?.id?.disableAutoSelect) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch {
        // Ignora
      }
    }

    const wasDevMock = userRef.current?.id === DEV_MOCK_USER_ID;
    getTokenCoordinator().clearToken();
    setError(null);
    clearLocalUserSession();

    if (!wasDevMock && !useLegacyGisRef.current) {
      void logoutGoogleSession(false);
    }
  }, [clearLocalUserSession, getTokenCoordinator]);

  /**
   * Revoga expressamente todas as permissões concedidas pelo usuário no Google (Desconexão profunda).
   */
  const revokeAccess = useCallback(async (): Promise<void> => {
    const wasDevMock = userRef.current?.id === DEV_MOCK_USER_ID;
    const coordinator = getTokenCoordinator();
    const currentRamToken = coordinator.getRawToken() || null;

    if (window.google?.accounts?.id?.disableAutoSelect) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch {
        // Ignora
      }
    }

    coordinator.clearToken();
    setError(null);
    clearLocalUserSession();

    if (wasDevMock) {
      return;
    }

    try {
      if (!useLegacyGisRef.current) {
        await logoutGoogleSession(true);
      } else if (currentRamToken && typeof window.google?.accounts?.oauth2?.revoke === 'function') {
        await new Promise<void>((resolve) => {
          window.google!.accounts.oauth2.revoke(currentRamToken, () => {
            resolve();
          });
        });
      }
    } catch (err) {
      console.warn('Erro ao revogar permissões no Google:', err);
    }
  }, [clearLocalUserSession, getTokenCoordinator]);

  return (
    <GoogleAuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        isLoading,
        isConfigured,
        error,
        login,
        loginDevMock,
        logout,
        revokeAccess,
        getValidAccessToken,
        clearError,
      }}
    >
      {children}
    </GoogleAuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useGoogleAuth = (): GoogleAuthContextValue => {
  const context = useContext(GoogleAuthContext);
  if (!context) {
    throw new Error('useGoogleAuth deve ser utilizado dentro de um GoogleAuthProvider.');
  }
  return context;
};
