import {
  type AuthEnvConfig,
  type NodeLikeRequest,
  type NodeLikeResponse,
  assertValidAuthOrigin,
  buildClearRefreshCookieHeader,
  decryptSessionCookie,
  parseJsonBody,
  readRefreshCookieFromRequest,
  resolveAuthEnvConfig,
  sendAuthJsonResponse,
  shouldUseSecureCookie,
} from '../_sessionCookie.ts';

export interface LogoutHandlerOptions {
  fetchFn?: typeof fetch;
  env?: Partial<AuthEnvConfig>;
}

export function createLogoutHandler(options: LogoutHandlerOptions = {}) {
  const fetchFn = options.fetchFn ?? fetch;

  return async function googleLogoutHandler(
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

    const isWebStandard = typeof req.json === 'function' && !res;
    const parsedBody = await parseJsonBody<{ revoke?: unknown }>(req, isWebStandard);
    const shouldRevoke = parsedBody.ok && parsedBody.data?.revoke === true;

    if (shouldRevoke && env.cookieSecret) {
      const rawCookie = readRefreshCookieFromRequest(req);
      const session = decryptSessionCookie(rawCookie, env.cookieSecret);
      if (session?.rt) {
        try {
          const revokeBody = new URLSearchParams({ token: session.rt });
          await fetchFn('https://oauth2.googleapis.com/revoke', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: revokeBody.toString(),
          });
        } catch {
          // Best-effort: nunca impede a limpeza do cookie e o logout local
        }
      }
    }

    const isSecureCookie = shouldUseSecureCookie(originCheck.origin, env.vercelEnv);
    return sendAuthJsonResponse(
      req,
      res,
      200,
      { success: true },
      { 'Set-Cookie': buildClearRefreshCookieHeader(isSecureCookie) },
    );
  };
}

export default createLogoutHandler();
