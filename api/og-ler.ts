import {
  buildPublicReadOgHtml,
  extractWorkInfoFromDriveMeta,
} from '../src/core/publicRead/ogTemplateBuilder';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{3,128}$/;

interface NodeLikeOgRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined> | Headers;
  query?: Record<string, string | string[] | undefined>;
}

interface NodeLikeOgResponse {
  status: (code: number) => NodeLikeOgResponse;
  setHeader: (name: string, value: string) => void;
  send: (body: string) => void;
}

export type FetchMetadataFn = (
  fileId: string,
  apiKey: string,
) => Promise<{
  name?: string;
  description?: string;
  properties?: Record<string, string>;
} | null>;

const defaultFetchDriveMetadata: FetchMetadataFn = async (fileId, apiKey) => {
  if (!apiKey) return null;
  const fields = encodeURIComponent('name,description,properties');
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}&key=${encodeURIComponent(apiKey)}`,
  );
  if (!res.ok) return null;
  return (await res.json()) as {
    name?: string;
    description?: string;
    properties?: Record<string, string>;
  };
};

function getHeader(headers: NodeLikeOgRequest['headers'], key: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(key) ?? undefined;
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const val = record[key] ?? record[key.toLowerCase()];
  return Array.isArray(val) ? val[0] : val;
}

function resolveFileId(req: NodeLikeOgRequest): string {
  const fromQuery = req.query?.id;
  if (typeof fromQuery === 'string' && fromQuery.trim()) return fromQuery.trim();
  if (Array.isArray(fromQuery) && fromQuery[0]?.trim()) return fromQuery[0].trim();

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://app.redija.com.br');
      const idParam = parsed.searchParams.get('id')?.trim();
      if (idParam) return idParam;
      const pathMatch = parsed.pathname.match(/\/ler\/([^/?#]+)/i);
      if (pathMatch?.[1]) return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      // Ignora URL malformada
    }
  }
  return '';
}

function resolveAppOrigin(req: NodeLikeOgRequest): string {
  const envOrigin = process.env.PUBLIC_APP_ORIGIN?.trim();
  if (envOrigin) return envOrigin.replace(/\/+$/, '');
  const host = getHeader(req.headers, 'x-forwarded-host') || getHeader(req.headers, 'host');
  const proto = getHeader(req.headers, 'x-forwarded-proto') || 'https';
  if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
    return `${proto === 'http' ? 'http' : 'https'}://${host}`;
  }
  return 'https://app.redija.com.br';
}

export function createOgLerHandler(
  fetchMetadata: FetchMetadataFn = defaultFetchDriveMetadata,
  getApiKey: () => string = () =>
    (process.env.GOOGLE_API_KEY || process.env.VITE_GOOGLE_API_KEY || '').trim(),
) {
  return async function ogLerHandler(req: NodeLikeOgRequest, res?: NodeLikeOgResponse) {
    const isWebStandard = !res;
    const sendHtml = (status: number, html: string) => {
      const cacheHeader =
        status === 200 ? 'public, s-maxage=300, stale-while-revalidate=3600' : 'no-store';
      if (isWebStandard) {
        return new Response(html, {
          status,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': cacheHeader,
          },
        });
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', cacheHeader);
      res.status(status).send(html);
      return undefined;
    };

    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      return sendHtml(405, '<!doctype html><html><body>Método não permitido</body></html>');
    }

    const fileId = resolveFileId(req);
    const origin = resolveAppOrigin(req);

    if (!SAFE_ID_REGEX.test(fileId)) {
      const html = buildPublicReadOgHtml({ fileId: 'indisponivel', available: false }, origin);
      return sendHtml(404, html);
    }

    let driveMeta: Awaited<ReturnType<FetchMetadataFn>>;
    try {
      driveMeta = await fetchMetadata(fileId, getApiKey());
    } catch {
      driveMeta = null;
    }

    const info = extractWorkInfoFromDriveMeta(fileId, driveMeta);
    const html = buildPublicReadOgHtml(info, origin);
    return sendHtml(info.available ? 200 : 404, html);
  };
}

export default createOgLerHandler();
