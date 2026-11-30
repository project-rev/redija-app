// =====================================================================
// RedijaApp — Gerador de Cartões Compartilháveis via Canvas (RDJ-11.3)
// =====================================================================
//
// Gera imagens PNG 100% no navegador (sem upload para servidor):
// - Formato 1:1 (1080×1080) para Feed / LinkedIn
// - Formato 9:16 (1080×1920) para Stories / Reels
// Privacidade por design:
// - Nunca inclui trechos do texto do trabalho.
// - Só exibe o título do trabalho quando `showProjectTitle === true`.

export type ShareCardFormat = '1:1' | '9:16';

export interface ShareCardDimensions {
  width: number;
  height: number;
}

export const SHARE_CARD_DIMENSIONS: Record<ShareCardFormat, ShareCardDimensions> = {
  '1:1': { width: 1080, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

export interface ShareableCardInput {
  badgeEmoji: string;
  categoryLabel: string;
  title: string;
  subtitle: string;
  unlockedDateLabel?: string;
  /** Título do trabalho (só é desenhado quando `showProjectTitle` é `true`). */
  projectTitle?: string;
  showProjectTitle: boolean;
  progressStats: {
    totalWords: number;
    totalReferences: number;
    currentStreak: number;
  };
}

export interface ShareCardActionResult {
  method: 'web-share' | 'download' | 'cancelled';
  fileName: string;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let currentLine = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${currentLine} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [currentLine, ...words.slice(i + 1)].join(' ');
        let truncated = rest;
        while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
          truncated = truncated.slice(0, -1).trimEnd();
        }
        currentLine = truncated === rest ? rest : `${truncated}…`;
        break;
      }
    }
  }
  lines.push(currentLine);
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Desenha o cartão de conquista / marco diretamente em um `<canvas>` nas dimensões oficiais
 * (`1080×1080` ou `1080×1920`).
 */
export function renderAchievementCardToCanvas(
  canvas: HTMLCanvasElement,
  input: ShareableCardInput,
  format: ShareCardFormat,
): void {
  const { width, height } = SHARE_CARD_DIMENSIONS[format];
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isStory = format === '9:16';

  // 1. Fundo em gradiente esmeralda / ardósia escuro (identidade visual Redija)
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#064e3b');
  bgGrad.addColorStop(0.5, '#0f172a');
  bgGrad.addColorStop(1, '#022c22');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Brilho suave decorativo
  const glow = ctx.createRadialGradient(
    width * 0.5,
    isStory ? height * 0.32 : height * 0.3,
    40,
    width * 0.5,
    isStory ? height * 0.32 : height * 0.3,
    width * 0.65,
  );
  glow.addColorStop(0, 'rgba(16, 185, 129, 0.24)');
  glow.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 2. Cartão central translúcido
  const padX = 76;
  const cardTop = isStory ? 220 : 88;
  const cardBottom = isStory ? height - 220 : height - 88;
  const cardW = width - padX * 2;
  const cardH = cardBottom - cardTop;

  ctx.save();
  drawRoundedRect(ctx, padX, cardTop, cardW, cardH, 44);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
  ctx.stroke();
  ctx.restore();

  const centerX = width / 2;
  let cursorY = cardTop + (isStory ? 110 : 78);

  // 3. Pílula superior de categoria
  ctx.font = '700 24px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const pillText = input.categoryLabel.toUpperCase();
  const pillWidth = Math.min(cardW - 120, ctx.measureText(pillText).width + 56);
  drawRoundedRect(ctx, centerX - pillWidth / 2, cursorY - 30, pillWidth, 48, 24);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
  ctx.fill();
  ctx.fillStyle = '#6ee7b7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, centerX, cursorY - 6);

  // 4. Emblema central
  cursorY += isStory ? 130 : 98;
  ctx.beginPath();
  ctx.arc(centerX, cursorY, isStory ? 74 : 62, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(110, 231, 183, 0.45)';
  ctx.stroke();

  ctx.font = `${isStory ? 76 : 64}px system-ui, "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
  ctx.fillText(input.badgeEmoji || '🏆', centerX, cursorY + 4);

  // 5. Título principal da conquista/marco
  cursorY += isStory ? 130 : 102;
  ctx.fillStyle = '#f8fafc';
  ctx.font = `800 ${isStory ? 56 : 48}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const titleLines = wrapCanvasText(ctx, input.title, cardW - 120, 2);
  for (const line of titleLines) {
    ctx.fillText(line, centerX, cursorY);
    cursorY += isStory ? 66 : 58;
  }

  // 6. Subtítulo descritivo (sem trechos do texto do trabalho)
  cursorY += 8;
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `400 ${isStory ? 30 : 26}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const subLines = wrapCanvasText(ctx, input.subtitle, cardW - 140, 2);
  for (const line of subLines) {
    ctx.fillText(line, centerX, cursorY);
    cursorY += isStory ? 40 : 36;
  }

  // 7. Título opcional do trabalho (SOMENTE se o estudante marcou "Mostrar o título do trabalho")
  if (input.showProjectTitle && input.projectTitle?.trim()) {
    cursorY += isStory ? 32 : 20;
    ctx.font = `600 ${isStory ? 28 : 24}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const projLines = wrapCanvasText(ctx, `“${input.projectTitle.trim()}”`, cardW - 150, 2);
    ctx.fillStyle = '#a7f3d0';
    for (const line of projLines) {
      ctx.fillText(line, centerX, cursorY);
      cursorY += isStory ? 36 : 32;
    }
  }

  // 8. Grade de métricas de progresso
  const statsBoxH = isStory ? 168 : 138;
  const statsY = cardBottom - (isStory ? 300 : 225);
  const statsMarginX = padX + 52;
  const statsW = width - statsMarginX * 2;
  const colW = statsW / 3;

  const statsItems = [
    {
      value: input.progressStats.totalWords.toLocaleString('pt-BR'),
      label: 'Palavras',
    },
    {
      value: input.progressStats.totalReferences.toLocaleString('pt-BR'),
      label: 'Referências',
    },
    {
      value: `${input.progressStats.currentStreak}d`,
      label: 'Sequência',
    },
  ];

  drawRoundedRect(ctx, statsMarginX, statsY, statsW, statsBoxH, 26);
  ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.stroke();

  statsItems.forEach((st, idx) => {
    const cx = statsMarginX + colW * idx + colW / 2;
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${isStory ? 42 : 36}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(st.value, cx, statsY + statsBoxH * 0.42);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 ${isStory ? 23 : 20}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(st.label, cx, statsY + statsBoxH * 0.74);
  });

  // 9. Selo "Feito com Redija" no rodapé do cartão
  const footerY = cardBottom - (isStory ? 72 : 54);
  if (input.unlockedDateLabel) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(input.unlockedDateLabel, centerX, footerY - 38);
  }

  ctx.fillStyle = '#34d399';
  ctx.font = '700 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('Feito com Redija · app.redija.com.br', centerX, footerY);
}

/** Converte um `<canvas>` em `Blob` PNG (com fallback síncrono via `toDataURL` para ambientes de teste). */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        try {
          resolve(dataUrlToBlob(canvas.toDataURL('image/png')));
        } catch (err) {
          reject(err);
        }
      }, 'image/png');
      return;
    }
    try {
      resolve(dataUrlToBlob(canvas.toDataURL('image/png')));
    } catch (err) {
      reject(err);
    }
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch?.[1] || 'image/png';
  const binary = atob(parts[1] || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function buildCardFileName(title: string, format: ShareCardFormat): string {
  const slug =
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'conquista';
  const suffix = format === '9:16' ? 'stories-9x16' : 'feed-1x1';
  return `redija-${slug}-${suffix}.png`;
}

/** Verifica se o navegador/dispositivo atual suporta Web Share API com arquivos PNG. */
export function supportsNativeFileShare(testFile?: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  const probe =
    testFile ?? new File([new Uint8Array([137, 80, 78, 71])], 'probe.png', { type: 'image/png' });
  if (typeof navigator.canShare === 'function') {
    try {
      return navigator.canShare({ files: [probe] });
    } catch {
      return false;
    }
  }
  return false;
}

export function downloadPngBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Executa o compartilhamento do cartão (RDJ-11.3 Cenários 2 e 3):
 * - Se o dispositivo suporta Web Share API com arquivo de imagem, abre a folha nativa de compartilhamento.
 * - Caso contrário, baixa o PNG diretamente no dispositivo.
 */
export async function shareOrDownloadAchievementCard(
  blob: Blob,
  input: Pick<ShareableCardInput, 'title'>,
  format: ShareCardFormat,
): Promise<ShareCardActionResult> {
  const fileName = buildCardFileName(input.title, format);
  const file = new File([blob], fileName, { type: 'image/png' });

  if (supportsNativeFileShare(file)) {
    try {
      await navigator.share({
        title: `${input.title} · Feito com Redija`,
        text: `${input.title} — Feito com Redija`,
        files: [file],
      });
      return { method: 'web-share', fileName };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { method: 'cancelled', fileName };
      }
      // Se o Web Share falhar por outro motivo, faz fallback para o download do PNG
    }
  }

  downloadPngBlob(blob, fileName);
  return { method: 'download', fileName };
}
