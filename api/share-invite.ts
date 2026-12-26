import { Resend } from 'resend';

export interface ShareInviteEmailMessage {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export interface ShareInviteEmailProvider {
  send(message: ShareInviteEmailMessage): Promise<{ id?: string; error?: string }>;
}

export interface ShareInvitePayload {
  toEmail: string;
  projectName: string;
  openUrl: string;
  role: 'writer' | 'reader';
  inviterName?: string;
  inviterEmail?: string;
}

interface NodeLikeHeaders {
  get?: (name: string) => string | null;
  [key: string]: unknown;
}

interface NodeLikeRequest {
  method?: string;
  body?: unknown;
  headers?: NodeLikeHeaders;
  json?: () => Promise<unknown>;
}

interface NodeLikeResponse {
  status: (code: number) => NodeLikeResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export type EmailProviderFactory = () => ShareInviteEmailProvider | null;

export interface DriveShareAccessCheckResult {
  allowed: boolean;
  status: 200 | 401 | 403 | 502;
  error?: string;
}

export type DriveShareAccessVerifier = (
  fileId: string,
  accessToken: string,
) => Promise<DriveShareAccessCheckResult>;

export interface ShareInviteHandlerOptions {
  verifyDriveAccess?: DriveShareAccessVerifier;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  now?: () => number;
}

const MAX_PROJECT_NAME_LENGTH = 140;
const MAX_INVITER_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const VALID_DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{5,128}$/;
const REDIJA_VERCEL_PREVIEW_REGEX = /^redija-app-[a-z0-9-]+\.vercel\.app$/;
const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_RATE_LIMIT_ENTRIES = 1000;

function defaultResendProviderFactory(): ShareInviteEmailProvider | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  const resend = new Resend(apiKey);
  return {
    async send(message: ShareInviteEmailMessage) {
      const { data, error } = await resend.emails.send({
        from: message.from,
        to: message.to,
        replyTo: message.replyTo,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      if (error) {
        return { error: error.message || 'Erro desconhecido ao enviar e-mail via Resend.' };
      }
      return { id: data?.id };
    },
  };
}

async function defaultVerifyDriveAccess(
  fileId: string,
  accessToken: string,
): Promise<DriveShareAccessCheckResult> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,ownedByMe,capabilities(canShare)`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    if (res.status === 401) {
      return { allowed: false, status: 401, error: 'Token Google inválido ou expirado.' };
    }
    if (res.status === 403 || res.status === 404) {
      return {
        allowed: false,
        status: 403,
        error: 'Você não tem permissão para compartilhar este trabalho.',
      };
    }
    if (!res.ok) {
      return {
        allowed: false,
        status: 502,
        error: 'Não foi possível validar sua permissão no Google Drive.',
      };
    }

    const data = (await res.json()) as {
      id?: string;
      ownedByMe?: boolean;
      capabilities?: { canShare?: boolean };
    };
    const canShare = data.ownedByMe === true || data.capabilities?.canShare === true;
    if (!canShare) {
      return {
        allowed: false,
        status: 403,
        error: 'Você não tem permissão para compartilhar este trabalho.',
      };
    }
    return { allowed: true, status: 200 };
  } catch {
    return {
      allowed: false,
      status: 502,
      error: 'Falha ao consultar permissões no Google Drive.',
    };
  }
}

function getHeaderValue(headers: NodeLikeHeaders | undefined, name: string): string | null {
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

function extractBearerToken(req: NodeLikeRequest): string | null {
  const auth = getHeaderValue(req.headers, 'authorization')?.trim();
  if (!auth) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(auth);
  return match ? match[1] : null;
}

function extractClientKey(req: NodeLikeRequest, token: string): string {
  const forwarded = getHeaderValue(req.headers, 'x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0]?.trim() || 'unknown' : 'unknown';
  const tokenSuffix = token.slice(-16);
  return `${ip}:${tokenSuffix}`;
}

function sanitizeSingleLine(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseAllowedOpenUrl(url: string): { valid: true; fileId: string } | { valid: false } {
  try {
    const parsed = new URL(url);
    const isProduction = process.env.VERCEL_ENV === 'production';
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

    if (isLocalhost) {
      if (isProduction) return { valid: false };
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { valid: false };
    } else {
      if (parsed.protocol !== 'https:') return { valid: false };
      const allowedHosts = new Set(['app.redija.com.br', 'dev.redija.com.br']);
      const isRedijaVercelPreview = REDIJA_VERCEL_PREVIEW_REGEX.test(parsed.hostname);
      if (!allowedHosts.has(parsed.hostname) && !isRedijaVercelPreview) {
        return { valid: false };
      }
    }

    if (parsed.pathname !== '/abrir') return { valid: false };
    const fileId = parsed.searchParams.get('file')?.trim() || '';
    if (!VALID_DRIVE_FILE_ID_REGEX.test(fileId)) return { valid: false };
    return { valid: true, fileId };
  } catch {
    return { valid: false };
  }
}

export function buildShareInviteEmail(payload: ShareInvitePayload): {
  subject: string;
  html: string;
  text: string;
} {
  const projectName =
    sanitizeSingleLine(payload.projectName).slice(0, MAX_PROJECT_NAME_LENGTH) ||
    'Trabalho Acadêmico';
  const inviterName =
    sanitizeSingleLine(payload.inviterName || '').slice(0, MAX_INVITER_NAME_LENGTH) ||
    sanitizeSingleLine(payload.inviterEmail || '').slice(0, MAX_EMAIL_LENGTH) ||
    'Um colega';
  const inviterEmail = payload.inviterEmail
    ? sanitizeSingleLine(payload.inviterEmail).slice(0, MAX_EMAIL_LENGTH)
    : '';
  const roleLabel = payload.role === 'reader' ? 'Somente leitura' : 'Editor';
  const actionVerb = payload.role === 'reader' ? 'visualizar' : 'editar e colaborar em';

  const safeProject = escapeHtml(projectName);
  const safeInviter = escapeHtml(inviterName);
  const safeInviterEmail = inviterEmail ? escapeHtml(inviterEmail) : '';
  const safeUrl = escapeHtml(payload.openUrl);
  const safeRole = escapeHtml(roleLabel);

  const subject = `${inviterName} convidou você para "${projectName}" no RedijaApp`;

  const text = [
    `${inviterName}${inviterEmail ? ` (${inviterEmail})` : ''} convidou você para ${actionVerb} "${projectName}" no RedijaApp.`,
    `Permissão: ${roleLabel}`,
    '',
    `Abra o trabalho diretamente no RedijaApp:`,
    payload.openUrl,
    '',
    'Na primeira abertura, entre com a sua conta Google e confirme o arquivo quando solicitado pelo seletor do Google Drive.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <div style="padding:20px 24px;background:#0f766e;color:#ffffff;">
      <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">RedijaApp</div>
      <div style="font-size:12px;opacity:0.9;margin-top:2px;">Convite de colaboração acadêmica</div>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 12px;font-size:15px;line-height:1.5;">
        <strong>${safeInviter}</strong>${safeInviterEmail ? ` <span style="color:#64748b;">(${safeInviterEmail})</span>` : ''} convidou você para ${actionVerb}:
      </p>
      <div style="padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:18px;">
        <div style="font-size:15px;font-weight:600;color:#0f172a;">${safeProject}</div>
        <div style="font-size:12px;color:#475569;margin-top:4px;">Permissão concedida: <strong>${safeRole}</strong></div>
      </div>
      <div style="text-align:center;margin:22px 0;">
        <a href="${safeUrl}" style="display:inline-block;padding:12px 24px;background:#0f766e;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:10px;">
          Abrir trabalho no RedijaApp
        </a>
      </div>
      <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#64748b;">
        Na primeira abertura, entre com a sua conta Google e selecione o arquivo caso o Google Drive peça autorização de acesso. Depois disso, o trabalho aparecerá automaticamente na sua tela inicial do RedijaApp.
      </p>
      <p style="margin:12px 0 0;font-size:11px;color:#94a3b8;word-break:break-all;">
        Se o botão não funcionar, copie e cole este link no navegador:<br />
        <a href="${safeUrl}" style="color:#0f766e;">${safeUrl}</a>
      </p>
    </div>
  </div>
</body>
</html>`;

  return { subject, html, text };
}

export function createShareInviteHandler(
  resolveEmailProvider: EmailProviderFactory = defaultResendProviderFactory,
  options: ShareInviteHandlerOptions = {},
) {
  const verifyDriveAccess = options.verifyDriveAccess ?? defaultVerifyDriveAccess;
  const rateLimitMax = options.rateLimitMax ?? DEFAULT_RATE_LIMIT_MAX;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const now = options.now ?? (() => Date.now());
  const rateBuckets = new Map<string, number[]>();

  const checkRateLimit = (key: string): boolean => {
    const currentTime = now();
    const windowStart = currentTime - rateLimitWindowMs;
    const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= rateLimitMax) {
      rateBuckets.set(key, recent);
      return false;
    }
    recent.push(currentTime);
    rateBuckets.set(key, recent);
    if (rateBuckets.size > MAX_RATE_LIMIT_ENTRIES) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
    return true;
  };

  return async function shareInviteHandler(req: NodeLikeRequest, res?: NodeLikeResponse) {
    const isWebStandard = typeof req.json === 'function' && !res;

    const sendResponse = (status: number, data: Record<string, unknown>) => {
      if (isWebStandard) {
        return new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (res) {
        return res.status(status).json(data);
      }
      return undefined;
    };

    if (req.method !== 'POST') {
      return sendResponse(405, { success: false, error: 'Método não permitido (utilize POST).' });
    }

    const accessToken = extractBearerToken(req);
    if (!accessToken) {
      return sendResponse(401, {
        success: false,
        error: 'Autenticação obrigatória para enviar convites.',
      });
    }

    if (!checkRateLimit(extractClientKey(req, accessToken))) {
      return sendResponse(429, {
        success: false,
        error: 'Limite temporário de convites atingido. Aguarde alguns minutos e tente novamente.',
      });
    }

    let body: ShareInvitePayload;
    try {
      if (isWebStandard && req.json) {
        body = (await req.json()) as ShareInvitePayload;
      } else if (typeof req.body === 'string') {
        body = JSON.parse(req.body) as ShareInvitePayload;
      } else {
        body = (req.body || {}) as ShareInvitePayload;
      }
    } catch {
      return sendResponse(400, { success: false, error: 'JSON inválido no corpo da requisição.' });
    }

    const toEmail = sanitizeSingleLine(body?.toEmail || '').toLowerCase();
    const projectName = sanitizeSingleLine(body?.projectName || '');
    const openUrl = (body?.openUrl || '').trim();
    const inviterName = sanitizeSingleLine(body?.inviterName || '');
    const inviterEmail = sanitizeSingleLine(body?.inviterEmail || '');
    const role: 'writer' | 'reader' = body?.role === 'reader' ? 'reader' : 'writer';

    if (
      !toEmail ||
      toEmail.length > MAX_EMAIL_LENGTH ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)
    ) {
      return sendResponse(400, { success: false, error: 'E-mail de destino inválido.' });
    }
    if (!projectName || projectName.length > MAX_PROJECT_NAME_LENGTH) {
      return sendResponse(400, {
        success: false,
        error: `Nome do trabalho é obrigatório (máx. ${MAX_PROJECT_NAME_LENGTH} caracteres).`,
      });
    }
    if (inviterName.length > MAX_INVITER_NAME_LENGTH) {
      return sendResponse(400, {
        success: false,
        error: `Nome do remetente excede o limite de ${MAX_INVITER_NAME_LENGTH} caracteres.`,
      });
    }
    if (
      inviterEmail &&
      (inviterEmail.length > MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviterEmail))
    ) {
      return sendResponse(400, { success: false, error: 'E-mail do remetente inválido.' });
    }

    const parsedOpenUrl = parseAllowedOpenUrl(openUrl);
    if (!parsedOpenUrl.valid) {
      return sendResponse(400, { success: false, error: 'Link de abertura inválido.' });
    }

    const accessCheck = await verifyDriveAccess(parsedOpenUrl.fileId, accessToken);
    if (!accessCheck.allowed) {
      return sendResponse(accessCheck.status, {
        success: false,
        error: accessCheck.error || 'Permissão negada para compartilhar este trabalho.',
      });
    }

    const emailProvider = resolveEmailProvider();
    if (!emailProvider) {
      return sendResponse(503, {
        success: false,
        error: 'Envio de e-mail não configurado neste ambiente.',
      });
    }

    const fromEmail = process.env.RESEND_FROM_EMAIL || 'RedijaApp <onboarding@resend.dev>';
    const { subject, html, text } = buildShareInviteEmail({
      toEmail,
      projectName,
      openUrl,
      role,
      inviterName: inviterName || undefined,
      inviterEmail: inviterEmail || undefined,
    });

    try {
      const result = await emailProvider.send({
        from: fromEmail,
        to: toEmail,
        replyTo: inviterEmail || undefined,
        subject,
        text,
        html,
      });

      if (result.error) {
        return sendResponse(502, {
          success: false,
          error: 'Não foi possível enviar o e-mail de convite no momento.',
        });
      }

      return sendResponse(200, {
        success: true,
        id: result.id,
      });
    } catch (err: unknown) {
      console.error('[share-invite] Falha ao enviar e-mail de convite:', err);
      return sendResponse(500, {
        success: false,
        error: 'Falha interna ao enviar e-mail de convite.',
      });
    }
  };
}

export default createShareInviteHandler();
