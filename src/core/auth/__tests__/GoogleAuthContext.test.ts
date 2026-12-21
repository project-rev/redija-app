import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  USER_PROFILE_STORAGE_KEY,
  ACCESS_TOKEN_STORAGE_KEY,
  TOKEN_EXPIRES_AT_STORAGE_KEY,
  GoogleUserProfile,
  persistAuthStorageItem,
  readAuthStorageItem,
  removeAuthStorageItem,
} from '../GoogleAuthContext';

describe('GoogleAuthContext: Chaves de Armazenamento e Lógica de Persistência de Sessão', () => {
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

  it('grava e recupera perfil de usuário no localStorage', () => {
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

  it('grava token e expiração com margem de segurança', () => {
    const token = 'ya29.test_token';
    const expiresIn = 3600;
    const expiresAt = Date.now() + expiresIn * 1000;

    persistAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY, token);
    persistAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY, String(expiresAt));

    const storedToken = readAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY);
    const storedExpiresAt = Number(readAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY));

    expect(storedToken).toBe(token);
    expect(storedExpiresAt).toBeGreaterThan(Date.now() + 60_000);
  });

  it('detecta tokens expirados no storage', () => {
    const token = 'ya29.expired_token';
    // Expirou há 10 segundos
    const expiresAt = Date.now() - 10_000;

    persistAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY, token);
    persistAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY, String(expiresAt));

    const storedExpiresAt = Number(readAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY));
    const isValid = storedExpiresAt > Date.now() + 60_000;

    expect(isValid).toBe(false);
  });

  it('remove todas as credenciais no logout (localStorage e sessionStorage)', () => {
    persistAuthStorageItem(USER_PROFILE_STORAGE_KEY, '{"id":"1"}');
    persistAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY, 'token123');
    persistAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY, '123456');

    removeAuthStorageItem(USER_PROFILE_STORAGE_KEY);
    removeAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY);
    removeAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY);

    expect(readAuthStorageItem(USER_PROFILE_STORAGE_KEY)).toBeNull();
    expect(readAuthStorageItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(readAuthStorageItem(TOKEN_EXPIRES_AT_STORAGE_KEY)).toBeNull();
  });

  it('recupera de QuotaExceededError purgando snapshots de emergência antigos e salva sessão', () => {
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
