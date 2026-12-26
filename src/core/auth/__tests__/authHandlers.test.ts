import { describe, expect, it, vi } from 'vitest';
import {
  COOKIE_MAX_AGE_SECONDS,
  REFRESH_COOKIE_NAME,
  decryptSessionCookie,
  encryptSessionCookie,
} from '../../../../api/auth/_sessionCookie';
import { createExchangeHandler } from '../../../../api/auth/google/exchange';
import { createRefreshHandler } from '../../../../api/auth/google/refresh';
import { createLogoutHandler } from '../../../../api/auth/google/logout';

const TEST_ENV = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-test-secret-never-leak',
  cookieSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  vercelEnv: 'production',
  allowedOriginsRaw: '',
};

const VALID_HEADERS = {
  origin: 'https://app.redija.com.br',
  'x-requested-with': 'redija-app',
};

function extractCookieValueFromSetCookie(setCookie: string | null): string {
  if (!setCookie) return '';
  const match = new RegExp(`^${REFRESH_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  return match ? match[1] : '';
}

describe('Vercel Serverless Functions: /api/auth/google/*', () => {
  describe('Proteção CSRF, Método e Origin', () => {
    it('rejeita GET com 405 e Cache-Control: no-store em todos os endpoints', async () => {
      const exchange = createExchangeHandler({ env: TEST_ENV });
      const refresh = createRefreshHandler({ env: TEST_ENV });
      const logout = createLogoutHandler({ env: TEST_ENV });

      for (const handler of [exchange, refresh, logout]) {
        const res = (await handler({
          method: 'GET',
          headers: VALID_HEADERS,
          json: async () => ({}),
        })) as Response;

        expect(res.status).toBe(405);
        expect(res.headers.get('Cache-Control')).toBe('no-store');
      }
    });

    it('rejeita ausência de X-Requested-With (403) e Origin não autorizada (403)', async () => {
      const exchange = createExchangeHandler({ env: TEST_ENV });
      const refresh = createRefreshHandler({ env: TEST_ENV });
      const logout = createLogoutHandler({ env: TEST_ENV });

      for (const handler of [exchange, refresh, logout]) {
        const missingHeaderRes = (await handler({
          method: 'POST',
          headers: { origin: 'https://app.redija.com.br' },
          json: async () => ({ code: 'abc' }),
        })) as Response;
        expect(missingHeaderRes.status).toBe(403);

        const badOriginRes = (await handler({
          method: 'POST',
          headers: {
            origin: 'https://evil.example.com',
            'x-requested-with': 'redija-app',
          },
          json: async () => ({ code: 'abc' }),
        })) as Response;
        expect(badOriginRes.status).toBe(403);

        // Localhost, dev e preview são bloqueados em produção
        for (const blockedOrigin of [
          'http://localhost:3000',
          'https://dev.redija.com.br',
          'https://redija-app-git-preview.vercel.app',
        ]) {
          const blockedRes = (await handler({
            method: 'POST',
            headers: {
              origin: blockedOrigin,
              'x-requested-with': 'redija-app',
            },
            json: async () => ({ code: 'abc' }),
          })) as Response;
          expect(blockedRes.status).toBe(403);
        }
      }
    });
  });

  describe('POST /api/auth/google/exchange', () => {
    it('troca code válido, retorna { accessToken, expiresIn, user } e emite Set-Cookie redija_rt', async () => {
      const fixedNow = Date.now();
      const fetchMock = vi.fn<typeof fetch>(async (url) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.fresh_access_token',
              expires_in: 3599,
              refresh_token: '1//0gFreshRefreshToken',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            sub: 'user_sub_1',
            email: 'ana@ufba.br',
            name: 'Ana Pesquisadora',
            picture: 'https://lh3.googleusercontent.com/ana',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const handler = createExchangeHandler({
        fetchFn: fetchMock,
        env: TEST_ENV,
        now: () => fixedNow,
      });

      const res = (await handler({
        method: 'POST',
        headers: VALID_HEADERS,
        json: async () => ({ code: '4/0AuthCodeValido' }),
      })) as Response;

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');

      const body = (await res.json()) as {
        accessToken: string;
        expiresIn: number;
        user: { id: string; email: string; name: string; picture: string };
        hasRefreshSession: boolean;
      };
      expect(body.accessToken).toBe('ya29.fresh_access_token');
      expect(body.expiresIn).toBe(3599);
      expect(body.hasRefreshSession).toBe(true);
      expect(body.user).toEqual({
        id: 'user_sub_1',
        email: 'ana@ufba.br',
        name: 'Ana Pesquisadora',
        picture: 'https://lh3.googleusercontent.com/ana',
      });

      const setCookie = res.headers.get('Set-Cookie');
      expect(setCookie).toContain(`${REFRESH_COOKIE_NAME}=v1.`);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('Secure');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Path=/api/auth');

      const decrypted = decryptSessionCookie(
        extractCookieValueFromSetCookie(setCookie),
        TEST_ENV.cookieSecret,
        fixedNow,
      );
      expect(decrypted?.rt).toBe('1//0gFreshRefreshToken');
      expect(decrypted?.sub).toBe('user_sub_1');
    });

    it('reaproveita refresh_token do cookie existente se Google omitir refresh_token para o mesmo sub', async () => {
      const fixedNow = Date.now();
      const existingCookie = encryptSessionCookie(
        {
          v: 1,
          rt: '1//0gExistingRefreshToken',
          sub: 'user_sub_1',
          email: 'ana@ufba.br',
          name: 'Ana',
          picture: '',
          iat: fixedNow - 60_000,
        },
        TEST_ENV.cookieSecret,
      );

      const fetchMock = vi.fn<typeof fetch>(async (url) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.relogin_token',
              expires_in: 3599,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            sub: 'user_sub_1',
            email: 'ana@ufba.br',
            name: 'Ana Atualizada',
            picture: 'https://lh3.googleusercontent.com/ana2',
          }),
          { status: 200 },
        );
      });

      const handler = createExchangeHandler({
        fetchFn: fetchMock,
        env: TEST_ENV,
        now: () => fixedNow,
      });
      const res = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=${existingCookie}`,
        },
        json: async () => ({ code: '4/0ReloginCode' }),
      })) as Response;

      expect(res.status).toBe(200);
      const body = (await res.json()) as { hasRefreshSession: boolean };
      expect(body.hasRefreshSession).toBe(true);

      const decrypted = decryptSessionCookie(
        extractCookieValueFromSetCookie(res.headers.get('Set-Cookie')),
        TEST_ENV.cookieSecret,
        fixedNow,
      );
      expect(decrypted?.rt).toBe('1//0gExistingRefreshToken');
      expect(decrypted?.name).toBe('Ana Atualizada');
    });

    it('aplica rate limit por IP retornando 429', async () => {
      const fetchMock = vi.fn<typeof fetch>(async (url) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'ya29.ok', expires_in: 3599 }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ sub: 'u1', email: 'u1@test.br' }), { status: 200 });
      });

      const handler = createExchangeHandler({
        fetchFn: fetchMock,
        env: TEST_ENV,
        rateLimitMax: 2,
        rateLimitWindowMs: 60_000,
      });

      for (let i = 0; i < 2; i++) {
        const res = (await handler({
          method: 'POST',
          headers: { ...VALID_HEADERS, 'x-vercel-forwarded-for': '203.0.113.10' },
          json: async () => ({ code: `code_${i}` }),
        })) as Response;
        expect(res.status).toBe(200);
      }

      const blocked = (await handler({
        method: 'POST',
        headers: { ...VALID_HEADERS, 'x-vercel-forwarded-for': '203.0.113.10' },
        json: async () => ({ code: 'code_blocked' }),
      })) as Response;
      expect(blocked.status).toBe(429);
    });
  });

  describe('POST /api/auth/google/refresh', () => {
    it('renova accessToken lendo cookie redija_rt e preserva dados do usuário', async () => {
      const fixedNow = Date.now();
      const validCookie = encryptSessionCookie(
        {
          v: 1,
          rt: '1//0gSavedRefreshToken',
          sub: 'user_sub_9',
          email: 'carlos@unicamp.br',
          name: 'Carlos',
          picture: 'https://lh3.googleusercontent.com/carlos',
          iat: fixedNow,
        },
        TEST_ENV.cookieSecret,
      );

      const fetchMock = vi.fn<typeof fetch>(async () => {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.renewed_access_token',
            expires_in: 3600,
          }),
          { status: 200 },
        );
      });

      const handler = createRefreshHandler({
        fetchFn: fetchMock,
        env: TEST_ENV,
        now: () => fixedNow,
      });
      const res = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=${validCookie}`,
        },
        json: async () => ({}),
      })) as Response;

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const body = (await res.json()) as {
        accessToken: string;
        expiresIn: number;
        user: { id: string; email: string };
      };
      expect(body.accessToken).toBe('ya29.renewed_access_token');
      expect(body.expiresIn).toBe(3600);
      expect(body.user.id).toBe('user_sub_9');
      expect(body.user.email).toBe('carlos@unicamp.br');
    });

    it('responde 401 session_revoked e limpa cookie (Max-Age=0) quando Google retorna invalid_grant', async () => {
      const fixedNow = Date.now();
      const validCookie = encryptSessionCookie(
        {
          v: 1,
          rt: '1//0gRevokedRefreshToken',
          sub: 'user_sub_9',
          email: 'carlos@unicamp.br',
          name: 'Carlos',
          picture: '',
          iat: fixedNow,
        },
        TEST_ENV.cookieSecret,
      );

      const fetchMock = vi.fn<typeof fetch>(async () => {
        return new Response(
          JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been revoked.' }),
          { status: 400 },
        );
      });

      const handler = createRefreshHandler({
        fetchFn: fetchMock,
        env: TEST_ENV,
        now: () => fixedNow,
      });
      const res = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=${validCookie}`,
        },
        json: async () => ({}),
      })) as Response;

      expect(res.status).toBe(401);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('session_revoked');
      expect(res.headers.get('Set-Cookie')).toContain(`${REFRESH_COOKIE_NAME}=;`);
      expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');
    });

    it('responde 401 e limpa cookie quando redija_rt está corrompido ou expirado (> 30 dias)', async () => {
      const fixedNow = Date.now();
      const handler = createRefreshHandler({ env: TEST_ENV, now: () => fixedNow });
      const res = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=v1.invalido.adulterado.payload`,
        },
        json: async () => ({}),
      })) as Response;

      expect(res.status).toBe(401);
      expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');

      const expiredCookie = encryptSessionCookie(
        {
          v: 1,
          rt: '1//0gExpiredRefreshToken',
          sub: 'user_sub_9',
          email: 'carlos@unicamp.br',
          name: 'Carlos',
          picture: '',
          iat: fixedNow - COOKIE_MAX_AGE_SECONDS * 1000 - 1000,
        },
        TEST_ENV.cookieSecret,
      );

      const expiredRes = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=${expiredCookie}`,
        },
        json: async () => ({}),
      })) as Response;

      expect(expiredRes.status).toBe(401);
      expect(expiredRes.headers.get('Set-Cookie')).toContain('Max-Age=0');
    });

    it('aplica rate limit por IP no /refresh retornando 429', async () => {
      const handler = createRefreshHandler({
        env: TEST_ENV,
        rateLimitMax: 2,
        rateLimitWindowMs: 60_000,
      });

      for (let i = 0; i < 2; i++) {
        const res = (await handler({
          method: 'POST',
          headers: { ...VALID_HEADERS, 'x-vercel-forwarded-for': '203.0.113.20' },
          json: async () => ({}),
        })) as Response;
        expect(res.status).toBe(401);
      }

      const blocked = (await handler({
        method: 'POST',
        headers: { ...VALID_HEADERS, 'x-vercel-forwarded-for': '203.0.113.20' },
        json: async () => ({}),
      })) as Response;
      expect(blocked.status).toBe(429);
    });
  });

  describe('POST /api/auth/google/logout', () => {
    it('limpa o cookie redija_rt e envia token no body (form-urlencoded) ao revogar no Google', async () => {
      const validCookie = encryptSessionCookie(
        {
          v: 1,
          rt: '1//0gTokenToRevoke',
          sub: 'user_sub_7',
          email: 'maria@ufrj.br',
          name: 'Maria',
          picture: '',
          iat: Date.now(),
        },
        TEST_ENV.cookieSecret,
      );

      const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 200 }));
      const handler = createLogoutHandler({ fetchFn: fetchMock, env: TEST_ENV });

      const res = (await handler({
        method: 'POST',
        headers: {
          ...VALID_HEADERS,
          cookie: `${REFRESH_COOKIE_NAME}=${validCookie}`,
        },
        json: async () => ({ revoke: true }),
      })) as Response;

      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Set-Cookie')).toContain(`${REFRESH_COOKIE_NAME}=;`);
      expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://oauth2.googleapis.com/revoke');
      expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(
        `token=${encodeURIComponent('1//0gTokenToRevoke')}`,
      );

      const body = (await res.json()) as { success: boolean };
      expect(body.success).toBe(true);
    });

    it('não chama endpoint de revogação do Google quando revoke é false ou omitido', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 200 }));
      const handler = createLogoutHandler({ fetchFn: fetchMock, env: TEST_ENV });

      const res = (await handler({
        method: 'POST',
        headers: VALID_HEADERS,
        json: async () => ({ revoke: false }),
      })) as Response;

      expect(res.status).toBe(200);
      expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
