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

interface NodeLikeRequest {
  method?: string;
  body?: unknown;
  json?: () => Promise<unknown>;
}

interface NodeLikeResponse {
  status: (code: number) => NodeLikeResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export type EmailProviderFactory = () => ShareInviteEmailProvider | null;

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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isAllowedOpenUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const allowedHosts = new Set([
      'app.redija.com.br',
      'dev.redija.com.br',
      'localhost',
      '127.0.0.1',
    ]);
    const isVercelPreview = parsed.hostname.endsWith('.vercel.app');
    if (!allowedHosts.has(parsed.hostname) && !isVercelPreview) {
      return false;
    }
    return parsed.pathname === '/abrir' && Boolean(parsed.searchParams.get('file')?.trim());
  } catch {
    return false;
  }
}

export function buildShareInviteEmail(payload: ShareInvitePayload): {
  subject: string;
  html: string;
  text: string;
} {
  const projectName = payload.projectName.trim() || 'Trabalho Acadêmico';
  const inviterName = payload.inviterName?.trim() || payload.inviterEmail?.trim() || 'Um colega';
  const roleLabel = payload.role === 'reader' ? 'Somente leitura' : 'Editor';
  const actionVerb = payload.role === 'reader' ? 'visualizar' : 'editar e colaborar em';

  const safeProject = escapeHtml(projectName);
  const safeInviter = escapeHtml(inviterName);
  const safeInviterEmail = payload.inviterEmail ? escapeHtml(payload.inviterEmail.trim()) : '';
  const safeUrl = escapeHtml(payload.openUrl);
  const safeRole = escapeHtml(roleLabel);

  const subject = `${inviterName} convidou você para "${projectName}" no RedijaApp`;

  const text = [
    `${inviterName}${payload.inviterEmail ? ` (${payload.inviterEmail})` : ''} convidou você para ${actionVerb} "${projectName}" no RedijaApp.`,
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
) {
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

    const toEmail = (body?.toEmail || '').trim().toLowerCase();
    const projectName = (body?.projectName || '').trim();
    const openUrl = (body?.openUrl || '').trim();
    const role: 'writer' | 'reader' = body?.role === 'reader' ? 'reader' : 'writer';

    if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      return sendResponse(400, { success: false, error: 'E-mail de destino inválido.' });
    }
    if (!projectName) {
      return sendResponse(400, { success: false, error: 'Nome do trabalho é obrigatório.' });
    }
    if (!isAllowedOpenUrl(openUrl)) {
      return sendResponse(400, { success: false, error: 'Link de abertura inválido.' });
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
      inviterName: body.inviterName,
      inviterEmail: body.inviterEmail,
    });

    try {
      const result = await emailProvider.send({
        from: fromEmail,
        to: toEmail,
        replyTo:
          body.inviterEmail && body.inviterEmail.includes('@')
            ? body.inviterEmail.trim()
            : undefined,
        subject,
        text,
        html,
      });

      if (result.error) {
        return sendResponse(502, {
          success: false,
          error: result.error,
        });
      }

      return sendResponse(200, {
        success: true,
        id: result.id,
      });
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      return sendResponse(500, {
        success: false,
        error: `Falha ao enviar e-mail de convite: ${errorMsg}`,
      });
    }
  };
}

export default createShareInviteHandler();
