// =====================================================================
// RedijaApp — Motor Local Leve de Otimização Opcional de Imagens
// =====================================================================
// Executa 100% no navegador via createImageBitmap + OffscreenCanvas/<canvas>,
// sem dependências externas ou encoders WASM. Só deve ser acionado por
// escolha explícita do usuário ("Otimizar para impressão").

import { MEDIA_ADVISORY_THRESHOLDS } from './imageQuota';

export const DEFAULT_PRINT_MAX_SIDE_PX =
  MEDIA_ADVISORY_THRESHOLDS.file.resolutionInfoMaxSidePx;
export const DEFAULT_OPTIMIZE_QUALITY = 0.85;

export interface ImageOptimizationOptions {
  /** Maior lado permitido em pixels (padrão: 2500 px). */
  maxSidePx?: number;
  /** Qualidade lossy para WebP/JPEG (0..1, padrão: 0.85). */
  quality?: number;
  /** Formato preferencial para imagens opacas/otimizadas (padrão: image/webp). */
  preferredFormat?: 'image/webp' | 'image/jpeg';
}

export interface ImageOptimizationResult {
  blob: Blob;
  mime: string;
  originalBytes: number;
  optimizedBytes: number;
  savedBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  width?: number;
  height?: number;
  wasOptimized: boolean;
  wasResized: boolean;
  reason: 'optimized' | 'no_size_reduction' | 'unsupported_environment' | 'error';
}

export interface ImageDimensions {
  width: number;
  height: number;
}

/**
 * Calcula dimensões proporcionais respeitando `maxSidePx`.
 */
export function computeTargetDimensions(
  width: number,
  height: number,
  maxSidePx: number = DEFAULT_PRINT_MAX_SIDE_PX,
): { width: number; height: number; wasResized: boolean } {
  if (width <= 0 || height <= 0 || maxSidePx <= 0) {
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), wasResized: false };
  }
  const maxSide = Math.max(width, height);
  if (maxSide <= maxSidePx) {
    return { width: Math.round(width), height: Math.round(height), wasResized: false };
  }
  const scale = maxSidePx / maxSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    wasResized: true,
  };
}

/**
 * Lê largura e altura de um Blob/File de imagem de forma leve no navegador.
 * Retorna `null` se o ambiente não suportar decodificação ou ocorrer erro.
 */
export async function readImageDimensions(source: Blob): Promise<ImageDimensions | null> {
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(source);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { width: bitmap.width, height: bitmap.height };
      }
    } catch {
      // Tenta fallback com HTMLImageElement abaixo
    } finally {
      bitmap?.close?.();
    }
  }

  if (
    typeof Image !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const objectUrl = URL.createObjectURL(source);
    try {
      const dims = await new Promise<ImageDimensions | null>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          resolve(w > 0 && h > 0 ? { width: w, height: h } : null);
        };
        img.onerror = () => resolve(null);
        img.src = objectUrl;
      });
      return dims;
    } finally {
      URL.revokeObjectURL?.(objectUrl);
    }
  }

  return null;
}

type RenderCanvas = OffscreenCanvas | HTMLCanvasElement;
type RenderContext2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createRenderSurface(
  width: number,
  height: number,
): { canvas: RenderCanvas; ctx: RenderContext2D } | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (ctx) return { canvas, ctx };
    } catch {
      // Fallback para HTMLCanvasElement
    }
  }

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) return { canvas, ctx };
  }

  return null;
}

function detectCanvasTransparency(
  ctx: RenderContext2D,
  width: number,
  height: number,
  sourceMime: string,
): boolean {
  const normalizedMime = sourceMime.toLowerCase();
  if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') {
    return false;
  }

  try {
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) {
        return true;
      }
    }
    return false;
  } catch {
    // Em caso de indisponibilidade de getImageData, assume transparência para PNG/GIF/WebP por segurança
    return (
      normalizedMime === 'image/png' ||
      normalizedMime === 'image/webp' ||
      normalizedMime === 'image/gif'
    );
  }
}

async function encodeCanvasToBlob(
  canvas: RenderCanvas,
  mime: string,
  quality?: number,
): Promise<Blob | null> {
  try {
    if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
      const blob = await canvas.convertToBlob(
        mime === 'image/png' ? { type: mime } : { type: mime, quality },
      );
      return blob && blob.size > 0 ? blob : null;
    }

    if ('toBlob' in canvas && typeof canvas.toBlob === 'function') {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (result) => resolve(result),
          mime,
          mime === 'image/png' ? undefined : quality,
        );
      });
      return blob && blob.size > 0 ? blob : null;
    }
  } catch {
    return null;
  }

  return null;
}

function releaseCanvasMemory(canvas: RenderCanvas): void {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignora caso o mock/ambiente não permita zerar dimensões
  }
}

/**
 * Otimiza localmente uma imagem para impressão A4/PDF no navegador:
 * - Redimensiona proporcionalmente se o maior lado ultrapassar `maxSidePx` (padrão 2500 px).
 * - Converte para WebP/JPEG (~0.85), preservando transparência (WebP ou PNG) quando presente.
 * - Descarta o resultado se não houver redução real de bytes.
 * - Em qualquer erro ou ambiente sem suporte, retorna o arquivo original intacto.
 */
export async function optimizeImageForPrint(
  source: Blob,
  options: ImageOptimizationOptions = {},
): Promise<ImageOptimizationResult> {
  const originalBytes = source.size;
  const originalMime = source.type || 'image/png';
  const maxSidePx = options.maxSidePx ?? DEFAULT_PRINT_MAX_SIDE_PX;
  const quality = options.quality ?? DEFAULT_OPTIMIZE_QUALITY;
  const preferredFormat = options.preferredFormat ?? 'image/webp';

  const buildUnchangedResult = (
    reason: ImageOptimizationResult['reason'],
    dims?: { originalWidth?: number; originalHeight?: number },
  ): ImageOptimizationResult => ({
    blob: source,
    mime: originalMime,
    originalBytes,
    optimizedBytes: originalBytes,
    savedBytes: 0,
    originalWidth: dims?.originalWidth,
    originalHeight: dims?.originalHeight,
    width: dims?.originalWidth,
    height: dims?.originalHeight,
    wasOptimized: false,
    wasResized: false,
    reason,
  });

  if (typeof createImageBitmap !== 'function') {
    return buildUnchangedResult('unsupported_environment');
  }

  let bitmap: ImageBitmap | null = null;
  let surface: { canvas: RenderCanvas; ctx: RenderContext2D } | null = null;

  try {
    bitmap = await createImageBitmap(source);
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;

    if (originalWidth <= 0 || originalHeight <= 0) {
      return buildUnchangedResult('error');
    }

    const target = computeTargetDimensions(originalWidth, originalHeight, maxSidePx);
    surface = createRenderSurface(target.width, target.height);
    if (!surface) {
      return buildUnchangedResult('unsupported_environment', { originalWidth, originalHeight });
    }

    const { canvas, ctx } = surface;
    if ('imageSmoothingEnabled' in ctx) {
      ctx.imageSmoothingEnabled = true;
    }
    if ('imageSmoothingQuality' in ctx) {
      ctx.imageSmoothingQuality = 'high';
    }

    ctx.drawImage(bitmap, 0, 0, target.width, target.height);

    const hasTransparency = detectCanvasTransparency(ctx, target.width, target.height, originalMime);

    // Define formatos candidatos respeitando transparência
    const candidateMimes: string[] = hasTransparency
      ? ['image/webp', 'image/png']
      : preferredFormat === 'image/jpeg'
        ? ['image/jpeg', 'image/webp']
        : ['image/webp', 'image/jpeg'];

    let bestBlob: Blob | null = null;

    for (const mime of candidateMimes) {
      const encoded = await encodeCanvasToBlob(canvas, mime, quality);
      if (!encoded) continue;
      // Alguns navegadores silenciosamente fazem fallback para image/png quando não suportam WebP.
      // Aceitamos o resultado se ele for válido e menor que o melhor candidato até agora.
      if (!bestBlob || encoded.size < bestBlob.size) {
        bestBlob = encoded;
      }
      // Se já converteu no formato preferencial com ganho sólido e não precisa testar o fallback, podemos comparar ambos apenas quando rápido.
    }

    if (!bestBlob || bestBlob.size >= originalBytes) {
      return buildUnchangedResult('no_size_reduction', { originalWidth, originalHeight });
    }

    const optimizedMime = bestBlob.type || candidateMimes[0];
    return {
      blob: bestBlob,
      mime: optimizedMime,
      originalBytes,
      optimizedBytes: bestBlob.size,
      savedBytes: originalBytes - bestBlob.size,
      originalWidth,
      originalHeight,
      width: target.width,
      height: target.height,
      wasOptimized: true,
      wasResized: target.wasResized,
      reason: 'optimized',
    };
  } catch {
    return buildUnchangedResult('error');
  } finally {
    bitmap?.close?.();
    if (surface) {
      releaseCanvasMemory(surface.canvas);
    }
  }
}
