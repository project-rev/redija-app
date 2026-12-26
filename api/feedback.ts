import type { EmailProvider, FeedbackPayload } from '../src/core/feedback/types';
import { buildFeedbackEmailContent } from '../src/core/feedback/emailTemplateBuilder';
import { ResendEmailProvider } from '../src/core/feedback/emailProvider';

export type { FeedbackPayload };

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

export type EmailProviderFactory = () => EmailProvider | null;

const MAX_FEEDBACK_SUBJECT_LENGTH = 200;
const MAX_FEEDBACK_MESSAGE_LENGTH = 10_000;
const MAX_FEEDBACK_SENDER_LENGTH = 254;
const FEEDBACK_RATE_LIMIT_MAX = 10;
const FEEDBACK_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_FEEDBACK_BUCKETS = 1000;

function getHeader(headers: NodeLikeHeaders | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (typeof v === 'string') return v;
      if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
    }
  }
  return null;
}

function stripHeaderLineBreaks(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function defaultResendProviderFactory(): EmailProvider | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  return new ResendEmailProvider(apiKey);
}

export function createFeedbackHandler(
  resolveEmailProvider: EmailProviderFactory = defaultResendProviderFactory,
  options?: { rateLimitMax?: number; rateLimitWindowMs?: number; now?: () => number },
) {
  const rateLimitMax = options?.rateLimitMax ?? FEEDBACK_RATE_LIMIT_MAX;
  const rateLimitWindowMs = options?.rateLimitWindowMs ?? FEEDBACK_RATE_LIMIT_WINDOW_MS;
  const now = options?.now ?? (() => Date.now());
  const buckets = new Map<string, number[]>();

  const checkRateLimit = (ip: string): boolean => {
    const t = now();
    const cutoff = t - rateLimitWindowMs;
    const hits = (buckets.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (hits.length >= rateLimitMax) {
      buckets.set(ip, hits);
      return false;
    }
    hits.push(t);
    buckets.set(ip, hits);
    if (buckets.size > MAX_FEEDBACK_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
    return true;
  };

  return async function feedbackHandler(req: NodeLikeRequest, res?: NodeLikeResponse) {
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

    const forwarded = getHeader(req.headers, 'x-forwarded-for');
    const clientIp = forwarded ? forwarded.split(',')[0]?.trim() || 'unknown' : 'unknown';
    if (!checkRateLimit(clientIp)) {
      return sendResponse(429, {
        success: false,
        error: 'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
      });
    }

    let body: FeedbackPayload;
    try {
      if (isWebStandard && req.json) {
        body = (await req.json()) as FeedbackPayload;
      } else if (typeof req.body === 'string') {
        body = JSON.parse(req.body) as FeedbackPayload;
      } else {
        body = (req.body || {}) as FeedbackPayload;
      }
    } catch {
      return sendResponse(400, { success: false, error: 'JSON inválido no corpo da requisição.' });
    }

    const effectiveMessage = (body?.descricao || body?.mensagem || '').trim();
    if (!effectiveMessage) {
      return sendResponse(400, { success: false, error: 'A mensagem ou descrição é obrigatória.' });
    }
    if (effectiveMessage.length > MAX_FEEDBACK_MESSAGE_LENGTH) {
      return sendResponse(400, {
        success: false,
        error: `A mensagem excede o limite de ${MAX_FEEDBACK_MESSAGE_LENGTH} caracteres.`,
      });
    }

    const sanitizedSubject = stripHeaderLineBreaks(body?.assunto);
    if (sanitizedSubject && sanitizedSubject.length > MAX_FEEDBACK_SUBJECT_LENGTH) {
      return sendResponse(400, {
        success: false,
        error: `O assunto excede o limite de ${MAX_FEEDBACK_SUBJECT_LENGTH} caracteres.`,
      });
    }

    const sanitizedSender = stripHeaderLineBreaks(body?.remetente);
    if (sanitizedSender && sanitizedSender.length > MAX_FEEDBACK_SENDER_LENGTH) {
      return sendResponse(400, {
        success: false,
        error: 'O campo remetente excede o tamanho máximo permitido.',
      });
    }

    const sanitizedBody: FeedbackPayload = {
      ...(body || {}),
      assunto: sanitizedSubject,
      remetente: sanitizedSender,
    };

    const emailProvider = resolveEmailProvider();
    if (!emailProvider) {
      console.error('[Feedback API] RESEND_API_KEY não configurada no ambiente.');
      return sendResponse(503, {
        success: false,
        error:
          'RESEND_API_KEY não configurada no ambiente da Vercel. Por favor, adicione sua chave de API do Resend nas configurações do projeto na Vercel.',
      });
    }

    const targetEmail = process.env.RESEND_TO_EMAIL || 'contato.redija@gmail.com';
    const fromEmail = process.env.RESEND_FROM_EMAIL || 'RedijaApp <onboarding@resend.dev>';
    const { subjectLine, htmlContent, textContent, effectiveSender } = buildFeedbackEmailContent(
      sanitizedBody,
      effectiveMessage,
    );

    try {
      const result = await emailProvider.send({
        from: fromEmail,
        to: targetEmail,
        replyTo: effectiveSender.includes('@') ? effectiveSender : undefined,
        subject: stripHeaderLineBreaks(subjectLine) || 'Feedback RedijaApp',
        text: textContent,
        html: htmlContent,
      });

      if (result.error) {
        console.error('[Feedback API] Erro no envio via Resend:', { message: result.error });
        return sendResponse(500, {
          success: false,
          error: result.error,
        });
      }

      return sendResponse(200, {
        success: true,
        id: result.id,
        protocolo: body?.protocolo,
      });
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error('[Feedback API] Exceção inesperada:', errorMsg);
      return sendResponse(500, {
        success: false,
        error: 'Erro interno no servidor ao enviar feedback.',
      });
    }
  };
}

export default createFeedbackHandler();
