// =====================================================================
// RedijaApp — Construtor de Tags Open Graph para `/ler/:fileId` (RDJ-08.3)
// Usado pela função serverless `api/og-ler.ts` para entregar prévias ricas
// no WhatsApp, LinkedIn, Telegram e X sem trafegar arquivos pelo servidor.
// =====================================================================

export interface OgWorkInfo {
  fileId: string;
  title?: string;
  author?: string;
  institution?: string;
  available: boolean;
}

export function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function extractWorkInfoFromDriveMeta(
  fileId: string,
  meta: {
    name?: string;
    description?: string;
    properties?: Record<string, string>;
  } | null,
): OgWorkInfo {
  if (!meta) {
    return { fileId, available: false };
  }

  const props = meta.properties ?? {};
  let titleFromDesc: string | undefined;
  let authorFromDesc: string | undefined;

  if (meta.description) {
    const brandIdx = meta.description.lastIndexOf(' · Feito com RedijaApp');
    if (brandIdx > 0) {
      const prefix = meta.description.slice(0, brandIdx).trim();
      const dashIdx = prefix.indexOf(' — ');
      if (dashIdx > 0) {
        titleFromDesc = prefix.slice(0, dashIdx).trim();
        authorFromDesc = prefix.slice(dashIdx + 3).trim();
      } else {
        titleFromDesc = prefix;
      }
    }
  }

  const cleanedName = (meta.name || '')
    .replace(/\s*-\s*Leitura Pública\.pdf$/i, '')
    .replace(/\s*\(Publicado\)\.pdf$/i, '')
    .replace(/\.pdf$/i, '')
    .trim();

  const title =
    titleFromDesc ||
    (props.title && !props.title.endsWith('…') ? props.title.trim() : '') ||
    cleanedName ||
    props.title?.trim() ||
    'Trabalho Acadêmico';

  const author = authorFromDesc || props.author?.trim() || undefined;
  const institution = props.inst?.trim() || undefined;

  return {
    fileId,
    title,
    author,
    institution,
    available: true,
  };
}

export function buildPublicReadOgHtml(
  info: OgWorkInfo,
  appOrigin = 'https://app.redija.com.br',
): string {
  const cleanOrigin = appOrigin.replace(/\/+$/, '');
  const canonicalUrl = `${cleanOrigin}/ler/${encodeURIComponent(info.fileId)}`;
  const imageUrl = `${cleanOrigin}/logo.png`;

  const ogTitle =
    info.available && info.title ? `${info.title} · RedijaApp` : 'Trabalho Acadêmico · RedijaApp';

  const subtitleParts: string[] = [];
  if (info.author) subtitleParts.push(`Por ${info.author}`);
  if (info.institution) subtitleParts.push(info.institution);
  subtitleParts.push('Leia gratuitamente no navegador — Feito com RedijaApp.');

  const ogDescription = info.available
    ? subtitleParts.join(' · ')
    : 'Escreva e formate trabalhos acadêmicos nas normas da ABNT gratuitamente com o RedijaApp.';

  const safeTitle = escapeHtmlAttr(ogTitle);
  const safeDesc = escapeHtmlAttr(ogDescription);
  const safeUrl = escapeHtmlAttr(canonicalUrl);
  const safeImage = escapeHtmlAttr(imageUrl);

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    <meta name="description" content="${safeDesc}" />
    <meta property="og:site_name" content="RedijaApp" />
    <meta property="og:type" content="article" />
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:description" content="${safeDesc}" />
    <meta property="og:url" content="${safeUrl}" />
    <meta property="og:image" content="${safeImage}" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${safeTitle}" />
    <meta name="twitter:description" content="${safeDesc}" />
    <meta name="twitter:image" content="${safeImage}" />
    <link rel="canonical" href="${safeUrl}" />
  </head>
  <body>
    <p><a href="${safeUrl}">${safeTitle}</a></p>
  </body>
</html>`;
}
